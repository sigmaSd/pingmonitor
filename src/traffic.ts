// How much this machine downloads and uploads: the speed now, and the total since the app opened (kept in memory
// only, so closing the app starts it again from zero). From the kernel's counters in /proc/net/dev, which
// Android doesn't let apps read: there, no traffic (null), and the page shows none.
//
// Only network cards are counted. What goes through a VPN, Tailscale or a container's bridge goes through the card
// too: adding up every interface, as the app once did, counted it twice.

import { existsSync, readFileSync } from "node:fs";

export interface Counters {
  down: number;
  up: number;
}
export interface Traffic {
  /** Bytes a second. */
  downSpeed: number;
  upSpeed: number;
  /** Bytes since the app opened. */
  down: number;
  up: number;
}

export function parseNetDev(text: string): Map<string, Counters> {
  const counters = new Map<string, Counters>();
  for (const line of text.split("\n")) {
    // "  wlan0: 123 …" or "wlan0:123 …"; the header's lines have no colon
    const m = /^\s*(.+?):\s*(\d.*)$/.exec(line);
    if (!m) continue;
    const n = m[2].trim().split(/\s+/).map(Number);
    counters.set(m[1], { down: n[0], up: n[8] });
  }
  return counters;
}

const VIRTUAL =
  /^(lo|docker|br-|bridge|veth|virbr|vnet|tun|tap|tailscale|wg|zt|ppp|ifb|dummy|nordlynx|proton)/;

/** The network cards' counters: those with a device behind them, or by name where that can't be told. */
export function cards(
  all: Map<string, Counters>,
  hasDevice: (name: string) => boolean,
): Map<string, Counters> {
  const real = new Map([...all].filter(([name]) => hasDevice(name)));
  return real.size ? real : new Map([...all].filter(([name]) => !VIRTUAL.test(name)));
}

export function readCounters(): Map<string, Counters> | null {
  try {
    return cards(parseNetDev(readFileSync("/proc/net/dev", "utf8")), (name) =>
      existsSync(`/sys/class/net/${name}/device`),
    );
  } catch {
    return null; // Android, or not Linux
  }
}

/** Adds up what the counters gained at each `tick`. */
export class TrafficMeter {
  readonly #read: () => Map<string, Counters> | null;
  readonly #last: Map<string, Counters>;
  #at: number;
  #down = 0;
  #up = 0;

  constructor(now: number, read = readCounters) {
    this.#read = read;
    this.#last = new Map(read() ?? []);
    this.#at = now;
  }

  tick(now: number): Traffic | null {
    const counters = this.#read();
    if (!counters) return null;
    let down = 0;
    let up = 0;
    for (const [name, c] of counters) {
      // a card that wasn't there counts from zero, and so does one that was reset (unplugged, its driver reloaded)
      const last = this.#last.get(name) ?? { down: 0, up: 0 };
      down += c.down >= last.down ? c.down - last.down : c.down;
      up += c.up >= last.up ? c.up - last.up : c.up;
      this.#last.set(name, c);
    }
    const seconds = Math.max(0.001, (now - this.#at) / 1000);
    this.#at = now;
    this.#down += down;
    this.#up += up;
    return { downSpeed: down / seconds, upSpeed: up / seconds, down: this.#down, up: this.#up };
  }
}
