import type { Bars } from "@/lib/portfolio/engine";
import { isTradingDay, nextTradingDay, nyNow } from "../../supabase/functions/_shared/usMarketDates";

/**
 * Pure helpers for the chart view (ProChart): weekly bars, anchored VWAP, drawings stored by date,
 * price ticks and hit testing. Tested in proChart.test.ts.
 */

/** Weekly bars from daily ones; each week is dated by its first trading day (so a date inside the week finds it). */
function chartWeek(date: string) {
  const t = new Date(`${date}T12:00:00Z`);
  return new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0,10);
}

export function projectedSessions(last: string, until: string, weekly: boolean) {
  if (!last || !/^\d{4}-\d{2}-\d{2}$/.test(until) || !Number.isFinite(Date.parse(until)) || until <= last) return [];
  if (Date.parse(until) - Date.parse(last) > 365 * 864e5) return [];
  const end = isTradingDay(until) ? until : nextTradingDay(until);
  const dates: string[] = [];
  let prior = weekly ? chartWeek(last) : last;
  for (let day = nextTradingDay(last); day <= end; day = nextTradingDay(day)) {
    const key = weekly ? chartWeek(day) : day;
    if (key !== prior) dates.push(day);
    prior = key;
  }
  return dates;
}

/** ISO timestamp of a regular U.S. market open, observing New York daylight saving time. */
export function sessionOpen(date: string) {
  const noon = new Date(date + "T12:00:00Z");
  return new Date(noon.getTime() + (570 - nyNow(noon).mins) * 60_000).toISOString();
}

export function toWeekly(b: Bars): Bars {
  const out: Bars = { d: [], o: [], h: [], l: [], c: [], v: [] };
  let key = "";
  for (let i = 0; i < b.c.length; i++) {
    const monday = chartWeek(b.d[i]);
    if (monday !== key) {
      key = monday;
      out.d.push(b.d[i]); out.o.push(b.o[i]); out.h.push(b.h[i]); out.l.push(b.l[i]); out.c.push(b.c[i]); out.v.push(b.v[i]);
    } else {
      const k = out.c.length - 1;
      out.h[k] = Math.max(out.h[k], b.h[i]); out.l[k] = Math.min(out.l[k], b.l[i]); out.c[k] = b.c[i]; out.v[k] += b.v[i];
    }
  }
  return out;
}

/** Index of the last bar dated on or before `date` (−1 if the date is before the first bar). */
export function indexOfDate(d: string[], date: string): number {
  let lo = 0, hi = d.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (d[m] <= date) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}

/** A point on the chart kept by date (so it stays put when switching daily/weekly), plus bars past the last one. */
export interface ChartPoint { t: string; off?: number; p: number }
export const pointIndex = (d: string[], pt: ChartPoint) => Math.max(0, indexOfDate(d, pt.t)) + (pt.off ?? 0);
export function pointAt(d: string[], idx: number, p: number): ChartPoint {
  const i = Math.round(idx);
  if (i < 0) return { t: d[0], p };
  if (i >= d.length) return { t: d[d.length - 1], off: i - (d.length - 1), p };
  return { t: d[i], p };
}

/** Anchored VWAP from bar `from` to the end: sum(typical price × volume) / sum(volume). */
export function anchoredVwap(b: Bars, from: number): (number | null)[] {
  const out: (number | null)[] = Array(b.c.length).fill(null);
  let pv = 0, v = 0;
  for (let i = Math.max(0, from); i < b.c.length; i++) {
    const vol = b.v[i] || 0;
    pv += ((b.h[i] + b.l[i] + b.c[i]) / 3) * vol; v += vol;
    out[i] = v > 0 ? pv / v : (b.h[i] + b.l[i] + b.c[i]) / 3;
  }
  return out;
}

/** About `n` round price levels between lo and hi. */
export function niceTicks(lo: number, hi: number, n = 6): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

/** Distance in pixels from point P to segment AB (or to the infinite ray from A through B). */
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number, ray = false) {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = ray ? Math.max(0, t) : Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Where a ray from A through B leaves a box of width W (for drawing extended lines). */
export function rayEnd(ax: number, ay: number, bx: number, by: number, W: number, H: number) {
  const dx = bx - ax, dy = by - ay;
  if (!dx && !dy) return { x: bx, y: by };
  const ts = [dx > 0 ? (W - ax) / dx : dx < 0 ? -ax / dx : Infinity, dy > 0 ? (H - ay) / dy : dy < 0 ? -ay / dy : Infinity].filter((t) => t > 0);
  const t = Math.min(...ts, 1e6);
  return { x: ax + dx * t, y: ay + dy * t };
}

/** Change between two points as the measure tool shows it. */
export function measure(a: { i: number; p: number }, b: { i: number; p: number }) {
  const diff = b.p - a.p;
  return { diff, pct: a.p ? (diff / a.p) * 100 : 0, bars: Math.round(b.i - a.i) };
}

/** RS line: stock close ÷ SPY close on the same date, scaled to start at 100. */
export function rsLine(b: Bars, spy: Bars | null): (number | null)[] {
  if (!spy) return b.c.map(() => null);
  const by = new Map(spy.d.map((d, i) => [d, spy.c[i]]));
  let base: number | null = null;
  return b.c.map((c, i) => {
    const s = by.get(b.d[i]);
    if (!s) return null;
    const r = c / s;
    if (base == null) base = r;
    return (r / base) * 100;
  });
}

/** Weekly version of the RS line uses weekly bars of both; the SPY week is matched by its first day. */
export function weeklyRs(stockW: Bars, spyDaily: Bars | null) {
  return rsLine(stockW, spyDaily ? toWeekly(spyDaily) : null);
}
