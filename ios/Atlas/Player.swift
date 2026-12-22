import WebKit

/// Evita que el `userContentController` retenga al reproductor.
private final class WeakMessages: NSObject, WKScriptMessageHandler {
    weak var target: Player?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.receive(message)
    }
}

/**
 * YouTube Music en una vista propia, con tu sesión. Quien la maneja es `agent.js`, dentro de la página;
 * aquí solo se le pasan las órdenes y se reenvía lo que cuenta.
 */
@MainActor
final class Player: NSObject, WKNavigationDelegate {
    private static let host = "music.youtube.com"
    private static let home = URL(string: "https://music.youtube.com/")!

    let webView: WKWebView
    var emit: (([String: Any]) -> Void)?
    var showVerification: (() -> Void)?
    var hideVerification: (() -> Void)?

    private struct Call {
        let method: String
        let args: [Any]
        let deadline: Date
        let reply: Reply?
    }

    private var calls: [Call] = []
    private var draining = false
    private var verifying = false
    private var verifyTimer: Task<Void, Never>?
    private var lastState: [String: Any] = [
        "videoId": NSNull(), "status": "idle", "position": 0, "duration": 0, "volume": 80, "muted": false, "isAd": false,
    ]

    /// Cuándo se le oyó por última vez: al entrar una llamada, la página ya puede haberse pausado.
    private var lastPlaying = Date.distantPast
    var soundedJustNow: Bool { Date().timeIntervalSince(lastPlaying) < 3 }

    static func configuration() -> WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsPictureInPictureMediaPlayback = true
        config.applicationNameForUserAgent = Hosts.safariVersion
        return config
    }

    override init() {
        let config = Player.configuration()
        config.defaultWebpagePreferences.preferredContentMode = .desktop
        let messages = WeakMessages()
        config.userContentController.add(messages, contentWorld: .page, name: "atlasPlayer")
        if let file = Bundle.main.url(forResource: "agent", withExtension: "js", subdirectory: "Web"),
           let source = try? String(contentsOf: file, encoding: .utf8) {
            config.userContentController.addUserScript(
                WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
        }
        webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 480, height: 270), configuration: config)
        super.init()
        messages.target = self
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .black
        webView.scrollView.backgroundColor = .black
        webView.scrollView.contentInsetAdjustmentBehavior = .never
    }

    func loadHome() {
        webView.load(URLRequest(url: Player.home))
    }

    // MARK: - Órdenes al agente

    /// Se entregan en orden. Si varias `load` esperan, solo vale la última.
    func call(_ method: String, _ args: [Any], reply: Reply? = nil) {
        guard agentMethods.contains(method) else {
            reply?(nil, "Orden desconocida.")
            return
        }
        if method == "load" {
            for old in calls where old.method == "load" { old.reply?(nil, nil) }
            calls.removeAll { $0.method == "load" }
            if verifying { showVerification?() }
        }
        // La portada no llegó a abrirse (sin red al arrancar): otro intento.
        if !webView.isLoading && webView.url?.host == nil { loadHome() }
        var list = args
        while list.last is NSNull { list.removeLast() }
        calls.append(Call(method: method, args: list, deadline: Date().addingTimeInterval(15), reply: reply))
        drain()
    }

    private let agentMethods: Set<String> = ["load", "queue", "prepare", "play", "pause", "seek", "stop", "rate", "sync"]

    private func drain() {
        if draining { return }
        draining = true
        Task {
            while !calls.isEmpty {
                if await agentReady() {
                    if !calls.isEmpty { run(calls.removeFirst()) }
                } else if let first = calls.first, first.deadline < Date() {
                    calls.removeFirst()
                    first.reply?(nil, "YouTube Music no terminó de cargar.")
                } else {
                    try? await Task.sleep(nanoseconds: 200_000_000)
                }
            }
            draining = false
        }
    }

    private func agentReady() async -> Bool {
        guard webView.url?.host == Player.host else { return false }
        return await withCheckedContinuation { continuation in
            webView.callAsyncJavaScript("return !!window.__atlasAgent", arguments: [:], in: nil, in: .page) { result in
                if case .success(let value) = result, (value as? Bool) == true {
                    continuation.resume(returning: true)
                } else {
                    continuation.resume(returning: false)
                }
            }
        }
    }

    private func run(_ call: Call) {
        let reply = call.reply
        webView.callAsyncJavaScript("return await window.__atlasAgent[m](...a)", arguments: ["m": call.method, "a": call.args],
                                    in: nil, in: .page) { result in
            switch result {
            case .success(let value):
                // Solo lo que se puede devolver a la interfaz; «undefined» queda en nada.
                let plain = value is [String: Any] || value is [Any] || value is String || value is NSNumber
                reply?(plain ? value : nil, nil)
            case .failure(let error):
                var message = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? "No pude hablar con YouTube Music."
                if message.hasPrefix("Error: ") { message.removeFirst(7) }
                reply?(nil, message)
            }
        }
    }

    // MARK: - Lo que cuenta el agente

    fileprivate func receive(_ message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == "https", origin.host == Player.host,
              let body = message.body as? [String: Any], let type = body["type"] as? String,
              type == "state" || type == "advanced" || type == "command" else { return }
        if type == "state", let state = body["state"] as? [String: Any] {
            lastState = state
            if state["status"] as? String == "playing" { lastPlaying = Date() }
        }
        emit?(["type": "player", "message": body])
    }

    private func emitVerifying() {
        var state = lastState
        state["verifying"] = verifying
        emit?(["type": "player", "message": ["type": "state", "state": state] as [String: Any]])
    }

    // MARK: - Verificaciones de Google

    /// Fuera de YouTube Music más de 6 s: hay algo que solo la persona puede resolver.
    private func checkHost() {
        guard let host = webView.url?.host else { return }
        if host == Player.host {
            verifyTimer?.cancel()
            verifyTimer = nil
            if verifying {
                verifying = false
                emitVerifying()
                hideVerification?()
            }
        } else if verifyTimer == nil && !verifying {
            verifyTimer = Task {
                try? await Task.sleep(nanoseconds: 6_000_000_000)
                if Task.isCancelled { return }
                verifyTimer = nil
                if webView.url?.host == Player.host { return }
                verifying = true
                emitVerifying()
                showVerification?()
            }
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        checkHost()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        checkHost()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadHome()
    }
}
