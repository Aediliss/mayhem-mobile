import Foundation
import WebKit

/// What the page may use of the network that a web page cannot: datagrams, and WebSockets to a Raspberry Pi with a
/// certificate of its own. The app only carries bytes. What they mean is the page's business (web/src/iosapp.ts, which
/// also describes the messages), so a change there needs no new version of this app.
final class Pipes: NSObject, WKURLSchemeHandler {
    static let scheme = "mayhem-pipe"
    var askToTrust: ((String, @escaping (Bool) -> Void) -> Void)?

    private var open: [Int: Pipe] = [:]
    private var last = 0

    func handle(_ op: String, _ m: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
        let id = m["id"] as? Int ?? 0
        switch op {
        case "udp":
            guard let host = m["host"] as? String, let port = UInt16(exactly: m["port"] as? Int ?? 0), Local.isLocal(host), let p = UdpPipe(host, port) else {
                reply(nil, "cannot reach that address"); return
            }
            reply(["id": add(p), "port": Int(p.port)], nil)
        case "ws":
            guard let s = m["url"] as? String, let u = URL(string: s), u.scheme == "wss", u.host != nil else { reply(nil, "not an address"); return }
            reply(["id": add(WsPipe(u) { [weak self] h, done in self?.askToTrust?(h, done) ?? done(false) })], nil)
        case "reach":
            guard let host = m["host"] as? String, let port = UInt16(exactly: m["port"] as? Int ?? 0) else { reply(false, nil); return }
            Local.reach(host, port, Double(m["ms"] as? Int ?? 1000) / 1000) { reply($0, nil) }
        case "send":
            if let t = m["text"] as? String { open[id]?.send(t) } else if let b = m["b64"] as? String, let d = Data(base64Encoded: b) { open[id]?.send(d) }
            reply(true, nil)
        case "ack":
            open[id]?.read(m["bytes"] as? Int ?? 0)
            reply(true, nil)
        case "close":
            open.removeValue(forKey: id)?.close()
            reply(true, nil)
        default:
            reply(nil, "this app does not know \(op)")
        }
    }

    private func add(_ p: Pipe) -> Int { last += 1; open[last] = p; return last }
    func closeAll() { open.values.forEach { $0.close() }; open = [:] }

    // The page reads a pipe as the body of a request that goes on for as long as the pipe does.
    func webView(_ w: WKWebView, start t: WKURLSchemeTask) {
        guard let u = t.request.url, let id = Int(u.lastPathComponent), let p = open[id],
              let r = HTTPURLResponse(url: u, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
                "Access-Control-Allow-Origin": "\(Site.url.scheme!)://\(Site.url.host!)" + (Site.url.port.map { ":\($0)" } ?? ""),
                "Content-Type": "application/octet-stream", "Cache-Control": "no-store"]) else {
            t.didFailWithError(URLError(.badURL)); return
        }
        t.didReceive(r)
        p.start(t)
    }

    func webView(_ w: WKWebView, stop t: WKURLSchemeTask) {
        for (id, p) in open where p.reader === t { p.reader = nil; p.close(); open[id] = nil }
    }
}

/// One way in and out. Its records are gathered here until the page reads them. Main thread, but for `put`.
class Pipe {
    enum Kind: UInt8 { case data = 0, text, open, close }
    /// Bytes on their way to the page before anything is held back.
    static let ahead = 12 << 20

    var reader: WKURLSchemeTask?
    private let lock = NSLock()
    private var waiting = Data()
    private var unread = 0
    private var due = false
    private var over = false

    static func frame(_ k: Kind, _ body: Data, into d: inout Data) {
        withUnsafeBytes(of: UInt32(body.count).bigEndian) { d.append(contentsOf: $0) }
        d.append(k.rawValue)
        d.append(body)
    }

    /// Whether the page has fallen behind.
    var full: Bool { lock.lock(); defer { lock.unlock() }; return unread > Pipe.ahead }

    /// Records, already framed. Any thread.
    func put(_ framed: Data) {
        lock.lock()
        waiting.append(framed)
        unread += framed.count
        let go = !due
        due = true
        lock.unlock()
        if go { DispatchQueue.main.async { self.pour() } }
    }

    private func pour() {
        guard let r = reader else { lock.lock(); due = false; lock.unlock(); return }
        lock.lock()
        let d = waiting
        waiting = Data()
        due = false
        lock.unlock()
        if !d.isEmpty { r.didReceive(d) }
        if over { reader = nil; r.didFinish() }
    }

    func start(_ t: WKURLSchemeTask) { reader = t; pour() }
    func read(_ n: Int) { lock.lock(); unread = max(0, unread - n); lock.unlock() }
    /// The end, after what is still waiting.
    func finish() { over = true; if reader != nil { pour() } }
    func send(_ t: String) {}
    func send(_ d: Data) {}
    func close() { finish() }
}

/// Datagrams to and from one address.
final class UdpPipe: Pipe {
    private let fd: Int32
    let port: UInt16
    private let running = Flag()

    init?(_ host: String, _ to: UInt16) {
        var a = sockaddr_in()
        a.sin_family = sa_family_t(AF_INET)
        a.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        a.sin_port = to.bigEndian
        guard inet_pton(AF_INET, host, &a.sin_addr) == 1 else { return nil }
        let s = socket(AF_INET, SOCK_DGRAM, 0)
        guard s >= 0 else { return nil }
        var room: Int32 = 4 << 20
        while setsockopt(s, SOL_SOCKET, SO_RCVBUF, &room, 4) != 0 && room > 1 << 16 { room /= 2 }
        var wait = timeval(tv_sec: 0, tv_usec: 5_000)
        setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        var mine = sockaddr_in()
        let ok = withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(s, $0, len) } } == 0
            && withUnsafeMutablePointer(to: &mine) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(s, $0, &len) } } == 0
        guard ok else { Darwin.close(s); return nil }
        fd = s
        port = UInt16(bigEndian: mine.sin_port)
        super.init()
        let t = Thread { [self] in listen() }      // holds this until close()
        t.qualityOfService = .userInteractive
        t.name = "udp"
        t.start()
    }

    private func listen() {
        var one = [UInt8](repeating: 0, count: 2048)
        var batch = Data()
        var since = DispatchTime.now()
        while running.on {
            let n = recv(fd, &one, one.count, 0)
            if n > 0 {
                if batch.isEmpty { since = .now() }
                Pipe.frame(.data, Data(bytes: one, count: n), into: &batch)
            } else if errno != EAGAIN && errno != EINTR {
                usleep(20_000)                      // nobody there (yet): the page asks again and gives up by itself
            }
            // handed over a hundred times a second at most, or the page would do little else
            if !batch.isEmpty && (batch.count >= 1 << 18 || DispatchTime.now().uptimeNanoseconds - since.uptimeNanoseconds > 10_000_000) {
                if !full { put(batch) }             // left out when the page is behind: the sequence numbers tell it
                batch = Data()
            }
        }
        Darwin.close(fd)
    }

    override func send(_ d: Data) { _ = d.withUnsafeBytes { Darwin.send(fd, $0.baseAddress, d.count, 0) } }
    override func close() { if running.on { running.off(); finish() } }
}

/// Something that is on until it is turned off, from any thread.
final class Flag {
    private let lock = NSLock()
    private var v = true
    var on: Bool { lock.lock(); defer { lock.unlock() }; return v }
    func off() { lock.lock(); v = false; lock.unlock() }
}

/// A WebSocket.
final class WsPipe: Pipe {
    private var task: URLSessionWebSocketTask!
    private var session: URLSession!
    private var said = false
    private var held = false

    init(_ url: URL, _ ask: @escaping (String, @escaping (Bool) -> Void) -> Void) {
        super.init()
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 15
        let d = Delegate(ask)
        session = URLSession(configuration: c, delegate: d, delegateQueue: .main)     // main: in step with the rest
        var r = URLRequest(url: url)
        // a Pi answers only the page it serves itself, and to the Pi this app is that page
        r.setValue("https://\(url.host!)" + (url.port.map { ":\($0)" } ?? ""), forHTTPHeaderField: "Origin")
        task = session.webSocketTask(with: r)
        task.maximumMessageSize = 8 << 20
        d.opened = { [weak self] in self?.say(.open, Data()) }
        d.closed = { [weak self] code, why in self?.end(code, why) }
        task.resume()
        next()
    }

    private func say(_ k: Kind, _ b: Data) { var d = Data(); Pipe.frame(k, b, into: &d); put(d) }

    private func next() {
        if full { held = true; return }             // not read from the Pi either, which then leaves samples out and says so
        task.receive { [weak self] r in
            DispatchQueue.main.async {
                guard let self, !self.said, case .success(let m) = r else { return }      // the delegate says why it ended
                switch m {
                case .data(let d): self.say(.data, d)
                case .string(let s): self.say(.text, Data(s.utf8))
                @unknown default: break
                }
                self.next()
            }
        }
    }

    override func read(_ n: Int) { super.read(n); if held && !full { held = false; next() } }
    override func send(_ t: String) { task.send(.string(t)) { _ in } }
    override func send(_ d: Data) { task.send(.data(d)) { _ in } }

    private func end(_ code: Int, _ why: String) {
        if said { return }
        said = true
        say(.close, (try? JSONSerialization.data(withJSONObject: ["code": code, "reason": why])) ?? Data("{}".utf8))
        finish()
        session.finishTasksAndInvalidate()
    }
    override func close() { task.cancel(with: .normalClosure, reason: nil); end(1000, "") }

    private final class Delegate: NSObject, URLSessionWebSocketDelegate {
        var opened: (() -> Void)?, closed: ((Int, String) -> Void)?
        private let ask: (String, @escaping (Bool) -> Void) -> Void
        init(_ ask: @escaping (String, @escaping (Bool) -> Void) -> Void) { self.ask = ask }

        func urlSession(_ s: URLSession, webSocketTask t: URLSessionWebSocketTask, didOpenWithProtocol p: String?) { opened?() }
        func urlSession(_ s: URLSession, webSocketTask t: URLSessionWebSocketTask, didCloseWith c: URLSessionWebSocketTask.CloseCode, reason: Data?) {
            closed?(c.rawValue, reason.flatMap { String(data: $0, encoding: .utf8) } ?? "")
        }
        func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError e: Error?) { closed?(0, e?.localizedDescription ?? "") }

        // A Pi signs its own certificate. On a local address the person is asked once, and it is known from then on.
        func urlSession(_ s: URLSession, task: URLSessionTask, didReceive c: URLAuthenticationChallenge, completionHandler done: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
            let space = c.protectionSpace, host = space.host
            guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust, let t = space.serverTrust else { done(.performDefaultHandling, nil); return }
            if SecTrustEvaluateWithError(t, nil) || !Local.isLocal(host) { done(.performDefaultHandling, nil); return }
            // It shows the authority it signed itself with, too. That one stays when its address, and so its certificate, changes.
            guard let own = (SecTrustCopyCertificateChain(t) as? [SecCertificate])?.last else { done(.cancelAuthenticationChallenge, nil); return }
            SecTrustSetAnchorCertificates(t, [own] as CFArray)
            guard SecTrustEvaluateWithError(t, nil) else { done(.cancelAuthenticationChallenge, nil); return }     // expired, or for another address
            let place = "trusted.\(host)", store = UserDefaults.standard, der = SecCertificateCopyData(own) as Data
            if store.data(forKey: place) == der { done(.useCredential, URLCredential(trust: t)); return }
            ask(host) { yes in
                if yes { store.set(der, forKey: place) }
                done(yes ? .useCredential : .cancelAuthenticationChallenge, yes ? URLCredential(trust: t) : nil)
            }
        }
    }
}
