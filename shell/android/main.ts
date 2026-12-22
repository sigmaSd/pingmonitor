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

process.on("SIGTERM", () => {
  monitor.close();
  process.exit(0);
});
