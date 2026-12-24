// Ping Monitor on Android, run by nodeapk (github.com/sigmaSd/nodeapk): Node runs this file on the phone (bundled by
// `vp pack` into dist/app/android.mjs) and the app shows the page it serves in a WebView, as the desktop app
// does in its window (shell/electron/main.ts). Same core, same page, same guard: other apps on the phone can
// reach 127.0.0.1 too, and get nothing without the key in the address printed below.
//
// What Android doesn't let an app read isn't shown: the traffic counters (src/traffic.ts).

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Monitor } from "../../src/monitor.ts";
import { steadyPort } from "../../src/port.ts";
import { serve } from "../../src/server.ts";
import { Store } from "../../src/store.ts";

/** What the nodeapk shell offers Node (its shell/preload.mjs). */
declare const nodeapk: {
  /** Keeps the app running off the screen, with a notification saying `text`, until the returned function is called. */
  busy(text: string): () => void;
};

const APP_DIR = fileURLToPath(new URL("../../", import.meta.url));
const data = process.env.NODEAPK_DATA;
if (!data) {
  console.error("NODEAPK_DATA is not set: this entry is started by the nodeapk shell");
  process.exit(1);
}
mkdirSync(data, { recursive: true });

const monitor = new Monitor({ store: new Store(join(data, "state.json")) });
const served = await serve(monitor, {
  pages: join(APP_DIR, "app", "ui", "dist"),
  port: await steadyPort(join(data, "port")),
});
console.log(`nodeapk: ${served.entry}`);

// Off the screen, Android freezes the app (Xiaomi's within seconds): nothing was measured until it came back, and its
// chart, which shows less than the last minute, came back empty. So it asks to keep running while there is something to ping.
let done: (() => void) | null = null;
function keepRunning() {
  const { hosts, paused } = monitor.state();
  if (hosts.length && !paused) done ??= nodeapk.busy("Pinging until you pause or close it");
  else {
    done?.();
    done = null;
  }
}
monitor.listen((e) => {
  if (e.type === "hosts" || e.type === "paused") keepRunning();
});
keepRunning();

process.on("SIGTERM", () => {
  monitor.close();
  process.exit(0);
});
