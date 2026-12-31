import AppKit
import Foundation

@MainActor
final class BackendService: ObservableObject {
    @Published private(set) var url: URL?
    @Published private(set) var errorMessage: String?

    private var server: LocalFileServer?
    private let dataDirectory: URL

    init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        dataDirectory = support.appendingPathComponent("MapMind/data", isDirectory: true)
    }

    func start() {
        guard server == nil else { return }
        errorMessage = nil
        do {
            guard let root = Bundle.main.resourceURL?.appendingPathComponent("Web", isDirectory: true),
                  FileManager.default.fileExists(atPath: root.appendingPathComponent("index.html").path) else {
                throw BackendError.missingResources
            }
            let service = try LocalFileServer(dataDirectory: dataDirectory, webRoot: root)
            server = service
            try service.start { [weak self, weak service] result in
                Task { @MainActor in
                    guard let self, let service, self.server === service else { return }
                    switch result {
                    case .success(let url): self.url = url
                    case .failure(let error):
                        self.stop()
                        self.errorMessage = "无法启动 MapMind 本地服务：\(error.localizedDescription)"
                    }
                }
            }
        } catch {
            stop()
            errorMessage = "无法启动 MapMind 本地服务：\(error.localizedDescription)"
        }
    }

    func stop() {
        server?.stop()
        server = nil
        url = nil
    }
}

private enum BackendError: LocalizedError {
    case missingResources
    var errorDescription: String? { "找不到内置画布资源。" }
}
