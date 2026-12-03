import type { ClusterRow, DarkDay, FamousFund, FlowRow, FundListRow, Gamma, IpoRow, MoverRow, SectorFlow, SqueezeRow, UnusualRow } from "../../supabase/functions/_shared/smartParse";
import { fundView, type Sponsor } from "./sponsorship";

/**
 * Smart Money tab: crosses the whole-market lists (13F, insider clusters, options flow, unusual options,
 * dark pool, squeeze) with the RS list, so the page answers "which strong stocks have big money behind them".
 * Pure; tested in smartMoney.test.ts.
 */
export interface SavedList<T> { data: T; asOf: string | null; fetchedAt: string }
export interface SmartLists {
  "funds-top-buys"?: SavedList<{ reportDate: string | null; rows: FundListRow[] }>;
  "funds-new-positions"?: SavedList<{ reportDate: string | null; rows: FundListRow[] }>;
  "funds-most-new-holders"?: SavedList<{ reportDate: string | null; rows: FundListRow[] }>;
  "funds-sector-flows"?: SavedList<{ reportDate: string | null; rows: SectorFlow[] }>;
  "insider-clusters"?: SavedList<{ windowDays: number | null; total: number | null; rows: ClusterRow[] }>;
  squeeze?: SavedList<{ date: string | null; rows: SqueezeRow[] }>;
  "flow-bullish"?: SavedList<{ date: string | null; rows: FlowRow[] }>;
  "flow-bearish"?: SavedList<{ date: string | null; rows: FlowRow[] }>;
  "flow-sectors"?: SavedList<{ date: string | null; rows: FlowRow[] }>;
  "options-unusual"?: SavedList<{ date: string | null; rows: UnusualRow[] }>;
  "darkpool-daily"?: SavedList<{ date: string | null; rows: DarkDay[] }>;
  "gamma-spy"?: SavedList<Gamma>;
  "gamma-qqq"?: SavedList<Gamma>;
  breadth?: SavedList<{ up: number; down: number; total: number; strongUp: number; strongDown: number; equalWeight: number | null; capWeight: number | null }>;
  themes?: SavedList<{ rows: ThemeRow[] }>;
  "short-volume"?: SavedList<{ date: string; marketRatio: number | null; bySymbol: Record<string, number> }>;
  ipos?: SavedList<{ rows: IpoRow[] }>;
  "funds-famous"?: SavedList<{ rows: FamousFund[] }>;
  movers?: SavedList<{ rows: MoverRow[] }>;
}
export interface ThemeRow { name: string; basket: string[]; change: number | null; w1: number | null; m1: number | null; m3: number | null; ytd: number | null; up: number | null; down: number | null }
export interface RsInfo { rating: number | null; company: string | null; industry: string | null; price?: number | null; r1m?: number | null }

export type SignalKind = "funds" | "insiders" | "options" | "squeeze" | "darkpool";
export interface Signal { kind: SignalKind; tone: "up" | "down" | "watch"; text: string }
export interface Backed { symbol: string; rs: RsInfo; signals: Signal[]; score: number }

const money = (v: number) => { const a = Math.abs(v); return (v < 0 ? "−" : "") + (a >= 1e9 ? `$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `$${(a / 1e6).toFixed(1)}M` : `$${Math.round(a / 1e3)}K`); };
const up = (s: string) => s.toUpperCase();

/** Every signal for every symbol, from the saved lists and the weekly fund numbers. */
export function signalsBySymbol(l: SmartLists, sponsors: Map<string, Sponsor>): Map<string, Signal[]> {
  const m = new Map<string, Signal[]>();
  const add = (sym: string | null | undefined, s: Signal) => {
    if (!sym) return;
    const k = up(sym), arr = m.get(k) ?? [];
    if (!arr.some((x) => x.kind === s.kind && x.tone === s.tone)) arr.push(s); else { const i = arr.findIndex((x) => x.kind === s.kind && x.tone === s.tone); arr[i] = { ...arr[i], text: `${arr[i].text}; ${s.text}` }; }
    m.set(k, arr);
  };
  // Funds (13F, last quarter)
  for (const r of l["funds-most-new-holders"]?.data.rows ?? []) if ((r.deltaFilers ?? 0) > 0) add(r.symbol, { kind: "funds", tone: "up", text: `${r.deltaFilers!.toLocaleString("en-US")} more funds holding it last quarter` });
  for (const r of l["funds-new-positions"]?.data.rows ?? []) add(r.symbol, { kind: "funds", tone: "up", text: `among the biggest new fund positions${r.filers ? ` (${r.filers.toLocaleString("en-US")} funds)` : ""}` });
  for (const r of l["funds-top-buys"]?.data.rows ?? []) if ((r.deltaShares ?? 0) > 0) add(r.symbol, { kind: "funds", tone: "up", text: `among the most bought by funds: ${Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(r.deltaShares!)} more shares last quarter` });
  for (const [sym, s] of sponsors) {
    const f = fundView(s);
    if (f?.trend === "adding" && f.pct! >= 10 && !m.get(sym)?.some((x) => x.kind === "funds")) add(sym, { kind: "funds", tone: "up", text: `${f.pct!.toFixed(0)}% more funds holding it last quarter` });
    if (f?.trend === "leaving" && f.pct! <= -10) add(sym, { kind: "funds", tone: "down", text: `${Math.abs(f.pct!).toFixed(0)}% fewer funds holding it last quarter` });
  }
  // Insiders
  for (const r of l["insider-clusters"]?.data.rows ?? []) if (r.cluster) add(r.symbol, { kind: "insiders", tone: "up", text: `${r.buyers ?? "several"} insiders bought${r.netBuy ? ` ${money(r.netBuy)} net` : ""} recently` });
  // Options: flow leaders (today), unusual contracts
  for (const r of l["flow-bullish"]?.data.rows ?? []) if (r.symbol && r.net > 0) add(r.symbol, { kind: "options", tone: "up", text: `${money(r.net)} net bullish options flow${r.vsAverage ? ` (${r.vsAverage.toFixed(1)}× usual)` : ""}` });
  for (const r of l["flow-bearish"]?.data.rows ?? []) if (r.symbol && r.net < 0) add(r.symbol, { kind: "options", tone: "down", text: `${money(-r.net)} net bearish options flow` });
  const un = new Map<string, { call: number; put: number; top: UnusualRow }>();
  for (const r of l["options-unusual"]?.data.rows ?? []) {
    const k = up(r.symbol), x = un.get(k) ?? { call: 0, put: 0, top: r };
    x[r.type] += r.premium; if (r.premium > x.top.premium) x.top = r; un.set(k, x);
  }
  for (const [sym, x] of un) {
    const t = x.top;
    const what = `${t.type === "call" ? "calls" : "puts"}${t.strike ? ` ${t.strike}` : ""}${t.expiry ? ` ${t.expiry.slice(5)}` : ""}`;
    add(sym, { kind: "options", tone: x.call >= x.put ? "up" : "down", text: `unusual ${money(x.call + x.put)} in options, mostly ${what}` });
  }
  // Squeeze setups (heavily shorted)
  for (const r of l.squeeze?.data.rows ?? []) if ((r.score ?? 0) >= 70) {
    const sp = r.shortPct != null ? (r.shortPct <= 1 ? r.shortPct * 100 : r.shortPct) : null;
    const parts = [sp != null ? `${sp.toFixed(0)}% of shares sold short` : "", r.daysToCover != null ? `${r.daysToCover.toFixed(1)} days to cover` : ""].filter(Boolean);
    add(r.symbol, { kind: "squeeze", tone: "watch", text: `heavily shorted${parts.length ? ` (${parts.join(", ")})` : ""}` });
  }
  return m;
}

/** RS leaders with at least `minSignals` supportive signals, best-backed first. */
export function backedLeaders(sig: Map<string, Signal[]>, rs: Map<string, RsInfo>, minRs: number, minSignals = 1): Backed[] {
  const out: Backed[] = [];
  for (const [sym, info] of rs) {
    if ((info.rating ?? 0) < minRs) continue;
    const s = sig.get(sym);
    if (!s) continue;
    const kinds = new Set(s.filter((x) => x.tone === "up").map((x) => x.kind));
    const against = s.filter((x) => x.tone === "down").length;
    if (kinds.size < minSignals) continue;
    out.push({ symbol: sym, rs: info, signals: [...s].sort((a, b) => (a.tone === "up" ? 0 : 1) - (b.tone === "up" ? 0 : 1)), score: kinds.size * 10 - against * 5 + (info.rating ?? 0) / 100 });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** The market in a few sentences: dealer positioning, breadth, short selling, options mood. */
export function marketLines(l: SmartLists): { key: string; tone: "up" | "down" | "flat"; title: string; text: string; asOf: string | null }[] {
  const out: ReturnType<typeof marketLines> = [];
  const g = l["gamma-spy"]?.data;
  if (g?.spot != null && g.flip != null) {
    const above = g.spot >= g.flip;
    out.push({ key: "gamma", tone: above ? "up" : "down", asOf: g.date, title: above ? "Calm-market positioning" : "Volatile-market positioning",
      text: `SPY ${g.spot.toFixed(0)} is ${above ? "above" : "below"} ${g.flip.toFixed(0)}, the level where option dealers switch sides. ${above ? "Above it they tend to sell rallies and buy dips, which damps moves." : "Below it their hedging tends to add to moves both ways — bigger daily swings."}${g.callWall ? ` Big call wall ${g.callWall}, put wall ${g.putWall ?? "—"}.` : ""}` });
  }
  const b = l.breadth?.data;
  if (b?.total) {
    const pct = (b.up / b.total) * 100;
    out.push({ key: "breadth", tone: pct >= 60 ? "up" : pct <= 40 ? "down" : "flat", asOf: l.breadth!.asOf, title: "Breadth",
      text: `${b.up.toLocaleString("en-US")} stocks rose and ${b.down.toLocaleString("en-US")} fell (${pct.toFixed(0)}% up); ${b.strongUp} jumped 4%+, ${b.strongDown} dropped 4%+.${b.equalWeight != null && b.capWeight != null ? ` The average stock ${b.equalWeight >= 0 ? "+" : ""}${b.equalWeight.toFixed(2)}% vs the big ones ${b.capWeight >= 0 ? "+" : ""}${b.capWeight.toFixed(2)}%.` : ""}` });
  }
  const bull = (l["flow-bullish"]?.data.rows ?? []).filter((r) => r.symbol).reduce((s, r) => s + Math.max(0, r.net), 0);
  const bear = (l["flow-bearish"]?.data.rows ?? []).filter((r) => r.symbol).reduce((s, r) => s + Math.max(0, -r.net), 0);
  if (bull + bear > 0) {
    const share = (bull / (bull + bear)) * 100;
    out.push({ key: "flow", tone: share >= 60 ? "up" : share <= 40 ? "down" : "flat", asOf: l["flow-bullish"]?.data.date ?? null, title: "Options mood",
      text: `Among the stocks with the most one-sided options trading, ${money(bull)} leaned bullish and ${money(bear)} bearish (${share.toFixed(0)}% bullish).` });
  }
  const sv = l["short-volume"]?.data;
  if (sv?.marketRatio != null) {
    out.push({ key: "short", tone: sv.marketRatio >= 50 ? "down" : "flat", asOf: sv.date, title: "Short selling",
      text: `${sv.marketRatio.toFixed(1)}% of yesterday's volume was short sales. Around 40–50% is normal (much of it is market makers); a jump above the usual is a warning sign.` });
  }
  return out;
}

/** Sector rows for the two rotation charts. */
export function sectorBars(rows: { name: string; net: number }[]) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  return rows.map((r) => ({ ...r, w: Math.abs(r.net) / max }));
}

// ---------- Squeeze watch ----------
const pctOf = (v: number | null) => (v == null ? null : Math.abs(v) <= 1 ? v * 100 : v);
export interface SqueezeView { symbol: string; rs: RsInfo | null; score: number | null; shortPct: number | null; daysToCover: number | null; change: number | null; why: string }
/** Heavily shorted stocks that are also strong: short sellers buying back into a rising stock is what makes a squeeze. */
export function squeezeWatch(rows: SqueezeRow[], rs: Map<string, RsInfo>, minRs: number): SqueezeView[] {
  return rows.map((r) => {
    const info = rs.get(r.symbol) ?? null, sp = pctOf(r.shortPct), ch = pctOf(r.siChangePct);
    const parts = [sp != null ? `${sp.toFixed(0)}% of shares sold short` : "", r.daysToCover != null ? `${r.daysToCover.toFixed(1)} days to cover` : "",
      ch != null ? (ch > 5 ? "shorts still adding" : ch < -5 ? "shorts already covering" : "short count steady") : ""].filter(Boolean);
    return { symbol: r.symbol, rs: info, score: r.score, shortPct: sp, daysToCover: r.daysToCover, change: ch, why: parts.join(" · ") };
  }).filter((x) => (x.rs?.rating ?? 0) >= minRs).sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (b.rs?.rating ?? 0) - (a.rs?.rating ?? 0));
}

// ---------- IPO lab ----------
export interface IpoView extends IpoRow { days: number; lockup: string; lockupIn: number; vsIpo: number | null; rs: RsInfo | null }
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
/** IPOs of the last ~14 months with how they've done since listing and when the usual 180-day lock-up ends. */
export function ipoLab(rows: IpoRow[], rs: Map<string, RsInfo>, today: string): IpoView[] {
  return rows.filter((r) => r.listed <= today).map((r) => {
    const info = rs.get(r.symbol) ?? null, lockup = addDays(r.listed, 180);
    return { ...r, days: daysBetween(r.listed, today), lockup, lockupIn: daysBetween(today, lockup), vsIpo: r.price && info?.price ? (info.price / r.price - 1) * 100 : null, rs: info };
  });
}

// ---------- Fund tracker ----------
export interface Agreement { symbol: string; funds: string[]; buying: string[]; rs: RsInfo | null }
/** Stocks held or bought by more than one of the tracked funds. */
export function fundAgreement(funds: FamousFund[], rs: Map<string, RsInfo>): Agreement[] {
  const m = new Map<string, Agreement>();
  for (const f of funds) {
    for (const h of f.top) { const a = m.get(h.symbol) ?? { symbol: h.symbol, funds: [], buying: [], rs: rs.get(h.symbol) ?? null }; if (!a.funds.includes(f.name)) a.funds.push(f.name); m.set(h.symbol, a); }
    for (const b of f.buys) { const a = m.get(b.symbol) ?? { symbol: b.symbol, funds: [], buying: [], rs: rs.get(b.symbol) ?? null }; if (!a.buying.includes(f.name)) a.buying.push(f.name); m.set(b.symbol, a); }
  }
  return [...m.values()].filter((a) => new Set([...a.funds, ...a.buying]).size >= 2 || (a.buying.length > 0 && (a.rs?.rating ?? 0) >= 80))
    .sort((a, b) => new Set([...b.funds, ...b.buying]).size - new Set([...a.funds, ...a.buying]).size || (b.rs?.rating ?? 0) - (a.rs?.rating ?? 0));
}
