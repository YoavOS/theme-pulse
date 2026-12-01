/** Full Scan returns from one daily series. Pure; tested in src/lib/scanPerf.test.ts. */
export type PerfBar = { ts: number; close: number | null };
export type Perf = { perf_1d: number; perf_1w: number; perf_1m: number; perf_3m: number; perf_ytd: number; price: number; error?: string };

export function calcPct(start: number, end: number): number {
  if (start === 0) return 0;
  return Math.round(((end - start) / start) * 10000) / 100;
}

/** Returns from one daily series (oldest first, last bar = latest/live price). Pure; tested in src/lib/scanPerf.test.ts. */
export function perfFromBars(bars: PerfBar[], nowSec = Date.now() / 1000): Perf | null {
  const ohlc = bars.filter((b) => b.close !== null && (b.close as number) > 0);
  if (ohlc.length < 2) return null;
  const last = ohlc[ohlc.length - 1].close as number, prev = ohlc[ohlc.length - 2].close as number;
  const closeBefore = (days: number) => {
    const cutoff = Math.floor(nowSec) - days * 86400;
    for (let i = ohlc.length - 1; i >= 0; i--) if (ohlc[i].ts <= cutoff) return ohlc[i].close as number;
    return null;
  };
  // Year to date: from the last close of the previous year (the first close of the year for new listings).
  const year = new Date(nowSec * 1000).getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1) / 1000;
  let base: number | null = null;
  for (const b of ohlc) { if (b.ts < jan1) base = b.close as number; else { base ??= b.close as number; break; } }
  const c1w = closeBefore(7), c1m = closeBefore(30), c3m = closeBefore(90);
  return {
    price: last, perf_1d: calcPct(prev, last),
    perf_1w: c1w ? calcPct(c1w, last) : 0, perf_1m: c1m ? calcPct(c1m, last) : 0, perf_3m: c3m ? calcPct(c3m, last) : 0,
    perf_ytd: base ? calcPct(base, last) : 0,
  };
}

