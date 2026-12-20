"use strict";
const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const { OrbitService } = require("../core/service.cjs");
const { markdownReport } = require("../core/report.cjs");
const { ENGINE_IDS, resolveEngine } = require("../core/engines.cjs");

const root = path.resolve(__dirname, "..");
const manifest = require("../package.json");
const development =
  !app.isPackaged ||
  path.relative(process.resourcesPath, root).startsWith("..");
const testMode = process.env.ORBITDESK_TEST_MODE === "1";
const localData = testMode
  ? path.resolve(
      process.env.ORBITDESK_TEST_DIR || path.join(root, ".smoke-data"),
    )
  : development
    ? path.join(root, ".local-data")
    : null;
if (localData) {
  fs.mkdirSync(localData, { recursive: true });
  app.setPath("userData", localData);
  app.setPath("sessionData", path.join(localData, "chromium"));
  app.setPath("logs", path.join(localData, "logs"));
}
app.setName("OrbitDesk");
if (process.platform === "win32") app.setAppUserModelId("local.orbitdesk.app");

let win;
let service;
let isQuitting = false;
let cleanupComplete = false;
let changeTimer;
const rendererFile = path.join(root, "dist", "index.html");
const devUrl =
  development && process.env.ORBITDESK_DEV_URL === "http://127.0.0.1:5173"
    ? process.env.ORBITDESK_DEV_URL
    : null;

function trusted(event) {
  if (
    !win ||
    win.isDestroyed() ||
    event.sender !== win.webContents ||
    event.senderFrame !== win.webContents.mainFrame
  )
    return false;
  const url = event.senderFrame.url;
  return devUrl
    ? new URL(url).origin === devUrl
    : url.split(/[?#]/)[0] === pathToFileURL(rendererFile).href;
}

function handle(name, fn) {
  ipcMain.handle(`orbit:${name}`, async (event, payload) => {
    if (!trusted(event))
      throw new Error("Bu pencereden işleme izin verilmiyor.");
    if (isQuitting) throw new Error("Uygulama kapanıyor.");
    try {
      return await fn(payload);
    } catch (error) {
      console.error(`[${name}]`, error.message);
      throw new Error(error.message || "İşlem tamamlanamadı.");
    }
  });
}

function registerHandlers() {
  for (const name of [
    "snapshot",
    "createProject",
    "createAgent",
    "createCodexCrew",
    "updateAgent",
    "checkEngines",
    "createTask",
    "updateTask",
    "runTask",
    "stopRun",
    "saveSettings",
    "createSession",
    "writeSession",
    "resizeSession",
    "closeSession",
    "prepareWorktree",
    "getTaskDiff",
  ]) {
    handle(name, (payload) => service[name](payload));
  }
  handle("chooseDirectory", async () => {
    const result = await dialog.showOpenDialog(win, {
      title: "Proje klasörünü seç",
      properties: ["openDirectory", "createDirectory"],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  handle("openEngine", async (payload) => {
    if (!ENGINE_IDS.includes(payload?.id))
      throw new Error("Geçersiz uygulama.");
    const engine = resolveEngine(payload.id);
    if (!engine.desktopPath || !fs.statSync(engine.desktopPath).isFile())
      throw new Error("Masaüstü uygulaması bulunamadı.");
    const error = await shell.openPath(engine.desktopPath);
    if (error) throw new Error(error);
  });
  handle("openProject", async (payload) => {
    const snap = await service.snapshot();
    const project = snap.projects.find((p) => p.id === payload?.id);
    if (!project) throw new Error("Proje bulunamadı.");
    const error = await shell.openPath(project.path);
    if (error) throw new Error(error);
  });
  handle("exportReport", async (payload) => {
    const { snapshot: snap, task } = service.reportData(payload?.taskId);
    const safeName =
      task.title
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
        .slice(0, 90)
        .replace(/[. ]+$/, "") || "gorev";
    const result = await dialog.showSaveDialog(win, {
      title: "Görev raporunu kaydet",
      defaultPath: `${safeName}.md`,
      filters: [{ name: "Markdown raporu", extensions: ["md"] }],
    });
    if (result.canceled || !result.filePath) return null;
    await fs.promises.writeFile(
      result.filePath,
      markdownReport(snap, task),
      "utf8",
    );
    return result.filePath;
  });
  ipcMain.on("orbit:window", (event, action) => {
    if (!trusted(event)) return;
    if (action === "minimize") win.minimize();
    else if (action === "maximize")
      win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (action === "close") win.close();
  });
}

async function boot() {
  const dataDir = path.join(app.getPath("userData"), "data");
  const workspacePath = path.join(app.getPath("userData"), "workspace");
  fs.mkdirSync(workspacePath, { recursive: true });
  service = new OrbitService({
    dataDir,
    workspacePath,
    appVersion: manifest.version,
  });
  await service.initialize();
  registerHandlers();
  win = new BrowserWindow({
    title: "OrbitDesk",
    icon: path.join(root, "assets", "orbitdesk.png"),
    width: 1520,
    height: 980,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: "#252932",
    show: false,
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, target) => {
    const permitted = devUrl
      ? target.startsWith(`${devUrl}/`)
      : target.split(/[?#]/)[0] === pathToFileURL(rendererFile).href;
    if (!permitted) event.preventDefault();
  });
  win.webContents.session.setPermissionRequestHandler(
    (_wc, _permission, callback) => callback(false),
  );
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.on("ready-to-show", () => {
    if (!testMode) win.show();
  });
  service.on("change", () => {
    if (changeTimer) return;
    changeTimer = setTimeout(() => {
      changeTimer = null;
      if (win && !win.isDestroyed()) win.webContents.send("orbit:changed");
    }, 80);
  });
  service.on("terminal-data", (event) => {
    if (win && !win.isDestroyed())
      win.webContents.send("orbit:terminal-data", event);
  });
  if (devUrl) await win.loadURL(devUrl);
  else await win.loadFile(rendererFile);
}

const gotLock = testMode || app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
  app
    .whenReady()
    .then(boot)
    .catch(async (error) => {
      console.error(error);
      if (!testMode) dialog.showErrorBox("OrbitDesk açılamadı", error.message);
      await service?.close().catch(() => {});
      cleanupComplete = true;
      app.exit(1);
    });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (cleanupComplete) return;
    event.preventDefault();
    if (isQuitting) return;
    isQuitting = true;
    clearTimeout(changeTimer);
    Promise.resolve(service?.close())
      .catch((error) => console.error(error))
      .finally(() => {
        cleanupComplete = true;
        app.quit();
      });
  });
}
