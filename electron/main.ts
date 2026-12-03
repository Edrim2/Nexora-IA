import { app, BrowserWindow, Menu, session, shell } from "electron";
import path from "node:path";

const APP_ID = "br.com.edrim2.nexoraai.desktop";
const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;

let mainWindow: BrowserWindow | null = null;

function isLocalUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1")
    );
  } catch {
    return false;
  }
}

/**
 * O renderer roda em `file://` (produção) ou `http://127.0.0.1:5173` (dev)
 * e precisa falar com o `llama.cpp` local. Injetamos CORS apenas para
 * loopback — nunca para a internet aberta.
 */
function allowLocalAiCors(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!isLocalUrl(details.url)) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    const responseHeaders = { ...(details.responseHeaders ?? {}) };
    responseHeaders["Access-Control-Allow-Origin"] = ["*"];
    responseHeaders["Access-Control-Allow-Headers"] = ["*"];
    responseHeaders["Access-Control-Allow-Methods"] = ["GET,POST,OPTIONS"];
    callback({ responseHeaders });
  });
}

function openExternalSafely(rawUrl: string): void {
  try {
    const url = new URL(rawUrl);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") {
      void shell.openExternal(rawUrl);
    }
  } catch {
    // URL inválida: ignora.
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#0b0912",
    title: "NEXORA AI",
    icon: path.join(__dirname, "../../build/icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  });

  mainWindow = win;

  win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  // Links externos abrem no navegador; nada de navegar a janela do app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    const current = win.webContents.getURL();
    if (url === current) return;
    if (url.startsWith("file://")) return;
    if (DEV_SERVER_URL && url.startsWith(DEV_SERVER_URL)) return;
    event.preventDefault();
    openExternalSafely(url);
  });

  if (DEV_SERVER_URL) {
    void win.loadURL(DEV_SERVER_URL);
    if (!app.isPackaged) win.webContents.openDevTools({ mode: "detach" });
  } else {
    void win.loadFile(path.join(app.getAppPath(), "dist", "index.html"));
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });

  app.whenReady().then(() => {
    app.setAppUserModelId(APP_ID);
    Menu.setApplicationMenu(null);
    allowLocalAiCors();
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
