import UIKit
import WebKit

/// Una vista web a pantalla completa con «Cerrar». Se presenta encima, sin sacar de la ventana lo de abajo.
final class WebModal: UIViewController {
    private let webView: WKWebView
    private let onClose: () -> Void

    init(webView: WKWebView, onClose: @escaping () -> Void) {
        self.webView = webView
        self.onClose = onClose
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .overFullScreen
    }

    required init?(coder: NSCoder) {
        fatalError("Sin storyboards")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .paper
        webView.isOpaque = false
        webView.backgroundColor = .paper
        let close = UIButton(type: .system)
        close.setTitle("Cerrar", for: .normal)
        close.setTitleColor(.ink, for: .normal)
        close.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        close.addAction(UIAction { [weak self] _ in self?.onClose() }, for: .touchUpInside)
        close.translatesAutoresizingMaskIntoConstraints = false
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(close)
        view.addSubview(webView)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            close.topAnchor.constraint(equalTo: safe.topAnchor),
            close.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            close.heightAnchor.constraint(equalToConstant: 44),
            webView.topAnchor.constraint(equalTo: close.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
    }
}
