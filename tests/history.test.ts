import { expect, test } from "vite-plus/test";
import { BUCKETS, FIRST_WIDTH, History, level, RECENT, widthAt } from "../src/history.ts";

test("history: average, slowest and loss since the start, not only the last minute", () => {
  const h = new History(0);
  for (let i = 0; i < 500; i++) h.add(i * 1000, i < 250 ? 10 : 30, `${i}`);
  h.add(500_000, null, "500");
  expect(h.stats).toMatchObject({ sent: 501, lost: 1, avg: 20, max: 30, outages: 0, downSince: null });
  expect(h.recent).toHaveLength(RECENT);
});

test("history: an outage starts at its first lost ping and ends at the next answer", () => {
  const h = new History(0);
  h.add(1000, 10, "1");
  for (let s = 2; s <= 6; s++) h.add(s * 1000, null, `${s}`);
  expect(h.stats).toMatchObject({ downSince: 2000, outages: 0, downMs: 0 });
  h.add(7000, 10, "7");
  expect(h.stats).toMatchObject({ downSince: null, outages: 1, downMs: 5000 });
});

test("history: one lost ping is loss, not an outage", () => {
  const h = new History(0);
  h.add(1000, 10, "1");
  h.add(2000, null, "2");
  h.add(3000, 10, "3");
  expect(h.stats).toMatchObject({ lost: 1, outages: 0, downMs: 0 });
});

test("history: a late answer takes the loss back", () => {
  const h = new History(0);
  h.add(1000, null, "1");
  expect(h.answer(1200, 1200, "1")).toBe(true);
  expect(h.answer(2000, 100, "2")).toBe(false);
  expect(h.answer(2001, 100, "2")).toBe(true); // a duplicate counts once
  expect(h.stats).toMatchObject({ sent: 2, lost: 0, avg: 650, max: 1200, outages: 0 });
  expect(h.slices(2000)).toEqual([{ index: 0, sent: 2, lost: 0, sum: 1300, max: 1200 }]);
});

test("history: paused or asleep isn't down", () => {
  const h = new History(0);
  h.add(1000, null, "1");
  h.add(2000, null, "2");
  h.gap();
  h.add(8 * 3_600_000, 10, "3");
  expect(h.stats).toMatchObject({ downMs: 1000, outages: 1, downSince: null });
});

test("history: a week fits in the same number of slices, and nothing is lost on the way", () => {
  const h = new History(0);
  const end = 7 * 24 * 3_600_000;
  let sent = 0;
  for (let at = 0; at < end; at += 60_000, sent++) h.add(at, sent % 100 ? 10 : null, `${sent}`);
  const slices = h.slices(end);
  expect(slices.length).toBeLessThanOrEqual(BUCKETS);
  expect(slices.length).toBeGreaterThan(BUCKETS / 2 - 1);
  expect(slices.reduce((n, s) => n + s.sent, 0)).toBe(sent);
  expect(slices.reduce((n, s) => n + s.lost, 0)).toBe(h.stats.lost);
  expect(slices.at(-1)!.index).toBe(Math.floor((end - 60_000) / widthAt(end)));
});

test("history: the slices double in length as time goes by", () => {
  expect(widthAt(0)).toBe(FIRST_WIDTH);
  expect(widthAt(BUCKETS * FIRST_WIDTH - 1)).toBe(FIRST_WIDTH);
  expect(widthAt(BUCKETS * FIRST_WIDTH)).toBe(2 * FIRST_WIDTH);
});

test("history: what's coloured", () => {
  const slice = { index: 0, sent: 5, lost: 0, sum: 100, max: 30 };
  expect(level(slice, 20)).toBe("ok");
  expect(level({ ...slice, max: 200 }, 20)).toBe("slow");
  expect(level({ ...slice, max: 8 }, 2)).toBe("ok"); // four times a local host's 2 ms is still nothing
  expect(level({ ...slice, lost: 1, max: 200 }, 20)).toBe("lost");
});
