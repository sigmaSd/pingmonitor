// Ping Monitor in Electron: the core (src/monitor.ts) and its local server (src/server.ts) run in the main process,
// and the window shows the server's page, as a browser would. Only that window may talk to the server: the
// guard's cookie is set here, in the window's session. All the Electron code is in this folder.
//
//   --dev         prints the link that opens the page in a normal browser
//   --no-window   starts without a window (screenshots, tests)
// PINGMONITOR_USERDATA moves the app's files (tests: never the real ones).

import { app, dialog, Menu, nativeTheme, session, shell, type BrowserWindow } from "electron";
import { createWriteStream, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cookieName } from "../../src/guard.ts";
import { Monitor } from "../../src/monitor.ts";
import { steadyPort } from "../../src/port.ts";
import { serve } from "../../src/server.ts";
import { oldFolder, Store } from "../../src/store.ts";
import { DOWNLOADS, installNow, watchUpdates } from "./updates.ts";
import { openWindow } from "./windows.ts";

/** The application's files: the checkout, or the package — this file is dist/app/electron.mjs in both. */
const APP_DIR = fileURLToPath(new URL("../../", import.meta.url));
const DEV = process.argv.includes("--dev");
const NO_WINDOW = process.argv.includes("--no-window");

if (process.env.PINGMONITOR_USERDATA) app.setPath("userData", process.env.PINGMONITOR_USERDATA);
// Chromium's own log lines: only fatal ones in the package (on GNOME's Wayland it writes one every few frames)
if (app.isPackaged) app.commandLine.appendSwitch("log-level", "3");

/** The main process's output in userData/journal.log (restarted past 5 MB): a desktop app's stderr goes
 *  nowhere anyone looks. Still printed too. */
function journal() {
  const folder = app.getPath("userData");
  const path = join(folder, "journal.log");
  let big = false;
  try {
    big = statSync(path).size > 5_000_000;
  } catch {
    // none yet
  }
  mkdirSync(folder, { recursive: true });
  const out = createWriteStream(path, { flags: big ? "w" : "a" });
  out.on("error", () => {}); // a full disk mustn't stop the app
  out.write(`\n--- ${new Date().toISOString()} Ping Monitor ${app.getVersion()}\n`);
  for (const level of ["log", "warn", "error"] as const) {
    const print = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      out.write(`${args.map((a) => (a instanceof Error ? (a.stack ?? a.message) : String(a))).join(" ")}\n`);
      print(...args);
    };
  }
}

async function main() {
  // none on Linux; on macOS the usual one, which carries copy and paste's keys
  Menu.setApplicationMenu(
    process.platform === "darwin"
      ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }])
      : null,
  );
  journal();
  nativeTheme.themeSource = "system";
  const ses = session.defaultSession;
  // the page needs no permission but copying text
  ses.setPermissionRequestHandler((_wc, permission, done) =>
    done(permission === "clipboard-sanitized-write"),
  );
  ses.setPermissionCheckHandler((_wc, permission) => permission === "clipboard-sanitized-write");

  const data = app.getPath("userData");
  const monitor = new Monitor({ store: new Store(join(data, "state.json"), oldFolder()) });
  const served = await serve(monitor, {
    pages: join(APP_DIR, "app", "ui", "dist"),
    port: await steadyPort(join(data, "port")),
    shell: { installUpdate: installNow, openDownloads: () => void shell.openExternal(DOWNLOADS) },
  });
  if (DEV) console.log(`Ping Monitor: ${served.entry}`);
  await ses.cookies.set({
    url: served.origin,
    name: cookieName(served.port),
    value: served.secret,
    httpOnly: true,
    sameSite: "strict",
  });
  watchUpdates(
    (version) => monitor.setUpdate({ version, ready: true }),
    (version) => monitor.setUpdate({ version, ready: false }),
  );
  // the pings are processes of their own: they stop with the app
  app.on("will-quit", () => {
    monitor.close();
    void served.close();
  });

  if (NO_WINDOW) return;
  const win: BrowserWindow = openWindow(served.origin, join(APP_DIR, "app", "icon.png"));
  app.on("second-instance", () => {
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

if (!app.requestSingleInstanceLock()) app.quit(); // one Ping Monitor: a second launch brings the first forward
else {
  app.on("window-all-closed", () => {
    if (!NO_WINDOW) app.quit();
  });
  // a terminal's Ctrl-C, a session's end: quit properly, so that no ping is left running
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => app.quit());
  app
    .whenReady()
    .then(main)
    .catch((e: Error) => {
      dialog.showErrorBox("Ping Monitor", `Ping Monitor could not start: ${e.message}`);
      app.quit();
    });
}
