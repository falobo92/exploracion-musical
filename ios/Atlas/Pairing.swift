import Foundation

/// El enlace con tu computador: la dirección y el token viven en el llavero. La interfaz no ve el token.
enum Pairing {
    private static let urlKey = "link.url"
    private static let tokenKey = "link.token"

    static var url: URL? { Vault.get(urlKey).flatMap { URL(string: $0) } }
    static var token: String? { Vault.get(tokenKey) }

    /// Sin redirecciones: el código y el token solo van a la dirección pedida.
    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    private static func post(_ url: URL, headers: [String: String], body: [String: Any]) -> URLRequest {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("1", forHTTPHeaderField: "X-Atlas")
        request.setValue("1", forHTTPHeaderField: "X-Atlas-App")
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        return request
    }

    private static func failure(_ message: String) -> [String: Any] {
        ["ok": false, "message": message]
    }

    /// Contesta un `LinkReply`.
    static func pair(address: String, code: String, name: String) async -> [String: Any] {
        guard let parts = URLComponents(string: address.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "https", let host = parts.host?.lowercased(), host.hasSuffix(".ts.net")
        else { return failure("La dirección debe ser la de tu computador: https://….ts.net") }
        let base = "https://\(host)" + (parts.port.map { ":\($0)" } ?? "")
        guard let endpoint = URL(string: base + "/link/pair") else { return failure("Esa dirección no sirve.") }

        let session = URLSession(configuration: .ephemeral)
        defer { session.finishTasksAndInvalidate() }
        do {
            let request = post(endpoint, headers: [:], body: ["code": code, "name": name])
            let (data, response) = try await session.data(for: request, delegate: NoRedirect())
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            if status == 200, json?["ok"] as? Bool == true, let token = json?["token"] as? String, !token.isEmpty {
                guard Vault.set(urlKey, base), Vault.set(tokenKey, token) else {
                    Vault.remove(urlKey)
                    return failure("No pude guardar el enlace en el llavero del teléfono.")
                }
                return ["ok": true]
            }
            return failure(json?["message"] as? String ?? "Tu computador no responde. Revisa que Atlas Sónico esté abierto en él.")
        } catch {
            return failure("No encuentro tu computador. Revisa que Tailscale esté encendido en los dos.")
        }
    }

    /// Avisa al computador, si se puede, y borra lo guardado en cualquier caso.
    static func forget() async {
        if let base = url, let token = token {
            let session = URLSession(configuration: .ephemeral)
            let request = post(base.appendingPathComponent("link/leave"), headers: ["Authorization": "Bearer \(token)"], body: [:])
            _ = try? await session.data(for: request, delegate: NoRedirect())
            session.finishTasksAndInvalidate()
        }
        Vault.remove(tokenKey)
        Vault.remove(urlKey)
    }
}
