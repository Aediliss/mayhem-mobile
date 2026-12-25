import WebKit
import XCTest
@testable import Mayhem

/// The app as it runs, in the simulator. ios/test/run.sh starts what it talks to: the web app built from this folder's
/// commit, a stand-in for a HackRF with NetRF, and the Raspberry Pi's own server with its simulated dongle.
@MainActor
final class MayhemTests: XCTestCase {
    private var page: WebViewController { UIApplication.shared.connectedScenes.compactMap { ($0.delegate as? SceneDelegate)?.window?.rootViewController as? WebViewController }.first! }
    private var local: Bool { ProcessInfo.processInfo.environment["MAYHEM_SITE"] != nil }

    private func js(_ body: String) async throws -> Any? { try await page.web.callAsyncJavaScript(body, arguments: [:], in: nil, contentWorld: .page) }

    /// Waits for an expression to be true.
    private func until(_ what: String, _ seconds: Double = 30, file: StaticString = #filePath, line: UInt = #line) async throws {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if (try? await js("return !!(\(what))")) as? Bool == true { return }
            try await Task.sleep(for: .milliseconds(250))
        }
        let log = (try? await js("return document.querySelector('#hint')?.textContent + ' | ' + document.querySelector('#status')?.textContent")) as? String
        await picture("failed")
        XCTFail("never came true in \(seconds) s: \(what) (\(log ?? "no page"))", file: file, line: line)
        throw CancellationError()
    }

    private func picture(_ name: String) async {
        guard let i = try? await page.web.takeSnapshot(configuration: nil) else { return }
        let a = XCTAttachment(image: i)
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    /// The launcher, from wherever the test before left the app.
    private func home() async throws {
        try await until("document.querySelectorAll('button.tile.ftile[data-app]').length >= 40 || (document.querySelector('#home')?.click(), false)")
    }

    /// Opens the page afresh with these radios known to it.
    private func start(with radios: String) async throws {
        try await home()
        _ = try await js("localStorage.setItem('mayhem.ios.radios', JSON.stringify(\(radios))); localStorage.removeItem('mm.radio.pref'); localStorage.removeItem('mayhem.netrf.speed.1.pro'); window.old = 1; setTimeout(() => location.reload(), 50); return 1")
        try await until("!window.old")
        try await home()
    }

    func testPageOpens() async throws {
        try await home()
        let r = try await js("""
            const reg = await Promise.race([navigator.serviceWorker?.ready, new Promise(r => setTimeout(r, 20000, null))]);
            return { secure: isSecureContext, worklet: 'audioWorklet' in AudioContext.prototype, offline: !!reg, files: !!navigator.storage?.getDirectory,
              mic: !!navigator.mediaDevices?.getUserMedia, place: !!navigator.geolocation, session: navigator.audioSession?.type ?? 'none', awake: 'wakeLock' in navigator, shell: !!webkit.messageHandlers.mayhem }
            """) as! [String: Any]
        print("page:", r)
        for k in ["secure", "worklet", "offline", "files", "mic", "place", "shell"] { XCTAssertEqual(r[k] as? Bool, true, k) }
        if local {
            XCTAssertEqual(r["session"] as? String, "playback")
            XCTAssertEqual(r["awake"] as? Bool, true)
        }
        await picture("home")
    }

    /// The pipes work from the page as it is published, whatever its version.
    func testPipeReachesThePage() async throws {
        try await home()
        let n = try await js("""
            const m = webkit.messageHandlers.mayhem, { id, port } = await m.postMessage({ op: 'udp', host: '127.0.0.1', port: 9 });
            const wait = m.postMessage({ op: 'read', id });
            await m.postMessage({ op: 'close', id }); const end = await wait;
            let refused = ''; try { await m.postMessage({ op: 'udp', host: '8.8.8.8', port: 53 }); } catch (e) { refused = e.message; }
            return { port, done: end === null, refused };
            """) as! [String: Any]
        XCTAssertGreaterThan(n["port"] as? Int ?? 0, 0)
        XCTAssertEqual(n["done"] as? Bool, true)
        XCTAssertEqual(n["refused"] as? String, "cannot reach that address")
    }

    @discardableResult private func listens(_ name: String) async throws -> String {
        try await until("document.querySelector('#connect').textContent === 'DISCONNECT'")
        _ = try await js("document.querySelector('button.tile.ftile[data-app=audio]').click(); return 1")
        try await until("/MHz/.test(document.querySelector('#status').textContent)")
        try await Task.sleep(for: .seconds(8))
        await picture(name)
        let log = try await js("document.querySelector('#log-toggle').click(); const t = document.querySelector('#log-head').textContent + '\\n' + document.querySelector('#log').textContent; document.querySelector('#log-close').click(); return t") as! String
        print("---- \(name)\n\(log)\n----")
        XCTAssertFalse(log.contains(" error: "))
        let on = try await js("return document.querySelector('#connect').textContent") as? String
        XCTAssertEqual(on, "DISCONNECT")
        _ = try await js("document.querySelector('#connect').click(); return 1")
        try await until("document.querySelector('#connect').textContent === 'CONNECT'")
        _ = try await js("localStorage.removeItem('mayhem.ios.radios'); return 1")
        return log
    }

    func testHackRfOnUsbC() async throws {
        try XCTSkipUnless(local, "needs ios/test/run.sh")
        try await start(with: "[{kind:'netrf',model:'pro'}]")
        let log = try await listens("usb-c")
        // the first connection tries how fast the link is; how fast depends on the Mac
        XCTAssertTrue(log.contains("HackRF link: 10 Msps in packets of 1294"), log)
    }

    func testRaspberryPi() async throws {
        try XCTSkipUnless(local, "needs ios/test/run.sh")
        var asked = 0
        page.pipes.askToTrust = { _, done in asked += 1; done(true) }
        UserDefaults.standard.removeObject(forKey: "trusted.127.0.0.1")
        try await start(with: "[{kind:'pi',host:'127.0.0.1:8443'}]")
        try await listens("pi")
        XCTAssertEqual(asked, 1)
    }

    func testChooser() async throws {
        try XCTSkipUnless(local, "needs ios/test/run.sh")
        try await start(with: "[]")
        _ = try await js("document.querySelector('#connect').click(); return 1")
        try await until("document.querySelector('dialog.iosradio[open]')")
        try await Task.sleep(for: .seconds(1))
        await picture("chooser")
        _ = try await js("document.querySelector('dialog.iosradio [data-r=\"\"]').click(); return 1")
        try await until("!document.querySelector('dialog.iosradio')")
    }

    func testLocalAddresses() {
        for h in ["10.77.0.1", "192.168.1.4", "172.16.0.9", "mayhem.local", "127.0.0.1", "169.254.1.1"] { XCTAssertTrue(Local.isLocal(h), h) }
        for h in ["8.8.8.8", "172.32.0.1", "example.com", "10.evil.com", "local"] { XCTAssertFalse(Local.isLocal(h), h) }
    }
}
