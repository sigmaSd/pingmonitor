// The window: what the local server says (src/monitor.ts, over server-sent events) drawn as the live chart, the
// table, the history and the traffic; what the user does sent back to it. Names and hosts are only ever set as
// text, never as markup.

import "./desktop.ts";
import { bytes, duration, milliseconds, percent, speed } from "../../src/format.ts";
import type { Bookmark } from "../../src/store.ts";
import type { Event, Histories, HostState, State, Update } from "../../src/monitor.ts";
import type { Network } from "../../src/network.ts";
import type { Traffic } from "../../src/traffic.ts";
import type { Trouble } from "../../src/ping.ts";
import { RECENT } from "../../src/history.ts";
import { icon, iconButton, type Icon } from "./icons.ts";
import { LiveChart } from "./live.ts";
import { Strips } from "./strips.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

$("version").textContent = __APP_VERSION__;
for (const b of document.querySelectorAll<HTMLElement>("[data-icon]")) b.append(icon(b.dataset.icon as Icon));

const COLOURS = 5; // --host-0 … --host-4 (style.css)
const live = new LiveChart($<HTMLCanvasElement>("live"));
let strips: Strips;
let start = 0;
let hosts: HostState[] = [];
let bookmarks: Bookmark[] = [];
let paused = false;
let update: Update = null;
let history: Histories;
/** A host keeps its colour for as long as it's here, whatever else comes and goes. */
const slots = new Map<string, number>();

// ── asking the server ──

async function ask(method: "POST" | "DELETE", what: string, body: object): Promise<string | null> {
  try {
    const res = await fetch(`/api/${what}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok ? null : ((await res.json()) as { error: string }).error;
  } catch {
    return "Ping Monitor isn't answering: start it again";
  }
}

// ── drawing ──

const nameOf = (host: string) => bookmarks.find((b) => b.host === host)?.name ?? "";
const labelOf = (host: string) => (nameOf(host) ? `${nameOf(host)} (${host})` : host);

function giveColours() {
  for (const host of slots.keys()) if (!hosts.some((h) => h.host === host)) slots.delete(host);
  for (const { host } of hosts) {
    if (slots.has(host)) continue;
    const taken = new Set(slots.values());
    let slot = 0;
    while (taken.has(slot)) slot++;
    slots.set(host, slot);
  }
}

function drawLive() {
  live.draw(
    hosts.map(({ host, recent }) => ({
      label: labelOf(host),
      colour: slots.get(host)! % COLOURS,
      dashed: Math.floor(slots.get(host)! / COLOURS) % 2 === 1,
      samples: recent,
    })),
    paused ? Math.max(0, ...hosts.map((h) => h.recent.at(-1)?.at ?? 0)) || Date.now() : Date.now(),
  );
}

function drawHistory() {
  $("since").textContent = duration(history.now - start);
  strips.draw(
    hosts.map(({ host, stats }) => ({
      host,
      label: nameOf(host) || host,
      colour: slots.get(host)! % COLOURS,
      avg: stats.avg,
    })),
    history,
  );
}

const TROUBLE: Record<Trouble, string> = {
  "not-allowed": "Not allowed",
  "no-ping": "No ping",
  "unknown-host": "Unknown host",
  unreachable: "No network",
};

/** Each host's row, made once and then only updated: a click on its button is never lost to a redraw. */
const rows = new Map<string, HTMLTableRowElement>();

function drawTable() {
  for (const [host, row] of rows) {
    if (hosts.some((h) => h.host === host)) continue;
    row.remove();
    rows.delete(host);
  }
  for (const h of hosts) {
    if (!rows.has(h.host)) {
      const row = $<HTMLTableSectionElement>("hosts").insertRow();
      row.className = `host-${slots.get(h.host)! % COLOURS}`;
      const first = row.insertCell();
      first.append(
        Object.assign(document.createElement("span"), { className: "dot" }),
        h.host,
        document.createElement("small"),
      );
      for (const label of ["Now", "Average", "Slowest", "Lost", "Downtime"])
        row.insertCell().dataset.label = label;
      row
        .insertCell()
        .append(
          iconButton(
            "close",
            `Stop monitoring ${h.host}`,
            () => void ask("DELETE", "hosts", { host: h.host }),
          ),
        );
      rows.set(h.host, row);
    }
    drawRow(h);
  }
}

function drawRow({ host, stats, trouble, recent }: HostState) {
  const row = rows.get(host);
  if (!row) return;
  row.querySelector("small")!.textContent = nameOf(host);
  const last = recent.at(-1);
  const down = stats.downMs + (stats.downSince === null ? 0 : Date.now() - stats.downSince);
  const times = stats.outages + (stats.downSince === null ? 0 : 1);
  let now = "–";
  if (paused) now = "Paused";
  else if (trouble) now = TROUBLE[trouble];
  else if (last) now = last.ms === null ? "No answer" : milliseconds(last.ms);
  const texts = [
    now,
    stats.avg === null ? "–" : milliseconds(stats.avg),
    stats.max === null ? "–" : milliseconds(stats.max),
    stats.sent ? percent(stats.lost, stats.sent) : "–",
    times ? `${duration(down)} (${times}×)` : stats.sent ? "none" : "–",
  ];
  texts.forEach((text, i) => {
    const cell = row.cells[i + 1];
    if (cell.textContent !== text) cell.textContent = text; // not while it's being selected
  });
  row.cells[1].classList.toggle("bad", !paused && (trouble !== null || last?.ms === null));
  row.cells[5].classList.toggle("bad", !paused && stats.downSince !== null);
}

function drawTraffic(traffic: Traffic | null) {
  $("traffic").hidden = !traffic;
  if (!traffic) return;
  $("down-speed").textContent = speed(traffic.downSpeed);
  $("up-speed").textContent = speed(traffic.upSpeed);
  $("down").textContent = `${bytes(traffic.down)} total`;
  $("up").textContent = `${bytes(traffic.up)} total`;
}

function drawNetwork({ publicIp, local }: Network) {
  $("public-ip").textContent = publicIp === null ? "…" : publicIp || "unknown";
  $("local").hidden = !local.length;
  $("local-ip").textContent = local.map((l) => `${l.address} (${l.name})`).join(", ");
}

function drawPause() {
  const label = paused ? "Resume" : "Pause";
  const button = $("pause");
  button.title = label;
  button.setAttribute("aria-label", label);
  button.replaceChildren(icon(paused ? "play" : "pause"));
}

function drawBookmarks() {
  $("saved").replaceChildren(
    ...bookmarks.map((b) =>
      Object.assign(document.createElement("option"), { value: b.host, label: b.name }),
    ),
  );
  const items = bookmarks.map((b) => {
    const item = document.createElement("li");
    const text = document.createElement("div");
    text.append(b.name || b.host);
    if (b.name) text.append(Object.assign(document.createElement("small"), { textContent: b.host }));
    item.append(
      text,
      iconButton("watch", `Monitor ${b.host}`, () => {
        void ask("POST", "hosts", { host: b.host });
        $<HTMLDialogElement>("bookmarks").close();
      }),
      iconButton(
        "delete",
        `Delete the bookmark ${b.host}`,
        () => void ask("DELETE", "bookmarks", { host: b.host }),
      ),
    );
    return item;
  });
  const none = Object.assign(document.createElement("li"), {
    className: "empty",
    textContent: "None yet. Give an address a name to find it again.",
  });
  $("bookmark-list").replaceChildren(...(items.length ? items : [none]));
}

/** What needs the user: a ping that isn't permitted (and how to allow it), an update. */
function drawNotices() {
  const notices: HTMLElement[] = [];
  const notice = (text: string, ...more: HTMLElement[]) => {
    const box = document.createElement("div");
    box.append(Object.assign(document.createElement("p"), { textContent: text }), ...more);
    notices.push(box);
  };
  const button = (text: string, click: () => void) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: text });
    b.addEventListener("click", click);
    return b;
  };
  if (hosts.some((h) => h.trouble === "not-allowed")) {
    const command =
      "echo 'net.ipv4.ping_group_range = 0 2147483647' | sudo tee /etc/sysctl.d/99-ping.conf && sudo sysctl --system";
    notice(
      "This system doesn't let your user ping. To allow it, for good, run this in a terminal; Ping Monitor then starts by itself.",
      Object.assign(document.createElement("code"), { textContent: command }),
      button("Copy", () => void navigator.clipboard.writeText(command)),
    );
  }
  if (hosts.some((h) => h.trouble === "no-ping"))
    notice(
      "The ping command is missing: install it (the package is iputils, or iputils-ping on Debian and Ubuntu).",
    );
  if (update?.ready)
    notice(
      `Ping Monitor ${update.version} is ready.`,
      button("Restart to update", () => void ask("POST", "update", {})),
    );
  else if (update)
    notice(
      `Ping Monitor ${update.version} is out.`,
      button("Download", () => void ask("POST", "downloads", {})),
    );
  $("notices").replaceChildren(...notices);
}

function drawAll() {
  giveColours();
  drawTable();
  drawLive();
  drawHistory();
  drawNotices();
}

// ── what the server says ──

function hear(e: State | Event) {
  switch (e.type) {
    case "state":
      ({ start, hosts, bookmarks, paused, update, history } = e);
      strips = new Strips($("strips"), $("tip"), start, history);
      $("strips").replaceChildren();
      drawTraffic(e.traffic);
      drawNetwork(e.network);
      drawPause();
      drawBookmarks();
      return drawAll();
    case "sample": {
      const h = hosts.find((o) => o.host === e.host);
      if (!h) return;
      h.stats = e.stats;
      h.recent.push(e.sample);
      if (h.recent.length > RECENT) h.recent.shift();
      return drawRow(h);
    }
    case "host":
      hosts = hosts.map((h) => (h.host === e.host.host ? e.host : h));
      return drawRow(e.host);
    case "hosts":
      hosts = e.hosts;
      return drawAll();
    case "trouble": {
      const h = hosts.find((o) => o.host === e.host);
      if (!h) return;
      h.trouble = e.trouble;
      drawRow(h);
      return drawNotices();
    }
    case "bookmarks":
      bookmarks = e.bookmarks;
      drawBookmarks();
      return drawAll();
    case "paused":
      paused = e.paused;
      drawPause();
      return drawTable();
    case "traffic":
      return drawTraffic(e.traffic);
    case "network":
      return drawNetwork(e.network);
    case "update":
      update = e.update;
      return drawNotices();
    case "history":
      history = e;
      return drawHistory();
  }
}
const events = new EventSource("/api/events");
events.addEventListener("message", (m) => hear(JSON.parse(m.data as string) as State | Event));

// The chart moves on once a second, whether or not anything answers; the time spent down counts up with it
setInterval(() => {
  if (!hosts.length || paused || document.hidden) return;
  drawLive();
  for (const h of hosts) if (h.stats.downSince !== null) drawRow(h);
}, 1000);
const redraw = () => {
  if (!strips) return;
  drawLive();
  drawHistory();
};
addEventListener("resize", redraw);
document.addEventListener("visibilitychange", redraw);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);

// ── what the user does ──

$("add").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("host");
  if (!input.value.trim()) return;
  void ask("POST", "hosts", { host: input.value }).then((error) => {
    input.setCustomValidity(error ?? "");
    if (error) input.reportValidity();
    else input.value = "";
  });
});
$("host").addEventListener("input", (e) => (e.target as HTMLInputElement).setCustomValidity(""));
$("pause").addEventListener("click", () => void ask("POST", "pause", { paused: !paused }));

const dialog = $<HTMLDialogElement>("bookmarks");
$("bookmarks-open").addEventListener("click", () => dialog.showModal());
$("bookmarks-close").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) dialog.close(); // the backdrop
});
$("bookmark-add").addEventListener("submit", (e) => {
  e.preventDefault();
  const host = $<HTMLInputElement>("bookmark-host");
  const name = $<HTMLInputElement>("bookmark-name");
  void ask("POST", "bookmarks", { host: host.value, name: name.value }).then((error) => {
    $("bookmark-error").textContent = error;
    $("bookmark-error").hidden = !error;
    if (!error) host.value = name.value = "";
  });
});
