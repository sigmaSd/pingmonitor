// The port the local server listens on in the apps (shell/electron/main.ts, shell/android/main.ts): the same from one
// launch to the next, because the page's storage belongs to its address.

import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";

/**
 * The server's port: the last launch's, kept in the data folder (`port`), so the page's address is the same
 * from one launch to the next: what a page keeps in the browser's storage belongs to its address, port
 * included. The first launch, or when something else has taken it, another free one, kept
 * instead: out of the range systems give their own connections' ports from (Linux and Android from 32768,
 * Windows and macOS from 49152), so nothing takes it by chance.
 */
export async function steadyPort(file: string): Promise<number> {
  const free = (port: number) =>
    new Promise<boolean>((resolve) => {
      const probe = createServer();
      probe.once("error", () => resolve(false));
      probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
    });
  let port = 0;
  try {
    port = Number(readFileSync(file, "utf8"));
  } catch {
    // the first launch
  }
  if (!(Number.isInteger(port) && port >= 1024 && port < 65536 && (await free(port)))) {
    port = 0;
    for (let tries = 0; tries < 50 && !port; tries++) {
      const candidate = 20000 + Math.floor(Math.random() * 12000);
      if (await free(candidate)) port = candidate;
    }
    if (!port) {
      // all taken (unheard of): any port the system gives, this launch only
      const probe = createServer().listen(0, "127.0.0.1");
      await new Promise((resolve) => probe.once("listening", resolve));
      port = (probe.address() as AddressInfo).port;
      await new Promise((resolve) => probe.close(resolve));
      return port;
    }
  }
  writeFileSync(file, String(port));
  return port;
}
