// The history since the app opened, a strip a host: a bar for each slice of time (src/history.ts), as tall as its
// average ping, in the host's colour, or amber when an answer was unusually slow, red when some never came.
// Pointing at a bar tells its numbers.

import { duration, milliseconds, percent } from "../../src/format.ts";
import { BUCKETS, level, type Slice } from "../../src/history.ts";
import type { Histories } from "../../src/monitor.ts";

export interface Strip {
  host: string;
  label: string;
  colour: number;
  avg: number | null;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export class Strips {
  readonly #box: HTMLElement;
  readonly #tip: HTMLElement;
  readonly #start: number;
  #history: Histories;

  constructor(box: HTMLElement, tip: HTMLElement, start: number, history: Histories) {
    this.#box = box;
    this.#tip = tip;
    this.#start = start;
    this.#history = history;
  }

  draw(strips: Strip[], history: Histories) {
    this.#history = history;
    while (this.#box.childElementCount > strips.length) this.#box.lastElementChild!.remove();
    strips.forEach((strip, i) => {
      const row = (this.#box.children[i] as HTMLElement | undefined) ?? this.#row();
      row.dataset.host = strip.host;
      row.firstElementChild!.textContent = strip.label;
      row.firstElementChild!.setAttribute("title", strip.label);
      this.#bars(row.lastElementChild as HTMLCanvasElement, strip);
    });
  }

  #row(): HTMLElement {
    const row = document.createElement("div");
    row.className = "strip";
    const canvas = document.createElement("canvas");
    canvas.addEventListener("pointermove", (e) => this.#point(row.dataset.host!, canvas, e));
    canvas.addEventListener("pointerleave", () => (this.#tip.hidden = true));
    row.append(document.createElement("span"), canvas);
    this.#box.append(row);
    return row;
  }

  /** How many slices the strip is wide: what there is so far, at least a minute's (then it fills up). */
  #count() {
    return Math.min(
      BUCKETS,
      Math.max(12, Math.floor((this.#history.now - this.#start) / this.#history.width) + 1),
    );
  }

  #bars(canvas: HTMLCanvasElement, { host, colour, avg }: Strip) {
    const ratio = devicePixelRatio;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(ratio, ratio);
    const slices = this.#history.slices[host] ?? [];
    const mean = (s: Slice) => (s.sent > s.lost ? s.sum / (s.sent - s.lost) : 0);
    const top = Math.max(1, ...slices.map(mean));
    const step = width / this.#count();
    const gap = step >= 4 ? 1 : 0;
    const colours = { ok: css(`--host-${colour}`), slow: css("--slow"), lost: css("--lost") };
    for (const s of slices) {
      const what = level(s, avg);
      const x = s.index * step;
      if (what === "lost") {
        ctx.fillStyle = css("--lost-soft");
        ctx.fillRect(x, 0, step - gap, height);
      }
      // the more were lost, the taller the red: a slice with no answer at all fills the strip
      const share = what === "lost" ? Math.max(mean(s) / top, s.lost / s.sent) : mean(s) / top;
      const h = Math.max(2, share * (height - 1));
      ctx.fillStyle = colours[what];
      ctx.fillRect(x, height - h, Math.max(1, step - gap), h);
    }
  }

  #point(host: string, canvas: HTMLCanvasElement, e: PointerEvent) {
    const box = canvas.getBoundingClientRect();
    const index = Math.floor(((e.clientX - box.left) / box.width) * this.#count());
    const s = this.#history.slices[host]?.find((slice) => slice.index === index);
    this.#tip.hidden = !s;
    if (!s) return;
    const at = this.#start + index * this.#history.width;
    const time = new Date(at).toLocaleTimeString();
    const lines = [`${time}, ${duration(this.#history.width)}`];
    if (s.sent > s.lost)
      lines.push(`${milliseconds(s.sum / (s.sent - s.lost))} on average, ${milliseconds(s.max)} at most`);
    if (s.lost) lines.push(`${percent(s.lost, s.sent)} without an answer`);
    this.#tip.replaceChildren(
      ...lines.map((text) => Object.assign(document.createElement("div"), { textContent: text })),
    );
    const tip = this.#tip.getBoundingClientRect();
    this.#tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.width - 8, e.clientX - tip.width / 2))}px`;
    this.#tip.style.top = `${box.top - tip.height - 6}px`;
  }
}
