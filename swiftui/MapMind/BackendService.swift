import AppKit
import Foundation

@MainActor
final class BackendService: ObservableObject {
    @Published private(set) var url: URL?
    @Published private(set) var errorMessage: String?

    private var process: Process?
    private let dataDirectory: URL

    init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        dataDirectory = support.appendingPathComponent("MapMind/data", isDirectory: true)
        try? FileManager.default.createDirectory(at: dataDirectory, withIntermediateDirectories: true)
    }

    func start() {
        guard process == nil else { return }
        errorMessage = nil

        do {
            let root = try locateProjectRoot()
            let node = try locateNode()
            let server = root.appendingPathComponent("server.mjs")
            guard FileManager.default.fileExists(atPath: server.path) else {
                throw BackendError.missingServer(server.path)
            }

            let task = Process()
            task.executableURL = node
            task.arguments = [server.path, "--port", "0", "--data", dataDirectory.path]
            task.currentDirectoryURL = root

            let output = Pipe()
            task.standardOutput = output
            task.standardError = output
            task.terminationHandler = { [weak self] finished in
                Task { @MainActor in
                    guard let self else { return }
                    if self.process === finished {
                        self.process = nil
                        if self.url == nil {
                            self.errorMessage = "本地服务已退出（代码 \(finished.terminationStatus)）。"
                        }
                    }
                }
            }

            try task.run()
            process = task

            output.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let data = handle.availableData
                guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
                if let match = try? #/http://127\.0\.0\.1:(\d+)/#.firstMatch(in: text),
                   let port = Int(match.1) {
                    Task { @MainActor in
                        self?.url = URL(string: "http://127.0.0.1:\(port)/")
                    }
                }
            }
        } catch {
            errorMessage = "无法启动 MapMind 本地服务：\(error.localizedDescription)\n请确认已安装 Node.js，或在运行时设置 MAPMIND_ROOT 与 MAPMIND_NODE。"
        }
    }

    func stop() {
        process?.terminationHandler = nil
        if let process, process.isRunning {
            process.terminate()
        }
        process = nil
    }

    func revealDataDirectory() {
        NSWorkspace.shared.selectFile(nil, inFileViewerRootedAtPath: dataDirectory.path)
    }

    private func locateProjectRoot() throws -> URL {
        let fileManager = FileManager.default
        let candidates: [URL?] = [
            ProcessInfo.processInfo.environment["MAPMIND_ROOT"].map { URL(fileURLWithPath: $0, isDirectory: true) },
            Bundle.main.resourceURL?.appendingPathComponent("Web", isDirectory: true),
            Bundle.main.bundleURL.deletingLastPathComponent(),
            URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent(),
        ]
        for candidate in candidates.compactMap({ $0 }) {
            var directory = candidate
            for _ in 0..<6 {
                if fileManager.fileExists(atPath: directory.appendingPathComponent("server.mjs").path) {
                    return directory
                }
                let parent = directory.deletingLastPathComponent()
                if parent == directory { break }
                directory = parent
            }
        }
        throw BackendError.missingRoot
    }

    private func locateNode() throws -> URL {
        let fileManager = FileManager.default
        if let custom = ProcessInfo.processInfo.environment["MAPMIND_NODE"],
           fileManager.isExecutableFile(atPath: custom) {
            return URL(fileURLWithPath: custom)
        }

        var directories = (ProcessInfo.processInfo.environment["PATH"] ?? "")
            .split(separator: ":")
            .map { URL(fileURLWithPath: String($0), isDirectory: true) }
        directories.append(contentsOf: [
            URL(fileURLWithPath: "/opt/homebrew/bin"),
            URL(fileURLWithPath: "/usr/local/bin"),
        ])
        let home = fileManager.homeDirectoryForCurrentUser
        let nvm = home.appendingPathComponent(".nvm/versions/node", isDirectory: true)
        if let versions = try? fileManager.contentsOfDirectory(at: nvm, includingPropertiesForKeys: nil) {
            directories.append(contentsOf: versions.sorted { $0.lastPathComponent > $1.lastPathComponent }
                .map { $0.appendingPathComponent("bin", isDirectory: true) })
        }
        for directory in directories {
            let node = directory.appendingPathComponent("node")
            if fileManager.isExecutableFile(atPath: node.path) {
                return node
            }
        }
        throw BackendError.missingNode
    }
}

private enum BackendError: LocalizedError {
    case missingRoot
    case missingNode
    case missingServer(String)

    var errorDescription: String? {
        switch self {
        case .missingRoot: return "找不到 MapMind 项目目录（需要 server.mjs）。"
        case .missingNode: return "找不到 Node.js 可执行文件。"
        case .missingServer(let path): return "找不到本地服务脚本：\(path)"
        }
    }
}
