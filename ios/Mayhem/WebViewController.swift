import UIKit
import WebKit

/// The whole app: one web view showing `Site.url`, and what a web view needs from the app around it.
final class WebViewController: UIViewController {
    private(set) var web: WKWebView!
    let pipes = Pipes()
    private let offline = UIStackView()
    private let ink = UIColor(red: 0x0a / 255, green: 0x0d / 255, blue: 0x13 / 255, alpha: 1)
    private var saving: [WKDownload: URL] = [:]

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = ink
        let c = WKWebViewConfiguration()
        c.limitsNavigationsToAppBoundDomains = true      // what lets the page keep its offline copy (WKAppBoundDomains)
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        c.applicationNameForUserAgent = "MayhemApp/1"
        c.setURLSchemeHandler(pipes, forURLScheme: Pipes.scheme)
        c.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "mayhem")
        web = WKWebView(frame: view.bounds, configuration: c)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false
        web.backgroundColor = ink
        web.scrollView.backgroundColor = ink
        web.scrollView.contentInsetAdjustmentBehavior = .never   // the page keeps clear of the edges itself
        web.scrollView.bounces = false
        web.navigationDelegate = self
        web.uiDelegate = self
        #if DEBUG
        web.isInspectable = true
        #endif
        view.addSubview(web)
        buildOffline()
        pipes.askToTrust = { [weak self] host, done in self?.askToTrust(host, done) ?? done(false) }
        load()
    }

    private func load() {
        offline.isHidden = true
        web.load(URLRequest(url: Site.url))
    }

    // Only seen when the app has never been opened with internet: after that the page's own offline copy answers.
    private func buildOffline() {
        let t = UILabel()
        t.text = "Mayhem Mobile needs the internet the first time it opens. After that it works without."
        t.textColor = .white
        t.numberOfLines = 0
        t.textAlignment = .center
        t.font = .preferredFont(forTextStyle: .body)
        t.adjustsFontForContentSizeCategory = true
        let b = UIButton(configuration: .filled(), primaryAction: UIAction(title: "Try again") { [weak self] _ in self?.load() })
        offline.axis = .vertical
        offline.spacing = 20
        offline.alignment = .center
        offline.addArrangedSubview(t)
        offline.addArrangedSubview(b)
        offline.isHidden = true
        offline.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(offline)
        NSLayoutConstraint.activate([
            offline.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            offline.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor, constant: 16),
            offline.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor, constant: -16),
        ])
    }

    private func show(_ a: UIAlertController, otherwise: () -> Void) {
        a.popoverPresentationController?.sourceView = view
        a.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 40, width: 1, height: 1)
        if presentedViewController == nil { present(a, animated: true) } else { otherwise() }
    }

    private func askToTrust(_ host: String, _ done: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: "Is this your Raspberry Pi?",
                                  message: "\(host) shows a certificate this app has not seen before. That is normal the first time, and after the Pi is set up again.", preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(false) })
        a.addAction(UIAlertAction(title: "Use it", style: .default) { _ in done(true) })
        show(a) { done(false) }
    }
}

// MARK: - what the page asks of the app (web/src/iosapp.ts)

extension WebViewController: WKScriptMessageHandlerWithReply {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard m.frameInfo.isMainFrame, let from = m.frameInfo.request.url, Site.holds(from), let b = m.body as? [String: Any], let op = b["op"] as? String else {
            reply(nil, "not for this page"); return
        }
        if op == "awake" {
            UIApplication.shared.isIdleTimerDisabled = b["on"] as? Bool ?? false
            reply(true, nil)
        } else {
            pipes.handle(op, b, reply)
        }
    }
}

// MARK: - pages

extension WebViewController: WKNavigationDelegate {
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if a.shouldPerformDownload { decisionHandler(.download); return }
        guard let u = a.request.url, a.targetFrame?.isMainFrame ?? false, !Site.holds(u), let s = u.scheme, ["http", "https", "mailto", "tel"].contains(s) else {
            decisionHandler(.allow); return
        }
        UIApplication.shared.open(u)      // any other site belongs in the browser
        decisionHandler(.cancel)
    }

    func webView(_ w: WKWebView, didStartProvisionalNavigation n: WKNavigation!) {
        pipes.closeAll()                  // the page that opened them is going
        UIApplication.shared.isIdleTimerDisabled = false
    }

    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        let e = e as NSError
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return }
        if e.domain == "WebKitErrorDomain" && e.code == 102 { return }      // turned into a download, or sent to the browser
        offline.isHidden = false
    }

    // iOS takes a page's memory back when it runs short
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { pipes.closeAll(); load() }

    func webView(_ w: WKWebView, navigationAction: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
}

// MARK: - what a browser does for a page

extension WebViewController: WKUIDelegate {
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url, ["http", "https"].contains(u.scheme ?? "") { UIApplication.shared.open(u) }
        return nil
    }

    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: m, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in done() })
        show(a) { done() }
    }

    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: m, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in done(true) })
        show(a) { done(false) }
    }

    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt p: String, defaultText: String?, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: p, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { [weak a] _ in done(a?.textFields?.first?.text ?? "") })
        show(a) { done(nil) }
    }

    // iOS has asked the person already: without these the web view asks a second time, for the site
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(type == .microphone && o.host == Site.url.host ? .grant : .deny)
    }
    func webView(_ w: WKWebView, requestDeviceOrientationAndMotionPermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(o.host == Site.url.host ? .grant : .deny)
    }
}

// MARK: - files the page saves

extension WebViewController: WKDownloadDelegate {
    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String, completionHandler done: @escaping (URL?) -> Void) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let file = dir.appendingPathComponent((name as NSString).lastPathComponent)
        saving[d] = file
        done(file)
    }

    func downloadDidFinish(_ d: WKDownload) {
        guard let file = saving.removeValue(forKey: d) else { return }
        let s = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        s.popoverPresentationController?.sourceView = view
        s.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 40, width: 1, height: 1)
        s.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        (presentedViewController ?? self).present(s, animated: true)
    }

    func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) {
        saving[d] = nil
        let a = UIAlertController(title: "The file could not be saved", message: e.localizedDescription, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default))
        show(a) {}
    }
}
