// Church Dashboard Display: a viewer-only app for a TV Mac (green room, lobby).
//
// It contains no server: it shows the dashboard that runs on another Mac, full screen, and
// comes back full screen after every restart. Settings live in UserDefaults
// (app.churchdashboard.Display); logs in ~/Library/Logs/Church Dashboard Display.

import AppKit
import IOKit.pwr_mgt
import ServiceManagement

let appName = "Church Dashboard Display"

/// Appends to ~/Library/Logs/Church Dashboard Display/display.log (rotated at 2 MB).
final class Logger {
    let url: URL
    init() {
        let dir = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Logs/\(appName)", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        url = dir.appendingPathComponent("display.log")
    }

    func log(_ message: String) {
        let fm = FileManager.default
        if let size = (try? fm.attributesOfItem(atPath: url.path))?[.size] as? Int, size > 2_000_000 {
            try? fm.removeItem(at: url.appendingPathExtension("1"))
            try? fm.moveItem(at: url, to: url.appendingPathExtension("1"))
        }
        if !fm.fileExists(atPath: url.path) { fm.createFile(atPath: url.path, contents: nil) }
        guard let h = try? FileHandle(forWritingTo: url) else { return }
        h.seekToEndOfFile()
        h.write("[\(ISO8601DateFormatter().string(from: Date()))] \(message)\n".data(using: .utf8)!)
        try? h.close()
    }
}

/// Start at Login. macOS 13+ uses the system's login items; macOS 12 (Monterey) gets a
/// LaunchAgent that opens the app at login.
enum LoginItem {
    static var agentURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/LaunchAgents/\(Bundle.main.bundleIdentifier ?? "app.churchdashboard.Display").plist")
    }

    static var isEnabled: Bool {
        if #available(macOS 13, *) { return SMAppService.mainApp.status == .enabled }
        return FileManager.default.fileExists(atPath: agentURL.path)
    }

    static func set(_ on: Bool) throws {
        if #available(macOS 13, *) {
            try LoginItem.set(on)
            return
        }
        if on {
            let plist: [String: Any] = [
                "Label": Bundle.main.bundleIdentifier ?? "app.churchdashboard.Display",
                "ProgramArguments": ["/usr/bin/open", "-a", Bundle.main.bundlePath],
                "RunAtLoad": true,
                "LimitLoadToSessionType": "Aqua",
            ]
            try FileManager.default.createDirectory(at: agentURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
            try data.write(to: agentURL, options: .atomic)
        } else {
            try? FileManager.default.removeItem(at: agentURL)
        }
    }
}

/// "192.168.1.20" -> http://192.168.1.20:3000/ ; "" -> nil.
func normalizedAddress(_ raw: String) -> URL? {
    var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.isEmpty { return nil }
    if !text.contains("://") { text = "http://" + text }
    guard var parts = URLComponents(string: text), let host = parts.host, !host.isEmpty else { return nil }
    if parts.port == nil && parts.scheme == "http" { parts.port = 3000 }
    if parts.path.isEmpty { parts.path = "/" }
    return parts.url
}

final class ViewerDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let defaults = UserDefaults.standard
    private let logger = Logger()
    private lazy var supportDir: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(appName, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()
    private lazy var updater = Updater(supportDir: supportDir)
    private lazy var display = DisplayController(url: address ?? URL(string: "about:blank")!,
                                                 zoom: CGFloat(defaults.double(forKey: "DisplayZoom")))
    private var statusItem: NSStatusItem!
    private var healthy = false
    private var systemAssertion: IOPMAssertionID = 0

    private let statusLine = NSMenuItem(title: "", action: nil, keyEquivalent: "")
    private let addressLine = NSMenuItem(title: "", action: nil, keyEquivalent: "")
    private let fullScreenItem = NSMenuItem(title: "Show Full Screen", action: #selector(toggleFullScreen), keyEquivalent: "f")
    private let loginItem = NSMenuItem(title: "Start at Login", action: #selector(toggleLogin), keyEquivalent: "")
    private let autoUpdateItem = NSMenuItem(title: "Install Updates Automatically (overnight)", action: #selector(toggleAutoUpdate), keyEquivalent: "")
    private let updateItem = NSMenuItem(title: "Check for Updates…", action: #selector(updateClicked), keyEquivalent: "u")
    private let stableItem = NSMenuItem(title: "Stable", action: #selector(chooseChannel(_:)), keyEquivalent: "")
    private let testingItem = NSMenuItem(title: "Testing (develop builds)", action: #selector(chooseChannel(_:)), keyEquivalent: "")
    private var zoomItems: [NSMenuItem] = []

    private var address: URL? { normalizedAddress(defaults.string(forKey: "DisplayURL") ?? "") }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if isRunningFromDiskImage() { return }
        defaults.register(defaults: ["DisplayZoom": 1.0, "DisplayMode": true, "AutoUpdate": true])
        logger.log("\(appName) \(updater.currentVersion) (build \(updater.currentBuild)) started")
        buildMenu()

        // Keep the Mac awake (the display assertion lives in DisplayController while showing).
        let reason = "\(appName) shows the dashboard" as CFString
        IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleSystemSleep as CFString,
                                    IOPMAssertionLevel(kIOPMAssertionLevelOn), reason, &systemAssertion)

        display.log = { [weak self] in self?.logger.log($0) }
        display.onExit = { [weak self] in
            self?.defaults.set(false, forKey: "DisplayMode")
            self?.refresh()
        }
        updater.log = { [weak self] in self?.logger.log($0) }
        updater.onChange = { [weak self] in self?.refresh(); self?.maybeAutoInstall() }
        updater.startAutomaticChecks()

        Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.checkHealth() }
        Timer.scheduledTimer(withTimeInterval: 15 * 60, repeats: true) { [weak self] _ in self?.maybeAutoInstall() }

        if !defaults.bool(forKey: "HasLaunchedBefore") {
            defaults.set(true, forKey: "HasLaunchedBefore")
            setLoginItem(true)
        }
        if address == nil {
            DispatchQueue.main.async { [weak self] in self?.chooseAddress() }
        } else if defaults.bool(forKey: "DisplayMode") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.display.show(); self?.refresh() }
        }
        checkHealth()
    }

    func applicationWillTerminate(_ notification: Notification) {
        display.hide()
        if systemAssertion != 0 { IOPMAssertionRelease(systemAssertion) }
    }

    // MARK: menu

    private func buildMenu() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            if let image = NSImage(systemSymbolName: "tv", accessibilityDescription: appName) {
                image.isTemplate = true
                button.image = image
            } else {
                button.title = "CDD"
            }
            button.toolTip = "\(appName) \(updater.currentVersion)"
        }
        let menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false
        let title = NSMenuItem(title: appName, action: nil, keyEquivalent: "")
        title.isEnabled = false
        menu.addItem(title)
        let version = NSMenuItem(title: "Version \(updater.currentVersion) (build \(updater.currentBuild))", action: nil, keyEquivalent: "")
        version.isEnabled = false
        menu.addItem(version)
        statusLine.isEnabled = false
        menu.addItem(statusLine)
        addressLine.isEnabled = false
        menu.addItem(addressLine)
        menu.addItem(.separator())

        fullScreenItem.target = self
        menu.addItem(fullScreenItem)
        menu.addItem(item("Dashboard Address…", #selector(chooseAddress), ""))
        let zoomMenu = NSMenu()
        for percent in [100, 125, 150, 175, 200] {
            let z = item("\(percent)%", #selector(chooseZoom(_:)), "")
            z.tag = percent
            zoomMenu.addItem(z)
            zoomItems.append(z)
        }
        let zoomItem = NSMenuItem(title: "Text Size", action: nil, keyEquivalent: "")
        zoomItem.submenu = zoomMenu
        menu.addItem(zoomItem)
        menu.addItem(item("Reload", #selector(reload), "r"))
        menu.addItem(item("Open in Browser", #selector(openInBrowser), "o"))
        let hint = NSMenuItem(title: "Click the dashboard, then Esc, to leave full screen", action: nil, keyEquivalent: "")
        hint.isEnabled = false
        menu.addItem(hint)
        menu.addItem(.separator())

        loginItem.target = self
        menu.addItem(loginItem)
        menu.addItem(item("Set Up This Mac for Unattended Use…", #selector(setUpUnattended), ""))
        menu.addItem(.separator())

        updateItem.target = self
        menu.addItem(updateItem)
        autoUpdateItem.target = self
        menu.addItem(autoUpdateItem)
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
        menu.addItem(item("Show Log", #selector(showLog), "l"))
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
        if let address {
            let host = address.host ?? address.absoluteString
            statusLine.title = healthy ? "● Connected to \(host)" : "◐ Waiting for the dashboard at \(host)…"
            addressLine.title = address.absoluteString
        } else {
            statusLine.title = "○ No dashboard address yet"
            addressLine.title = "Choose Dashboard Address… to start"
        }
        fullScreenItem.state = display.isShowing ? .on : .off
        fullScreenItem.isEnabled = address != nil
        loginItem.state = LoginItem.isEnabled ? .on : .off
        autoUpdateItem.state = defaults.bool(forKey: "AutoUpdate") ? .on : .off
        let zoom = Int((defaults.double(forKey: "DisplayZoom") * 100).rounded())
        for z in zoomItems { z.state = z.tag == zoom ? .on : .off }
        switch updater.state {
        case .checking: updateItem.title = "Checking for Updates…"
        case .downloading: updateItem.title = "Downloading Update…"
        case .installing: updateItem.title = "Installing Update…"
        default: updateItem.title = updater.available.map { "Install Update \($0.version)…" } ?? "Check for Updates…"
        }
        updateItem.isEnabled = !updater.isBusy
        stableItem.state = updater.channel == "stable" ? .on : .off
        testingItem.state = updater.channel == "testing" ? .on : .off
    }

    private func checkHealth() {
        guard let address, let url = URL(string: "api/health", relativeTo: address) else { healthy = false; refresh(); return }
        var req = URLRequest(url: url)
        req.timeoutInterval = 3
        URLSession.shared.dataTask(with: req) { [weak self] _, response, _ in
            let ok = (response as? HTTPURLResponse)?.statusCode == 200
            DispatchQueue.main.async { self?.healthy = ok; self?.refresh() }
        }.resume()
    }

    // MARK: actions

    @objc private func toggleFullScreen() {
        guard address != nil else { chooseAddress(); return }
        let on = !display.isShowing
        defaults.set(on, forKey: "DisplayMode")
        if on { display.show() } else { display.hide() }
        refresh()
    }

    @objc private func chooseAddress() {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = "Which dashboard should this Mac show?"
        a.informativeText = "Enter the address of the Mac that runs Church Dashboard. It's shown in that Mac's menu-bar menu under “Other devices”, e.g. http://192.168.1.20:3000."
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.placeholderString = "e.g. 192.168.1.20"
        field.stringValue = address?.absoluteString ?? ""
        a.accessoryView = field
        a.addButton(withTitle: "Show Dashboard")
        a.addButton(withTitle: "Cancel")
        a.window.initialFirstResponder = field
        guard a.runModal() == .alertFirstButtonReturn else { return }
        guard let url = normalizedAddress(field.stringValue) else {
            alert("That address doesn't look right", "Enter an address like 192.168.1.20 or http://booth-mac.local:3000.")
            return
        }
        defaults.set(url.absoluteString, forKey: "DisplayURL")
        defaults.set(true, forKey: "DisplayMode")
        logger.log("Dashboard address set to \(url.absoluteString)")
        display.url = url
        display.show()
        healthy = false
        checkHealth()
        refresh()
    }

    @objc private func chooseZoom(_ sender: NSMenuItem) {
        let zoom = Double(sender.tag) / 100
        defaults.set(zoom, forKey: "DisplayZoom")
        display.zoom = CGFloat(zoom)
        refresh()
    }

    @objc private func reload() { display.load() }

    @objc private func openInBrowser() {
        if let address { NSWorkspace.shared.open(address) }
    }

    @objc private func toggleLogin() {
        setLoginItem(!LoginItem.isEnabled)
        refresh()
    }

    private func setLoginItem(_ on: Bool) {
        do {
            try LoginItem.set(on)
        } catch {
            logger.log("Could not change Start at Login: \(error.localizedDescription)")
        }
    }

    @objc private func setUpUnattended() {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = "Set up this Mac to run unattended?"
        a.informativeText = "This changes macOS settings so this Mac keeps showing the dashboard on its own:\n\n• Never sleep, and never turn the display off\n• Start up again by itself after a power cut\n• Screen saver off\n\nmacOS asks for an administrator password."
        a.addButton(withTitle: "Set Up")
        a.addButton(withTitle: "Cancel")
        guard a.runModal() == .alertFirstButtonReturn else { return }
        if let error = UnattendedSetup.run(log: { [weak self] in self?.logger.log($0) }) {
            alert("Couldn't change the settings", error)
            return
        }
        let done = NSAlert()
        done.messageText = "Almost done: two settings only you can change"
        if #available(macOS 13, *) {
            done.informativeText = "1. Automatic login: in System Settings → Users & Groups, set “Automatically log in as” to this user. (If it's greyed out, turn off FileVault first in Privacy & Security.)\n\n2. Screen lock: in System Settings → Lock Screen, set “Require password after screen saver begins or display is turned off” to Never.\n\nStart at Login is already on, so after a restart the dashboard comes straight back full screen."
        } else {
            done.informativeText = "1. Automatic login: in System Preferences → Users & Groups, click the lock, then Login Options → “Automatic login” → this user. (If it's greyed out, turn off FileVault first in Security & Privacy.)\n\n2. Screen lock: in System Preferences → Security & Privacy → General, turn off “Require password after sleep or screen saver begins”.\n\nStart at Login is already on, so after a restart the dashboard comes straight back full screen."
        }
        done.addButton(withTitle: "Open Users & Groups")
        done.addButton(withTitle: "Done")
        if done.runModal() == .alertFirstButtonReturn {
            let pane: String
            if #available(macOS 13, *) { pane = "com.apple.Users-Groups-Settings.extension" } else { pane = "com.apple.preferences.users" }
            if let url = URL(string: "x-apple.systempreferences:\(pane)") { NSWorkspace.shared.open(url) }
        }
    }

    // MARK: updates

    @objc private func toggleAutoUpdate() {
        defaults.set(!defaults.bool(forKey: "AutoUpdate"), forKey: "AutoUpdate")
        refresh()
    }

    /// Nobody clicks "Install" on a TV, so updates install themselves between 2 and 5 AM.
    private func maybeAutoInstall() {
        guard defaults.bool(forKey: "AutoUpdate"), let update = updater.available, !updater.isBusy else { return }
        let hour = Calendar.current.component(.hour, from: Date())
        guard (2..<5).contains(hour) else { return }
        logger.log("Installing update \(update.version) automatically")
        updater.install()
    }

    @objc private func updateClicked() {
        if let update = updater.available { confirmInstall(update); return }
        updater.check { [weak self] update, error in
            guard let self else { return }
            if let update { self.confirmInstall(update); return }
            self.alert(error == nil ? "You're up to date" : "Couldn't check for updates",
                       error ?? "\(appName) \(self.updater.currentVersion) is the newest version on the \(self.updater.channel == "testing" ? "Testing" : "Stable") channel.")
        }
    }

    private func confirmInstall(_ update: UpdateManifest) {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = "Install \(appName) \(update.version)?"
        a.informativeText = "You have \(updater.currentVersion). The display restarts and comes back full screen in about a minute."
        a.addButton(withTitle: "Install and Relaunch")
        a.addButton(withTitle: "Later")
        if a.runModal() == .alertFirstButtonReturn { updater.install() }
    }

    @objc private func chooseChannel(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String, id != updater.channel else { return }
        updater.channel = id
        updater.check()
    }

    // MARK: misc

    private func alert(_ title: String, _ text: String) {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        a.runModal()
    }

    @objc private func showLog() { NSWorkspace.shared.activateFileViewerSelecting([logger.url]) }

    @objc private func showAbout() {
        NSApp.activate(ignoringOtherApps: true)
        NSApp.orderFrontStandardAboutPanel(nil)
    }

    @objc private func quit() { NSApp.terminate(nil) }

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
let delegate = ViewerDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory) // menu bar only, no Dock icon
app.run()
