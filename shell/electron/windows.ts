// The app's window in Electron, showing the local server's page. Locked down: no Node in the page, Chromium's
// sandbox, navigation only within the server, other links in the system browser. Its size and position are
// remembered (userData/window.json).

import { app, BrowserWindow, nativeTheme, screen, shell } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { contextMenu } from "./menu.ts";

/**
 * No system title bar: the page's own top bar takes its place (dragged to move the window, app/ui/style.css
 * .topbar), with the window's buttons drawn over its right end, in the top bar's colours (--panel, --text).
 */
const TOPBAR_HEIGHT = 55; // the bar's height without its 1px bottom line, left visible under the buttons
const titleBar = () =>
  nativeTheme.shouldUseDarkColors
    ? { color: "#1e1e1e", symbolColor: "#e6e6e6", height: TOPBAR_HEIGHT } // = the page's dark --panel, --text
    : { color: "#ffffff", symbolColor: "#26282c", height: TOPBAR_HEIGHT };

/** The page's --bg, behind it while it loads: no flash. */
const background = () => (nativeTheme.shouldUseDarkColors ? "#121212" : "#f5f5f7");

interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized?: boolean;
}

const placeFile = () => join(app.getPath("userData"), "window.json");

/** Where the window was last time, if that's still on a screen. */
function lastPlace(): Place | undefined {
  let p: Place;
  try {
    p = JSON.parse(readFileSync(placeFile(), "utf8")) as Place;
    const area = screen.getDisplayMatching(p).workArea;
    const visible =
      p.x < area.x + area.width - 100 &&
      p.x + p.width > area.x + 100 &&
      p.y >= area.y - 20 &&
      p.y < area.y + area.height - 100;
    return visible ? p : undefined;
  } catch {
    return undefined; // the first launch
  }
}

export function openWindow(origin: string, icon: string): BrowserWindow {
  const place = lastPlace();
  const win = new BrowserWindow({
    title: "Ping Monitor",
    width: 1000,
    height: 700,
    ...(place ? { x: place.x, y: place.y, width: place.width, height: place.height } : {}),
    minWidth: 340,
    minHeight: 300,
    icon,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    ...(process.platform === "darwin" ? {} : { titleBarOverlay: titleBar() }),
    backgroundColor: background(),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      // behind other windows, the charts still move when it's brought back
      backgroundThrottling: false,
    },
  });
  if (place?.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());

  let timer: ReturnType<typeof setTimeout> | undefined;
  const keep = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (win.isDestroyed()) return;
      try {
        writeFileSync(
          placeFile(),
          JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }),
        );
      } catch {
        // not worth failing for
      }
    }, 500);
  };
  win.on("resize", keep);
  win.on("move", keep);
  win.on("maximize", keep);
  win.on("unmaximize", keep);

  const themed = () => {
    // light ↔ dark: the window's buttons follow the top bar
    win.setBackgroundColor(background());
    if (process.platform !== "darwin") win.setTitleBarOverlay(titleBar());
  };
  nativeTheme.on("updated", themed);
  win.on("closed", () => nativeTheme.off("updated", themed));

  lockDown(win, origin);
  void win.loadURL(origin);
  return win;
}

function lockDown(win: BrowserWindow, origin: string) {
  const wc = win.webContents;
  const ours = (url: string) => url.startsWith(`${origin}/`) || url === origin;
  const external = (url: string) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
  };
  wc.setWindowOpenHandler(({ url }) => {
    if (!ours(url)) external(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (ours(url)) return;
    e.preventDefault(); // a dropped file, a link: never in place of the page
    external(url);
  });
  wc.on("context-menu", (_e, params) => contextMenu(params)?.popup({ window: win }));
}
