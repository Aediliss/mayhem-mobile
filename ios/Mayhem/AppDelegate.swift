// Mayhem Mobile for iPhone and iPad. GPL-3.0-or-later, as the rest of Mayhem Mobile.
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {}

/// The app's one window (named in Info.plist).
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let s = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: s)
        w.rootViewController = WebViewController()
        w.makeKeyAndVisible()
        window = w
    }
}
