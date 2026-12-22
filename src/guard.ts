// Who may talk to the local server: only the app's own windows.
// - Host: requests addressed to 127.0.0.1 / localhost on our port only — a website can't point a name of its
//   own at this machine (DNS rebinding) and reach the server.
// - A secret per launch: Electron sets it as a cookie in the windows' session; a browser tab (development)
//   opens /?k=<secret>, which the server turns into the cookie (HttpOnly, SameSite=Strict) and drops from the
//   address. Any request without the cookie is refused, so another program, or a page from another site, gets
//   nothing.
// - Writes: refused when they say they come from another origin.
// Before 0.10 the app answered anyone on the network, without a key.

import { timingSafeEqual } from "node:crypto";

export interface GuardOptions {
  secret: string;
  port: () => number; // the port we listen on (known once listening)
}

/** A random secret for this launch. */
export const newSecret = () => crypto.randomUUID().replaceAll("-", "");

/** The cookie holding the secret: one per port (cookies ignore ports), so two launches don't overwrite each other. */
export const cookieName = (port: number) => `pingmonitor_${port}`;

/** The address a browser tab opens first, to be given the cookie. */
export const entryUrl = (port: number, secret: string, path = "/") =>
  `http://127.0.0.1:${port}${path}${path.includes("?") ? "&" : "?"}k=${secret}`;

const HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const READS = ["GET", "HEAD"];

const same = (a: string, b: string) => {
  const x = new TextEncoder().encode(a),
    y = new TextEncoder().encode(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

function cookie(req: Request, name: string): string {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

const refuse = (req: Request, why: string) =>
  (req.headers.get("accept") ?? "").includes("text/html")
    ? new Response(
        `<!doctype html><meta charset="utf-8"><title>Ping Monitor</title>` +
          `<p style="font:16px sans-serif;margin:3em">Ping Monitor opens only in its own window: start the app.</p>`,
        { status: 403, headers: { "content-type": "text/html; charset=utf-8" } },
      )
    : Response.json({ error: `Access refused (${why})` }, { status: 403 });

/** null when the request may go on; else the answer to give instead (a refusal, or the cookie being set). */
export function guard(req: Request, opts: GuardOptions): Response | null {
  const port = opts.port();
  const url = new URL(req.url);

  const host = req.headers.get("host") ?? url.host;
  if (!HOSTS.some((h) => host === `${h}:${port}`)) return refuse(req, "host");

  const origin = req.headers.get("origin");
  if (origin && !HOSTS.some((h) => origin === `http://${h}:${port}`)) return refuse(req, "origin");
  if (!READS.includes(req.method) && req.headers.get("sec-fetch-site") === "cross-site") {
    return refuse(req, "origin");
  }

  const name = cookieName(port);
  const k = url.searchParams.get("k");
  if (k !== null) {
    if (!READS.includes(req.method) || !same(k, opts.secret)) return refuse(req, "key");
    url.searchParams.delete("k");
    return new Response(null, {
      status: 303,
      headers: {
        location: url.pathname + url.search,
        "set-cookie": `${name}=${opts.secret}; Path=/; HttpOnly; SameSite=Strict`,
        "cache-control": "no-store",
      },
    });
  }
  if (!same(cookie(req, name), opts.secret)) return refuse(req, "key");
  return null;
}

/** What the page may load (Content-Security-Policy): its own files from this server, nothing else, nothing inline. */
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");
