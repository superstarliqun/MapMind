import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const maxBodyBytes = 5_000_000;
const filePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/;
const distDir = path.join(rootDir, "dist");
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
const staticFiles = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
]);
const assetPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function resolveStaticFile(pathname) {
  const file = staticFiles.get(pathname);
  if (file) return path.join(distDir, file);
  if (pathname.startsWith("/assets/")) {
    const name = pathname.slice("/assets/".length);
    if (!assetPattern.test(name) || name.includes("..")) return null;
    return path.join(distDir, "assets", name);
  }
  return null;
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function isValidFileName(name) {
  return typeof name === "string" && filePattern.test(name) && !name.includes("..");
}

function validateDocument(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    throw httpError(400, "导图文档必须是 JSON 对象。");
  }
  if (doc.version !== 1) throw httpError(400, "仅支持 MapMind 版本 1 的导图 JSON。");
  if (typeof doc.title !== "string" || !doc.title.trim() || doc.title.length > 60) {
    throw httpError(400, "导图标题无效。");
  }
  if (!["right", "balanced"].includes(doc.layout)) throw httpError(400, "导图布局无效。");
  if (!doc.root || typeof doc.root !== "object" || typeof doc.root.id !== "string") {
    throw httpError(400, "导图中的主题数据无效。");
  }
  if (doc.free !== undefined && !Array.isArray(doc.free)) throw httpError(400, "自由节点数据无效。");
  if (doc.relations !== undefined && !Array.isArray(doc.relations)) throw httpError(400, "关系线数据无效。");
  return doc;
}

function makeId() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const random = Math.random().toString(16).slice(2, 6).padEnd(4, "0");
  return `map-${stamp}-${random}.json`;
}

async function pathExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function uniqueFileName(directory, candidate) {
  if (!(await pathExists(path.join(directory, candidate)))) return candidate;
  const extension = path.extname(candidate);
  const base = candidate.slice(0, -extension.length);
  for (let index = 1; index < 1000; index += 1) {
    const next = `${base}-${index}${extension}`;
    if (!(await pathExists(path.join(directory, next)))) return next;
  }
  return `${base}-${Date.now()}${extension}`;
}

async function atomicWrite(target, content) {
  const temporary = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  await fs.writeFile(temporary, content, "utf8");
  try {
    await fs.rename(temporary, target);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

async function readDocument(file) {
  const source = await fs.readFile(file, "utf8");
  let doc;
  try {
    doc = JSON.parse(source);
  } catch {
    throw httpError(422, "JSON 格式错误。");
  }
  return validateDocument(doc);
}

async function listDirectory(directory) {
  const maps = [];
  const invalid = [];
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return { maps, invalid };
    throw error;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !isValidFileName(entry.name)) continue;
    const target = path.join(directory, entry.name);
    try {
      const source = await fs.readFile(target, "utf8");
      let doc;
      try {
        doc = validateDocument(JSON.parse(source));
      } catch (error) {
        invalid.push({ file: entry.name, reason: error.message });
        continue;
      }
      const stat = await fs.stat(target);
      maps.push({ file: entry.name, title: doc.title, modified: stat.mtimeMs });
    } catch (error) {
      invalid.push({ file: entry.name, reason: error.message });
    }
  }
  maps.sort((a, b) => b.modified - a.modified);
  return { maps, invalid };
}

async function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    request.on("data", (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > maxBodyBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (tooLarge) reject(httpError(413, "请求内容超过 5 MB。"));
      else resolve(Buffer.concat(chunks).toString("utf8"));
    });
    request.on("error", reject);
    request.on("aborted", () => reject(httpError(400, "请求已中断。")));
  });
}

async function readJsonBody(request, missingMessage) {
  const source = await readBody(request);
  if (!source.trim()) throw httpError(400, missingMessage);
  try {
    return JSON.parse(source);
  } catch {
    throw httpError(400, "JSON 格式错误。");
  }
}

async function readDocumentBody(request) {
  return validateDocument(await readJsonBody(request, "缺少导图内容。"));
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  response.end(body);
}

function sendError(response, error) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  const message = status >= 500 ? "本地文件服务发生错误。" : error.message;
  sendJson(response, status, { error: message });
  if (status >= 500) console.error(error);
}

async function handleApi(request, response, url, dataDir, trashDir) {
  const { pathname } = url;
  const method = request.method || "GET";
  const initializedMarker = path.join(dataDir, ".library-initialized");
  if (pathname === "/api/maps") {
    if (method === "GET") {
      const listing = await listDirectory(dataDir);
      sendJson(response, 200, {
        ...listing,
        initialized: await pathExists(initializedMarker),
        directory: dataDir,
        trashDirectory: trashDir,
      });
      return;
    }
    if (method === "POST") {
      const doc = await readDocumentBody(request);
      let file;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const candidate = makeId();
        if (!(await pathExists(path.join(dataDir, candidate)))) {
          file = candidate;
          break;
        }
      }
      if (!file) throw httpError(500, "无法生成唯一的文件名。");
      const target = path.join(dataDir, file);
      await atomicWrite(target, `${JSON.stringify(doc, null, 2)}\n`);
      const stat = await fs.stat(target);
      sendJson(response, 201, { file, modified: stat.mtimeMs });
      return;
    }
    throw httpError(405, "不支持的请求方法。");
  }

  const mapMatch = pathname.match(/^\/api\/maps\/([^/]+)$/);
  if (mapMatch) {
    const file = decodeURIComponent(mapMatch[1]);
    if (!isValidFileName(file)) throw httpError(400, "文件名无效。");
    const target = path.join(dataDir, file);
    if (method === "GET") {
      const doc = await readDocument(target);
      const stat = await fs.stat(target);
      sendJson(response, 200, { file, modified: stat.mtimeMs, document: doc });
      return;
    }
    if (method === "PUT") {
      if (!(await pathExists(target))) throw httpError(404, "data 中的文件不存在。");
      const doc = await readDocumentBody(request);
      await atomicWrite(target, `${JSON.stringify(doc, null, 2)}\n`);
      const stat = await fs.stat(target);
      sendJson(response, 200, { file, modified: stat.mtimeMs });
      return;
    }
    throw httpError(405, "不支持的请求方法。");
  }

  const trashMatch = pathname.match(/^\/api\/maps\/([^/]+)\/trash$/);
  if (trashMatch) {
    if (method !== "POST") throw httpError(405, "不支持的请求方法。");
    const file = decodeURIComponent(trashMatch[1]);
    if (!isValidFileName(file)) throw httpError(400, "文件名无效。");
    const source = path.join(dataDir, file);
    if (!(await pathExists(source))) throw httpError(404, "data 中的文件不存在。");
    const trashFile = await uniqueFileName(trashDir, file);
    const destination = path.join(trashDir, trashFile);
    await fs.rename(source, destination);
    const stat = await fs.stat(destination);
    sendJson(response, 200, { file: trashFile, modified: stat.mtimeMs });
    return;
  }

  if (pathname === "/api/trash") {
    if (method !== "GET") throw httpError(405, "不支持的请求方法。");
    sendJson(response, 200, await listDirectory(trashDir));
    return;
  }

  if (pathname === "/api/trash/purge") {
    if (method !== "POST") throw httpError(405, "不支持的请求方法。");
    const contentType = request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
    if (contentType !== "application/json") throw httpError(415, "请使用 JSON 提交删除清单。");
    const { files } = await readJsonBody(request, "缺少要删除的文件清单。") ?? {};
    if (!Array.isArray(files) || !files.length || !files.every(isValidFileName)) {
      throw httpError(400, "要删除的文件清单无效。");
    }
    // Keep an intentionally emptied library from being seeded again on restart.
    await fs.writeFile(initializedMarker, "", { flag: "a" });
    const removed = [];
    const failed = [];
    for (const file of new Set(files)) {
      const target = path.join(trashDir, file);
      try {
        const entry = await fs.lstat(target);
        if (!entry.isFile()) {
          failed.push(file);
          continue;
        }
        await fs.unlink(target);
      } catch (error) {
        if (error.code !== "ENOENT") {
          failed.push(file);
          continue;
        }
      }
      removed.push(file);
    }
    sendJson(response, 200, { removed, failed });
    return;
  }

  const restoreMatch = pathname.match(/^\/api\/trash\/([^/]+)\/restore$/);
  if (restoreMatch) {
    if (method !== "POST") throw httpError(405, "不支持的请求方法。");
    const file = decodeURIComponent(restoreMatch[1]);
    if (!isValidFileName(file)) throw httpError(400, "文件名无效。");
    const source = path.join(trashDir, file);
    if (!(await pathExists(source))) throw httpError(404, "回收站中的文件不存在。");
    const restoredFile = await uniqueFileName(dataDir, file);
    const destination = path.join(dataDir, restoredFile);
    await fs.rename(source, destination);
    const stat = await fs.stat(destination);
    sendJson(response, 200, { file: restoredFile, modified: stat.mtimeMs });
    return;
  }

  throw httpError(404, "接口不存在。");
}

async function serveStatic(request, response, pathname) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("不支持请求方法。");
    return;
  }
  const target = resolveStaticFile(pathname);
  if (!target) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    response.end("页面不存在。");
    return;
  }
  const content = await fs.readFile(target);
  const type = mimeTypes[path.extname(target)] || "application/octet-stream";
  response.writeHead(200, {
    "Content-Type": type,
    "Content-Length": content.length,
    "Cache-Control": "no-store",
  });
  if (request.method === "HEAD") response.end();
  else response.end(content);
}

export async function createFileServer({ dataDir = path.join(rootDir, "data"), trashDir, accessToken } = {}) {
  const resolvedData = path.resolve(dataDir);
  const resolvedTrash = path.resolve(trashDir || path.join(resolvedData, ".trash"));
  await fs.mkdir(resolvedData, { recursive: true });
  await fs.mkdir(resolvedTrash, { recursive: true });
  const server = http.createServer(async (request, response) => {
    try {
      if (accessToken && request.headers.authorization !== `Bearer ${accessToken}`) {
        sendJson(response, 403, { error: "无法访问桌面文件服务。" });
        return;
      }
      const url = new URL(request.url || "/", "http://127.0.0.1");
      if (url.pathname.startsWith("/api/")) {
        await handleApi(request, response, url, resolvedData, resolvedTrash);
      } else {
        await serveStatic(request, response, url.pathname);
      }
    } catch (error) {
      if (response.headersSent) response.end();
      else if (error?.code === "ENOENT") sendJson(response, 404, { error: "文件不存在。" });
      else sendError(response, error);
    }
  });
  return server;
}

function readArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--port") options.port = Number(argv[index + 1]), index += 1;
    else if (argument.startsWith("--port=")) options.port = Number(argument.slice(7));
    else if (argument === "--data") options.dataDir = argv[index + 1], index += 1;
    else if (argument.startsWith("--data=")) options.dataDir = argument.slice(7);
  }
  return options;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const args = readArguments(process.argv.slice(2));
  const port = Number.isInteger(args.port) ? args.port : Number(process.env.PORT || 8765);
  const dataDir = args.dataDir || process.env.DATA_DIR || path.join(rootDir, "data");
  const server = await createFileServer({ dataDir });
  server.listen(port, "127.0.0.1", () => {
    console.log(`MapMind 已启动：http://127.0.0.1:${server.address().port}/`);
    console.log(`导图数据目录：${path.resolve(dataDir)}`);
  });
}
