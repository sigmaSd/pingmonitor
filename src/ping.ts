// One host, pinged once a second by the system's own `ping` (iputils on Linux, Android's on a phone), its output
// read line by line. The host comes from the user (or a saved file), so it's never given to ping as typed: it is
// checked, looked up here, and ping only ever gets the numeric address (`-4 1.1.1.1`), which can't be an option.
// On Linux, saying -4 or -6 also spares ping a try at IPv6 where the kernel has none, which made it give up (issue #6).

import { spawn, type ChildProcess } from "node:child_process";
import { ADDRCONFIG } from "node:dns";
import { lookup } from "node:dns/promises";
import { isIP, isIPv6 } from "node:net";
import { domainToASCII } from "node:url";

/** What the user typed, as a host to ping: an address or a name (a web address gives its host). null: neither. */
export function cleanHost(typed: string): string | null {
  let host = typed.trim();
  if (host.includes("://")) {
    try {
      host = new URL(host).hostname;
    } catch {
      return null;
    }
  }
  host = host.replace(/^\[(.*)\]$/, "$1");
  if (isIP(host)) return host.toLowerCase();
  if (/[\s/\\?#@:]/.test(host)) return null; // domainToASCII would keep only what comes before
  const name = domainToASCII(host).replace(/\.$/, "");
  if (!name || name.length > 253) return null;
  // a last label in digits is a mistyped address (1.1.1, 300.1.1.1), not a name
  if (/(^|\.)\d+$/.test(name)) return null;
  return name.split(".").every((label) => /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label))
    ? name
    : null;
}

export type PingLine =
  | { type: "reply"; seq: number; ms: number }
  /** The next ping leaves and this one has no answer (`-O`); it may still come, late. */
  | { type: "lost"; seq: number };

export function parsePing(line: string): PingLine | null {
  const seq = Number(/icmp_seq=(\d+)/.exec(line)?.[1] ?? Number.NaN);
  if (Number.isNaN(seq)) return null;
  const time = /time[=<]([\d.]+)/.exec(line);
  if (time) return { type: "reply", seq, ms: Number(time[1]) };
  // "Destination Host Unreachable" is said as well as this, for the same ping: only this one counts
  return line.includes("no answer yet") ? { type: "lost", seq } : null;
}

/** Why nothing is measured, for the page to explain; or, for "unreachable", why pings count as lost. */
export type Trouble = "not-allowed" | "no-ping" | "unknown-host" | "unreachable";

/** What ping's error output says. */
export function pingTrouble(stderr: string): Trouble | null {
  // an unprivileged ping: neither the ping socket (net.ipv4.ping_group_range) nor a raw one
  if (/cap_net_raw|setuid|operation not permitted|permission denied/i.test(stderr)) return "not-allowed";
  if (/unreachable|not supported|cannot assign/i.test(stderr)) return "unreachable";
  return null;
}

export interface PingEvents {
  /** No answer yet. `key` names this ping: a late answer has the same. */
  lost(at: number, key: string): void;
  answer(at: number, ms: number, key: string): void;
  trouble(trouble: Trouble | null): void;
}

const SECOND = 1000;
/** Lost in a row before ping starts again: the name may have another address, the machine another network. */
const RESTART_AFTER = 10;

/** The address to ping: the host's own, else the first the system would use. */
export async function addressOf(host: string): Promise<string | null> {
  if (isIP(host)) return host;
  // ADDRCONFIG: no IPv6 address when this machine has no IPv6 (and the reverse)
  for (const hints of [ADDRCONFIG, 0]) {
    try {
      return (await lookup(host, { hints })).address;
    } catch {
      // not found that way
    }
  }
  return null;
}

/** The program and its arguments. Android's ping is an older iputils: it has no -4 or -6 (it prints its usage and
 *  quits), and IPv6 has a program of its own. */
export function pingCommand(address: string, platform: string = process.platform): [string, string[]] {
  const v6 = isIPv6(address);
  if (platform === "android") return [v6 ? "ping6" : "ping", ["-n", "-O", address]];
  return ["ping", ["-n", "-O", v6 ? "-6" : "-4", address]];
}

/** Each `ping` started, by any session: its sequence starts again from 1, so a ping's key needs both. */
let runs = 0;

/** Pings `host` until `stop()`. Whatever happens (no network, unknown name), it keeps trying. */
export class PingSession {
  readonly #host: string;
  readonly #events: PingEvents;
  readonly #command: string | undefined;
  #child: ChildProcess | null = null;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #watch: ReturnType<typeof setInterval> | undefined;
  #stopped = false;
  #heard = 0; // ping's last sample
  #told = 0; // the last sample, whoever made it
  #lostInRow = 0;

  /** `command`: for tests, another program than the system's ping. */
  constructor(host: string, events: PingEvents, command?: string) {
    this.#host = host;
    this.#events = events;
    this.#command = command;
  }

  start() {
    void this.#spawn();
    // ping says nothing when it can't even send (the network went away under it): that's no answer either
    this.#watch = setInterval(() => {
      const now = Date.now();
      if (this.#child && now - this.#heard > 2.5 * SECOND && now - this.#told > 0.9 * SECOND) this.#lost(now);
    }, SECOND);
  }

  stop() {
    this.#stopped = true;
    clearTimeout(this.#retry);
    clearInterval(this.#watch);
    this.#child?.kill();
    this.#child = null;
  }

  #lost(at: number, key = `${++runs}-made`) {
    this.#told = at;
    this.#events.lost(at, key);
    if (++this.#lostInRow % RESTART_AFTER === 0) this.#child?.kill(); // "close" starts another
  }

  async #spawn() {
    const address = await addressOf(this.#host);
    if (this.#stopped) return;
    if (!address) {
      this.#events.trouble("unknown-host");
      this.#lost(Date.now());
      this.#retry = setTimeout(() => void this.#spawn(), 2 * SECOND);
      return;
    }
    const run = ++runs;
    // LC_ALL: ping's words are translated otherwise, and these are read
    const [command, args] = pingCommand(address);
    const child = spawn(this.#command ?? command, args, {
      env: { ...process.env, LC_ALL: "C" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.#child = child;
    this.#heard = Date.now();
    let errors = "";
    let trouble: Trouble | null = null;
    let buffer = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (this.#stopped) return;
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop()!;
      for (const line of lines) this.#line(run, line);
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      errors = (errors + chunk).slice(-2000); // it may say the same thing every second for days
    });
    child.on("error", (e: NodeJS.ErrnoException) => {
      trouble = e.code === "ENOENT" ? "no-ping" : "not-allowed";
    });
    child.on("close", () => {
      if (this.#stopped) return;
      this.#child = null;
      trouble ??= pingTrouble(errors);
      if (trouble) this.#events.trouble(trouble);
      // not being able to ping says nothing about the network: only the rest counts as lost
      const measured = trouble !== "not-allowed" && trouble !== "no-ping";
      if (measured && Date.now() - this.#told > 0.9 * SECOND) this.#lost(Date.now());
      this.#retry = setTimeout(() => void this.#spawn(), measured ? SECOND : 10 * SECOND);
    });
  }

  #line(run: number, line: string) {
    const said = parsePing(line);
    if (!said) return;
    const at = Date.now();
    const key = `${run}-${said.seq}`;
    this.#heard = at;
    if (said.type === "lost") return this.#lost(at, key);
    this.#told = at;
    this.#lostInRow = 0;
    this.#events.trouble(null);
    this.#events.answer(at, said.ms, key);
  }
}
