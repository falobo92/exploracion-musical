import Foundation

/// A qué direcciones puede salir la app. Esta es la única lista.
enum Hosts {
    /// El mismo User-Agent con que se presenta el reproductor: Safari de escritorio.
    static let safariVersion = "Version/18.0 Safari/605.1.15"
    static let userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) \(safariVersion)"

    private static let exact: Set<String> = [
        "music.youtube.com", "www.youtube.com", "youtubei.googleapis.com",
        "musicbrainz.org", "www.wikidata.org", "query.wikidata.org", "bandcamp.com", "api.deezer.com",
        "generativelanguage.googleapis.com",
        // Los proveedores de COMPAT_PROVIDERS (src/shared/aiApi.ts).
        "api.groq.com", "openrouter.ai", "api.mistral.ai", "api.deepseek.com",
        // Arqueología y radios en vivo (src/shared/archiveOrg.ts y radioBrowser.ts).
        "archive.org", "de1.api.radio-browser.info", "de2.api.radio-browser.info", "fi1.api.radio-browser.info",
        "at1.api.radio-browser.info", "all.api.radio-browser.info",
    ]
    private static let suffixes = [".wikipedia.org", ".bandcamp.com"]

    /// Solo https. `paired` es el computador emparejado: su host exacto también vale.
    static func allows(_ url: URL, paired: URL?) -> Bool {
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
              let host = url.host?.lowercased(), !host.isEmpty else { return false }
        if exact.contains(host) || suffixes.contains(where: { host.hasSuffix($0) }) { return true }
        return host == paired?.host?.lowercased()
    }

    /// Esquema, host y puerto.
    static func origin(_ url: URL) -> String {
        let scheme = url.scheme?.lowercased() ?? ""
        return "\(scheme)://\(url.host?.lowercased() ?? ""):\(url.port ?? (scheme == "https" ? 443 : 80))"
    }

    /// Hosts que reciben tu sesión de YouTube.
    static func takesSession(_ host: String) -> Bool {
        host == "music.youtube.com" || host == "www.youtube.com"
    }

    static func isYouTube(_ host: String) -> Bool {
        takesSession(host) || host == "youtubei.googleapis.com"
    }
}
