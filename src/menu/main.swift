import AppKit

// The menu bar part of Stickout. It decides nothing: hooks write one small file per agent session,
// and this shows them. `stickout menu` builds it on the computer it runs on.

struct Note: Decodable {
    let root: String, name: String, session: String, agent: String, state: String, text: String
    let count: Int, at: Double, prompted: Double
    let app: String?
}

let home = Bundle.main.object(forInfoDictionaryKey: "StickoutHome") as? String ?? NSHomeDirectory() + "/.stickout"
let node = Bundle.main.object(forInfoDictionaryKey: "StickoutNode") as? String ?? "/usr/local/bin/node"
let desk = URL(fileURLWithPath: home).appendingPathComponent("desk")

/// Asking first, then what sticks out, then agents at work. Old news is left out: an agent that was
/// stopped by hand never says goodbye.
func readNotes(now: Date = Date()) -> [Note] {
    let keep: [String: Double] = ["asking": 12 * 3600, "sticks": 7 * 86400, "working": 15 * 60]
    let order = ["asking": 0, "sticks": 1, "working": 2]
    let files = (try? FileManager.default.contentsOfDirectory(at: desk, includingPropertiesForKeys: nil)) ?? []
    return files.filter { $0.pathExtension == "json" }
        .compactMap { try? JSONDecoder().decode(Note.self, from: Data(contentsOf: $0)) }
        .filter { now.timeIntervalSince1970 - $0.at / 1000 < keep[$0.state] ?? 0 && FileManager.default.fileExists(atPath: $0.root) }
        .sorted { (order[$0.state]!, -$0.at) < (order[$1.state]!, -$1.at) }
}

func heading(_ n: Note) -> String {
    switch n.state {
    case "asking": return "\(n.agent) is asking you"
    case "sticks": return n.count == 1 ? "1 thing sticks out" : "\(n.count) things stick out"
    default: return "\(n.agent) is working"
    }
}

/// A row of short lines. When something needs you, one stands tall with a red ball on it.
func icon(raised: Bool) -> NSImage {
    let image = NSImage(size: NSSize(width: 19, height: 18), flipped: false) { _ in
        for i in 0..<5 {
            let tall = raised && i == 3
            (raised ? NSColor.labelColor : NSColor.black).setFill()
            NSBezierPath(roundedRect: NSRect(x: 1.5 + Double(i) * 3.5, y: 3, width: 2, height: tall ? 7 : 4), xRadius: 0.8, yRadius: 0.8).fill()
        }
        if raised {
            NSColor(srgbRed: 1, green: 0.24, blue: 0.13, alpha: 1).setFill()
            NSBezierPath(ovalIn: NSRect(x: 10, y: 10.5, width: 6, height: 6)).fill()
        }
        return true
    }
    image.isTemplate = !raised
    return image
}

final class Menu: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    var watcher: DispatchSourceFileSystemObject?
    var timer: Timer?

    func applicationDidFinishLaunching(_: Notification) {
        let menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false
        item.menu = menu
        watch()
        refresh()
        // Nothing announces that a note has become old.
        timer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            self?.watch()
            self?.refresh()
        }
        // For the pipeline, which has no hand to click with.
        if CommandLine.arguments.contains("--click"), let n = readNotes().first(where: { $0.state == "sticks" }) { pick(row(n)) }
        if CommandLine.arguments.contains("--show") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.item.button?.performClick(nil) }
        }
    }

    func watch() {
        guard watcher == nil else { return }
        let fd = open(desk.path, O_EVTONLY)
        guard fd >= 0 else { return }
        let w = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .delete, .rename], queue: .main)
        w.setEventHandler { [weak self] in
            if !w.data.isDisjoint(with: [.delete, .rename]) { w.cancel(); self?.watcher = nil }
            self?.refresh()
        }
        w.setCancelHandler { close(fd) }
        w.resume()
        watcher = w
    }

    func refresh() {
        let notes = readNotes(), asking = notes.filter { $0.state == "asking" }.count
        let things = notes.filter { $0.state == "sticks" }.reduce(0) { $0 + $1.count }
        guard let button = item.button else { return }
        button.image = icon(raised: asking + things > 0)
        button.imagePosition = .imageLeading
        button.title = asking > 0 ? "?" : things > 0 ? "\(things)" : ""
        let label = asking > 0 ? "Stickout: an agent is asking you" : things > 0 ? "Stickout: \(things) stick out" : "Stickout: nothing needs you"
        button.toolTip = label
        button.setAccessibilityLabel(label)
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let notes = readNotes()
        if !notes.contains(where: { $0.state != "working" }) { menu.addItem(plain("Nothing needs you")) }
        for n in notes { menu.addItem(row(n)) }
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "Quit Stickout", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(quit)
    }

    func plain(_ title: String) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        i.isEnabled = false
        return i
    }

    func row(_ n: Note) -> NSMenuItem {
        let i = NSMenuItem(title: "\(heading(n)) in \(n.name)", action: #selector(pick(_:)), keyEquivalent: "")
        i.target = self
        i.representedObject = n
        i.isEnabled = n.state == "sticks" || (n.state == "asking" && n.app != nil)
        if n.state == "working" { return i }
        let text = NSMutableAttributedString(string: i.title, attributes: [.font: NSFont.menuFont(ofSize: 0)])
        let detail = n.text.count > 60 ? n.text.prefix(59) + "…" : n.text[...]
        if !detail.isEmpty {
            text.append(NSAttributedString(string: "\n\(detail)", attributes: [.font: NSFont.menuFont(ofSize: NSFont.smallSystemFontSize), .foregroundColor: NSColor.secondaryLabelColor]))
        }
        i.attributedTitle = text
        i.toolTip = n.text
        return i
    }

    @objc func pick(_ sender: NSMenuItem) {
        guard let n = sender.representedObject as? Note else { return }
        if n.state == "asking" {
            // The agent is waiting in its own window, so that is where the answer has to go.
            if let id = n.app, let app = NSRunningApplication.runningApplications(withBundleIdentifier: id).first { app.activate() }
            return
        }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = [home + "/stickout.mjs", "--open"]
        p.currentDirectoryURL = URL(fileURLWithPath: n.root)
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin")
        env["STICKOUT_HOME"] = home
        p.environment = env
        p.standardOutput = FileHandle.nullDevice
        let problem = Pipe()
        p.standardError = problem
        p.terminationHandler = { done in
            guard done.terminationStatus != 0 else { return }
            let said = String(decoding: problem.fileHandleForReading.availableData, as: UTF8.self)
            DispatchQueue.main.async { self.complain(said) }
        }
        do { try p.run() } catch { complain("Node could not be started from \(node). Run stickout menu again.") }
    }

    func complain(_ text: String) {
        let a = NSAlert()
        a.messageText = "The review could not be opened"
        a.informativeText = text.isEmpty ? "Run stickout in the project to see why." : text
        NSApp.activate(ignoringOtherApps: true)
        a.runModal()
    }
}

// What the menu would say, for tests and for finding out why it says it.
if CommandLine.arguments.contains("--print") {
    let notes = readNotes()
    for n in notes { print("\(heading(n)) in \(n.name)\(n.text.isEmpty ? "" : ": \(n.text)")") }
    if notes.isEmpty { print("Nothing needs you") }
    exit(0)
}

let app = NSApplication.shared
let menu = Menu()
app.delegate = menu
app.setActivationPolicy(.accessory)
app.run()
