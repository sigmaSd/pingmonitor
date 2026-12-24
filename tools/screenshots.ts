// Screenshots of the window with sample data, for the README, the release notes and a look at the layout: the real
// page and server, with pings made up (40 minutes of them, an outage and a slow spell included), drawn by
// Electron offscreen: no window shown, nothing pinged, nothing of the user's read.
//   vp build && node_modules/.bin/electron --ozone-platform=headless tools/screenshots.ts [out-dir]
// No top-level await before the app is ready: Electron's ESM entry would hang.

import { app, BrowserWindow, nativeTheme } from "electron";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Monitor } from "../src/monitor.ts";
import type { PingEvents } from "../src/ping.ts";
import { serve } from "../src/server.ts";
import { Store } from "../src/store.ts";
import { TrafficMeter } from "../src/traffic.ts";

interface Shot {
  name: string;
  theme: "light" | "dark";
  width: number;
  height: number;
  /** Run in the page first. */
  before?: string;
  ping?: "not-allowed";
  /** As the Android app shows it: without the traffic, which Android doesn't tell. */
  android?: boolean;
}
const SHOTS: Shot[] = [
  { name: "main-dark", theme: "dark", width: 1000, height: 700 },
  { name: "main-light", theme: "light", width: 1000, height: 700 },
  { name: "phone-dark", theme: "dark", width: 390, height: 800, android: true },
  { name: "phone-side", theme: "light", width: 800, height: 360, android: true },
  {
    name: "bookmarks",
    theme: "light",
    width: 1000,
    height: 700,
    before: `document.getElementById("bookmarks-open").click()`,
  },
  { name: "not-allowed", theme: "dark", width: 1000, height: 700, ping: "not-allowed" },
];
const ZOOM = 2;
const out = process.argv.slice(2).find((a) => !a.startsWith("-") && !a.endsWith(".ts")) ?? "docs/screenshots";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The same "random" numbers each time. */
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const HOSTS: Record<string, { name: string; ms: number; spread: number }> = {
  "1.1.1.1": { name: "", ms: 42, spread: 12 },
  "192.168.1.1": { name: "Router", ms: 2, spread: 2 },
  "example.com": { name: "Work", ms: 78, spread: 20 },
};
const MINUTES = 40;

/** Host's ping at second `s` of the session: null when lost. */
function sample(host: string, s: number, end: number): number | null {
  const { ms, spread } = HOSTS[host];
  const outside = host !== "192.168.1.1";
  if (outside && ((s > 900 && s < 985) || (s > end - 34 && s < end - 27))) return null; // the connection went
  if (host === "example.com" && random() < 0.002) return null;
  const slow = outside && s > 1650 && s < 1790 ? 180 * random() : 0;
  return ms + spread * (random() - 0.3) + slow + (random() < 0.01 ? spread * 1.5 : 0);
}

function demo({ ping: problem, android }: Shot) {
  const clock = Date.now.bind(Date);
  const end = MINUTES * 60;
  const pings: Record<string, PingEvents> = {};
  let down = 0;
  let up = 0;
  const store = new Store(join(mkdtempSync(join(tmpdir(), "pingmonitor-demo-")), "state.json"));
  store.saved = {
    hosts: Object.keys(HOSTS),
    bookmarks: [
      ...Object.entries(HOSTS)
        .filter(([, h]) => h.name)
        .map(([host, { name }]) => ({ host, name })),
      { host: "8.8.8.8", name: "Google" },
    ],
  };
  // the session began MINUTES ago: the clock goes through them at once
  let back = end * 1000;
  Date.now = () => clock() - back;
  let reads = 0;
  const monitor = new Monitor({
    store,
    offline: true,
    ping: (host, events) => {
      pings[host] = events;
      return { start: () => {}, stop: () => {} };
    },
    meter: new TrafficMeter(Date.now(), () => {
      if (android) return null;
      if (reads++ === 1) [down, up] = [1_240_000_000, 86_400_000];
      else if (reads > 1) [down, up] = [down + 2_300_000 + 400_000 * random(), up + 51_000 + 9000 * random()];
      return new Map([["wlan0", { down, up }]]);
    }),
  });
  let s = 0;
  const step = () => {
    for (const host of Object.keys(HOSTS)) {
      if (problem) {
        pings[host].trouble(problem);
        continue;
      }
      const ms = sample(host, s, end);
      if (ms === null) pings[host].lost(Date.now(), `${s}`);
      else pings[host].answer(Date.now(), ms, `${s}`);
    }
    s++;
  };
  for (; s < end; back -= 1000) step();
  Date.now = clock;
  const timer = setInterval(step, 1000);
  return { monitor, stop: () => clearInterval(timer) };
}

async function main() {
  mkdirSync(out, { recursive: true });
  for (const shot of SHOTS) await shoot(shot); // in turn: light or dark is the whole application's
  app.quit();
}

async function shoot(shot: Shot) {
  const { monitor, stop } = demo(shot);
  const pages = fileURLToPath(new URL("../app/ui/dist/", import.meta.url));
  const served = await serve(monitor, { pages, port: 0 });
  nativeTheme.themeSource = shot.theme;
  const win = new BrowserWindow({
    show: false,
    webPreferences: { offscreen: true, zoomFactor: ZOOM, sandbox: true, contextIsolation: true },
  });
  win.setContentSize(shot.width * ZOOM, shot.height * ZOOM); // the constructor clamps to the screen's size
  win.webContents.on("console-message", (e) => console.log(`${shot.name}: ${e.message}`));
  await win.loadURL(served.entry);
  await sleep(2500);
  const texts = { "public-ip": "203.0.113.7", "local-ip": "192.168.1.20 (wlan0)" };
  await win.webContents.executeJavaScript(
    `for (const [id, t] of Object.entries(${JSON.stringify(texts)})) document.getElementById(id).textContent = t;${shot.before ?? ""};void 0`,
  );
  await sleep(500);
  const overflow = (await win.webContents.executeJavaScript(
    `[...document.querySelectorAll("body, .topbar, main, tr")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.tagName).join(" ")`,
  )) as string;
  if (overflow) console.log(`${shot.name}: too wide: ${overflow}`);
  const file = join(out, `${shot.name}.png`);
  writeFileSync(file, (await win.webContents.capturePage()).toPNG());
  console.log(file);
  win.destroy();
  stop();
  monitor.close();
  await served.close();
}
app.on("window-all-closed", () => {}); // one shot's window closes before the next one's opens
app
  .whenReady()
  .then(main)
  .catch((e: Error) => {
    console.error(e);
    app.exit(1);
  });
