import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { app, BrowserWindow, dialog, session, shell } from "electron";

// Thin shell (ADR-0001): make sure the Daemon runs, then show the UI it serves (ADR-0002).
const PORT = Number(process.env.LLM_LOCAL_PORT ?? 4317);
const URL_BASE = `http://127.0.0.1:${PORT}`;
const DAEMON_ENTRY =
  process.env.LLM_LOCAL_DAEMON ??
  path.resolve(__dirname, "..", "..", "daemon", "dist", "daemon.mjs");

let ownDaemon: ChildProcess | null = null;
let daemonLog = "";

async function isOurDaemon(): Promise<boolean> {
  try {
    const res = await fetch(`${URL_BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
    const body = (await res.json()) as { app?: unknown } | null;
    return body?.app === "llm-local";
  } catch {
    return false;
  }
}

/** Adopts a running Daemon, or spawns one with Electron's own Node runtime. */
async function ensureDaemon(): Promise<void> {
  if (await isOurDaemon()) return;

  const child = spawn(process.execPath, [DAEMON_ENTRY], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  ownDaemon = child;
  const collect = (d: Buffer) => (daemonLog = (daemonLog + d.toString()).slice(-4000));
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);
  let exited = false;
  child.on("exit", () => {
    exited = true;
    if (ownDaemon === child) ownDaemon = null;
  });

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (await isOurDaemon()) return;
    if (exited) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(daemonLog.trim() || "O daemon não respondeu em 15s.");
}

const ICON = path.resolve(
  __dirname,
  "..",
  "assets",
  process.platform === "win32" ? "icon.ico" : "icon.png",
);

function createWindow() {
  // Reator look: graphite window, no white flash, title bar drawn by the UI itself
  // (its top bar is the drag region) with the native buttons tinted to match.
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: "LLM Local",
    icon: ICON,
    show: false,
    backgroundColor: "#07080a",
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#07080a", symbolColor: "#959ba4", height: 40 },
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once("ready-to-show", () => win.show());
  // External links open in the real browser, never inside the shell.
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Only hand web links to the OS browser (Electron security guide: no untrusted schemes).
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (new URL(url).origin !== new URL(URL_BASE).origin) e.preventDefault();
  });
  void win.loadURL(`${URL_BASE}/?shell=desktop`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  // Own taskbar identity (otherwise Windows groups it under Electron's icon).
  app.setAppUserModelId("local.llm-local");

  void app.whenReady().then(async () => {
    // The UI needs no camera, mic, notifications, etc.: deny every permission request.
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => callback(false));
    try {
      await ensureDaemon();
    } catch (err) {
      dialog.showErrorBox(
        "LLM Local",
        `Não foi possível iniciar o daemon.\n\n${err instanceof Error ? err.message : String(err)}`,
      );
      app.quit();
      return;
    }
    createWindow();
  });

  app.on("window-all-closed", () => app.quit());

  // Only stop the Daemon if this app started it; Runtimes keep running either way.
  app.on("will-quit", () => {
    ownDaemon?.kill();
  });
}
