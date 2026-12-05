import type { LensPayload } from "@/lib/lens/types";

/**
 * Price-to-earnings over time, from the company's own quarterly reports (SEC filings in the lens payload).
 * P/E on a day = that day's close ÷ the earnings per share of the last 12 months that were public on that day
 * (a quarter counts from the day it was filed, so the line never "knows" a report before it came out).
 * Earnings per share here are diluted: profit split over all shares (insiders' and locked-up shares too, plus
 * options that would turn into shares), not just the shares that trade.
 * No P/E while the 12-month profit is zero or negative: the ratio means nothing then.
 */
export interface EpsPoint { from: string; eps: number; end: string }
export interface PeData {
  points: EpsPoint[];
  /** Damodaran's industry P/E (money-making companies only), and the industry name. */
  industry: number | null; industryName: string | null;
  /** The median P/E of the stock's peer group in the app, and the group's name. */
  peers: number | null; peerGroup: string | null;
  /** Today's P/E from the lens (market cap ÷ 12-month net profit). */
  current: number | null;
  /** Why there is no line (losses, no reports), if so. */
  note: string | null;
}

const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const num = (s: string | null | undefined) => { const m = s ? /-?\d+(?:\.\d+)?/.exec(s.replace(/,/g, "")) : null; return m ? Number(m[0]) : null; };
export const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };

/** A share split between two quarters: the share count jumps by a whole ratio (2-for-1, 10-for-1, 1-for-5…). */
export function splitRatio(older: number | null, newer: number | null): number {
  if (!older || !newer || older <= 0 || newer <= 0) return 1;
  const r = newer / older;
  const near = (x: number) => x >= 1.8 && Math.abs(x - Math.round(x)) <= 0.12 * Math.round(x);
  if (near(r)) return Math.round(r);
  if (near(1 / r)) return 1 / Math.round(1 / r);
  return 1;
}

type Q = { end: string; filed?: string | null; dilutedEPS?: number | null; net: number | null; shares: number | null };

/** 12-month diluted EPS after each quarter, in today's share terms, dated when it became public. */
export function ttmEps(quarters: Q[]): EpsPoint[] {
  const q = [...quarters].sort((a, b) => a.end.localeCompare(b.end));
  // how many of today's shares one share at quarter i became (splits after it)
  const f = q.map(() => 1);
  for (let i = q.length - 2; i >= 0; i--) f[i] = f[i + 1] * splitRatio(q[i].shares, q[i + 1].shares);
  const out: EpsPoint[] = [];
  for (let i = 3; i < q.length; i++) {
    const w = q.slice(i - 3, i + 1), fw = f.slice(i - 3, i + 1);
    const gaps = w.slice(1).map((x, k) => (Date.parse(x.end) - Date.parse(w[k].end)) / DAY);
    if (gaps.some((g) => g < 75 || g > 105)) continue; // not four quarters in a row
    let eps: number | null = null;
    if (w.every((x) => typeof x.dilutedEPS === "number" && Number.isFinite(x.dilutedEPS))) eps = w.reduce((s, x, k) => s + x.dilutedEPS! / fw[k], 0);
    else if (w.every((x) => typeof x.net === "number") && q[i].shares) eps = w.reduce((s, x) => s + x.net!, 0) / (q[i].shares! * f[i]);
    if (eps == null) continue;
    const from = q[i].filed && q[i].filed! >= q[i].end ? q[i].filed! : addDays(q[i].end, 45);
    out.push({ from, eps, end: q[i].end });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

export function peFromLens(p: LensPayload | null | undefined): PeData | null {
  if (!p) return null;
  const card = [...(p.cards ?? []), ...(p.foundations ?? [])].flatMap((c) => c.metrics).find((m) => m.id === "pe") ?? null;
  const quarters = (p.statements ?? []).filter((r) => r.kind === "quarter");
  let points = ttmEps(quarters.map((r) => ({ end: r.end, filed: r.filed, dilutedEPS: r.dilutedEPS, net: r.net, shares: r.shares })));
  const current = card?.value ?? null;
  // Anchor to today's P/E (market cap ÷ profit): per-share figures can be in another basis than the traded share
  // (ADRs, a split the filings don't show, another currency). The shape over time stays the company's own.
  const last = points.at(-1), price = p.market?.price ?? null;
  if (last && last.eps > 0 && current && price) {
    const k = price / last.eps / current;
    if (Number.isFinite(k) && (k > 1.15 || k < 0.87)) points = points.map((x) => ({ ...x, eps: x.eps * k }));
  }
  return {
    points,
    industry: num(card?.bench?.display), industryName: card?.bench?.industry ?? null,
    peers: num(card?.peer?.median), peerGroup: card?.peer?.group ?? null,
    current,
    note: !points.length ? "No four reported quarters in a row to build 12-month earnings from." : last && last.eps <= 0 ? "The last 12 months were a loss, so there is no P/E." : null,
  };
}

/** P/E for each bar: close ÷ the 12-month EPS public on that day (null before the first one or while it's a loss). */
export function peSeries(dates: string[], closes: number[], points: EpsPoint[]): (number | null)[] {
  let j = -1;
  return dates.map((d, i) => {
    while (j + 1 < points.length && points[j + 1].from <= d) j++;
    const e = j >= 0 ? points[j].eps : null;
    return e != null && e > 0 && closes[i] > 0 ? closes[i] / e : null;
  });
}

/** The stock's own usual P/E: the median of the last 3 years of the line (needs at least half a year of it). */
export function usualPe(dates: string[], pe: (number | null)[]): number | null {
  if (!dates.length) return null;
  const from = addDays(dates[dates.length - 1], -3 * 365);
  const idx = pe.map((v, i) => (v != null && dates[i] >= from ? i : -1)).filter((i) => i >= 0);
  if (!idx.length || Date.parse(dates[idx[idx.length - 1]]) - Date.parse(dates[idx[0]]) < 180 * DAY) return null;
  return median(idx.map((i) => pe[i]!));
}

export const fmtPe = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : v >= 100 ? `${v.toFixed(0)}x` : `${v.toFixed(1)}x`);
