// The app's core: the hosts being pinged with their histories, the bookmarks, the machine's traffic and its
// addresses. Everything measured lives here, in memory, for as long as the app is open: a page that reloads finds
// it again, closing the app forgets it (only the hosts and bookmarks are kept, src/store.ts). The local server
// (src/server.ts) hands `state()` to a page when it opens, then each event.

import { History, widthAt, type Sample, type Slice, type Stats } from "./history.ts";
import { localAddresses, publicAddress, watchNetwork, type Network } from "./network.ts";
import { cleanHost, PingSession, type PingEvents, type Trouble } from "./ping.ts";
import { cleanName, type Bookmark, type Store } from "./store.ts";
import { TrafficMeter, type Traffic } from "./traffic.ts";

export interface HostState {
  host: string;
  stats: Stats;
  trouble: Trouble | null;
  recent: Sample[];
}
/** The histories, cut the same way for every host: slice i covers from start + i × width. */
export interface Histories {
  type: "history";
  now: number;
  width: number;
  slices: Record<string, Slice[]>;
}
/** A new version: downloaded and ready to install, or only published (a .rpm or .deb). */
export type Update = { version: string; ready: boolean } | null;

export type Event =
  | { type: "sample"; host: string; sample: Sample; stats: Stats }
  /** A late answer changed the past: every sample again. */
  | { type: "host"; host: HostState }
  | { type: "hosts"; hosts: HostState[] }
  | { type: "trouble"; host: string; trouble: Trouble | null }
  | { type: "bookmarks"; bookmarks: Bookmark[] }
  | { type: "paused"; paused: boolean }
  | { type: "traffic"; traffic: Traffic }
  | { type: "network"; network: Network }
  | { type: "update"; update: Update }
  | Histories;

export interface State {
  type: "state";
  start: number;
  hosts: HostState[];
  bookmarks: Bookmark[];
  paused: boolean;
  /** null: this system doesn't tell (Android). */
  traffic: Traffic | null;
  network: Network;
  update: Update;
  history: Histories;
}

interface Watched {
  history: History;
  session: Pick<PingSession, "start" | "stop"> | null;
  trouble: Trouble | null;
}

export class RequestError extends Error {}

/** More at once would only be a mistake (or a runaway page): each is a process. */
export const MAX_HOSTS = 30;
const SECOND = 1000;
const HISTORY_EVERY = 5;
/** A second's timer this late: the computer slept, nothing was measured meanwhile. */
const SLEPT = 10 * SECOND;

export interface MonitorOptions {
  store: Store;
  /** For tests: another way to ping. */
  ping?: (host: string, events: PingEvents) => Pick<PingSession, "start" | "stop">;
  meter?: TrafficMeter;
  /** For tests: no network asked nor watched. */
  offline?: boolean;
}

export class Monitor {
  readonly start = Date.now();
  readonly #store: Store;
  readonly #ping: NonNullable<MonitorOptions["ping"]>;
  readonly #meter: TrafficMeter;
  readonly #listeners = new Set<(e: Event) => void>();
  readonly #hosts = new Map<string, Watched>();
  #paused = false;
  #traffic: Traffic | null = null;
  #network: Network = { publicIp: null, local: localAddresses() };
  #update: Update = null;
  #timer: ReturnType<typeof setInterval>;
  #unwatch = () => {};
  #askAgain: ReturnType<typeof setTimeout> | undefined;
  #asked = 0;
  #closed = false;

  constructor(options: MonitorOptions) {
    this.#store = options.store;
    this.#ping = options.ping ?? ((host, events) => new PingSession(host, events));
    this.#meter = options.meter ?? new TrafficMeter(this.start);
    this.#traffic = this.#meter.tick(this.start);
    for (const host of this.#store.saved.hosts.slice(0, MAX_HOSTS)) this.#watch(host);
    if (!options.offline) {
      void this.#askNetwork();
      this.#unwatch = watchNetwork(() => void this.#askNetwork());
    }
    let last = this.start;
    let ticks = 0;
    this.#timer = setInterval(() => {
      const now = Date.now();
      if (now - last > SLEPT) for (const w of this.#hosts.values()) w.history.gap();
      last = now;
      this.#traffic = this.#meter.tick(now);
      if (this.#traffic) this.#tell({ type: "traffic", traffic: this.#traffic });
      if (++ticks % HISTORY_EVERY === 0) this.#tell(this.#histories(now));
    }, SECOND);
  }

  /** Hear every event, until the returned function is called. */
  listen(listener: (e: Event) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  state(): State {
    return {
      type: "state",
      start: this.start,
      hosts: this.#states(),
      bookmarks: this.#store.saved.bookmarks,
      paused: this.#paused,
      traffic: this.#traffic,
      network: this.#network,
      update: this.#update,
      history: this.#histories(Date.now()),
    };
  }

  addHost(typed: string): string {
    const host = cleanHost(typed);
    if (!host) throw new RequestError(`“${typed.slice(0, 100)}” isn't an address or a host name`);
    if (this.#hosts.has(host)) return host;
    if (this.#hosts.size >= MAX_HOSTS) throw new RequestError(`${MAX_HOSTS} hosts at most`);
    this.#watch(host);
    this.#hostsChanged();
    return host;
  }

  removeHost(host: string) {
    this.#hosts.get(host)?.session?.stop();
    if (this.#hosts.delete(host)) this.#hostsChanged();
  }

  pause(paused: boolean) {
    if (paused === this.#paused) return;
    this.#paused = paused;
    for (const [host, w] of this.#hosts) {
      w.history.gap();
      w.session?.stop();
      w.session = paused ? null : this.#session(host);
    }
    this.#tell({ type: "paused", paused });
    this.#tell({ type: "hosts", hosts: this.#states() });
  }

  /** A bookmark, or a new name for the one there is. */
  addBookmark(typed: string, name: unknown) {
    const host = cleanHost(typed);
    if (!host) throw new RequestError(`“${typed.slice(0, 100)}” isn't an address or a host name`);
    const others = this.#store.saved.bookmarks.filter((b) => b.host !== host);
    this.#bookmarks([...others, { host, name: cleanName(name) }]);
  }

  removeBookmark(host: string) {
    this.#bookmarks(this.#store.saved.bookmarks.filter((b) => b.host !== host));
  }

  setUpdate(update: Update) {
    this.#update = update;
    this.#tell({ type: "update", update });
  }

  close() {
    this.#closed = true;
    clearInterval(this.#timer);
    clearTimeout(this.#askAgain);
    this.#unwatch();
    for (const w of this.#hosts.values()) w.session?.stop();
    this.#listeners.clear();
  }

  #tell(event: Event) {
    for (const listener of this.#listeners) listener(event);
  }

  #states(): HostState[] {
    return [...this.#hosts.keys()].map((host) => this.#state(host));
  }

  #state(host: string): HostState {
    const { history, trouble } = this.#hosts.get(host)!;
    return { host, stats: history.stats, trouble, recent: history.recent };
  }

  #histories(now: number): Histories {
    const slices = Object.fromEntries([...this.#hosts].map(([host, w]) => [host, w.history.slices(now)]));
    return { type: "history", now, width: widthAt(now - this.start), slices };
  }

  #hostsChanged() {
    this.#store.saved.hosts = [...this.#hosts.keys()];
    this.#store.save();
    this.#tell({ type: "hosts", hosts: this.#states() });
    this.#tell(this.#histories(Date.now()));
  }

  #bookmarks(bookmarks: Bookmark[]) {
    this.#store.saved.bookmarks = bookmarks;
    this.#store.save();
    this.#tell({ type: "bookmarks", bookmarks });
  }

  #watch(host: string) {
    this.#hosts.set(host, { history: new History(this.start), session: null, trouble: null });
    if (!this.#paused) this.#hosts.get(host)!.session = this.#session(host);
  }

  #session(host: string) {
    const w = this.#hosts.get(host)!;
    const sample = (at: number, ms: number | null) =>
      this.#tell({ type: "sample", host, sample: { at, ms }, stats: w.history.stats });
    const session = this.#ping(host, {
      lost(at, key) {
        w.history.add(at, null, key);
        sample(at, null);
      },
      answer: (at, ms, key) => {
        if (w.history.answer(at, ms, key)) this.#tell({ type: "host", host: this.#state(host) });
        else sample(at, ms);
      },
      trouble: (trouble) => {
        if (trouble === w.trouble) return;
        w.trouble = trouble;
        this.#tell({ type: "trouble", host, trouble });
      },
    });
    session.start();
    return session;
  }

  async #askNetwork() {
    clearTimeout(this.#askAgain);
    const asked = ++this.#asked;
    const tell = (publicIp: string | null) => {
      this.#network = { publicIp, local: localAddresses() };
      this.#tell({ type: "network", network: this.#network });
    };
    tell(null);
    const ip = await publicAddress();
    if (this.#closed || asked !== this.#asked) return; // the network changed again meanwhile
    tell(ip ?? "");
    if (!ip) this.#askAgain = setTimeout(() => void this.#askNetwork(), 10 * SECOND);
  }
}
