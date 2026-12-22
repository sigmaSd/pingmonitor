// What a host's pings add up to since the app opened: the average, the share lost, the time spent down, and a
// history that never grows: at most BUCKETS slices of time, which double in length each time they run out (5 s
// slices for the first 20 minutes, 10 s for the next 20, and so on). Pure: no clock, no timers. The page uses
// `level` to colour a slice.

export interface Sample {
  at: number;
  /** null: no answer. */
  ms: number | null;
}

/** A slice of the history, from start + index × width. */
export interface Slice {
  index: number;
  sent: number;
  lost: number;
  /** Of the answers: their sum and the slowest. */
  sum: number;
  max: number;
}

export interface Stats {
  sent: number;
  lost: number;
  avg: number | null;
  max: number | null;
  /** Finished outages' time, their number, and when the one under way began. */
  downMs: number;
  outages: number;
  downSince: number | null;
}

export const BUCKETS = 240;
export const FIRST_WIDTH = 5000;
/** Samples kept one by one, for the live chart. */
export const RECENT = 180;
/** Lost in a row before it's an outage; fewer is packet loss (or an answer slower than a second). */
const OUTAGE = 2;

/** The slices' length once `elapsed` ms have gone by: the same for every host, so their histories line up. */
export function widthAt(elapsed: number): number {
  let width = FIRST_WIDTH;
  while (elapsed >= width * BUCKETS) width *= 2;
  return width;
}

/** What to make of a slice: pings lost, or an answer far slower than this host's usual. */
export function level(slice: Slice, avg: number | null): "ok" | "slow" | "lost" {
  if (slice.lost > 0) return "lost";
  return avg !== null && slice.max > Math.max(3 * avg, avg + 50) ? "slow" : "ok";
}

export class History {
  readonly #start: number;
  #width = FIRST_WIDTH;
  #slices: Slice[] = [];
  #recent: (Sample & { key: string })[] = [];
  #sent = 0;
  #lost = 0;
  #sum = 0;
  #max: number | null = null;
  #downMs = 0;
  #outages = 0;
  #lostInRow = 0;
  #firstLost = 0;

  /** `start`: when the app opened. */
  constructor(start: number) {
    this.#start = start;
  }

  add(at: number, ms: number | null, key: string) {
    this.#recent.push({ at, ms, key });
    if (this.#recent.length > RECENT) this.#recent.shift();
    const slice = this.#sliceAt(at);
    this.#sent++;
    slice.sent++;
    if (ms === null) {
      this.#lost++;
      slice.lost++;
      if (this.#lostInRow++ === 0) this.#firstLost = at;
      return;
    }
    this.#answer(slice, ms);
    this.#up(at);
  }

  /** An answer: a new ping's, or the late one of a ping counted as lost (then no longer lost). True if late. */
  answer(at: number, ms: number, key: string): boolean {
    const waiting = this.#recent.findLast((s) => s.key === key);
    if (!waiting) {
      this.add(at, ms, key);
      return false;
    }
    if (waiting.ms !== null) return true; // answered twice (a duplicate)
    waiting.ms = ms;
    const slice = this.#sliceAt(waiting.at);
    this.#lost--;
    slice.lost--;
    this.#answer(slice, ms);
    this.#up(at);
    return true;
  }

  /** Nothing was measured from here on (paused, the computer slept): an outage doesn't go on through it. */
  gap() {
    const last = this.#recent.at(-1);
    if (last) this.#up(last.at);
  }

  get stats(): Stats {
    const answers = this.#sent - this.#lost;
    return {
      sent: this.#sent,
      lost: this.#lost,
      avg: answers ? this.#sum / answers : null,
      max: this.#max,
      downMs: this.#downMs,
      outages: this.#outages,
      downSince: this.#lostInRow >= OUTAGE ? this.#firstLost : null,
    };
  }

  get recent(): Sample[] {
    return this.#recent.map(({ at, ms }) => ({ at, ms }));
  }

  /** The slices, `width` long as of `now`. */
  slices(now: number): Slice[] {
    this.#widen(now);
    return this.#slices.map((s) => ({ ...s }));
  }

  #answer(slice: Slice, ms: number) {
    this.#sum += ms;
    slice.sum += ms;
    slice.max = Math.max(slice.max, ms);
    this.#max = Math.max(this.#max ?? 0, ms);
  }

  #up(at: number) {
    if (this.#lostInRow >= OUTAGE) {
      this.#downMs += Math.max(0, at - this.#firstLost);
      this.#outages++;
    }
    this.#lostInRow = 0;
  }

  #widen(now: number) {
    const width = widthAt(now - this.#start);
    while (this.#width < width) {
      const joined: Slice[] = [];
      for (const s of this.#slices) {
        const index = s.index >> 1;
        const last = joined.at(-1);
        if (last?.index === index) {
          last.sent += s.sent;
          last.lost += s.lost;
          last.sum += s.sum;
          last.max = Math.max(last.max, s.max);
        } else joined.push({ ...s, index });
      }
      this.#slices = joined;
      this.#width *= 2;
    }
  }

  #sliceAt(at: number): Slice {
    this.#widen(at);
    const index = Math.max(0, Math.floor((at - this.#start) / this.#width));
    const found = this.#slices.findLast((s) => s.index === index);
    if (found) return found;
    const slice: Slice = { index, sent: 0, lost: 0, sum: 0, max: 0 };
    this.#slices.push(slice);
    this.#slices.sort((a, b) => a.index - b.index); // a clock set back; nearly always sorted already
    return slice;
  }
}
