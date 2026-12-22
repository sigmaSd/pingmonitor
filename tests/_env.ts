// Imported first by every test file: tests never read or write the real data.
import { mkdirSync, mkdtempSync } from "node:fs";
import { fileURLToPath } from "node:url";

const folder = fileURLToPath(new URL("../node_modules/.cache/pingmonitor-tests/", import.meta.url));
mkdirSync(folder, { recursive: true });
process.env.XDG_CACHE_HOME = mkdtempSync(`${folder}cache-`);

/** A new empty folder. */
export const scratch = () => mkdtempSync(`${folder}data-`);

/** Until `done()` holds, for things that happen soon; fails after `ms`. */
export async function until(done: () => boolean, ms = 5000) {
  for (const end = Date.now() + ms; !done(); await new Promise((r) => setTimeout(r, 20)))
    if (Date.now() > end) throw new Error("it didn't happen in time");
}
