// The local server the app's window talks to: the built page, its events (server-sent), and the few things it can
// ask. On 127.0.0.1 only, and only for the app's own window (src/guard.ts). There is no way to run a command
// or fetch an address through it: a page can name a host to ping, checked in src/ping.ts, and nothing else.

import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { CSP, entryUrl, guard, newSecret } from "./guard.ts";
import { serve as listen } from "./http.ts";
import { RequestError, type Monitor } from "./monitor.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
const MAX_BODY = 10_000;

/** What only the shell can do. */
export interface Shell {
  installUpdate(): void;
  openDownloads(): void;
}
const noShell: Shell = { installUpdate: () => {}, openDownloads: () => {} };

export interface Served {
  origin: string;
  port: number;
  secret: string;
  /** The address that lets a browser tab (or the phone's WebView) in. */
  entry: string;
  close(): Promise<void>;
}

export async function serve(
  monitor: Monitor,
  options: { pages: string; port: number; shell?: Shell },
): Promise<Served> {
  const secret = newSecret();
  const shell = options.shell ?? noShell;
  let port = options.port;

  async function page(path: string): Promise<Response> {
    const file = normalize(join(options.pages, path === "/" ? "index.html" : decodeURIComponent(path)));
    const type = TYPES[extname(file)];
    if (!type || !file.startsWith(normalize(options.pages + sep))) return notFound();
    try {
      return new Response(await readFile(file), {
        headers: { "content-type": type, "cache-control": "no-cache", "content-security-policy": CSP },
      });
    } catch {
      return notFound();
    }
  }

  function events(): Response {
    const text = new TextEncoder();
    let stop = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (e: unknown) => controller.enqueue(text.encode(`data: ${JSON.stringify(e)}\n\n`));
        send(monitor.state());
        stop = monitor.listen(send);
      },
      cancel: () => stop(),
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
    });
  }

  const actions: Record<string, (body: Record<string, unknown>) => void> = {
    "POST /api/hosts": (b) => void monitor.addHost(String(b.host ?? "")),
    "DELETE /api/hosts": (b) => monitor.removeHost(String(b.host ?? "")),
    "POST /api/bookmarks": (b) => monitor.addBookmark(String(b.host ?? ""), b.name),
    "DELETE /api/bookmarks": (b) => monitor.removeBookmark(String(b.host ?? "")),
    "POST /api/pause": (b) => monitor.pause(b.paused === true),
    "POST /api/update": () => shell.installUpdate(),
    "POST /api/downloads": () => shell.openDownloads(),
  };

  async function answer(req: Request): Promise<Response> {
    const refused = guard(req, { secret, port: () => port });
    if (refused) return refused;
    const { pathname } = new URL(req.url);
    if (req.method === "GET") return pathname === "/api/events" ? events() : await page(pathname);
    const action = actions[`${req.method} ${pathname}`];
    if (!action) return notFound();
    try {
      if (Number(req.headers.get("content-length") ?? Infinity) > MAX_BODY)
        throw new RequestError("too long");
      const body = (await req.json()) as unknown;
      if (typeof body !== "object" || body === null) throw new RequestError("an object is expected");
      action(body as Record<string, unknown>);
      return Response.json({ ok: true });
    } catch (e) {
      if (!(e instanceof RequestError || e instanceof SyntaxError)) throw e;
      return Response.json({ error: e.message }, { status: 400 });
    }
  }

  const server = await listen(
    async (req) => {
      const response = await answer(req);
      for (const [name, value] of Object.entries(HEADERS)) response.headers.set(name, value);
      return response;
    },
    { hostname: "127.0.0.1", port },
  );
  port = server.port;
  return {
    origin: `http://127.0.0.1:${port}`,
    port,
    secret,
    entry: entryUrl(port, secret),
    close() {
      const closed = server.close();
      server.server.closeAllConnections(); // the event streams never end by themselves
      return closed;
    },
  };
}

const notFound = () => new Response("not found", { status: 404 });
