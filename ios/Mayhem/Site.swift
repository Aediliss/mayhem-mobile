import Foundation

/// The web app this app shows. It is the published one, so every change to it is here the next time the app opens.
enum Site {
    static let published = URL(string: "https://aediliss.github.io/mayhem-mobile/")!

    static let url: URL = {
        #if DEBUG
        // the tests open the build they came with
        if let s = ProcessInfo.processInfo.environment["MAYHEM_SITE"], let u = URL(string: s) { return u }
        #endif
        return published
    }()

    static func holds(_ u: URL) -> Bool {
        u.scheme == url.scheme && u.host == url.host && u.port == url.port && u.path.hasPrefix(url.path)
    }
}
