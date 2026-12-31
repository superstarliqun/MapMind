import AppKit
import WebKit

// Runs the bundled web frontend against a disposable Swift file service in the system WebView.
@MainActor
private final class Smoke: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    private var server: LocalFileServer?
    private var view: WKWebView?
    private var window: NSWindow?
    private var testStarted = false
    let root: URL
    let data: URL

    init(root: URL, data: URL) {
        self.root = root
        self.data = data
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 35) { self.finish(false, "WebView test timed out") }
        do {
            let server = try LocalFileServer(dataDirectory: data, webRoot: root)
            self.server = server
            try server.start { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let url):
                        let config = WKWebViewConfiguration()
                        config.websiteDataStore = .nonPersistent()
                        config.userContentController.addUserScript(WKUserScript(
                            source: "window.mapMindNative = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true
                        ))
                        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 1000, height: 700), configuration: config)
                        view.navigationDelegate = self
                        self.view = view
                        let window = NSWindow(contentRect: view.frame, styleMask: [.titled], backing: .buffered, defer: false)
                        window.contentView = view
                        self.window = window
                        view.load(URLRequest(url: url))
                    case .failure(let error): self.finish(false, error.localizedDescription)
                    }
                }
            }
        } catch { finish(false, error.localizedDescription) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !testStarted else { return }
        testStarted = true
        webView.callAsyncJavaScript("""
            const waitFor = async (predicate) => {
              for (let step = 0; step < 150; step++) {
                if (predicate()) return;
                await new Promise(resolve => setTimeout(resolve, 60));
              }
              throw Error("Timed out waiting for editor state");
            };
            await waitFor(() => document.documentElement.dataset.ready === "true");
            const before = await (await fetch("/api/maps")).json();
            if (before.maps.length !== 0) throw Error("Unexpected seeded map");
            document.getElementById("library-blank").click();
            await waitFor(() => !document.getElementById("workspace").hidden);
            const title = document.getElementById("document-title");
            title.value = "Swift WebView 保存验收";
            title.dispatchEvent(new Event("change", {bubbles: true}));
            if (!await window.prepareDesktopClose()) throw Error("Save reported failure");
            const listing = await (await fetch("/api/maps")).json();
            if (listing.maps.length !== 1 || listing.maps[0].title !== title.value) throw Error("Title was not saved");
            const saved = await (await fetch("/api/maps/" + listing.maps[0].file)).json();
            if (saved.document.root.text !== "中心主题") throw Error("Saved map was invalid");
            return true;
            """, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value): self.finish((value as? Bool) == true, "WebView new map, save, and readback checked")
            case .failure(let error): self.finish(false, error.localizedDescription)
            }
        }
    }

    private func finish(_ success: Bool, _ message: String) {
        print(message)
        server?.stop()
        exit(success ? 0 : 1)
    }
}

@main
private struct WebViewSmoke {
    @MainActor
    static func main() {
        guard CommandLine.arguments.count == 3 else { exit(2) }
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let smoke = Smoke(root: URL(fileURLWithPath: CommandLine.arguments[1]), data: URL(fileURLWithPath: CommandLine.arguments[2]))
        app.delegate = smoke
        withExtendedLifetime(smoke) { app.run() }
    }
}
