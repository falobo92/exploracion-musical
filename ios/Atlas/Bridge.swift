import AVFoundation
import UIKit
import WebKit

/// El contrato de `src/shared/native.ts`, operación por operación.
extension RootController {
    func receive(_ message: WKScriptMessage, reply: @escaping Reply) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == "atlas", origin.host == "localhost",
              let call = message.body as? [String: Any], let op = call["op"] as? String else {
            reply(nil, "Petición no permitida.")
            return
        }
        // Las claves de la interfaz van aparte: así no puede leer el token del enlace.
        let secret = (call["key"] as? String).map { "secret.\($0)" }

        switch op {
        case "fetch":
            fetcher.fetch(call, reply: reply)
        case "abort":
            if let id = call["id"] as? String { fetcher.abort(id) }
            reply(nil, nil)

        case "secret.get":
            reply(orNull(secret.flatMap { Vault.get($0) }), nil)
        case "secret.set":
            if let key = secret, let value = call["value"] as? String, Vault.set(key, value) {
                reply(nil, nil)
            } else {
                reply(nil, "No pude guardar la clave en el llavero.")
            }
        case "secret.remove":
            if let key = secret { Vault.remove(key) }
            reply(nil, nil)

        case "link.pair":
            let address = call["url"] as? String ?? ""
            let code = call["code"] as? String ?? ""
            let name = call["name"] as? String ?? ""
            Task {
                let result = await Pairing.pair(address: address, code: code, name: name)
                reply(result, nil)
            }
        case "link.info":
            reply(orNull(Pairing.url?.absoluteString), nil)
        case "link.forget":
            Task {
                await Pairing.forget()
                reply(nil, nil)
            }

        case "scan":
            scan(reply)

        case "youtube.session":
            Task { reply(await YouTube.hasSession(), nil) }
        case "youtube.login":
            signIn(reply)
        case "youtube.logout":
            Task {
                await YouTube.signOut()
                player.loadHome()
                emit(["type": "session", "connected": false])
                reply(nil, nil)
            }

        case "player":
            guard let method = call["method"] as? String else {
                reply(nil, "Orden desconocida.")
                return
            }
            if method == "load" || method == "play" { activateAudio() }
            let args = call["args"] as? [Any] ?? []
            if method == "sync" || method == "rate" {
                player.call(method, args, reply: reply)
            } else {
                // Las demás no devuelven nada: basta con haberlas puesto en la fila.
                player.call(method, args)
                reply(nil, nil)
            }
        case "player.rect":
            if let rect = call["rect"] as? [String: Any], let x = rect["x"] as? Double, let y = rect["y"] as? Double,
               let width = rect["width"] as? Double, let height = rect["height"] as? Double {
                placeVideo(CGRect(x: x, y: y, width: width, height: height))
            } else {
                placeVideo(nil)
            }
            reply(nil, nil)

        case "open":
            if let text = call["url"] as? String, let url = URL(string: text) { open(url) }
            reply(nil, nil)
        case "share":
            // Solo el nombre: nada de carpetas.
            let name = (call["name"] as? String ?? "").components(separatedBy: "/").last ?? ""
            let file = FileManager.default.temporaryDirectory.appendingPathComponent(name.isEmpty ? "atlas-sonico.txt" : name)
            guard let text = call["text"] as? String, (try? text.write(to: file, atomically: true, encoding: .utf8)) != nil else {
                reply(nil, "No pude preparar el archivo.")
                return
            }
            show(UIActivityViewController(activityItems: [file], applicationActivities: nil))
            reply(nil, nil)
        case "copy":
            UIPasteboard.general.string = call["text"] as? String ?? ""
            reply(nil, nil)
        case "theme":
            switch call["theme"] as? String {
            case "light": view.window?.overrideUserInterfaceStyle = .light
            case "dark": view.window?.overrideUserInterfaceStyle = .dark
            default: view.window?.overrideUserInterfaceStyle = .unspecified
            }
            reply(nil, nil)
        case "version":
            reply(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "", nil)

        default:
            reply(nil, "Operación desconocida.")
        }
    }

    /// «null» para JavaScript cuando no hay valor.
    private func orNull(_ value: String?) -> Any {
        if let value = value { return value }
        return NSNull()
    }

    private func signIn(_ reply: @escaping Reply) {
        guard login == nil, !scanning else {
            reply(false, nil)
            return
        }
        let flow = Login { [weak self] connected in
            guard let self = self else { return }
            self.login?.modal?.dismiss(animated: true)
            self.login = nil
            if connected {
                self.player.loadHome()
                self.emit(["type": "session", "connected": true])
            }
            reply(connected, nil)
        }
        login = flow
        if let modal = flow.modal { show(modal) }
    }

    private func scan(_ reply: @escaping Reply) {
        guard !scanning, login == nil else {
            reply(NSNull(), nil)
            return
        }
        scanning = true
        Task {
            if await AVCaptureDevice.requestAccess(for: .video) {
                presentScanner(reply)
            } else {
                scanning = false
                reply(NSNull(), nil)
                explainCamera()
            }
        }
    }

    private func presentScanner(_ reply: @escaping Reply) {
        show(ScanController { [weak self] text in
            self?.scanning = false
            if let text = text { reply(text, nil) } else { reply(NSNull(), nil) }
        })
    }

    private func explainCamera() {
        let alert = UIAlertController(title: "Sin acceso a la cámara",
                                      message: "Para leer el código QR, permite la cámara a Atlas Sónico en Ajustes.",
                                      preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Ahora no", style: .cancel))
        alert.addAction(UIAlertAction(title: "Abrir Ajustes", style: .default) { _ in
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        })
        show(alert)
    }
}
