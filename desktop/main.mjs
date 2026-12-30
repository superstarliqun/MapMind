import { app, BrowserWindow, dialog, protocol } from "electron";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createFileServer } from "../server.mjs";

// Resolve the existing profile before changing the desktop display name.
const profile = app.getPath("userData");
mkdirSync(profile, { recursive: true });
app.setPath("userData", profile);
app.setName("MapMind");

const scheme = "zhixu";
const appUrl = `${scheme}://app/`;
let mainWindow;
let server;

if (app.runningUnderARM64Translation) app.disableHardwareAcceleration();

protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

async function startFileService() {
  const accessToken = randomUUID();
  const dataDir = path.join(app.getPath("userData"), "data");
  server = await createFileServer({ dataDir, accessToken });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  const backend = `http://127.0.0.1:${server.address().port}`;

  // The renderer keeps the same origin when the private loopback port changes.
  protocol.handle(scheme, (request) => {
    const url = new URL(request.url);
    if (url.host !== "app") return new Response(null, { status: 404 });
    const headers = { authorization: `Bearer ${accessToken}` };
    const contentType = request.headers.get("content-type");
    if (contentType) headers["content-type"] = contentType;
    return fetch(`${backend}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      body: request.body,
      duplex: "half",
    });
  });
}

async function confirmClose(window) {
  let saved = false;
  try {
    saved = await window.webContents.executeJavaScript("window.prepareDesktopClose?.() ?? true");
  } catch (error) {
    console.error(error);
  }
  if (saved || window.isDestroyed()) return true;
  const { response } = await dialog.showMessageBox(window, {
    type: "warning",
    message: "无法确认最近的修改已保存。",
    detail: "可以返回编辑器导出 JSON 备份。",
    buttons: ["返回编辑器", "仍然关闭"],
    defaultId: 0,
    cancelId: 0,
  });
  return response === 1;
}

function openWindow() {
  const window = new BrowserWindow({
    title: app.getName(),
    width: 1440,
    height: 900,
    minWidth: 440,
    minHeight: 480,
    ...(process.platform === "darwin" ? { titleBarStyle: "hidden", backgroundColor: "#25272a" } : {}),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  mainWindow = window;
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("before-input-event", (_event, input) => {
    const canvasZoom = (input.meta || input.control) && !input.alt && ["+", "=", "-", "0"].includes(input.key) &&
      window.webContents.getURL().includes("#map=");
    window.webContents.setIgnoreMenuShortcuts(canvasZoom);
  });

  let checking = false;
  let canClose = false;
  window.on("close", (event) => {
    if (canClose || window.webContents.isLoadingMainFrame()) return;
    event.preventDefault();
    if (checking) return;
    checking = true;
    confirmClose(window).then((confirmed) => {
      checking = false;
      if (!confirmed || window.isDestroyed()) return;
      canClose = true;
      window.close();
    }).catch((error) => {
      checking = false;
      console.error(error);
    });
  });
  window.on("closed", () => { mainWindow = undefined; });
  return window.loadURL(appUrl);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => server?.close());
  app.whenReady().then(async () => {
    await startFileService();
    await openWindow();
  }).catch((error) => {
    console.error(error);
    dialog.showErrorBox("MapMind 无法启动", error.message);
    app.exit(1);
  });
}
