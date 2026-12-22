import Foundation

/// Lo que contesta el puente a la interfaz: un valor o un mensaje de error.
typealias Reply = @MainActor @Sendable (Any?, String?) -> Void

/**
 * La red de la interfaz: sin cookies ni caché propias, solo https y solo a los hosts permitidos.
 * Contesta al llegar las cabeceras y manda el cuerpo a trozos. No registra nada.
 */
@MainActor
final class Fetcher: NSObject, URLSessionDataDelegate {
    private struct Job {
        let id: String
        let task: URLSessionDataTask
        /// Pendiente hasta que llegan las cabeceras.
        var reply: Reply?
    }

    var emit: (([String: Any]) -> Void)?
    /// Por número de tarea.
    private var jobs: [Int: Job] = [:]
    /// Pedidas, pero todavía leyendo las cookies.
    private var preparing: Set<String> = []

    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 60
        config.timeoutIntervalForResource = 600
        return URLSession(configuration: config, delegate: self, delegateQueue: .main)
    }()

    func fetch(_ call: [String: Any], reply: @escaping Reply) {
        guard let id = call["id"] as? String, let text = call["url"] as? String, let url = URL(string: text) else {
            reply(nil, "Petición inválida.")
            return
        }
        let paired = Pairing.url
        guard Hosts.allows(url, paired: paired), let host = url.host?.lowercased() else {
            fail(id, reply, "Dirección no permitida.")
            return
        }
        let auth = call["auth"] as? String
        var request = URLRequest(url: url)
        request.httpMethod = (call["method"] as? String ?? "GET").uppercased()
        request.httpShouldHandleCookies = false
        request.timeoutInterval = 60
        for (name, value) in call["headers"] as? [String: String] ?? [:] {
            let key = name.lowercased()
            if key == "cookie" || key == "host" || key == "content-length" { continue }
            if auth != nil && key == "authorization" { continue }
            // El computador rechaza un origen que no sea el suyo.
            if auth == "link" && (key == "origin" || key == "referer") { continue }
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let body = call["body"] as? String { request.httpBody = Data(body.utf8) }
        if Hosts.isYouTube(host) { request.setValue(Hosts.userAgent, forHTTPHeaderField: "User-Agent") }
        if auth == "link", let base = paired, Hosts.origin(base) == Hosts.origin(url), let token = Pairing.token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.setValue("1", forHTTPHeaderField: "X-Atlas")
            request.setValue("1", forHTTPHeaderField: "X-Atlas-App")
        }

        preparing.insert(id)
        let prepared = request
        Task {
            var request = prepared
            if auth == "youtube" && Hosts.takesSession(host) { await YouTube.authorize(&request, host: host) }
            guard preparing.remove(id) != nil else {
                fail(id, reply, "Cancelado.")
                return
            }
            let task = session.dataTask(with: request)
            jobs[task.taskIdentifier] = Job(id: id, task: task, reply: reply)
            task.resume()
        }
    }

    func abort(_ id: String) {
        preparing.remove(id)
        for job in jobs.values where job.id == id { job.task.cancel() }
    }

    /// La interfaz se recargó: nadie espera ya estas respuestas.
    func cancelAll() {
        preparing.removeAll()
        let pending = Array(jobs.values)
        jobs.removeAll()
        for job in pending {
            job.task.cancel()
            // Toda respuesta pendiente se contesta: WebKit no admite que se pierda.
            job.reply?(nil, "Cancelado.")
        }
    }

    private func fail(_ id: String, _ reply: Reply?, _ message: String) {
        reply?(nil, message)
        emit?(["type": "fail", "id": id, "message": message])
    }

    // MARK: - URLSession (todo llega por la cola principal)

    nonisolated func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                                completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
        MainActor.assumeIsolated {
            guard var job = jobs[dataTask.taskIdentifier], let http = response as? HTTPURLResponse else {
                completionHandler(.cancel)
                return
            }
            var headers: [String: String] = [:]
            for (name, value) in http.allHeaderFields {
                let key = "\(name)".lowercased()
                // Las cookies no llegan a la interfaz; el cuerpo ya viene descomprimido.
                if key == "set-cookie" || key == "content-encoding" || key == "content-length" { continue }
                headers[key] = "\(value)"
            }
            // Se contesta antes de dejar pasar el cuerpo: así la cabecera llega primero.
            job.reply?(["status": http.statusCode, "headers": headers] as [String: Any], nil)
            job.reply = nil
            jobs[dataTask.taskIdentifier] = job
            completionHandler(.allow)
        }
    }

    nonisolated func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        MainActor.assumeIsolated {
            guard let job = jobs[dataTask.taskIdentifier] else { return }
            emit?(["type": "chunk", "id": job.id, "data": data.base64EncodedString()])
        }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                                newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        MainActor.assumeIsolated {
            guard let target = request.url, let first = task.originalRequest?.url, Hosts.allows(target, paired: Pairing.url) else {
                completionHandler(nil)
                return
            }
            var next = request
            if Hosts.origin(first) != Hosts.origin(target) {
                for name in ["Cookie", "Authorization", "Origin", "X-Origin", "X-Atlas", "X-Atlas-App"] {
                    next.setValue(nil, forHTTPHeaderField: name)
                }
            }
            completionHandler(next)
        }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        MainActor.assumeIsolated {
            guard let job = jobs.removeValue(forKey: task.taskIdentifier) else { return }
            if error == nil && job.reply == nil {
                emit?(["type": "end", "id": job.id])
                return
            }
            let code = (error as? URLError)?.code
            var message = "No se pudo conectar. Revisa tu conexión."
            if code == URLError.Code.cancelled { message = "Cancelado." }
            if code == URLError.Code.timedOut { message = "Se agotó el tiempo de espera." }
            fail(job.id, job.reply, message)
        }
    }
}
