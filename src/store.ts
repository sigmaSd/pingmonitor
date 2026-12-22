// What the app remembers from one launch to the next: the hosts being watched and the bookmarks, in one JSON file.
// Read as untrusted: whatever isn't a valid host is dropped.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { cleanHost } from "./ping.ts";

export interface Bookmark {
  host: string;
  name: string;
}
export interface Saved {
  hosts: string[];
  bookmarks: Bookmark[];
}

const DEFAULT_HOST = "1.1.1.1";
export const cleanName = (name: unknown) => (typeof name === "string" ? name.trim().slice(0, 100) : "");

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined; // none yet, or unreadable
  }
}

/** Valid hosts, once each. */
function hostsIn(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return [
    ...new Set(list.map((h) => (typeof h === "string" ? cleanHost(h) : null)).filter((h) => h !== null)),
  ];
}

function bookmarksIn(list: unknown): Bookmark[] {
  if (!Array.isArray(list)) return [];
  const found = new Map<string, Bookmark>();
  for (const b of list as { host?: unknown; ip?: unknown; name?: unknown }[]) {
    const typed = b?.host ?? b?.ip; // "ip" before 0.10
    const host = typeof typed === "string" ? cleanHost(typed) : null;
    if (host) found.set(host, { host, name: cleanName(b.name) });
  }
  return [...found.values()];
}

/** Where the app kept its two files before 0.10. */
export const oldFolder = () => join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "pingmonitor");

export class Store {
  readonly #file: string;
  saved: Saved;

  /** `old`: the folder of a version before 0.10, read (and left alone) the first time. */
  constructor(file: string, old?: string) {
    this.#file = file;
    const now = readJson(file) as Partial<Saved> | undefined;
    this.saved = now
      ? { hosts: hostsIn(now.hosts), bookmarks: bookmarksIn(now.bookmarks) }
      : {
          hosts: old ? hostsIn(readJson(join(old, "monitors.json"))) : [],
          bookmarks: old ? bookmarksIn(readJson(join(old, "bookmarks.json"))) : [],
        };
    if (!now && !this.saved.hosts.length) this.saved.hosts = [DEFAULT_HOST];
  }

  save() {
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      // whole or not at all: the app may be killed while writing
      writeFileSync(`${this.#file}.new`, `${JSON.stringify(this.saved, null, 2)}\n`);
      renameSync(`${this.#file}.new`, this.#file);
    } catch (e) {
      console.error(`Not saved (${this.#file}): ${(e as Error).message}`);
    }
  }
}
