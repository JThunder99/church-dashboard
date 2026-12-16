// Display mode: shows the dashboard full screen on this Mac, for a TV in a green room or lobby.
//
// The page runs in a borderless window that fills the screen. The Dock and menu bar hide until
// the mouse touches the screen edge, the cursor hides when idle, and the display is kept awake.
// If the dashboard isn't reachable yet (the Mac booted before the server or network), a waiting
// page shows and the dashboard loads as soon as it answers. Press Esc to leave full screen.

import AppKit
import IOKit.pwr_mgt
import WebKit

/// A borderless window that can take keyboard focus (for Esc) and fills a screen.
final class DisplayWindow: NSWindow {
    var onEscape: (() -> Void)?
    var onReload: (() -> Void)?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 { onEscape?(); return } // Esc
        if event.modifierFlags.contains(.command), event.charactersIgnoringModifiers == "r" { onReload?(); return }
        super.keyDown(with: event)
    }
}

final class DisplayController: NSObject, WKNavigationDelegate {
    var url: URL { didSet { if oldValue != url { load() } } }
    var zoom: CGFloat { didSet { webView?.pageZoom = zoom } }
    var log: ((String) -> Void)?
    /// Called when the person leaves full screen with Esc.
    var onExit: (() -> Void)?

    private(set) var isShowing = false
    private var window: DisplayWindow?
    private var webView: WKWebView?
    private var retryTimer: Timer?
    private var frontTimer: Timer?
    private var waiting = false
    private var loaded = false
    private var displayAssertion: IOPMAssertionID = 0
    private var screenObserver: NSObjectProtocol?
    private var keyMonitor: Any?

    init(url: URL, zoom: CGFloat) {
        self.url = url
        self.zoom = zoom
    }

    func show() {
        guard !isShowing else { return }
        isShowing = true

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.allowsMagnification = false
        web.pageZoom = zoom
        web.setValue(false, forKey: "drawsBackground") // dark until the page paints, not white
        webView = web

        let screen = targetScreen()
        let w = DisplayWindow(contentRect: screen.frame, styleMask: [.borderless], backing: .buffered, defer: false, screen: screen)
        w.backgroundColor = NSColor(red: 0.06, green: 0.07, blue: 0.08, alpha: 1)
        w.isReleasedWhenClosed = false
        w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        w.contentView = web
        w.onEscape = { [weak self] in self?.hide(); self?.onExit?() }
        w.onReload = { [weak self] in self?.load() }
        window = w

        bringToFront()
        NSApp.presentationOptions = [.autoHideDock, .autoHideMenuBar] // applies while this app is in front
        load()

        // Esc leaves full screen, ⌘R reloads, even while the page has keyboard focus.
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, self.isShowing, event.window === self.window else { return event }
            if event.keyCode == 53 { self.hide(); self.onExit?(); return nil }
            if event.modifierFlags.contains(.command), event.charactersIgnoringModifiers == "r" { self.load(); return nil }
            return event
        }

        // Keep the TV on while the dashboard shows.
        let reason = "\(appName) is showing the dashboard" as CFString
        IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString,
                                    IOPMAssertionLevel(kIOPMAssertionLevelOn), reason, &displayAssertion)

        // If something else covers the dashboard and nobody is using the Mac, come back to the front.
        frontTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in self?.reassert() }
        screenObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.fitToScreen() }
        log?("Display mode: showing \(url.absoluteString)")
    }

    func hide() {
        guard isShowing else { return }
        isShowing = false
        retryTimer?.invalidate()
        frontTimer?.invalidate()
        if let o = screenObserver { NotificationCenter.default.removeObserver(o) }
        screenObserver = nil
        if let m = keyMonitor { NSEvent.removeMonitor(m) }
        keyMonitor = nil
        window?.orderOut(nil)
        window = nil
        webView = nil
        NSApp.presentationOptions = []
        if displayAssertion != 0 { IOPMAssertionRelease(displayAssertion); displayAssertion = 0 }
        NSCursor.setHiddenUntilMouseMoves(false)
    }

    func load() {
        guard let webView else { return }
        retryTimer?.invalidate()
        var req = URLRequest(url: url)
        req.timeoutInterval = 10
        webView.load(req)
    }

    // MARK: window

    /// The screen with the menu bar; on a Mac mini that's the TV.
    private func targetScreen() -> NSScreen {
        NSScreen.screens.first ?? NSScreen.main!
    }

    private func fitToScreen() {
        guard let window else { return }
        let screen = targetScreen()
        window.setFrame(screen.frame, display: true)
    }

    private func bringToFront() {
        NSApp.activate(ignoringOtherApps: true)
        fitToScreen()
        window?.makeKeyAndOrderFront(nil)
        if isShowing { NSApp.presentationOptions = [.autoHideDock, .autoHideMenuBar] }
    }

    private func reassert() {
        guard isShowing else { return }
        let idle = min(CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .mouseMoved),
                       CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .keyDown),
                       CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .leftMouseDown))
        if idle > 120 {
            if !NSApp.isActive || !(window?.isKeyWindow ?? false) { bringToFront() }
            NSCursor.setHiddenUntilMouseMoves(true)
        }
    }

    // MARK: loading

    private func showWaiting(_ error: Error) {
        waiting = true
        loaded = false
        log?("Display mode: dashboard not reachable yet (\(error.localizedDescription)); retrying")
        let address = url.absoluteString.replacingOccurrences(of: "<", with: "&lt;")
        let html = """
        <!doctype html><meta charset="utf-8">
        <style>
          html,body{height:100%;margin:0;background:#0f1115;color:#e8eaf0;font:20px -apple-system,system-ui,sans-serif}
          body{display:grid;place-items:center;text-align:center}
          h1{font-weight:600;font-size:1.6em;margin:0 0 .4em} p{color:#8a90a0;margin:.3em}
          .dot{display:inline-block;width:.6em;height:.6em;border-radius:50%;background:#e0a030;margin-right:.5em;animation:p 1.4s infinite}
          @keyframes p{50%{opacity:.25}}
        </style>
        <div><h1><span class="dot"></span>Waiting for the dashboard</h1>
        <p>\(address)</p><p>It will appear here as soon as it's reachable.</p></div>
        """
        webView?.loadHTMLString(html, baseURL: nil)
        retryTimer?.invalidate()
        retryTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: false) { [weak self] _ in self?.load() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showWaiting(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showWaiting(error)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // The waiting page has no host; the dashboard does.
        guard webView.url?.host != nil, !loaded else { return }
        loaded = true
        waiting = false
        log?("Display mode: dashboard loaded")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        log?("Display mode: page stopped; reloading")
        load()
    }

    /// Links that leave the dashboard open in the normal browser instead of taking over the TV.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.navigationType == .linkActivated, let target = action.request.url, target.host != url.host {
            NSWorkspace.shared.open(target)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
}

/// Settings macOS needs for an unattended display Mac that the app can make itself, with the
/// person's admin password: never sleep, and start up again after a power cut.
enum UnattendedSetup {
    static func run(log: @escaping (String) -> Void) -> String? {
        // No admin rights needed: screen saver off for this user.
        let ss = Process()
        ss.executableURL = URL(fileURLWithPath: "/usr/bin/defaults")
        ss.arguments = ["-currentHost", "write", "com.apple.screensaver", "idleTime", "-int", "0"]
        try? ss.run()
        ss.waitUntilExit()

        let command = "/usr/bin/pmset -a sleep 0 displaysleep 0 disksleep 0 autorestart 1 womp 1"
        let script = "do shell script \"\(command)\" with administrator privileges"
        var error: NSDictionary?
        NSAppleScript(source: script)?.executeAndReturnError(&error)
        if let error {
            let message = error[NSAppleScript.errorMessage] as? String ?? "Unknown error"
            log("Unattended setup: \(message)")
            return message
        }
        log("Unattended setup: sleep off, restart after power failure on")
        return nil
    }
}
