import SwiftUI

@main
struct MapMindApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            ContentView()
                .frame(minWidth: 440, minHeight: 480)
        }
        .defaultSize(width: 1440, height: 900)
        .windowStyle(.titleBar)
        .commands {
            CommandGroup(replacing: .newItem) { }
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillTerminate(_ notification: Notification) {
        NotificationCenter.default.post(name: .mapMindStopBackend, object: nil)
    }
}

extension Notification.Name {
    static let mapMindStopBackend = Notification.Name("mapMindStopBackend")
}

struct ContentView: View {
    @StateObject private var backend = BackendService()
    @StateObject private var webModel = WebViewModel()

    var body: some View {
        Group {
            if let url = backend.url {
                MapMindWebView(url: url, model: webModel)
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
                    HStack {
                        Button("重试") { backend.start() }
                        Button("打开数据目录") { backend.revealDataDirectory() }
                    }
                }
                .padding(32)
            } else {
                ProgressView("正在启动 MapMind…")
                    .padding(32)
            }
        }
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button {
                    webModel.goHome()
                } label: {
                    Label("我的导图", systemImage: "house")
                }
                .disabled(backend.url == nil)

                Button {
                    webModel.reload()
                } label: {
                    Label("刷新", systemImage: "arrow.clockwise")
                }
                .disabled(backend.url == nil)

                Button {
                    backend.revealDataDirectory()
                } label: {
                    Label("数据目录", systemImage: "folder")
                }
            }
        }
        .onAppear { backend.start() }
        .onReceive(NotificationCenter.default.publisher(for: .mapMindStopBackend)) { _ in
            backend.stop()
        }
    }
}
