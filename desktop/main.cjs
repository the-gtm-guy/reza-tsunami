"use strict";
/**
 * ATS Resume Builder — Electron main process.
 *
 * Runs the app's own Next.js standalone server on 127.0.0.1 and shows it in a hardened window.
 * Everything stays on this machine: no cloud services are needed, and the app works with zero keys.
 *
 *   dev:       cd desktop && npm run prepare:server && npm start
 *   packaged:  Resources/app-server/server.js (electron-builder extraResources, NOT inside app.asar)
 */
const { app, BrowserWindow, Menu, session, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const policy = require("./lib/policy.cjs");
const { buildMenuTemplate } = require("./lib/menu.cjs");

const PRODUCT_NAME = "ATS Resume Builder";
const SHUTDOWN_GRACE_MS = 3000;

let mainWindow = null;
let serverProc = null;
let serverPort = policy.DEFAULT_PORT;
let serverExited = false;
let quitting = false;
let stopPromise = null;
const logTail = policy.createLogTail(200);
let logFile = "";

app.setName(PRODUCT_NAME);

// ---------------------------------------------------------------------------------------------
// Single instance: a second launch focuses the first window instead of fighting over the port.
// ---------------------------------------------------------------------------------------------
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(boot).catch((err) => fatal(`Unexpected startup failure: ${err && err.message ? err.message : err}`));
}

// ---------------------------------------------------------------------------------------------
// Logging (user data only; request bodies are never logged by the server).
// ---------------------------------------------------------------------------------------------
function log(line) {
  const text = `[${new Date().toISOString()}] ${line}`;
  logTail.push(text);
  try {
    if (logFile) fs.appendFileSync(logFile, text + "\n");
  } catch {
    /* logging must never crash the app */
  }
  console.log(text);
}

function initLogFile() {
  try {
    const dir = path.join(app.getPath("userData"), "logs");
    fs.mkdirSync(dir, { recursive: true });
    logFile = path.join(dir, "desktop.log");
    // Start each launch with a fresh, small log (the previous one is kept once as desktop.previous.log).
    if (fs.existsSync(logFile)) fs.renameSync(logFile, path.join(dir, "desktop.previous.log"));
  } catch {
    logFile = "";
  }
}

// ---------------------------------------------------------------------------------------------
// Embedded Next.js server
// ---------------------------------------------------------------------------------------------
function configEnvPath() {
  return path.join(app.getPath("userData"), "config.env");
}

function readUserEnv() {
  const file = configEnvPath();
  try {
    if (!fs.existsSync(file)) return {};
    return policy.parseEnvFile(fs.readFileSync(file, "utf8"));
  } catch (err) {
    log(`Could not read ${file}: ${err.message}`);
    return {};
  }
}

async function startServer() {
  const entry = policy.serverEntry({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, desktopDir: __dirname });
  if (!fs.existsSync(entry)) {
    throw new Error(`The bundled server was not found at ${entry}. Run "npm run prepare:server" in desktop/ first.`);
  }

  const picked = await policy.pickPort(policy.DEFAULT_PORT, policy.LOOPBACK_HOST);
  serverPort = picked.port;
  if (picked.fellBack) {
    log(`Port ${policy.DEFAULT_PORT} on ${policy.LOOPBACK_HOST} is in use by another application; using ${serverPort} instead. Saved drafts and the theme live per origin, so they will not be visible on this port.`);
  }

  const { env, applied, ignored } = policy.buildServerEnv(process.env, readUserEnv(), serverPort);
  if (applied.length) log(`Loaded ${applied.length} variable(s) from config.env: ${applied.join(", ")}`);
  if (ignored.length) log(`Ignored reserved variable(s) in config.env: ${ignored.join(", ")}`);

  log(`Starting server: ${entry} on ${policy.originFor(serverPort)}`);
  serverExited = false;
  // process.execPath + ELECTRON_RUN_AS_NODE=1 runs Electron's bundled Node, so no system Node is needed.
  serverProc = spawn(process.execPath, [entry], {
    cwd: path.dirname(entry),
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const onData = (chunk) => log(`[server] ${String(chunk).trimEnd()}`);
  serverProc.stdout.on("data", onData);
  serverProc.stderr.on("data", onData);
  serverProc.on("error", (err) => {
    serverExited = true;
    log(`Server process error: ${err.message}`);
  });
  serverProc.on("exit", (code, signal) => {
    serverExited = true;
    log(`Server exited (code=${code}, signal=${signal})`);
    if (!quitting && mainWindow && !mainWindow.isDestroyed()) {
      showError("The local engine stopped unexpectedly.");
    }
  });

  const ready = await policy.waitForHealth(serverPort, { timeoutMs: 20000, isAlive: () => !serverExited });
  if (!ready.ok) {
    await stopServer();
    throw new Error(ready.reason === "exited" ? "The local engine exited during startup." : "The local engine did not become ready within 20 seconds.");
  }
  log("Server is healthy.");
}

/** SIGTERM first, SIGKILL after a short grace period. Resolves once the child is gone. */
function stopServer() {
  if (stopPromise) return stopPromise;
  const child = serverProc;
  if (!child || serverExited || child.exitCode !== null) return Promise.resolve();
  stopPromise = new Promise((resolve) => {
    const killTimer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* already gone */
      }
    }, SHUTDOWN_GRACE_MS);
    child.once("exit", () => {
      clearTimeout(killTimer);
      resolve();
    });
    try {
      child.kill("SIGTERM");
    } catch {
      clearTimeout(killTimer);
      resolve();
    }
  }).finally(() => {
    stopPromise = null;
  });
  return stopPromise;
}

// ---------------------------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------------------------
function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 680,
    show: false,
    title: PRODUCT_NAME,
    backgroundColor: "#0f172a",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      devTools: !app.isPackaged,
    },
  });
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    mainWindow = null;
  });
  hardenNavigation(win.webContents);
  return win;
}

function openExternalIfAllowed(url) {
  if (policy.isExternalUrlAllowed(url)) {
    shell.openExternal(url).catch((err) => log(`openExternal failed: ${err.message}`));
  } else {
    log(`Blocked external URL with a disallowed protocol: ${String(url).slice(0, 80)}`);
  }
}

function hardenNavigation(contents) {
  // New windows are never created in-app: allowed protocols go to the user's browser/mail client.
  contents.setWindowOpenHandler(({ url }) => {
    openExternalIfAllowed(url);
    return { action: "deny" };
  });
  const guard = (event, url) => {
    if (policy.isLocalUrl(url, serverPort)) return;
    event.preventDefault();
    openExternalIfAllowed(url);
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
}

function showLoading(win) {
  return win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(policy.loadingPageHtml(PRODUCT_NAME)));
}

function showError(message) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const html = policy.errorPageHtml({ productName: PRODUCT_NAME, message, logText: logTail.text(), logFile });
  mainWindow.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html)).catch(() => {});
  if (!mainWindow.isVisible()) mainWindow.show();
}

// ---------------------------------------------------------------------------------------------
// Session: permissions, downloads
// ---------------------------------------------------------------------------------------------
function configureSession(ses) {
  // The app needs no camera, microphone, location, notifications, etc.
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);

  // .docx / .pdf / .md downloads (Tab 4 and Tab 6) go through the native macOS Save dialog,
  // pre-filled with the server's intended file name in the Downloads folder.
  ses.on("will-download", (_event, item) => {
    const name = policy.safeDownloadName(item.getFilename());
    const ext = path.extname(name).replace(/^\./, "").toLowerCase();
    item.setSaveDialogOptions({
      title: "Save",
      defaultPath: path.join(app.getPath("downloads"), name),
      filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }, { name: "All Files", extensions: ["*"] }] : [{ name: "All Files", extensions: ["*"] }],
    });
    item.once("done", (_e, state) => log(`Download ${state}: ${name}`));
  });
}

// ---------------------------------------------------------------------------------------------
// Boot / shutdown
// ---------------------------------------------------------------------------------------------
async function boot() {
  initLogFile();
  log(`${PRODUCT_NAME} ${app.getVersion()} starting (Electron ${process.versions.electron}, Node ${process.versions.node}).`);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      buildMenuTemplate({
        productName: PRODUCT_NAME,
        isMac: process.platform === "darwin",
        onRestart: restartApp,
        onShowData: () => shell.openPath(app.getPath("userData")),
      }),
    ),
  );
  configureSession(session.defaultSession);

  mainWindow = createWindow();
  await showLoading(mainWindow);
  try {
    await startServer();
    await mainWindow.loadURL(policy.originFor(serverPort));
  } catch (err) {
    log(`Startup failed: ${err.message}`);
    showError(err.message);
  }
}

function restartApp() {
  app.relaunch();
  app.quit();
}

function fatal(message) {
  log(`FATAL: ${message}`);
  showError(message);
}

// Quit once the window closes (the window IS the app) so no orphaned local server stays behind.
app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", (event) => {
  quitting = true;
  if (serverProc && !serverExited && serverProc.exitCode === null) {
    event.preventDefault();
    stopServer().finally(() => app.quit());
  }
});

app.on("will-quit", () => {
  killNow();
});

// Last-resort synchronous kill, so even an abrupt exit leaves no Node process running.
function killNow() {
  try {
    if (serverProc && !serverExited && serverProc.exitCode === null) serverProc.kill("SIGKILL");
  } catch {
    /* already gone */
  }
}
process.on("exit", killNow);

for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    quitting = true;
    stopServer().finally(() => app.exit(0));
  });
}

app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (e) => e.preventDefault());
});
