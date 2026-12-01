/**
 * Universe filter numbers (price, 10-day average volume, average daily range %) from daily bars,
 * the same rules the Yahoo path uses: ADR over the last 14 bars and average volume over the last
 * 10 bars with volume, each needing at least 5. Pure; tested in src/lib/scanPerf.test.ts.
 */
export type SessionBar = { h: number; l: number; c: number; v?: number | null };
export function statsFromBars(bars: SessionBar[]) {
  const ok = bars.filter((b) => [b.h, b.l, b.c].every((x) => typeof x === "number" && Number.isFinite(x)) && b.c > 0);
  if (!ok.length) return null;
  const adr: number[] = [];
  for (let i = ok.length - 1; i >= 0 && adr.length < 14; i--) adr.push(((ok[i].h - ok[i].l) / ok[i].c) * 100);
  const vols: number[] = [];
  for (let i = ok.length - 1; i >= 0 && vols.length < 10; i--) { const v = ok[i].v; if (typeof v === "number" && v > 0) vols.push(v); }
  return {
    price: ok[ok.length - 1].c,
    adrPct: adr.length >= 5 ? Math.round((adr.reduce((s, x) => s + x, 0) / adr.length) * 100) / 100 : null,
    avgVolume10d: vols.length >= 5 ? Math.round(vols.reduce((s, x) => s + x, 0) / vols.length) : null,
  };
}
