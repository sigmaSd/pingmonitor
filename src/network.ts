// This machine's addresses: the local ones, and the public one as Cloudflare sees it, asked again whenever the
// network changes (a VPN turned on, another Wi-Fi).

import { spawn, type ChildProcess } from "node:child_process";
import { get } from "node:https";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";

export interface Network {
  /** null: being asked. "": couldn't be told (it's asked again soon). */
  publicIp: string | null;
  local: { address: string; name: string }[];
}

export function localAddresses(): Network["local"] {
  try {
    return Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
      (addresses ?? [])
        .filter((a) => a.family === "IPv4" && !a.internal)
        .map(({ address }) => ({ address, name })),
    );
  } catch {
    return []; // Android versions that don't tell
  }
}

export function parseTrace(text: string): string | null {
  const ip = /^ip=(.+)$/m.exec(text)?.[1].trim() ?? "";
  return isIP(ip) ? ip : null;
}

/** A connection of its own each time (`agent: false`): one kept open would still go out the old way after a VPN
 *  change, and give the old address. */
export function publicAddress(): Promise<string | null> {
  return new Promise((resolve) => {
    const req = get("https://www.cloudflare.com/cdn-cgi/trace", { agent: false }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text = (text + chunk).slice(0, 10_000)));
      res.on("end", () => resolve(res.statusCode === 200 ? parseTrace(text) : null));
      res.on("error", () => resolve(null));
    });
    // for the whole answer, not only its first byte
    const timer = setTimeout(() => req.destroy(new Error("timeout")), 10_000);
    req.on("close", () => {
      clearTimeout(timer);
      resolve(null); // nothing, if it was answered
    });
    req.on("error", () => resolve(null));
  });
}

/** Calls `changed` once the network has settled after a change, until the returned function is called. */
export function watchNetwork(changed: () => void): () => void {
  let settle: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(settle);
    settle = setTimeout(changed, 2000);
  };
  // new addresses, seen anywhere
  let last = JSON.stringify(localAddresses());
  const poll = setInterval(() => {
    const now = JSON.stringify(localAddresses());
    if (now !== last) soon();
    last = now;
  }, 3000);
  // new routes too (a VPN's exit node changes no address), where `ip` may watch: not on Android, nor without it
  let ip: ChildProcess | null = null;
  if (process.platform === "linux") {
    ip = spawn("ip", ["monitor", "address", "route"], { stdio: ["ignore", "pipe", "ignore"] });
    ip.on("error", () => {});
    ip.stdout?.on("data", soon);
  }
  return () => {
    clearTimeout(settle);
    clearInterval(poll);
    ip?.kill();
  };
}
