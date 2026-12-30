# MapMind SwiftUI 封装（macOS）

`swiftui/MapMind.xcodeproj` 是 macOS SwiftUI 壳：通过 `WKWebView` 承载仓库根目录现有的网页前端，由 Swift 启动并管理 `server.mjs` 本地文件服务。导图数据保存在 `~/Library/Application Support/MapMind/data/`，与 Electron 桌面版共用。

## 使用

1. 无需 Xcode：在仓库根目录执行 `./swiftui/build.sh`，使用系统自带的 CommandLineTools（`swiftc` + `codesign`）生成并临时签名 `swiftui/build/MapMind.app`，双击即可运行（需 macOS 13+ 和 Node.js）。也可传入自定义输出路径：`./swiftui/build.sh /path/to/MapMind.app`。
2. 或用 Xcode 打开 `swiftui/MapMind.xcodeproj`，选择 `MapMind` scheme 运行（需完整 Xcode）。
3. 构建时会自动把根目录的 `server.mjs`、`index.html`、`styles.css`、`model.js`、`annotations.js`、`map-export.js`、`app.js` 复制到 app bundle 的 `Contents/Resources/Web`；Swift 优先使用这份内置资源。
4. 从源码目录直接运行时（例如 `swiftc` 编译出的可执行文件放在仓库内），壳会自动向上查找 `server.mjs`。

也可以通过环境变量指定路径：`MAPMIND_ROOT`（项目根目录）、`MAPMIND_NODE`（Node 可执行文件）。未设置时会自动在 `PATH`、`/opt/homebrew/bin`、`/usr/local/bin` 和 `~/.nvm/versions/node/*/bin` 中查找 `node`。

窗口采用隐藏标题栏，直接复用网页端 28px 深色标题栏与红绿灯留白，不附加原生工具栏；导入 JSON 会弹出原生文件选择面板，导出文件保存到「下载」目录。

## 关于 100MB 限制

仓库根目录的 `.gitignore` 已忽略 `dist/`、`node_modules/` 和 `/data/`。`dist/` 中的 `.dmg` / `.exe` 安装包单体 115–239MB，会被 GitHub 的 100MB 单文件限制拒绝，因此安装包不要提交到 Git，可通过 GitHub Releases 单独发布。
