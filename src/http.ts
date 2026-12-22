// The local HTTP server on node:http, for a handler written with the web's Request / Response: each request
// becomes a Request, each Response is written back, streamed (server-sent events stay open).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";

/** The answer to a request; null: not ours (in development, Vite serves the pages). */
export type Handler = (req: Request) => Promise<Response | null> | Response | null;

function toRequest(msg: IncomingMessage, signal: AbortSignal): Request {
  const headers = new Headers();
  for (let i = 0; i < msg.rawHeaders.length; i += 2) headers.append(msg.rawHeaders[i], msg.rawHeaders[i + 1]);
  const body =
    msg.method === "GET" || msg.method === "HEAD"
      ? undefined
      : (Readable.toWeb(msg) as ReadableStream<Uint8Array>);
  return new Request(`http://${msg.headers.host ?? "127.0.0.1"}${msg.url ?? "/"}`, {
    method: msg.method,
    headers,
    body,
    signal,
    // @ts-ignore: needed by Node to send a stream as a request body; not in the DOM types
    duplex: "half",
  });
}

async function send(res: ServerResponse, response: Response) {
  const headers: Record<string, string | string[]> = {};
  response.headers.forEach((v, k) => {
    if (k !== "set-cookie") headers[k] = v;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) headers["set-cookie"] = cookies;
  res.writeHead(response.status, headers);
  if (!response.body) return res.end();
  const reader = response.body.getReader();
  res.on("close", () => reader.cancel().catch(() => {})); // the window went away (an event stream)
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) await new Promise((r) => res.once("drain", r));
    }
  } catch {
    /* cancelled */
  }
  res.end();
}

/** `handler` for node:http — also a Vite (Connect) middleware: what `handler` leaves (null) goes to `next`. */
export function nodeHandler(handler: Handler) {
  return async (msg: IncomingMessage, res: ServerResponse, next?: () => void) => {
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    let response: Response | null;
    try {
      response = await handler(toRequest(msg, abort.signal));
    } catch (e) {
      console.error(e);
      response = Response.json({ error: (e as Error).message }, { status: 500 });
    }
    if (response) await send(res, response);
    else if (next) next();
    else await send(res, new Response("not found", { status: 404 }));
  };
}

/** Listen on `hostname:port` (port 0: any free one) and answer with `handler`. */
export function serve(handler: Handler, opts: { hostname: string; port: number }) {
  const server: Server = createServer(nodeHandler(handler));
  return new Promise<{ server: Server; port: number; close(): Promise<void> }>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.hostname, () => {
      const address = server.address();
      resolve({
        server,
        port: typeof address === "object" && address ? address.port : opts.port,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}
