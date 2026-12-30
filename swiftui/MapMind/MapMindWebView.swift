import SwiftUI
@preconcurrency import WebKit

@MainActor
final class WebViewModel: ObservableObject {
    weak var webView: WKWebView?
    private var baseURL: URL?

    func setBaseURL(_ url: URL?) {
        baseURL = url
    }

    func load(_ url: URL) {
        baseURL = url
        webView?.load(URLRequest(url: url))
    }

    func reload() {
        if let baseURL {
            load(baseURL)
        } else {
            webView?.reload()
        }
    }

    func goHome() {
        guard let baseURL else { return }
        webView?.evaluateJavaScript("window.prepareDesktopClose?.() ?? true") { _, _ in
            Task { @MainActor in self.load(baseURL) }
        }
    }
}

struct MapMindWebView: NSViewRepresentable {
    let url: URL
    @ObservedObject var model: WebViewModel

    func makeCoordinator() -> Coordinator {
        Coordinator(origin: url)
    }

    func makeNSView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.autoresizingMask = [.width, .height]
        model.webView = webView
        model.load(url)
        return webView
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {
        model.setBaseURL(url)
    }

    static func dismantleNSView(_ nsView: WKWebView, coordinator: Coordinator) {
        nsView.navigationDelegate = nil
        nsView.uiDelegate = nil
    }
}

@MainActor
final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let origin: URL

    init(origin: URL) {
        self.origin = origin
        super.init()
    }

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let target = navigationAction.request.url, isAllowed(target) {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if navigationResponse.isForMainFrame && !navigationResponse.canShowMIMEType {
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
        var destination = downloads.appendingPathComponent(suggestedFilename)
        let base = destination.deletingPathExtension().lastPathComponent
        let ext = destination.pathExtension
        var index = 1
        while FileManager.default.fileExists(atPath: destination.path) {
            destination = downloads.appendingPathComponent("\(base)-\(index).\(ext)")
            index += 1
        }
        completionHandler(destination)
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
