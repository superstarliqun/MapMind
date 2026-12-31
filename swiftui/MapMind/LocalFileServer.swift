import Foundation
import Network
import CoreFoundation

private struct ServiceError: LocalizedError {
    let status: Int
    let message: String
    init(_ status: Int, _ message: String) { self.status = status; self.message = message }
    var errorDescription: String? { message }
}

private let maxBody = 5_000_000
private let maxHeaders = 64 * 1024

private struct Request {
    let method: String
    let path: String
    let headers: [String: String]
    let body: Data
}

private struct Response {
    let status: Int
    let type: String
    let body: Data

    static func json(_ status: Int, _ value: Any) throws -> Response {
        Response(status: status, type: "application/json; charset=utf-8",
                 body: try JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]))
    }

    static func failure(_ error: Error) -> Response {
        let known = error as? ServiceError
        let status = known?.status ?? 500
        let message = status < 500 ? known!.message : "本地文件服务发生错误。"
        return (try? json(status, ["error": message])) ??
            Response(status: 500, type: "text/plain; charset=utf-8", body: Data("本地文件服务发生错误。".utf8))
    }

    func encoded(headOnly: Bool) -> Data {
        let descriptions = [200: "OK", 201: "Created", 400: "Bad Request", 403: "Forbidden",
                            404: "Not Found", 405: "Method Not Allowed", 413: "Payload Too Large",
                            415: "Unsupported Media Type", 422: "Unprocessable Content", 500: "Internal Server Error"]
        var data = Data("""
HTTP/1.1 \(status) \(descriptions[status] ?? "Error")\r
Content-Type: \(type)\r
Content-Length: \(body.count)\r
Cache-Control: no-store\r
X-Content-Type-Options: nosniff\r
Connection: close\r
\r

""".utf8)
        if !headOnly { data.append(body) }
        return data
    }
}

// Each request is processed on one serial queue, including writes and moves.
final class LocalFileServer {
    private let queue = DispatchQueue(label: "app.mapmind.files")
    private let store: FileLibrary
    private let webRoot: URL
    private var listener: NWListener?
    private var connections: [ObjectIdentifier: HTTPConnection] = [:]

    init(dataDirectory: URL, webRoot: URL) throws {
        store = try FileLibrary(dataDirectory)
        self.webRoot = webRoot
    }

    func start(onReady: @escaping (Result<URL, Error>) -> Void) throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        let listener = try NWListener(using: parameters)
        self.listener = listener
        listener.stateUpdateHandler = { [weak listener] state in
            switch state {
            case .ready:
                if let port = listener?.port,
                   let url = URL(string: "http://127.0.0.1:\(port.rawValue)/") { onReady(.success(url)) }
            case .failed(let error): onReady(.failure(error))
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            let id = ObjectIdentifier(connection)
            let handler = HTTPConnection(connection: connection, queue: self.queue, handle: { [weak self] request in
                guard let self else { throw ServiceError(500, "文件服务已关闭。") }
                return try self.route(request)
            }, finished: { [weak self] in self?.connections.removeValue(forKey: id) })
            self.connections[id] = handler
            handler.start()
        }
        listener.start(queue: queue)
    }

    func stop() {
        queue.sync {
            listener?.cancel()
            listener = nil
            for connection in connections.values { connection.cancel() }
            connections.removeAll()
        }
    }

    private func route(_ request: Request) throws -> Response {
        // No cross-origin writes or DNS rebinding; all requests are addressed to this private loopback port.
        guard let port = listener?.port else { throw ServiceError(500, "文件服务已关闭。") }
        let host = "127.0.0.1:\(port.rawValue)"
        guard request.headers["host"] == host,
              request.headers["origin"].map({ $0 == "http://\(host)" }) ?? true,
              request.headers["sec-fetch-site"] != "cross-site" else {
            throw ServiceError(403, "无法访问桌面文件服务。")
        }
        if request.path.hasPrefix("/api/") { return try store.handle(request) }
        guard ["GET", "HEAD"].contains(request.method) else { throw ServiceError(405, "不支持请求方法。") }
        let file: String
        if request.path == "/" || request.path == "/index.html" {
            file = "index.html"
        } else if request.path.hasPrefix("/assets/") {
            let name = String(request.path.dropFirst("/assets/".count))
            guard name.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]*$", options: .regularExpression) != nil,
                  !name.contains("..") else { throw ServiceError(404, "页面不存在。") }
            file = "assets/\(name)"
        } else {
            throw ServiceError(404, "页面不存在。")
        }
        let type: String
        switch (file as NSString).pathExtension {
        case "html": type = "text/html"
        case "css": type = "text/css"
        case "svg": type = "image/svg+xml"
        case "json": type = "application/json"
        case "png": type = "image/png"
        case "woff2": type = "font/woff2"
        default: type = "text/javascript"
        }
        return Response(status: 200, type: "\(type); charset=utf-8",
                        body: try Data(contentsOf: webRoot.appendingPathComponent(file)))
    }
}

// One HTTP/1.1 request per connection. Both fixed-size and chunked request bodies
// are accepted, with bounded headers and a bounded decoded body.
private final class HTTPConnection {
    private let connection: NWConnection
    private let queue: DispatchQueue
    private let handle: (Request) throws -> Response
    private let finished: () -> Void
    private var buffer = Data()
    private var sent = false
    private var timeout: DispatchWorkItem?
    private let separator = Data("\r\n\r\n".utf8)
    private let newline = Data("\r\n".utf8)

    init(connection: NWConnection, queue: DispatchQueue, handle: @escaping (Request) throws -> Response,
         finished: @escaping () -> Void) {
        self.connection = connection
        self.queue = queue
        self.handle = handle
        self.finished = finished
    }

    func start() {
        connection.stateUpdateHandler = { [weak self] state in
            switch state {
            case .failed, .cancelled: self?.finish()
            default: break
            }
        }
        let timeout = DispatchWorkItem { [weak self] in self?.cancel(); self?.finish() }
        self.timeout = timeout
        queue.asyncAfter(deadline: .now() + 30, execute: timeout)
        connection.start(queue: queue)
        receive()
    }

    func cancel() { connection.cancel() }

    private func finish() {
        timeout?.cancel()
        connection.stateUpdateHandler = nil
        finished()
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] data, _, complete, error in
            guard let self, !self.sent else { return }
            if let data { self.buffer.append(data) }
            do {
                if self.buffer.count > maxBody + 2 * maxHeaders { throw ServiceError(413, "请求内容超过 5 MB。") }
                if let request = try self.parse() {
                    let response: Response
                    do { response = try self.handle(request) } catch { response = .failure(error) }
                    self.send(response, headOnly: request.method == "HEAD")
                } else if complete || error != nil {
                    self.send(.failure(ServiceError(400, "请求已中断。")))
                } else {
                    self.receive()
                }
            } catch { self.send(.failure(error)) }
        }
    }

    private func send(_ response: Response, headOnly: Bool = false) {
        guard !sent else { return }
        sent = true
        connection.send(content: response.encoded(headOnly: headOnly), completion: .contentProcessed { [weak self] _ in
            self?.cancel()
            self?.finish()
        })
    }

    private func parse() throws -> Request? {
        guard let end = buffer.range(of: separator) else {
            if buffer.count > maxHeaders { throw ServiceError(400, "请求头无效。") }
            return nil
        }
        guard end.lowerBound <= maxHeaders,
              let header = String(data: buffer[..<end.lowerBound], encoding: .utf8) else {
            throw ServiceError(400, "请求头无效。")
        }
        let lines = header.components(separatedBy: "\r\n")
        let start = lines[0].split(separator: " ")
        guard start.count == 3, start[1].hasPrefix("/"), !start[1].hasPrefix("//"),
              let url = URLComponents(string: String(start[1])) else { throw ServiceError(400, "请求地址无效。") }
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { throw ServiceError(400, "请求头无效。") }
            let key = line[..<colon].lowercased()
            let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            if headers[key] != nil && ["host", "content-length", "transfer-encoding"].contains(key) {
                throw ServiceError(400, "请求头重复。")
            }
            headers[key] = value
        }
        let bodyStart = end.upperBound
        let body: Data
        if let encoding = headers["transfer-encoding"] {
            guard encoding.lowercased() == "chunked", headers["content-length"] == nil else {
                throw ServiceError(400, "请求编码无效。")
            }
            guard let decoded = try decodeChunks(from: bodyStart) else { return nil }
            body = decoded
        } else {
            let raw = headers["content-length"] ?? "0"
            guard let size = Int(raw), size >= 0 else { throw ServiceError(400, "请求长度无效。") }
            guard size <= maxBody else { throw ServiceError(413, "请求内容超过 5 MB。") }
            guard buffer.count - bodyStart >= size else { return nil }
            body = Data(buffer[bodyStart..<(bodyStart + size)])
        }
        return Request(method: String(start[0]), path: url.percentEncodedPath, headers: headers, body: body)
    }

    private func decodeChunks(from start: Int) throws -> Data? {
        var position = start
        var result = Data()
        while position < buffer.count {
            guard let line = buffer.range(of: newline, in: position..<buffer.count) else { return nil }
            guard let sizeText = String(data: buffer[position..<line.lowerBound], encoding: .ascii),
                  let size = Int(sizeText.split(separator: ";", maxSplits: 1).first ?? "", radix: 16),
                  size >= 0 else { throw ServiceError(400, "请求编码无效。") }
            position = line.upperBound
            guard size <= maxBody - result.count else { throw ServiceError(413, "请求内容超过 5 MB。") }
            if size == 0 {
                if buffer.count - position >= 2, buffer[position..<(position + 2)] == newline { return result }
                return buffer.range(of: separator, in: position..<buffer.count) == nil ? nil : result
            }
            guard buffer.count - position >= size + 2 else { return nil }
            let end = position + size
            guard buffer[end..<(end + 2)] == newline else { throw ServiceError(400, "请求编码无效。") }
            result.append(buffer[position..<end])
            position = end + 2
        }
        return nil
    }
}

private final class FileLibrary {
    private let fm = FileManager.default
    private let dataDirectory: URL
    private let trash: URL
    private let marker: URL
    private let formatter: DateFormatter

    init(_ dataDirectory: URL) throws {
        self.dataDirectory = dataDirectory
        trash = dataDirectory.appendingPathComponent(".trash", isDirectory: true)
        marker = dataDirectory.appendingPathComponent(".library-initialized")
        formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        try fm.createDirectory(at: dataDirectory, withIntermediateDirectories: true)
        try fm.createDirectory(at: trash, withIntermediateDirectories: true)
    }

    private func validName(_ file: String) -> Bool {
        !file.contains("..") && file.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]*\\.json$", options: .regularExpression) != nil
    }

    private func filename(_ segment: String) throws -> String {
        guard let file = segment.removingPercentEncoding, validName(file) else { throw ServiceError(400, "文件名无效。") }
        return file
    }

    private func exists(_ url: URL) -> Bool { fm.fileExists(atPath: url.path) }

    private func regularFile(_ url: URL) throws -> Bool {
        (try fm.attributesOfItem(atPath: url.path)[.type] as? FileAttributeType) == .typeRegular
    }

    private func modified(_ url: URL) throws -> Double {
        let attributes = try fm.attributesOfItem(atPath: url.path)
        return (attributes[.modificationDate] as? Date ?? Date()).timeIntervalSince1970 * 1000
    }

    private func validate(_ value: Any) throws -> [String: Any] {
        guard let doc = value as? [String: Any] else { throw ServiceError(400, "导图文档必须是 JSON 对象。") }
        guard let version = doc["version"] as? NSNumber, CFGetTypeID(version) != CFBooleanGetTypeID(),
              version.doubleValue == 1 else { throw ServiceError(400, "仅支持 MapMind 版本 1 的导图 JSON。") }
        guard let title = doc["title"] as? String, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              title.utf16.count <= 60 else { throw ServiceError(400, "导图标题无效。") }
        guard let layout = doc["layout"] as? String, ["right", "balanced"].contains(layout) else {
            throw ServiceError(400, "导图布局无效。")
        }
        guard let root = doc["root"] as? [String: Any], root["id"] is String else {
            throw ServiceError(400, "导图中的主题数据无效。")
        }
        if let free = doc["free"], !(free is [Any]) { throw ServiceError(400, "自由节点数据无效。") }
        if let relations = doc["relations"], !(relations is [Any]) { throw ServiceError(400, "关系线数据无效。") }
        return doc
    }

    private func jsonBody(_ body: Data, missing: String) throws -> Any {
        guard let text = String(data: body, encoding: .utf8), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw ServiceError(400, missing)
        }
        do { return try JSONSerialization.jsonObject(with: body, options: [.fragmentsAllowed]) }
        catch { throw ServiceError(400, "JSON 格式错误。") }
    }

    private func read(_ url: URL) throws -> [String: Any] {
        guard exists(url), try regularFile(url) else { throw ServiceError(404, "文件不存在。") }
        let data = try Data(contentsOf: url)
        let value: Any
        do { value = try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) }
        catch { throw ServiceError(422, "JSON 格式错误。") }
        return try validate(value)
    }

    private func write(_ doc: [String: Any], to url: URL) throws {
        var data = try JSONSerialization.data(withJSONObject: doc, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        data.append(0x0a)
        try data.write(to: url, options: .atomic)
    }

    private func uniqueName(in directory: URL, file: String) -> String {
        if !exists(directory.appendingPathComponent(file)) { return file }
        let base = String(file.dropLast(5))
        for index in 1..<1000 {
            let name = "\(base)-\(index).json"
            if !exists(directory.appendingPathComponent(name)) { return name }
        }
        return "\(base)-\(UUID().uuidString).json"
    }

    private func listing(_ directory: URL) throws -> [String: Any] {
        var maps: [[String: Any]] = []
        var invalid: [[String: String]] = []
        for url in try fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil).sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
            let name = url.lastPathComponent
            guard validName(name), (try? regularFile(url)) == true else { continue }
            do {
                let doc = try read(url)
                maps.append(["file": name, "title": doc["title"]!, "modified": try modified(url)])
            } catch { invalid.append(["file": name, "reason": error.localizedDescription]) }
        }
        maps.sort { ($0["modified"] as? Double ?? 0) > ($1["modified"] as? Double ?? 0) }
        return ["maps": maps, "invalid": invalid]
    }

    private func require(_ request: Request, _ method: String) throws {
        guard request.method == method else { throw ServiceError(405, "不支持的请求方法。") }
    }

    private func move(_ name: String, from: URL, to: URL, missing: String) throws -> Response {
        let source = from.appendingPathComponent(name)
        guard exists(source), try regularFile(source) else { throw ServiceError(404, missing) }
        let file = uniqueName(in: to, file: name)
        let destination = to.appendingPathComponent(file)
        try fm.moveItem(at: source, to: destination)
        return try .json(200, ["file": file, "modified": modified(destination)])
    }

    func handle(_ request: Request) throws -> Response {
        let parts = request.path.split(separator: "/", omittingEmptySubsequences: false)
        if request.path == "/api/maps" {
            if request.method == "GET" {
                var result = try listing(dataDirectory)
                result["initialized"] = exists(marker)
                result["directory"] = dataDirectory.standardizedFileURL.path
                result["trashDirectory"] = trash.standardizedFileURL.path
                return try .json(200, result)
            }
            try require(request, "POST")
            let doc = try validate(jsonBody(request.body, missing: "缺少导图内容。"))
            let date = formatter.string(from: Date())
            for _ in 0..<20 {
                let file = "map-\(date)-\(String(format: "%04x", UInt16.random(in: 0...UInt16.max))).json"
                let target = dataDirectory.appendingPathComponent(file)
                if exists(target) { continue }
                try write(doc, to: target)
                return try .json(201, ["file": file, "modified": modified(target)])
            }
            throw ServiceError(500, "无法生成唯一的文件名。")
        }
        if parts.count == 4, parts[2] == "maps" {
            let file = try filename(String(parts[3]))
            let target = dataDirectory.appendingPathComponent(file)
            if request.method == "GET" {
                let doc = try read(target)
                return try .json(200, ["file": file, "modified": modified(target), "document": doc])
            }
            try require(request, "PUT")
            guard exists(target), try regularFile(target) else { throw ServiceError(404, "data 中的文件不存在。") }
            try write(validate(jsonBody(request.body, missing: "缺少导图内容。")), to: target)
            return try .json(200, ["file": file, "modified": modified(target)])
        }
        if parts.count == 5, parts[2] == "maps", parts[4] == "trash" {
            try require(request, "POST")
            return try move(filename(String(parts[3])), from: dataDirectory, to: trash, missing: "data 中的文件不存在。")
        }
        if request.path == "/api/trash" {
            try require(request, "GET")
            return try .json(200, listing(trash))
        }
        if request.path == "/api/trash/purge" {
            try require(request, "POST")
            guard request.headers["content-type"]?.split(separator: ";").first?.trimmingCharacters(in: .whitespaces).lowercased() == "application/json" else {
                throw ServiceError(415, "请使用 JSON 提交删除清单。")
            }
            let payload = try jsonBody(request.body, missing: "缺少要删除的文件清单。") as? [String: Any]
            guard let files = payload?["files"] as? [String], !files.isEmpty, files.allSatisfy(validName) else {
                throw ServiceError(400, "要删除的文件清单无效。")
            }
            if !exists(marker) { try Data().write(to: marker, options: .atomic) }
            var seen = Set<String>(), removed: [String] = [], failed: [String] = []
            for file in files where seen.insert(file).inserted {
                let target = trash.appendingPathComponent(file)
                do {
                    guard try regularFile(target) else { failed.append(file); continue }
                    try fm.removeItem(at: target)
                    removed.append(file)
                } catch {
                    let ns = error as NSError
                    if (ns.domain == NSCocoaErrorDomain && [NSFileNoSuchFileError, NSFileReadNoSuchFileError].contains(ns.code)) ||
                        (ns.domain == NSPOSIXErrorDomain && ns.code == Int(ENOENT)) {
                        removed.append(file)
                    } else { failed.append(file) }
                }
            }
            return try .json(200, ["removed": removed, "failed": failed])
        }
        if parts.count == 5, parts[2] == "trash", parts[4] == "restore" {
            try require(request, "POST")
            return try move(filename(String(parts[3])), from: trash, to: dataDirectory, missing: "回收站中的文件不存在。")
        }
        throw ServiceError(404, "接口不存在。")
    }
}
