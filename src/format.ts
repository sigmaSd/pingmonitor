// Numbers as people read them. Data in decimal units (1 GB = 1000 MB), as internet providers count it.

const UNITS = ["B", "kB", "MB", "GB", "TB"];

export function bytes(n: number): string {
  let unit = 0;
  while (n >= 999.5 && unit < UNITS.length - 1) {
    n /= 1000;
    unit++;
  }
  const digits = unit === 0 || n >= 99.95 ? 0 : n >= 9.995 ? 1 : 2;
  return `${n.toFixed(digits)} ${UNITS[unit]}`;
}

export const speed = (perSecond: number) => `${bytes(perSecond)}/s`;

export function milliseconds(ms: number): string {
  return `${ms < 1 ? ms.toFixed(2) : ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;
}

/** "45 s", "3 min 20 s", "2 h 5 min". */
export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return s % 60 ? `${min} min ${s % 60} s` : `${min} min`;
  return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 60)} h`;
}

/** The share lost: never "0%" when some were, nor "100%" when some weren't. */
export function percent(part: number, whole: number): string {
  if (!whole || !part) return "0%";
  const p = (100 * part) / whole;
  if (p < 0.1) return "<0.1%";
  if (part < whole && p > 99.9) return ">99.9%";
  return `${p < 10 ? Number(p.toFixed(1)) : Math.round(p)}%`;
}
