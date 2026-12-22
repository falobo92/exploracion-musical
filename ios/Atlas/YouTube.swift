import CryptoKit
import WebKit

/// Tu sesión de YouTube: las cookies del almacén web, que comparten el reproductor y el inicio de sesión.
@MainActor
enum YouTube {
    private static var store: WKHTTPCookieStore { WKWebsiteDataStore.default().httpCookieStore }

    private static func matches(_ cookie: HTTPCookie, host: String) -> Bool {
        let domain = cookie.domain.lowercased()
        return domain.hasPrefix(".") ? host == String(domain.dropFirst()) || host.hasSuffix(domain) : host == domain
    }

    private static func cookies(for host: String) async -> [HTTPCookie] {
        let now = Date()
        return await store.allCookies().filter { cookie in
            matches(cookie, host: host) && (cookie.expiresDate.map { $0 > now } ?? true)
        }
    }

    private static func sapisid(_ cookies: [HTTPCookie]) -> String? {
        let found = cookies.first { $0.name == "SAPISID" } ?? cookies.first { $0.name == "__Secure-3PAPISID" }
        return found.flatMap { $0.value.isEmpty ? nil : $0.value }
    }

    static func hasSession() async -> Bool {
        sapisid(await cookies(for: "music.youtube.com")) != nil
    }

    /// Las cookies y la firma que pondría la propia web. Sin sesión, la petición queda como está.
    static func authorize(_ request: inout URLRequest, host: String) async {
        let jar = await cookies(for: host)
        guard let secret = sapisid(jar) else { return }
        let origin = "https://\(host)"
        let time = Int(Date().timeIntervalSince1970)
        let hash = Insecure.SHA1.hash(data: Data("\(time) \(secret) \(origin)".utf8)).map { String(format: "%02x", $0) }.joined()
        request.setValue(jar.map { "\($0.name)=\($0.value)" }.joined(separator: "; "), forHTTPHeaderField: "Cookie")
        request.setValue("SAPISIDHASH \(time)_\(hash)", forHTTPHeaderField: "Authorization")
        request.setValue(origin, forHTTPHeaderField: "X-Origin")
        request.setValue(origin, forHTTPHeaderField: "Origin")
    }

    /// Borra cookies y datos de YouTube y Google, sin tocar lo de la interfaz.
    static func signOut() async {
        let data = WKWebsiteDataStore.default()
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        let domains = ["youtube.com", "google.com"]
        let records: [WKWebsiteDataRecord] = await withCheckedContinuation { continuation in
            data.fetchDataRecords(ofTypes: types) { continuation.resume(returning: $0) }
        }
        await data.removeData(ofTypes: types, for: records.filter { record in domains.contains { record.displayName.hasSuffix($0) } })
        for cookie in await store.allCookies() where domains.contains(where: { cookie.domain.hasSuffix($0) }) {
            await store.deleteCookie(cookie)
        }
    }
}
