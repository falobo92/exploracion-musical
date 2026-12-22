import AVFoundation
import UIKit
import WebKit

/// Evita que el `userContentController` retenga a la pantalla principal.
private final class WeakBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var target: RootController?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard let target = target else {
            replyHandler(nil, "La app se está cerrando.")
            return
        }
        target.receive(message, reply: replyHandler)
    }
}

/// Abajo el reproductor, encima la interfaz a pantalla completa. Los dos siempre dentro de la ventana.
final class RootController: UIViewController, WKNavigationDelegate {
    static let start = URL(string: "atlas://localhost/")!

    let player = Player()
    let fetcher = Fetcher()
    private(set) var ui: WKWebView!
    var login: Login?
    var scanning = false
    private var verification: WebModal?
    private var audioActive = false
    /// Si sonaba cuando entró la llamada o la alarma.
    private var resumeAfter = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .paper

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.setURLSchemeHandler(WebFiles(), forURLScheme: "atlas")
        let bridge = WeakBridge()
        bridge.target = self
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "atlas")

        ui = WKWebView(frame: view.bounds, configuration: config)
        ui.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        ui.navigationDelegate = self
        ui.isOpaque = false
        ui.backgroundColor = .paper
        ui.scrollView.backgroundColor = .paper
        ui.scrollView.contentInsetAdjustmentBehavior = .never
        ui.scrollView.bounces = false
        ui.scrollView.bouncesZoom = false

        view.addSubview(player.webView)
        view.addSubview(ui)

        fetcher.emit = { [weak self] event in self?.emit(event) }
        player.emit = { [weak self] event in self?.emit(event) }
        player.showVerification = { [weak self] in self?.showVerification() }
        player.hideVerification = { [weak self] in self?.hideVerification() }

        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(interrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        center.addObserver(self, selector: #selector(foreground), name: UIApplication.willEnterForegroundNotification, object: nil)

        ui.load(URLRequest(url: RootController.start))
        player.loadHome()
    }

    /// Evento hacia la interfaz.
    func emit(_ event: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(event), let data = try? JSONSerialization.data(withJSONObject: event),
              var json = String(data: data, encoding: .utf8) else { return }
        json = json.replacingOccurrences(of: "\u{2028}", with: "\\u2028").replacingOccurrences(of: "\u{2029}", with: "\\u2029")
        ui.evaluateJavaScript("window.__atlasNative && window.__atlasNative(\(json))", completionHandler: nil)
    }

    func open(_ url: URL) {
        guard url.scheme == "https" || url.scheme == "http" else { return }
        UIApplication.shared.open(url)
    }

    // MARK: - Vídeo

    func placeVideo(_ rect: CGRect?) {
        // Mientras se resuelve una verificación la vista está en otra pantalla.
        guard player.webView.superview === view else { return }
        if let rect = rect, rect.width > 0, rect.height > 0 {
            player.webView.frame = rect
            player.webView.layer.cornerRadius = 14
            player.webView.clipsToBounds = true
            view.bringSubviewToFront(player.webView)
        } else {
            player.webView.frame = CGRect(x: 0, y: 0, width: 480, height: 270)
            player.webView.layer.cornerRadius = 0
            view.insertSubview(player.webView, belowSubview: ui)
        }
    }

    // MARK: - Pantallas encima

    func show(_ controller: UIViewController) {
        var top: UIViewController = self
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        top.present(controller, animated: true)
    }

    private func showVerification() {
        // Con el inicio de sesión abierto, se vuelve a intentar con la próxima canción.
        guard verification == nil, login == nil, !scanning else { return }
        player.webView.removeFromSuperview()
        player.webView.layer.cornerRadius = 0
        let modal = WebModal(webView: player.webView) { [weak self] in self?.hideVerification() }
        verification = modal
        show(modal)
    }

    private func hideVerification() {
        guard let modal = verification else { return }
        verification = nil
        player.webView.removeFromSuperview()
        player.webView.translatesAutoresizingMaskIntoConstraints = true
        player.webView.frame = CGRect(x: 0, y: 0, width: 480, height: 270)
        view.insertSubview(player.webView, belowSubview: ui)
        modal.dismiss(animated: true)
    }

    // MARK: - Audio y primer plano

    func activateAudio() {
        if audioActive { return }
        do {
            try AVAudioSession.sharedInstance().setActive(true)
            audioActive = true
        } catch {
            // Otra app tiene el audio: se intenta con la próxima orden.
        }
    }

    @objc private nonisolated func interrupted(_ notification: Notification) {
        let info = notification.userInfo
        guard let raw = info?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        let options = AVAudioSession.InterruptionOptions(rawValue: info?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
        let mayResume = options.contains(.shouldResume)
        Task { @MainActor in
            self.audioActive = false
            if type == .began {
                self.resumeAfter = self.player.soundedJustNow
            } else if mayResume && self.resumeAfter {
                self.activateAudio()
                self.player.call("play", [])
            }
        }
    }

    @objc private func foreground() {
        emit(["type": "resume"])
    }

    // MARK: - La interfaz no sale de casa

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        if (url.scheme == "atlas" && url.host == "localhost") || url.absoluteString == "about:blank" {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if mainFrame { open(url) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fetcher.cancelAll()
        placeVideo(nil)
        webView.load(URLRequest(url: RootController.start))
    }
}
