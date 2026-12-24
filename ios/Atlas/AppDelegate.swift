import UIKit

extension UIColor {
    /// El fondo de la app: #0a0d10 en oscuro, #f3f5f3 en claro (tokens.css: --paper).
    static let paper = UIColor { trait in
        trait.userInterfaceStyle == .light
            ? UIColor(red: 243 / 255, green: 245 / 255, blue: 243 / 255, alpha: 1)
            : UIColor(red: 10 / 255, green: 13 / 255, blue: 16 / 255, alpha: 1)
    }
    /// El acento de reposo: #ffc46b en oscuro, #865000 en claro (tokens.css: --accent).
    static let accent = UIColor { trait in
        trait.userInterfaceStyle == .light
            ? UIColor(red: 134 / 255, green: 80 / 255, blue: 0, alpha: 1)
            : UIColor(red: 1, green: 196 / 255, blue: 107 / 255, alpha: 1)
    }
    /// Texto y controles monocromos: #f0f1ed en oscuro, #11171a en claro (tokens.css: --ink).
    static let ink = UIColor { trait in
        trait.userInterfaceStyle == .light
            ? UIColor(red: 17 / 255, green: 23 / 255, blue: 26 / 255, alpha: 1)
            : UIColor(red: 240 / 255, green: 241 / 255, blue: 237 / 255, alpha: 1)
    }
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        true
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.overrideUserInterfaceStyle = .dark
        window.tintColor = .accent
        window.backgroundColor = .paper
        window.rootViewController = RootController()
        window.makeKeyAndVisible()
        self.window = window
    }
}
