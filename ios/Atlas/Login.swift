import UIKit
import WebKit

/// La página de inicio de sesión de Google, con el mismo almacén y User-Agent que el reproductor.
@MainActor
final class Login: NSObject, WKNavigationDelegate, WKUIDelegate {
    private static let start = URL(string: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F")!

    private let webView: WKWebView
    private var done: ((Bool) -> Void)?
    private(set) var modal: WebModal?

    init(done: @escaping (Bool) -> Void) {
        webView = WKWebView(frame: .zero, configuration: Player.configuration())
        self.done = done
        super.init()
        // El mismo User-Agent, pero con la página ajustada al ancho del teléfono.
        webView.customUserAgent = Hosts.userAgent
        webView.navigationDelegate = self
        webView.uiDelegate = self
        modal = WebModal(webView: webView) { [weak self] in self?.cancel() }
        webView.load(URLRequest(url: Login.start))
    }

    private func cancel() {
        Task { finish(await YouTube.hasSession()) }
    }

    private func finish(_ connected: Bool) {
        guard let done = done else { return }
        self.done = nil
        webView.stopLoading()
        done(connected)
    }

    private func check() {
        guard webView.url?.host == "music.youtube.com" else { return }
        Task {
            if await YouTube.hasSession() { finish(true) }
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        check()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        check()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.load(URLRequest(url: Login.start))
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        webView.load(navigationAction.request)
        return nil
    }
}
