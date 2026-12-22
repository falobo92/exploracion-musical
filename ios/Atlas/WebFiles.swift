import WebKit

/// Sirve la carpeta `Web` de la app en `atlas://localhost/…`.
final class WebFiles: NSObject, WKURLSchemeHandler {
    private static let types = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
        "woff2": "font/woff2", "webp": "image/webp", "avif": "image/avif", "png": "image/png", "svg": "image/svg+xml",
        "json": "application/json", "txt": "text/plain; charset=utf-8",
    ]

    private let root = (Bundle.main.resourceURL ?? Bundle.main.bundleURL).appendingPathComponent("Web", isDirectory: true).standardizedFileURL

    func webView(_ webView: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }
        let path = url.path.isEmpty || url.path == "/" ? "/index.html" : url.path
        let file = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
        var data: Data?
        // Nada fuera de la carpeta.
        if url.host == "localhost" && !path.contains("..") && file.path.hasPrefix(root.path + "/") {
            data = try? Data(contentsOf: file)
        }
        let body = data ?? Data()
        let headers = [
            "Content-Type": data == nil ? "text/plain; charset=utf-8" : WebFiles.types[file.pathExtension.lowercased()] ?? "application/octet-stream",
            "Content-Length": String(body.count),
            "Cache-Control": "no-cache",
            "X-Content-Type-Options": "nosniff",
        ]
        guard let response = HTTPURLResponse(url: url, statusCode: data == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: headers) else {
            urlSchemeTask.didFailWithError(URLError(.cannotParseResponse))
            return
        }
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(body)
        urlSchemeTask.didFinish()
    }

    // Se contesta de una vez: no hay nada que detener.
    func webView(_ webView: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {}
}
