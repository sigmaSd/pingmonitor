import "./_env.ts";
import { request } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { cookieName } from "../src/guard.ts";
import { Monitor, type Event, type State } from "../src/monitor.ts";
import type { PingEvents } from "../src/ping.ts";
import { serve, type Served } from "../src/server.ts";
import { Store } from "../src/store.ts";
import { TrafficMeter } from "../src/traffic.ts";
import { scratch, until } from "./_env.ts";

let served: Served;
let monitor: Monitor;
let cookie: string;
const pings = new Map<string, PingEvents>();
const running = new Set<string>();

beforeAll(async () => {
  const folder = scratch();
  const pages = join(folder, "pages");
  mkdirSync(pages);
  writeFileSync(join(pages, "index.html"), "<!doctype html>page");
  writeFileSync(join(folder, "secret.html"), "not for the page");
  let down = 0;
  monitor = new Monitor({
    store: new Store(join(folder, "state.json")),
    offline: true,
    meter: new TrafficMeter(Date.now(), () => new Map([["wlan0", { down: (down += 1000), up: 0 }]])),
    ping: (host, events) => {
      pings.set(host, events);
      return { start: () => void running.add(host), stop: () => void running.delete(host) };
    },
  });
  served = await serve(monitor, { pages, port: 0 });
  cookie = `${cookieName(served.port)}=${served.secret}`;
});
afterAll(async () => {
  monitor.close();
  await served.close();
});

/** fetch() won't send a false Host or Origin: node:http does. */
function ask(path: string, headers: Record<string, string> = {}, method = "GET", body?: string) {
  return new Promise<{ status: number; text: string; headers: Record<string, unknown> }>(
    (resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: served.port, path, method, headers }, (res) => {
        let text = "";
        res.on("data", (b: Buffer) => (text += b));
        res.on("end", () => resolve({ status: res.statusCode!, text, headers: res.headers }));
      });
      req.on("error", reject);
      req.end(body);
    },
  );
}
const act = (method: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  ask(
    path,
    {
      cookie,
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(JSON.stringify(body))),
      ...headers,
    },
    method,
    JSON.stringify(body),
  );

test("server: nothing without the key", async () => {
  for (const path of ["/", "/api/events", "/index.html"]) expect((await ask(path)).status).toBe(403);
  expect((await act("POST", "/api/hosts", { host: "9.9.9.9" }, { cookie: "" })).status).toBe(403);
  expect((await ask("/?k=wrong")).status).toBe(403);
});

test("server: the key opens the page, and leaves the address", async () => {
  const entry = await ask(`/?k=${served.secret}`);
  expect(entry.status).toBe(303);
  expect(entry.headers.location).toBe("/");
  expect(String(entry.headers["set-cookie"])).toMatch(/HttpOnly; SameSite=Strict/);
  const page = await ask("/", { cookie });
  expect(page.text).toBe("<!doctype html>page");
  expect(page.headers["content-security-policy"]).toContain("script-src 'self'");
});

test("server: another site, or a name pointed at this computer, is refused even with the key", async () => {
  expect((await ask("/", { cookie, host: "evil.example" })).status).toBe(403);
  expect(
    (await act("POST", "/api/hosts", { host: "9.9.9.9" }, { origin: "https://evil.example" })).status,
  ).toBe(403);
  expect(
    (await act("POST", "/api/hosts", { host: "9.9.9.9" }, { "sec-fetch-site": "cross-site" })).status,
  ).toBe(403);
});

test("server: not reachable from the network", async () => {
  const outside = Object.values(networkInterfaces())
    .flat()
    .find((a) => a && a.family === "IPv4" && !a.internal);
  if (!outside) return; // a machine without a network
  await expect(fetch(`http://${outside.address}:${served.port}/`)).rejects.toThrow();
});

test("server: the routes that ran commands and fetched addresses are gone", async () => {
  const command = encodeURIComponent(JSON.stringify({ cmd: "id", args: [] }));
  for (const path of [
    `/__denoapk/exec/${command}`,
    `/__denoapk/exec-stream/${command}`,
    "/__denoapk/proxy/https%3A%2F%2Fexample.com",
  ])
    expect((await ask(path, { cookie })).status).toBe(404);
});

test("server: only the page's own files", async () => {
  for (const path of [
    "/../secret.html",
    "/%2e%2e/secret.html",
    "/..%2fsecret.html",
    "/%2e%2e%2f%2e%2e%2fpackage.json",
  ])
    expect((await ask(path, { cookie })).status).toBe(404);
  expect((await ask("/%", { cookie })).status).toBeGreaterThanOrEqual(400);
});

test("server: a host that isn't one is refused, and never pinged", async () => {
  for (const host of ["-f", "a;id", "<img src=x onerror=alert(1)>", "", 3]) {
    const res = await act("POST", "/api/hosts", { host });
    // "3" is a mistyped address
    expect([host, res.status]).toEqual([host, 400]);
  }
  expect((await act("POST", "/api/bookmarks", { host: "$(id)", name: "x" })).status).toBe(400);
  expect((await act("POST", "/api/hosts", { host: "a".repeat(20_000) })).status).toBe(400);
  expect([...running]).toEqual(["1.1.1.1"]);
});

test("server: hosts, bookmarks and pause, told to every page as they change", async () => {
  const heard: (State | Event)[] = [];
  const stream = await fetch(`${served.origin}/api/events`, { headers: { cookie } });
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  void (async () => {
    let text = "";
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: "" }));
      if (done) return;
      const parts = (text + value).split("\n\n");
      text = parts.pop()!;
      for (const p of parts) heard.push(JSON.parse(p.slice(6)) as State | Event);
    }
  })();
  const last = <T extends Event["type"]>(type: T) =>
    heard.findLast((e) => e.type === type) as Extract<Event, { type: T }> | undefined;

  await until(() => heard.length > 0);
  expect(heard[0]).toMatchObject({ type: "state", paused: false, hosts: [{ host: "1.1.1.1" }] });

  await act("POST", "/api/hosts", { host: "example.com" });
  await until(() => last("hosts")?.hosts.length === 2);
  expect([...running]).toEqual(["1.1.1.1", "example.com"]);

  pings.get("example.com")!.lost(Date.now(), "1-1");
  await until(() => last("sample")?.stats.lost === 1);
  pings.get("example.com")!.answer(Date.now(), 1100, "1-1");
  await until(() => last("host")?.host.stats.lost === 0);

  await act("POST", "/api/bookmarks", { host: "example.com", name: "<b>Home</b>" });
  await act("POST", "/api/bookmarks", { host: "example.com", name: "Home" });
  await until(() => last("bookmarks")?.bookmarks[0]?.name === "Home");
  expect(last("bookmarks")!.bookmarks).toHaveLength(1);

  await act("POST", "/api/pause", { paused: true });
  await until(() => last("paused")?.paused === true);
  expect(running.size).toBe(0);
  await act("POST", "/api/pause", { paused: false });
  await act("DELETE", "/api/hosts", { host: "example.com" });
  await until(() => last("hosts")?.hosts.length === 1);
  expect([...running]).toEqual(["1.1.1.1"]);

  // the traffic: every second, and adding up
  await until(() => heard.filter((e) => e.type === "traffic").length >= 2);
  const [a, b] = heard.filter((e) => e.type === "traffic").slice(-2) as Extract<Event, { type: "traffic" }>[];
  expect(b.traffic.down).toBe(a.traffic.down + 1000);
  await reader.cancel();
});
