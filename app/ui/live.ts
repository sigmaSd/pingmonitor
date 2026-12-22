// The live chart: each host's pings over the last minute or so, placed by the time they were sent, so hosts added
// at different moments still line up. Unanswered pings break the line; the time without an answer is shaded in
// red, whatever the host, so a lost connection can't be missed.

import {
  Chart,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
  type ChartDataset,
  type Plugin,
} from "chart.js";
import type { Sample } from "../../src/history.ts";
import { milliseconds } from "../../src/format.ts";

export interface Line {
  label: string;
  /** Which of the palette's colours, and whether it's its second time around (then dashed). */
  colour: number;
  dashed: boolean;
  samples: Sample[];
}
type Point = { x: number; y: number | null };

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** The chart's points. Nothing measured for a while (paused, asleep): NaN breaks the line, without being a loss. */
function points(samples: Sample[]): Point[] {
  return samples.flatMap((s, i) => {
    const point = { x: s.at, y: s.ms };
    return i && s.at - samples[i - 1].at > 3500 ? [{ x: s.at - 1, y: Number.NaN }, point] : [point];
  });
}

/** The seconds without an answer, shaded behind the lines. */
const outages: Plugin<"line"> = {
  id: "outages",
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea: area, scales } = chart;
    const lost = new Set<number>();
    for (const { data } of chart.data.datasets)
      for (const p of data as Point[]) if (p.y === null) lost.add(Math.round(p.x / 1000));
    ctx.save();
    ctx.fillStyle = css("--lost-soft");
    for (const second of lost) {
      const from = Math.max(area.left, scales.x.getPixelForValue((second - 0.5) * 1000));
      const to = Math.min(area.right, scales.x.getPixelForValue((second + 0.5) * 1000));
      if (to > from) ctx.fillRect(from, area.top, to - from, area.height);
    }
    // and a mark at the bottom, not only a tint
    ctx.fillStyle = css("--lost");
    for (const second of lost) {
      const x = scales.x.getPixelForValue(second * 1000);
      if (x >= area.left && x <= area.right) ctx.fillRect(x - 2, area.bottom - 6, 4, 6);
    }
    ctx.restore();
  },
};

/** A line down to the time being read. */
const crosshair: Plugin<"line"> = {
  id: "crosshair",
  afterDatasetsDraw({ ctx, chartArea: area, tooltip }) {
    if (!tooltip?.opacity) return;
    ctx.save();
    ctx.strokeStyle = css("--muted");
    ctx.beginPath();
    ctx.moveTo(tooltip.caretX, area.top);
    ctx.lineTo(tooltip.caretX, area.bottom);
    ctx.stroke();
    ctx.restore();
  },
};

Chart.register(LinearScale, LineController, LineElement, PointElement, Tooltip);

export class LiveChart {
  readonly #chart: Chart<"line", Point[]>;
  readonly #canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    this.#chart = new Chart<"line", Point[]>(canvas, {
      type: "line",
      data: { datasets: [] },
      plugins: [outages, crosshair],
      options: {
        animation: false, // it moves every second by itself
        responsive: true,
        maintainAspectRatio: false,
        parsing: false,
        interaction: { mode: "x", intersect: false },
        scales: {
          x: {
            type: "linear",
            grid: { display: false },
            ticks: { display: false },
            border: { display: false },
          },
          y: {
            beginAtZero: true,
            suggestedMax: 10,
            grace: "5%",
            border: { display: false },
            ticks: { maxTicksLimit: 6, callback: (v) => `${v} ms` },
          },
        },
        plugins: {
          tooltip: {
            displayColors: true,
            // one line a host, the ping nearest the pointer
            filter: (item, _i, items) => items.find((o) => o.datasetIndex === item.datasetIndex) === item,
            callbacks: {
              title: (items) => (items[0] ? new Date(items[0].parsed.x!).toLocaleTimeString() : ""),
              label: (item) => ` ${milliseconds(item.parsed.y!)}  ${item.dataset.label}`,
            },
          },
        },
      },
    });
  }

  draw(lines: Line[], now: number) {
    // about 14 px a ping: fewer of them on a phone, where a minute's worth was a scribble (issue #3)
    const seconds = Math.round(Math.min(120, Math.max(20, this.#canvas.clientWidth / 14)));
    const from = now - seconds * 1000;
    const { scales, plugins } = this.#chart.options;
    scales!.x!.min = from;
    scales!.x!.max = now;
    scales!.y!.grid = { color: css("--line") };
    scales!.y!.ticks!.color = css("--muted");
    Object.assign(plugins!.tooltip!, {
      backgroundColor: css("--panel"),
      titleColor: css("--muted"),
      bodyColor: css("--text"),
      borderColor: css("--line"),
      borderWidth: 1,
    });
    this.#chart.data.datasets = lines.map((line): ChartDataset<"line", Point[]> => {
      const colour = css(`--host-${line.colour}`);
      return {
        label: line.label,
        // one more on the left, so the line comes in from the edge
        data: points(line.samples.filter((s) => s.at > from - 2000)),
        borderColor: colour,
        backgroundColor: colour,
        borderWidth: 2,
        borderDash: line.dashed ? [6, 4] : [],
        tension: 0.2,
        pointRadius: 2,
        pointHoverRadius: 5,
        spanGaps: false,
      };
    });
    this.#chart.update();
  }
}
