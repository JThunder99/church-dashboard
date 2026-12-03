// Church Dashboard menu-bar app.
//
// Runs the dashboard server (bundled in Contents/Resources/server) in the background, restarts it
// if it stops, and offers Open Dashboard / Restart / Start at Login / Keep Mac Awake from the menu
// bar. Settings live in ~/Library/Application Support/Church Dashboard; logs in
// ~/Library/Logs/Church Dashboard.

import AppKit
import IOKit.pwr_mgt
import ServiceManagement

let appName = "Church Dashboard"

// MARK: - Server process

final class ServerController {
    let port: Int
    let supportDir: URL
    let logURL: URL
    private var process: Process?
    private var stopping = false
    private var restartDelay: TimeInterval = 1
    var onChange: (() -> Void)?

    var isRunning: Bool { process?.isRunning ?? false }

    init(port: Int) {
        self.port = port
        let fm = FileManager.default
        supportDir = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(appName, isDirectory: true)
        let logsDir = fm.urls(for: .libraryDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Logs/\(appName)", isDirectory: true)
        try? fm.createDirectory(at: supportDir, withIntermediateDirectories: true)
        try? fm.createDirectory(at: logsDir, withIntermediateDirectories: true)
        logURL = logsDir.appendingPathComponent("server.log")
    }

    private var serverBinary: URL {
        #if arch(arm64)
        let name = "church-dashboard-server-arm64"
        #else
        let name = "church-dashboard-server-x64"
        #endif
        return Bundle.main.resourceURL!.appendingPathComponent("server/\(name)")
    }

    func start() {
        stopping = false
        guard process == nil else { return }
        rotateLogIfNeeded()

        let p = Process()
        p.executableURL = serverBinary
        var env = ProcessInfo.processInfo.environment
        env["PORT"] = String(port)
        env["CHURCH_CONFIG"] = supportDir.appendingPathComponent("church.config.json").path
        env["WEB_DIST"] = Bundle.main.resourceURL!.appendingPathComponent("web").path
        env["APP_MANAGED"] = "1" // enables in-dashboard updates (see Updater.swift)
        env["APP_VERSION"] = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        p.environment = env
        p.currentDirectoryURL = supportDir
        if let handle = logHandle() {
            p.standardOutput = handle
            p.standardError = handle
        }
        p.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async { self?.handleExit(proc) }
        }
        do {
            try p.run()
            process = p
            log("Server started (pid \(p.processIdentifier)) on port \(port)")
            // A server that stays up for a minute resets the restart backoff.
            DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in
                if let self, self.process === p { self.restartDelay = 1 }
            }
        } catch {
            log("Could not start server: \(error.localizedDescription)")
            scheduleRestart()
        }
        onChange?()
    }

    func restart() {
        guard let p = process else { restartDelay = 1; start(); return }
        stopping = true
        process = nil
        onChange?()
        DispatchQueue.global().async {
            p.waitUntilExit()
            DispatchQueue.main.async { [weak self] in
                self?.restartDelay = 1
                self?.start()
            }
        }
        p.terminate()
    }

    /// Stops the server and waits (up to 5 s) for it to exit. Used when quitting.
    func stopAndWait() {
        stopping = true
        guard let p = process else { return }
        process = nil
        p.terminate()
        let deadline = Date().addingTimeInterval(5)
        while p.isRunning && Date() < deadline { usleep(50_000) }
        if p.isRunning { kill(p.processIdentifier, SIGKILL) }
    }

    private func handleExit(_ proc: Process) {
        guard proc === process else { return } // a restart or quit already handled it
        process = nil
        onChange?()
        if !stopping {
            log("Server exited with status \(proc.terminationStatus); restarting in \(Int(restartDelay)) s")
            scheduleRestart()
        }
    }

    private func scheduleRestart() {
        let delay = restartDelay
        restartDelay = min(restartDelay * 2, 30)
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, !self.stopping, self.process == nil else { return }
            self.start()
        }
    }

    // MARK: logging

    private func logHandle() -> FileHandle? {
        if !FileManager.default.fileExists(atPath: logURL.path) {
            FileManager.default.createFile(atPath: logURL.path, contents: nil)
        }
        guard let h = try? FileHandle(forWritingTo: logURL) else { return nil }
        h.seekToEndOfFile()
        return h
    }

    func log(_ message: String) {
        let line = "[\(ISO8601DateFormatter().string(from: Date()))] [app] \(message)\n"
        if let h = logHandle() {
            h.write(line.data(using: .utf8)!)
            try? h.close()
        }
    }

    private func rotateLogIfNeeded() {
        let fm = FileManager.default
        guard let size = (try? fm.attributesOfItem(atPath: logURL.path))?[.size] as? Int, size > 5_000_000 else { return }
        let old = logURL.appendingPathExtension("1")
        try? fm.removeItem(at: old)
        try? fm.moveItem(at: logURL, to: old)
    }
}

// MARK: - Helpers

/// The Mac's IPv4 address on the local network (Wi-Fi or Ethernet), for other devices to use.
func lanAddress() -> String? {
    var ifaddr: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return nil }
    defer { freeifaddrs(ifaddr) }
    var candidates: [(name: String, addr: String)] = []
    for ptr in sequence(first: first, next: { $0.pointee.ifa_next }) {
        let flags = Int32(ptr.pointee.ifa_flags)
        guard let sa = ptr.pointee.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET),
              flags & IFF_UP != 0, flags & IFF_LOOPBACK == 0 else { continue }
        var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
        if getnameinfo(sa, socklen_t(sa.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
            let name = String(cString: ptr.pointee.ifa_name)
            let addr = String(cString: host)
            if !addr.hasPrefix("169.254.") { candidates.append((name, addr)) }
        }
    }
    return (candidates.first { $0.name.hasPrefix("en") } ?? candidates.first)?.addr
}

/// Prevents the Mac from going to sleep when idle (the display may still turn off).
final class SleepBlocker {
    private var assertion: IOPMAssertionID = 0
    private(set) var active = false

    func set(_ on: Bool) {
        if on == active { return }
        if on {
            let reason = "\(appName) is serving the dashboard" as CFString
            active = IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleSystemSleep as CFString,
                                                 IOPMAssertionLevel(kIOPMAssertionLevelOn), reason, &assertion) == kIOReturnSuccess
        } else {
            IOPMAssertionRelease(assertion)
            active = false
        }
    }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let defaults = UserDefaults.standard
    private lazy var server = ServerController(port: defaults.integer(forKey: "Port") > 0 ? defaults.integer(forKey: "Port") : 3000)
    private let sleepBlocker = SleepBlocker()
    private lazy var updater = Updater(supportDir: server.supportDir)
    private var statusItem: NSStatusItem!
    private var healthy = false
    private var healthTimer: Timer?

    private let statusLine = NSMenuItem(title: "Starting…", action: nil, keyEquivalent: "")
    private let addressLine = NSMenuItem(title: "", action: nil, keyEquivalent: "")
    private let loginItem = NSMenuItem(title: "Start at Login", action: #selector(toggleLogin), keyEquivalent: "")
    private let awakeItem = NSMenuItem(title: "Keep Mac Awake", action: #selector(toggleAwake), keyEquivalent: "")
    private let updateItem = NSMenuItem(title: "Check for Updates…", action: #selector(updateClicked), keyEquivalent: "u")
    private let stableItem = NSMenuItem(title: "Stable", action: #selector(chooseChannel(_:)), keyEquivalent: "")
    private let testingItem = NSMenuItem(title: "Testing (develop builds)", action: #selector(chooseChannel(_:)), keyEquivalent: "")

    private var localURL: URL { URL(string: "http://localhost:\(server.port)/")! }
    private var networkURL: String? { lanAddress().map { "http://\($0):\(server.port)/" } }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if isRunningFromDiskImage() { return }

        defaults.register(defaults: ["KeepAwake": true])
        buildMenu()
        sleepBlocker.set(defaults.bool(forKey: "KeepAwake"))

        server.onChange = { [weak self] in self?.refresh() }
        server.start()

        updater.log = { [weak self] in self?.server.log($0) }
        updater.onChange = { [weak self] in self?.refresh() }
        updater.startAutomaticChecks()

        healthTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.checkHealth() }
        checkHealth()

        if !defaults.bool(forKey: "HasLaunchedBefore") {
            defaults.set(true, forKey: "HasLaunchedBefore")
            setLoginItem(true)
            waitUntilHealthy(attempts: 40) { [weak self] in self?.openDashboard() }
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        server.stopAndWait()
        sleepBlocker.set(false)
    }

    // MARK: menu

    private func buildMenu() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            if let image = NSImage(systemSymbolName: "gauge.medium", accessibilityDescription: appName)
                ?? NSImage(systemSymbolName: "gauge", accessibilityDescription: appName) {
                image.isTemplate = true
                button.image = image
            } else {
                button.title = "CD"
            }
            button.toolTip = "\(appName) \(updater.currentVersion)"
        }

        let menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false // we set isEnabled ourselves (e.g. while an update downloads)
        let title = NSMenuItem(title: appName, action: nil, keyEquivalent: "")
        title.isEnabled = false
        menu.addItem(title)
        let version = NSMenuItem(title: "Version \(updater.currentVersion) (build \(updater.currentBuild))", action: nil, keyEquivalent: "")
        version.isEnabled = false
        menu.addItem(version)
        statusLine.isEnabled = false
        menu.addItem(statusLine)
        menu.addItem(.separator())

        menu.addItem(item("Open Dashboard", #selector(openDashboard), "o"))
        addressLine.isEnabled = false
        menu.addItem(addressLine)
        menu.addItem(item("Copy Address for Other Devices", #selector(copyAddress), "c"))
        menu.addItem(.separator())

        loginItem.target = self
        menu.addItem(loginItem)
        awakeItem.target = self
        menu.addItem(awakeItem)
        menu.addItem(.separator())

        updateItem.target = self
        menu.addItem(updateItem)
        let channelMenu = NSMenu()
        for (i, id) in [(stableItem, "stable"), (testingItem, "testing")] {
            i.target = self
            i.representedObject = id
            channelMenu.addItem(i)
        }
        let channelItem = NSMenuItem(title: "Update Channel", action: nil, keyEquivalent: "")
        channelItem.submenu = channelMenu
        menu.addItem(channelItem)
        menu.addItem(.separator())

        menu.addItem(item("Restart Server", #selector(restartServer), "r"))
        menu.addItem(item("Show Logs", #selector(showLogs), "l"))
        menu.addItem(item("Open Settings Folder", #selector(openSupportFolder), ""))
        menu.addItem(.separator())
        menu.addItem(item("About \(appName)", #selector(showAbout), ""))
        menu.addItem(item("Quit \(appName)", #selector(quit), "q"))

        statusItem.menu = menu
        refresh()
    }

    private func item(_ title: String, _ action: Selector, _ key: String) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
        i.target = self
        return i
    }

    func menuWillOpen(_ menu: NSMenu) {
        checkHealth()
        refresh()
    }

    private func refresh() {
        if !server.isRunning {
            statusLine.title = "○ Server stopped. Restarting…"
        } else {
            statusLine.title = healthy ? "● Running on port \(server.port)" : "◐ Starting…"
        }
        addressLine.title = networkURL.map { "Other devices: \($0)" } ?? "Not connected to a network"
        loginItem.state = SMAppService.mainApp.status == .enabled ? .on : .off
        awakeItem.state = sleepBlocker.active ? .on : .off

        switch updater.state {
        case .checking: updateItem.title = "Checking for Updates…"
        case .downloading: updateItem.title = "Downloading Update…"
        case .installing: updateItem.title = "Installing Update…"
        default:
            updateItem.title = updater.available.map { "Install Update \($0.version)…" } ?? "Check for Updates…"
        }
        updateItem.isEnabled = !updater.isBusy
        stableItem.state = updater.channel == "stable" ? .on : .off
        testingItem.state = updater.channel == "testing" ? .on : .off
    }

    // MARK: health

    private func checkHealth(_ done: ((Bool) -> Void)? = nil) {
        var req = URLRequest(url: URL(string: "http://127.0.0.1:\(server.port)/api/health")!)
        req.timeoutInterval = 2
        URLSession.shared.dataTask(with: req) { [weak self] _, response, _ in
            let ok = (response as? HTTPURLResponse)?.statusCode == 200
            DispatchQueue.main.async {
                self?.healthy = ok
                self?.refresh()
                done?(ok)
            }
        }.resume()
    }

    private func waitUntilHealthy(attempts: Int, _ then: @escaping () -> Void) {
        checkHealth { [weak self] ok in
            if ok { then() }
            else if attempts > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self?.waitUntilHealthy(attempts: attempts - 1, then) }
            }
        }
    }

    // MARK: actions

    @objc private func openDashboard() {
        NSWorkspace.shared.open(localURL)
    }

    @objc private func copyAddress() {
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(networkURL ?? localURL.absoluteString, forType: .string)
    }

    @objc private func toggleLogin() {
        setLoginItem(SMAppService.mainApp.status != .enabled)
        refresh()
    }

    private func setLoginItem(_ on: Bool) {
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
        } catch {
            server.log("Could not change Start at Login: \(error.localizedDescription)")
        }
    }

    @objc private func toggleAwake() {
        sleepBlocker.set(!sleepBlocker.active)
        defaults.set(sleepBlocker.active, forKey: "KeepAwake")
        refresh()
    }

    @objc private func updateClicked() {
        if let update = updater.available {
            confirmInstall(update)
            return
        }
        updater.check { [weak self] update, error in
            guard let self else { return }
            if let update { self.confirmInstall(update); return }
            self.alert(error == nil ? "You're up to date" : "Couldn't check for updates",
                       error ?? "Church Dashboard \(self.updater.currentVersion) is the newest version on the \(self.updater.channel == "testing" ? "Testing" : "Stable") channel.")
        }
    }

    private func confirmInstall(_ update: UpdateManifest) {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = "Install Church Dashboard \(update.version)?"
        a.informativeText = "You have \(updater.currentVersion). The dashboard goes offline for about a minute while it updates, then reopens on its own. Avoid updating during a service."
        a.addButton(withTitle: "Install and Relaunch")
        a.addButton(withTitle: "Later")
        if a.runModal() == .alertFirstButtonReturn { updater.install() }
    }

    @objc private func chooseChannel(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String, id != updater.channel else { return }
        updater.channel = id
        updater.check()
    }

    private func alert(_ title: String, _ text: String) {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        a.runModal()
    }

    @objc private func restartServer() {
        healthy = false
        server.restart()
    }

    @objc private func showLogs() {
        NSWorkspace.shared.activateFileViewerSelecting([server.logURL])
    }

    @objc private func openSupportFolder() {
        NSWorkspace.shared.open(server.supportDir)
    }

    @objc private func showAbout() {
        NSApp.activate(ignoringOtherApps: true)
        NSApp.orderFrontStandardAboutPanel(nil)
    }

    @objc private func quit() {
        NSApp.terminate(nil)
    }

    // MARK: install check

    /// Start at Login and updates only work from the Applications folder, so ask the user to move the app there.
    private func isRunningFromDiskImage() -> Bool {
        let path = Bundle.main.bundlePath
        guard path.hasPrefix("/Volumes/") || path.contains("/AppTranslocation/") else { return false }
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = "Move \(appName) to Applications"
        alert.informativeText = "Drag \(appName) into the Applications folder, then open it from there. It can't start automatically when it runs from the installer window or the Downloads folder."
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
        return true
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory) // menu bar only, no Dock icon
app.run()
