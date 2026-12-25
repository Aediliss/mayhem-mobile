import Foundation
import Network

enum Local {
    /// Where an address leads: there, but for the tests, whose HackRF is a program on the Mac.
    static func place(_ host: String) -> String {
        #if DEBUG
        if host == "10.77.0.1", let h = ProcessInfo.processInfo.environment["MAYHEM_NETRF"] { return h }
        #endif
        return host
    }

    /// Whether a host is on the network at hand (or on this device) and not out on the internet.
    static func isLocal(_ host: String) -> Bool {
        let h = host.lowercased()
        if h == "localhost" || h.hasSuffix(".local") { return true }
        var a = in_addr()
        guard inet_pton(AF_INET, h, &a) == 1 else { return false }
        let n = UInt32(bigEndian: a.s_addr), b = (n >> 24, (n >> 16) & 255)
        return b.0 == 10 || b.0 == 127 || (b.0 == 172 && 16...31 ~= b.1) || (b.0 == 192 && b.1 == 168) || (b.0 == 169 && b.1 == 254)
    }

    /// Whether anything takes connections there. Answers once, on the main thread.
    static func reach(_ host: String, _ port: UInt16, _ within: Double, _ done: @escaping (Bool) -> Void) {
        guard port > 0 else { done(false); return }
        let c = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: port)!, using: .tcp)
        var told = false
        let tell = { (yes: Bool) in if !told { told = true; c.cancel(); done(yes) } }
        c.stateUpdateHandler = { if case .ready = $0 { tell(true) } else if case .failed = $0 { tell(false) } }
        c.start(queue: .main)
        DispatchQueue.main.asyncAfter(deadline: .now() + within) { tell(false) }
    }
}
