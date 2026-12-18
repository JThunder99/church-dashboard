// In-app updates from GitHub Releases.
//
// Each release carries update.json ({version, build, url, sha256}) next to a zipped app.
//   Stable channel:  <feed>/latest/download/update.json   (newest non-prerelease)
//   Testing channel: <feed>/download/testing/update.json  (rolling build of the develop branch)
// <feed> is UpdateFeedBase from Info.plist (e.g. https://github.com/OWNER/REPO/releases); a
// UserDefaults value of the same name overrides it for testing.
//
// The dashboard server talks to the updater through two files in
// ~/Library/Application Support/Church Dashboard/updates: the app writes status.json, and the
// server drops request.json ({"action": "check" | "install" | "channel", "channel": …}).

import AppKit
import CryptoKit

struct UpdateManifest: Codable {
    let version: String
    let build: Int
    let url: String
    let sha256: String
    let notesUrl: String?
}

struct UpdateError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

final class Updater {
    enum State: String { case idle, checking, downloading, installing, error }

    let currentVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    let currentBuild = Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0

    private(set) var state: State = .idle
    private(set) var available: UpdateManifest?
    private(set) var lastChecked: Date?
    private(set) var lastError: String?
    var onChange: (() -> Void)?
    var log: ((String) -> Void)?

    private let dir: URL
    private let statusURL: URL
    private let requestURL: URL
    private let defaults = UserDefaults.standard
    private var timers: [Timer] = []

    init(supportDir: URL) {
        dir = supportDir.appendingPathComponent("updates", isDirectory: true)
        statusURL = dir.appendingPathComponent("status.json")
        requestURL = dir.appendingPathComponent("request.json")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: requestURL) // ignore requests left from before this launch
        writeStatus()
    }

    var channel: String {
        get { defaults.string(forKey: "UpdateChannel") == "testing" ? "testing" : "stable" }
        set {
            defaults.set(newValue == "testing" ? "testing" : "stable", forKey: "UpdateChannel")
            available = nil
            lastError = nil
            writeStatus()
            onChange?()
        }
    }

    private var feedBase: String? {
        let raw = defaults.string(forKey: "UpdateFeedBase") ?? Bundle.main.object(forInfoDictionaryKey: "UpdateFeedBase") as? String
        guard var base = raw?.trimmingCharacters(in: .whitespaces), !base.isEmpty else { return nil }
        while base.hasSuffix("/") { base.removeLast() }
        return base
    }

    private var manifestURL: URL? {
        guard let base = feedBase else { return nil }
        // Each app has its own manifest on the same releases (the server app's update.json, the viewer's update-display.json).
        let name = Bundle.main.object(forInfoDictionaryKey: "UpdateManifest") as? String ?? "update.json"
        return URL(string: channel == "testing" ? "\(base)/download/testing/\(name)" : "\(base)/latest/download/\(name)")
    }

    var isBusy: Bool { state == .checking || state == .downloading || state == .installing }

    func startAutomaticChecks() {
        timers.append(Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.pollRequests() })
        timers.append(Timer.scheduledTimer(withTimeInterval: 6 * 3600, repeats: true) { [weak self] _ in self?.check() })
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in self?.check() }
    }

    // MARK: check

    func check(completion: ((UpdateManifest?, String?) -> Void)? = nil) {
        guard !isBusy else { completion?(available, nil); return }
        guard let url = manifestURL else {
            fail("Updates aren't set up for this copy of the app.")
            completion?(nil, lastError)
            return
        }
        set(.checking)
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        req.setValue("ChurchDashboard/\(currentVersion)", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: req) { [weak self] data, response, error in
            DispatchQueue.main.async {
                guard let self else { return }
                self.lastChecked = Date()
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                if status == 404 { // nothing published on this channel yet
                    self.available = nil
                    self.lastError = nil
                    self.set(.idle)
                    completion?(nil, nil)
                    return
                }
                guard error == nil, status == 200, let data,
                      let manifest = try? JSONDecoder().decode(UpdateManifest.self, from: data) else {
                    self.fail("Couldn't check for updates (\(error?.localizedDescription ?? "HTTP \(status)")).")
                    completion?(nil, self.lastError)
                    return
                }
                self.available = manifest.build > self.currentBuild ? manifest : nil
                self.lastError = nil
                self.set(.idle)
                if let a = self.available { self.log?("Update available: \(a.version) (build \(a.build))") }
                completion?(self.available, nil)
            }
        }.resume()
    }

    // MARK: install

    func install() {
        guard let manifest = available, !isBusy else { return }
        guard let zipURL = URL(string: manifest.url) else { fail("The update's download address is invalid."); return }
        let appURL = Bundle.main.bundleURL
        let parent = appURL.deletingLastPathComponent()
        guard FileManager.default.isWritableFile(atPath: parent.path) else {
            fail("This Mac user can't replace apps in \(parent.path). Sign in as an administrator, or install the new version from its .dmg.")
            return
        }
        set(.downloading)
        log?("Downloading update \(manifest.version) (build \(manifest.build))")
        URLSession.shared.downloadTask(with: zipURL) { [weak self] tmp, response, error in
            guard let self else { return }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            var staged: URL?
            var problem: String?
            if let tmp, error == nil, status == 200 {
                do { staged = try self.stage(download: tmp, manifest: manifest, next: parent) } catch { problem = error.localizedDescription }
            } else {
                problem = "The download failed (\(error?.localizedDescription ?? "HTTP \(status)"))."
            }
            DispatchQueue.main.async {
                if let staged { self.relaunch(into: staged, replacing: appURL) } else { self.fail(problem ?? "The update failed.") }
            }
        }.resume()
    }

    /// Verifies the download and unpacks it next to the installed app (same disk, so the swap is a rename).
    private func stage(download: URL, manifest: UpdateManifest, next parent: URL) throws -> URL {
        let data = try Data(contentsOf: download, options: .mappedIfSafe)
        let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        guard digest == manifest.sha256.lowercased() else { throw UpdateError("The download was damaged (checksum mismatch). Try again.") }

        let stageDir = parent.appendingPathComponent(".\(Bundle.main.bundleIdentifier ?? "church-dashboard")-update", isDirectory: true)
        try? FileManager.default.removeItem(at: stageDir)
        try FileManager.default.createDirectory(at: stageDir, withIntermediateDirectories: true)
        try run("/usr/bin/ditto", ["-x", "-k", download.path, stageDir.path])

        guard let app = try FileManager.default.contentsOfDirectory(at: stageDir, includingPropertiesForKeys: nil)
                .first(where: { $0.pathExtension == "app" }),
              let info = NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist")) as? [String: Any] else {
            throw UpdateError("The update doesn't contain the app.")
        }
        guard info["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier else { throw UpdateError("The download is a different app.") }
        guard Int(info["CFBundleVersion"] as? String ?? "") == manifest.build else { throw UpdateError("The download's version doesn't match the update.") }
        try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path])
        try? run("/usr/bin/xattr", ["-dr", "com.apple.quarantine", app.path])
        return app
    }

    /// Quits, swaps the app bundle once this process has exited, and opens the new version.
    private func relaunch(into staged: URL, replacing appURL: URL) {
        set(.installing)
        log?("Installing update and relaunching")
        let script = """
        PID="$1"; NEW="$2"; DEST="$3"
        while kill -0 "$PID" 2>/dev/null; do sleep 0.3; done
        rm -rf "$DEST.old"
        if mv "$DEST" "$DEST.old" && mv "$NEW" "$DEST"; then rm -rf "$DEST.old"; else [ -d "$DEST" ] || mv "$DEST.old" "$DEST"; fi
        rm -rf "$(dirname "$NEW")"
        open "$DEST"
        """
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", script, "church-dashboard-updater", String(getpid()), staged.path, appURL.path]
        do { try p.run() } catch {
            fail("Couldn't start the installer: \(error.localizedDescription)")
            return
        }
        NSApp.terminate(nil)
    }

    // MARK: requests from the dashboard

    private func pollRequests() {
        guard let data = try? Data(contentsOf: requestURL) else { return }
        try? FileManager.default.removeItem(at: requestURL)
        guard let req = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let action = req["action"] as? String else { return }
        switch action {
        case "check": check()
        case "install": install()
        case "channel":
            if let c = req["channel"] as? String { channel = c; check() }
        default: break
        }
    }

    // MARK: status

    private func set(_ s: State) {
        state = s
        writeStatus()
        onChange?()
    }

    private func fail(_ message: String) {
        lastError = message
        log?("Update: \(message)")
        set(.error)
    }

    func writeStatus() {
        let iso = ISO8601DateFormatter()
        var s: [String: Any] = [
            "version": currentVersion, "build": currentBuild, "channel": channel,
            "state": state.rawValue, "updatedAt": iso.string(from: Date()), "pid": Int(getpid()),
        ]
        if let lastChecked { s["lastChecked"] = iso.string(from: lastChecked) }
        if let lastError { s["error"] = lastError }
        if let a = available { s["available"] = ["version": a.version, "build": a.build, "notesUrl": a.notesUrl ?? ""] }
        if let data = try? JSONSerialization.data(withJSONObject: s, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: statusURL, options: .atomic)
        }
    }

    @discardableResult
    private func run(_ tool: String, _ args: [String]) throws -> Int32 {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: tool)
        p.arguments = args
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        try p.run()
        p.waitUntilExit()
        guard p.terminationStatus == 0 else {
            throw UpdateError("\(URL(fileURLWithPath: tool).lastPathComponent) failed (exit \(p.terminationStatus)).")
        }
        return p.terminationStatus
    }
}
