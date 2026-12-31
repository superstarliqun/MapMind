import AppKit
import SwiftUI
@preconcurrency import WebKit

struct MapMindWebView: NSViewRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator {
        Coordinator(origin: url)
    }

    func makeNSView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        let macWindow = WKUserScript(
            source: "window.mapMindNative = true; document.documentElement.setAttribute('data-mac-window', '');",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        configuration.userContentController.addUserScript(macWindow)
        configuration.userContentController.add(context.coordinator, name: "mapMindSave")
        configuration.userContentController.add(context.coordinator, name: "mapMindPrint")

        let webView = DraggableWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.autoresizingMask = [.width, .height]
        Coordinator.activeViews.add(webView)
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {
        if let current = nsView.url,
           current.scheme == url.scheme && current.host == url.host && current.port == url.port { return }
        if nsView.url != nil { nsView.load(URLRequest(url: url)) }
    }

    static func dismantleNSView(_ nsView: WKWebView, coordinator: Coordinator) {
        Coordinator.activeViews.remove(nsView)
        nsView.configuration.userContentController.removeScriptMessageHandler(forName: "mapMindSave")
        nsView.configuration.userContentController.removeScriptMessageHandler(forName: "mapMindPrint")
        nsView.navigationDelegate = nil
        nsView.uiDelegate = nil
    }
}

final class DraggableWebView: WKWebView {
    // Matches the top padding of the library header row (16px) so toolbar controls stay clickable.
    private let dragHeight: CGFloat = 16

    override func mouseDown(with event: NSEvent) {
        if let window, event.locationInWindow.y >= window.frame.height - dragHeight {
            if event.clickCount == 2 {
                window.zoom(nil)
            } else {
                window.performDrag(with: event)
            }
        } else {
            super.mouseDown(with: event)
        }
    }
}

@MainActor
final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    static let activeViews = NSHashTable<WKWebView>.weakObjects()
    private let origin: URL

    init(origin: URL) {
        self.origin = origin
        super.init()
    }

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let target = navigationAction.request.url, target.scheme == "blob" || target.scheme == "data" {
            decisionHandler(navigationAction.shouldPerformDownload ? .download : .allow)
            return
        }
        if let target = navigationAction.request.url, isAllowed(target) {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let scheme = navigationResponse.response.url?.scheme
        if navigationResponse.isForMainFrame && (!navigationResponse.canShowMIMEType || scheme == "blob" || scheme == "data") {
            decisionHandler(.download)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView,
                 navigationResponse: WKNavigationResponse,
                 didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload,
                  decideDestinationUsing response: URLResponse,
                  suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first!
        let save: (String) -> Void = { rawName in
            let cleaned = rawName.components(separatedBy: CharacterSet(charactersIn: "/\\:\0\n\r")).joined(separator: "_")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let requested = cleaned.isEmpty ? suggestedFilename : cleaned
            var destination = downloads.appendingPathComponent(requested)
            let base = destination.deletingPathExtension().lastPathComponent
            let ext = destination.pathExtension
            var index = 1
            while FileManager.default.fileExists(atPath: destination.path) {
                destination = downloads.appendingPathComponent("\(base)-\(index).\(ext)")
                index += 1
            }
            completionHandler(destination)
        }
        if let webView = Coordinator.activeViews.allObjects.first as? WKWebView {
            webView.evaluateJavaScript("window.__mapMindDownloadName || ''") { result, _ in
                save(result as? String ?? "")
            }
        } else {
            save("")
        }
    }

    func webView(_ webView: WKWebView,
                 runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = [.json]
        panel.begin { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "mapMindPrint" {
            guard let webView = message.webView ?? Coordinator.activeViews.allObjects.first as? WKWebView else { return }
            let operation = webView.printOperation(with: NSPrintInfo.shared)
            operation.showsPrintPanel = true
            operation.showsProgressPanel = true
            if let window = webView.window {
                operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
            } else {
                operation.run()
            }
            return
        }
        guard message.name == "mapMindSave",
              let payload = message.body as? [String: Any],
              let name = payload["name"] as? String,
              let base64 = payload["base64"] as? String,
              let data = Data(base64Encoded: base64),
              let webView = message.webView ?? Coordinator.activeViews.allObjects.first as? WKWebView else { return }
        let destinationName = name.components(separatedBy: CharacterSet(charactersIn: "/\\:\0\n\r")).joined(separator: "_")
        let panel = NSSavePanel()
        panel.nameFieldStringValue = destinationName.isEmpty ? "MapMind-export" : destinationName
        panel.canCreateDirectories = true
        let finish: (NSApplication.ModalResponse) -> Void = { response in
            guard response == .OK, let url = panel.url else { return }
            do {
                try data.write(to: url, options: .atomic)
                let escaped = destinationName
                    .replacingOccurrences(of: "\\", with: "\\\\")
                    .replacingOccurrences(of: "\"", with: "\\\"")
                    .replacingOccurrences(of: "\n", with: " ")
                webView.evaluateJavaScript("window.__mapMindExportSaved?.(\"\(escaped)\")", completionHandler: nil)
            } catch {
                let alert = NSAlert()
                alert.alertStyle = .warning
                alert.messageText = "导出失败。"
                alert.informativeText = error.localizedDescription
                alert.beginSheetModal(for: webView.window!, completionHandler: nil)
            }
        }
        if let window = webView.window {
            panel.beginSheetModal(for: window, completionHandler: finish)
        } else {
            finish(panel.runModal())
        }
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = "MapMind"
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        alert.beginSheetModal(for: webView.window!) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "MapMind"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: webView.window!) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    private func isAllowed(_ url: URL) -> Bool {
        guard let scheme = url.scheme, let host = url.host, let port = url.port else { return false }
        return scheme == origin.scheme && host == origin.host && port == origin.port
    }
}
