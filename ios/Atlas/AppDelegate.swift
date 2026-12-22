import UIKit

extension UIColor {
    /// El fondo de la app: #09090a.
    static let paper = UIColor(red: 9 / 255, green: 9 / 255, blue: 10 / 255, alpha: 1)
    /// El acento de la app: #ff6b2c.
    static let accent = UIColor(red: 1, green: 107 / 255, blue: 44 / 255, alpha: 1)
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
