import { useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { StageFilterMode } from "@/lib/stageAnalysis";
import { nyNow } from "../../supabase/functions/_shared/usMarketDates";
import { afterHoursContext } from "../../supabase/functions/_shared/moversLogic";
import type { WeekendNews, WeekendRecap, WeekendWindow, WeeklyMoveNews } from "../../supabase/functions/_shared/moversWeekend";
import type { CatalystImpact, StockNews, StockNewsBrief } from "../../supabase/functions/_shared/moversStockNews";
import type { DriverBrief } from "../../supabase/functions/_shared/moversDriverBrief";

export type MoverSession = "pre" | "regular" | "post";
export type CatType = "EARNINGS" | "GUIDANCE" | "ANALYST" | "DEAL" | "INDEX" | "FDA" | "OFFERING" | "PRODUCT" | "SECTOR" | "MACRO" | "NO NEWS";
export interface Source { title: string; url: string | null; source: string | null; time: string | null }
export interface Earn { date: string; time: string | null; epsA: number | null; epsE: number | null; revA: number | null; revE: number | null }
export interface MoverRow {
  symbol: string; name: string | null; chg: number; price: number | null; marketCap: number | null; sector: string | null; industry?: string | null;
  rvol?: number | null; rs?: number | null; stage?: number | null; inRs?: boolean; spark?: number[];
  sentiment: "Bullish" | "Bearish"; type?: CatType | null; catalyst: string | null; sources: Source[]; earnings?: Earn | null; search?: boolean; at: string;
  hist?: { d: string; c: number }[]; prevClose?: number | null; regularChg?: number | null;
}
export interface LiveQ { pre: number | null; regular: number | null; post: number | null; state: MoverSession | null; price: number | null; prevClose: number | null; rvol: number | null }
export interface MoversDay { date: string; updatedAt: string | null; sessions: Record<MoverSession, MoverRow[]> }
export interface Driver { title: string; summary: string; tone: "positive" | "negative" | "mixed"; affects: string[]; tickers: string[]; sources: Source[] }
export interface Drivers { date: string; at: string; items: Driver[] }
export interface MoversReply { ok: boolean; weekend?: WeekendWindow | null; day: MoversDay; drivers?: Drivers | null; days: string[]; today: string; live: MoverSession | null; note?: string | null; error?: string }
export interface RipplePeer { symbol: string; name: string | null; links: string[]; now: number | null; reports: number; sameWay: number; avgSameWay: number | null; dots: ("+" | "-")[] }
export interface Ripple { date: string; at: string; symbol: string; industry: string | null; reports: number; peers: RipplePeer[]; path: { main: number[]; peers: number[]; n: number } }

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("movers-catalysts", { body });
  if (error) throw new Error(error.message);
  if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
  return data as T;
}
export const moversGet = (date?: string) => call<MoversReply>({ action: "get", date });
export const moversRefresh = (minCap: number) => call<MoversReply>({ action: "refresh", minCap });
export const moversWrite = (date: string) => call<{ ok: boolean; day: MoversDay; left: number }>({ action: "write", date });
export const moversDrivers = (force = false) => call<{ ok: boolean; drivers: Drivers | null }>({ action: "drivers", force });
export const moversDriverBrief = (date: string, title: string) =>
  call<{ ok: boolean; brief: DriverBrief | null }>({ action: "driver-brief", date, title }).then(result => result.brief);
export const moversStockNews = (date: string, symbol: string) =>
  call<{ news: StockNews | null }>({ action: "stock-news", date, symbol }).then(result => result.news);
export const moversStockNewsBrief = (date: string, symbol: string, session?: MoverSession) =>
  call<{ brief: StockNewsBrief | null }>({ action: "stock-news-brief", date, symbol, session }).then(result => result.brief);
export const moversCatalystImpact = (date: string, symbol: string, title: string) =>
  call<{ impact: CatalystImpact | null }>({ action: "stock-catalyst-impact", date, symbol, title }).then(result => result.impact);
export const moversWeekendRecap = () => call<{ recap: WeekendRecap | null }>({ action: "weekend-recap" }).then(result => result.recap);
export const moversWeekendMoveHeadlines = (date: string) =>
  call<{ headlines: Record<string, { summary: string; source: Source } | null> }>({ action: "weekend-move-headlines", date }).then(result => result.headlines);
export const moversWeekendMoveNews = (date: string, symbol: string) =>
  call<{ news: WeeklyMoveNews }>({ action: "weekend-move-news", date, symbol }).then(result => result.news);
export const moversWeekendNews = (force = false) => call<{ news: WeekendNews | null }>({ action: "weekend-news", force }).then(result => result.news);
export const moversLive = (symbols: string[]) => call<{ ok: boolean; at: string; quotes: Record<string, LiveQ> }>({ action: "live", symbols });
export const moversRipple = (symbol: string) => call<{ ok: boolean; ripple: Ripple }>({ action: "ripple", symbol });

/** "{+$293.6 million}" → a positive figure, "{-$22 billion}" → a negative one; the rest is plain text. */
export function catalystParts(text: string): { text: string; tone: "pos" | "neg" | null }[] {
  const out: { text: string; tone: "pos" | "neg" | null }[] = [];
  let last = 0;
  for (const m of text.matchAll(/\{([+-])([^{}]{1,60})\}/g)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), tone: null });
    out.push({ text: m[2], tone: m[1] === "+" ? "pos" : "neg" });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), tone: null });
  return out;
}

/** All sessions together: each stock once, from the latest session it moved in. */
export function allSessions(day: MoversDay): (MoverRow & { session: MoverSession })[] {
  const by = new Map<string, MoverRow & { session: MoverSession }>();
  for (const s of ["pre", "regular", "post"] as MoverSession[]) for (const r of day.sessions[s] ?? []) by.set(r.symbol, { ...r, session: s });
  return [...by.values()];
}

export function sessionRows(day: MoversDay, session: MoverSession | "all", live?: Record<string,LiveQ>) {
  const base = session === "all" ? allSessions(day) : day.sessions[session].map(row => ({...row,session}));
  const regular = new Map(day.sessions.regular.map(row => [row.symbol,row.chg]));
  return base.map(row => {
    const shown = shownMove(row,row.session,live?.[row.symbol],regular.get(row.symbol));
    return { ...row,chg:shown.chg,shown };
  });
}

/** % surprise of an actual against its estimate. */
export const surprise = (a: number | null | undefined, e: number | null | undefined) => a != null && e != null && e !== 0 ? ((a - e) / Math.abs(e)) * 100 : null;

// ---------------- one shared store: the Brief list and the full-screen workspace show the same data ----------------
interface State { live: Record<string, LiveQ>; liveAt: string | null; res: MoversReply | null; loading: boolean; refreshing: boolean; writing: boolean; driversLoading: boolean; err: string | null; note: string | null }
let state: State = { live: {}, liveAt: null, res: null, loading: false, refreshing: false, writing: false, driversLoading: false, err: null, note: null };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
const setDay = (day: MoversDay) => state.res && set({ res: { ...state.res, day } });
let started = false;
let ticking = false;
async function tick() {
  const r = state.res;
  if (!watchers || !r || document.hidden || state.loading || state.refreshing) return;
  if (r.today !== nyNow().date) {
    void movers.open();
    return;
  }
  if (ticking || r.day.date !== r.today) return;
  const syms = [...new Set(allSessions(r.day).map((x) => x.symbol))].slice(0, 200);
  if (!syms.length) return;
  ticking = true;
  try {
    const q = await moversLive(syms);
    if (state.res?.today === r.today && nyNow(new Date(q.at)).date === r.today)
      set({ live: { ...state.live, ...q.quotes }, liveAt: q.at });
  } catch { /* keep the last prices */ } finally { ticking = false; }
}
let watchers = 0;
let timer: ReturnType<typeof setInterval> | null = null;

async function writeAll(date: string) {
  if (state.writing) return;
  set({ writing: true });
  try {
    let left = Infinity;
    for (let i = 0; i < 14 && left > 0; i++) {
      const r = await moversWrite(date);
      if (state.res?.day.date === date) setDay(r.day);
      if (r.left >= left) break; // no progress: stop
      left = r.left;
    }
  } catch { /* rows stay without a catalyst */ } finally { set({ writing: false }); }
}
async function loadDrivers(force = false) {
  if (state.driversLoading) return;
  set({ driversLoading: true });
  try { const r = await moversDrivers(force); if (state.res && r.drivers?.date === state.res.day.date) set({ res: { ...state.res, drivers: r.drivers } }); }
  catch { /* keep what we have */ } finally { set({ driversLoading: false }); }
}

export const movers = {
  async open(date?: string) {
    set({ loading: true, err: null, note: null });
    try {
      const r = await moversGet(date);
      set({ res: r, loading: false, ...(state.res?.today === r.today ? {} : {live:{},liveAt:null}) });
      void tick();
      if (date && date !== r.today) return;
      const age = r.day.updatedAt ? Date.now() - Date.parse(r.day.updatedAt) : Infinity;
      if (r.live && age > 30 * 60_000) void movers.refresh();
      else if (r.day.date === r.today && [...r.day.sessions.pre, ...r.day.sessions.regular, ...r.day.sessions.post].some((x) => !x.catalyst)) void writeAll(r.day.date);
      const dAge = r.drivers?.at ? Date.now() - Date.parse(r.drivers.at) : Infinity;
      if (r.day.date === r.today && dAge > 20 * 60_000) void loadDrivers();
    } catch (e) { set({ loading: false, err: e instanceof Error ? e.message : String(e) }); }
  },
  async refresh(minCap = readPrefs().minCap) {
    if (state.refreshing || state.res?.weekend) return;
    set({ refreshing: true, err: null });
    try {
      // market-wide drivers first, so the catalyst writer can name them
      await loadDrivers();
      const r = await moversRefresh(minCap);
      set({ res: { ...r, drivers: r.drivers ?? (state.res?.drivers?.date === r.day.date ? state.res.drivers : null) }, note: r.note ?? null });
      void tick();
      void writeAll(r.day.date);
    } catch (e) { set({ err: e instanceof Error ? e.message : String(e) }); }
    finally { set({ refreshing: false }); }
  },
  drivers: () => state.res?.weekend ? undefined : loadDrivers(true),
  ensure() { if (!started || (!state.res && !state.loading)) { started = true; void movers.open(); } },
  /** Keep the moves live: every few seconds, only the prices of the stocks on the list (today only). Returns a stop function. */
  watch(everyMs = 5000) {
    watchers++;
    if (!timer) { void tick(); timer = setInterval(tick, everyMs); }
    return () => { watchers--; if (!watchers && timer) { clearInterval(timer); timer = null; } };
  },
};
export function useMovers() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
}

// ---------------- options (per viewer) ----------------
export const DEFAULT_RS_FILTERS = {
  minRating: 0, minAdr: 0, minDollarVolumeMillions: 0, acceleratingRs: false,
  stage: "any" as StageFilterMode, minStageConfidence: 0, withinHighPct: 0,
};
export type Prefs = typeof DEFAULT_RS_FILTERS & { minCap: number; minMove: number; dir: "both" | "up" | "down"; withCatalyst: boolean; myList: boolean; dense: boolean; groupStrongFirst: boolean; sections: "none" | "group" | "type" | "direction" | "session" };
export const DEFAULT_PREFS: Prefs = { ...DEFAULT_RS_FILTERS, minCap: 1e9, minMove: 3, dir: "both", withCatalyst: false, myList: false, dense: true, groupStrongFirst: true, sections: "none" };
const PREFS = "tp.movers.prefs";
export const readPrefs = (): Prefs => { try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS) ?? "{}") }; } catch { return DEFAULT_PREFS; } };
export const savePrefs = (p: Prefs) => { try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch { /* private mode */ } };
export function filterRows<T extends MoverRow>(rows: T[], p: Prefs) {
  return rows
    .filter((r) => Math.abs(r.chg) >= p.minMove)
    .filter((r) => r.marketCap == null || r.marketCap >= p.minCap)
    .filter((r) => p.dir === "both" || (p.dir === "up" ? r.chg > 0 : r.chg < 0))
    .filter((r) => !p.withCatalyst || (!!r.catalyst && r.type !== "NO NEWS"))
    .filter((r) => !p.myList || !!r.inRs);
}

// ---------------- the move as it is now ----------------
export interface Shown { chg: number; live: boolean; label: string; multi: string | null; postContext: ReturnType<typeof afterHoursContext> }
const SES_WORD: Record<MoverSession, string> = { pre: "pre-market", regular: "today", post: "after hours" };
/** The move to show for a row: live when that session is running (or just ended today), with a small label;
 *  plus a multi-day note when yesterday's move was big too ("+35% in 2 days"). */
export function shownMove(r: MoverRow, session: MoverSession, live?: LiveQ, savedRegular?: number): Shown {
  const v = live?.[session];
  const chg = v != null ? Math.round(v * 100) / 100 : r.chg;
  const now = !!live && live.state === session && v != null;
  const label = now ? `now · ${SES_WORD[session]}` : SES_WORD[session] === "today" ? (live && live.state !== "regular" && v != null ? "today's session" : "today") : SES_WORD[session];
  let multi: string | null = null;
  const h = r.hist ?? [], base = live?.prevClose ?? r.prevClose ?? null, price = live?.price ?? r.price;
  if (h.length >= 2 && base && price) {
    // the close the day before yesterday → now, when yesterday was a big move itself
    const before = h[h.length - 1].c && Math.abs(h[h.length - 1].c / base - 1) < 0.02 ? h[h.length - 2].c : null;
    if (before) {
      const yday = (base / before - 1) * 100, two = (price / before - 1) * 100;
      if (Math.abs(yday) >= 4 && Math.abs(two) >= 5) multi = `${two >= 0 ? "+" : "−"}${Math.abs(two).toFixed(0)}% in 2 days`;
    }
  }
  const postContext = session === "post" ? afterHoursContext(live?.regular ?? r.regularChg ?? savedRegular, v ?? r.chg) : null;
  return { chg, live: now, label, multi, postContext };
}
