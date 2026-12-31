import SwiftUI
@preconcurrency import WebKit

@main
struct MapMindApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            ContentView()
                .frame(minWidth: 440, minHeight: 480)
                .preferredColorScheme(.dark)
        }
        .defaultSize(width: 1440, height: 900)
        .windowStyle(.hiddenTitleBar)
        .commands {
            CommandGroup(replacing: .newItem) { }
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        for window in NSApp.windows {
            window.title = "MapMind"
            window.titlebarAppearsTransparent = true
            window.titleVisibility = .hidden
            window.styleMask.insert(.fullSizeContentView)
            window.collectionBehavior.insert(.fullScreenPrimary)
            window.backgroundColor = NSColor(srgbRed: 0x17 / 255, green: 0x1a / 255, blue: 0x20 / 255, alpha: 1)
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        let views = Coordinator.activeViews.allObjects
        guard !views.isEmpty else { return .terminateNow }
        Task { @MainActor in
            var saved = true
            for view in views {
                let completed = await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
                    view.callAsyncJavaScript(
                        "return await window.prepareDesktopClose?.() ?? true;",
                        arguments: [:], in: nil, in: .page
                    ) { result in
                        switch result {
                        case .success(let value): continuation.resume(returning: (value as? Bool) == true)
                        case .failure: continuation.resume(returning: false)
                        }
                    }
                }
                if !completed { saved = false }
            }
            if !saved {
                let alert = NSAlert()
                alert.alertStyle = .warning
                alert.messageText = "无法确认最近的修改已保存。"
                alert.informativeText = "可以返回编辑器导出 JSON 备份。"
                alert.addButton(withTitle: "返回编辑器")
                alert.addButton(withTitle: "仍然关闭")
                saved = alert.runModal() == .alertSecondButtonReturn
            }
            sender.reply(toApplicationShouldTerminate: saved)
        }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        NotificationCenter.default.post(name: .mapMindStopBackend, object: nil)
    }
}

extension Notification.Name {
    static let mapMindStopBackend = Notification.Name("mapMindStopBackend")
}

struct ContentView: View {
    @StateObject private var backend = BackendService()

    var body: some View {
        Group {
            if let url = backend.url {
                MapMindWebView(url: url)
                    .ignoresSafeArea()
            } else if let error = backend.errorMessage {
                VStack(spacing: 16) {
                    Image(systemName: "exclamationmark.triangle")
                        .font(.system(size: 40))
                        .foregroundStyle(.orange)
                    Text("MapMind 无法启动")
                        .font(.title2.bold())
                    Text(error)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 420)
                    Button("重试") { backend.start() }
                }
                .padding(32)
            } else {
                ProgressView("正在启动 MapMind…")
                    .padding(32)
            }
        }
        .onAppear { backend.start() }
        .onReceive(NotificationCenter.default.publisher(for: .mapMindStopBackend)) { _ in
            backend.stop()
        }
    }
}
