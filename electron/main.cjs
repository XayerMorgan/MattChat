const { app, BrowserWindow, Menu, shell, dialog } = require("electron");
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");
const fs = require("node:fs");

const IS_DEV = !app.isPackaged || process.env.ELECTRON_DEV === "1";
const DEV_URL = process.env.MATTCHAT_DEV_URL || "http://127.0.0.1:3000";

let serverProcess = null;
let mainWindow = null;

function findFreePort(preferred = 3000) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.listen(0, "127.0.0.1", () => {
        const addr = fallback.address();
        const port = typeof addr === "object" && addr ? addr.port : 3030;
        fallback.close(() => resolve(port));
      });
    });
    srv.listen(preferred, "127.0.0.1", () => {
      srv.close(() => resolve(preferred));
    });
  });
}

async function waitForServer(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/status`);
      if (res.ok) return true;
    } catch {
      /* still booting */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function startBundledNextServer() {
  const standaloneDir = path.join(process.resourcesPath, "standalone");
  const serverEntry = path.join(standaloneDir, "server.js");

  if (!fs.existsSync(serverEntry)) {
    throw new Error(`Bundled MattChat server not found at: ${serverEntry}`);
  }

  const port = await findFreePort(3000);
  const url = `http://127.0.0.1:${port}`;
  const dataDir = app.getPath("userData");
  fs.mkdirSync(dataDir, { recursive: true });

  // Use Electron's embedded Node runtime (ELECTRON_RUN_AS_NODE=1) so end-users
  // do NOT need Node.js installed on Windows or macOS.
  serverProcess = spawn(process.execPath, [serverEntry], {
    cwd: standaloneDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      MATTCHAT_DATA_DIR: dataDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let stderrBuf = "";
  serverProcess.stderr?.on("data", (d) => {
    stderrBuf = (stderrBuf + d.toString()).slice(-4000);
  });

  const ready = await waitForServer(url, 20000);
  if (!ready) {
    throw new Error(`MattChat local server failed to boot on ${url}.\n${stderrBuf}`);
  }
  return url;
}

function stopBundledServer() {
  if (!serverProcess) return;
  try {
    serverProcess.kill();
  } catch {
    /* ignore */
  }
  serverProcess = null;
}

function createWindow(targetUrl) {
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 960,
    minHeight: 680,
    title: `MattChat v${app.getVersion()}`,
    backgroundColor: "#141312",
    autoHideMenuBar: process.platform !== "darwin",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Open external HTTP(S) links in the user's default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(targetUrl)) {
      void shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  win.loadURL(targetUrl);
  mainWindow = win;
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
}

function installAppMenu() {
  if (process.platform !== "darwin") return;
  const template = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    stopBundledServer();
    app.quit();
  }
});

app.on("before-quit", () => {
  stopBundledServer();
});

app.whenReady().then(async () => {
  installAppMenu();
  try {
    const targetUrl = IS_DEV ? DEV_URL : await startBundledNextServer();
    createWindow(targetUrl);
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow(targetUrl);
      }
    });
  } catch (err) {
    dialog.showErrorBox(
      "MattChat Startup Error",
      err instanceof Error ? err.message : String(err)
    );
    stopBundledServer();
    app.quit();
  }
});
