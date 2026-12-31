import Foundation

@main
struct FileServerMain {
    static func main() throws {
        guard CommandLine.arguments.count == 3 else { exit(2) }
        let data = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let web = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
        let server = try LocalFileServer(dataDirectory: data, webRoot: web)
        try server.start { result in
            switch result {
            case .success(let url):
                print(url.absoluteString)
                fflush(stdout)
            case .failure(let error):
                fputs("\(error)\n", stderr)
                exit(1)
            }
        }
        withExtendedLifetime(server) { dispatchMain() }
    }
}
