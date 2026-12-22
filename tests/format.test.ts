import { expect, test } from "vite-plus/test";
import { bytes, duration, milliseconds, percent, speed } from "../src/format.ts";

test("format: data and speeds", () => {
  expect([0, 999, 999.7, 1500, 12_340, 123_456, 999_999, 1_240_000_000].map(bytes)).toEqual([
    "0 B",
    "999 B",
    "1.00 kB",
    "1.50 kB",
    "12.3 kB",
    "123 kB",
    "1.00 MB",
    "1.24 GB",
  ]);
  expect(speed(51_800)).toBe("51.8 kB/s");
});

test("format: times", () => {
  expect([1.96, 45.3].map(milliseconds)).toEqual(["2.0 ms", "45 ms"]);
  expect([4000, 60_000, 200_000, 3_600_000, 7_500_000].map(duration)).toEqual([
    "4 s",
    "1 min",
    "3 min 20 s",
    "1 h",
    "2 h 5 min",
  ]);
});

test("format: a share is never rounded to none or all", () => {
  expect(
    [
      [0, 10],
      [1, 5000],
      [1, 30],
      [1, 2],
      [4999, 5000],
      [5, 5],
    ].map(([a, b]) => percent(a, b)),
  ).toEqual(["0%", "<0.1%", "3.3%", "50%", ">99.9%", "100%"]);
});
