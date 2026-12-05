import { computeRsRatings } from "@/components/rs/RsRatingBadge";
import { sectionForStock, type GroupMode } from "@/lib/groupColors";
import { rankedGroups } from "@/lib/tvSections";

/**
 * Chart view (RS Alpha): which list to walk through and its settings. One settings shape for every list;
 * each list keeps its own copy, and a combination can be saved as a named setup. Pure; tested.
 */
export type Period = "overall" | "1d" | "1w" | "1m" | "3m" | "6m";
export type SourceKey = "rs" | "leaders" | "industry" | "highs" | "smart" | "funds" | "insiders" | "portfolio" | "saved";
export type SectionMode = GroupMode | "none" | "original";
export interface ListSettings {
  period: Period;
  minRs: number;           // 0 = off
  rsNh: "off" | "20d" | "6m" | "any";
  nh52: "off" | "1w" | "1m" | "3m";
  stage2: boolean;
  maxFromHigh: number;     // % below the 52-week high, 0 = off
  fundsAdding: boolean;
  sort: "list" | "rating" | "change" | "symbol";
  sections: SectionMode;
}
export const SOURCES: { key: SourceKey; label: string; group: string; help: string }[] = [
  { key: "rs", label: "RS Alpha (all qualified)", group: "Ranked lists", help: "Every stock in the RS universe" },
  { key: "leaders", label: "Leaders shortlist", group: "Ranked lists", help: "The list the Leaders shortlist built last, in its order" },
  { key: "industry", label: "Industry leaders", group: "Ranked lists", help: "Each industry's fundamental leader, strongest industries first" },
  { key: "highs", label: "52-week highs", group: "Scans", help: "Stocks at a new 52-week high (window in the settings)" },
  { key: "smart", label: "Money behind them", group: "Smart money", help: "RS stocks that show up in the fund, insider or options lists" },
  { key: "funds", label: "Funds adding (13F)", group: "Smart money", help: "More funds held it last quarter" },
  { key: "insiders", label: "Insider buying", group: "Smart money", help: "Open-market insider buys in the last 90 days" },
  { key: "portfolio", label: "Portfolio", group: "Mine", help: "Your open positions" },
];
const BASE: ListSettings = { period: "overall", minRs: 0, rsNh: "off", nh52: "off", stage2: false, maxFromHigh: 0, fundsAdding: false, sort: "list", sections: "none" };
export const DEFAULTS: Record<SourceKey, ListSettings> = {
  rs: { ...BASE, minRs: 75, sort: "rating", sections: "industry" },
  leaders: BASE, industry: BASE,
  highs: { ...BASE, nh52: "1w", sort: "rating", sections: "industry" },
  smart: { ...BASE, minRs: 80 }, funds: { ...BASE, minRs: 70, sort: "rating" }, insiders: { ...BASE, minRs: 60, sort: "rating" }, portfolio: BASE, saved: { ...BASE, sections: "original" },
};

export interface ViewStock {
  symbol: string; company: string | null; industry: string | null; price: number | null; dollarVol: number | null; change1d: number | null;
  rs: Partial<Record<Period, number | null>>; rsNh20: boolean; rsNh6m: boolean;
  nhDays: number | null;         // days since the last 52-week high
  stage: number | null; fromHigh: number | null; ema21Pct: number | null;
  nextReport: string | null; fundsAdding: boolean;
}
export interface ViewRow extends ViewStock { rating: number | null; order: number; group?: string }

const NH_DAYS = { off: Infinity, "1w": 7, "1m": 31, "3m": 92 } as const;

/** RS rating 1–99 for one period, ranked across the whole universe. */
export function ratingsFor(stocks: ViewStock[], period: Period): Map<string, number> {
  const values = stocks.map(stock => stock.rs[period] ?? null);
  const ratings = computeRsRatings(values);
  const scores = new Map<string, number>();
  stocks.forEach((stock,index) => {
    const rating = ratings[index];
    if (rating != null) scores.set(stock.symbol,rating);
  });
  return scores;
}

/** Apply a list's settings to the stocks of that list (`order` = the list's own order). */
export function applySettings(list: string[], by: Map<string, ViewStock>, st: ListSettings, rating: Map<string, number>): ViewRow[] {
  const out: ViewRow[] = [];
  list.forEach((sym, order) => {
    const s = by.get(sym);
    if (!s) return;
    const r = rating.get(sym) ?? null;
    if (st.minRs > 0 && (r == null || r < st.minRs)) return;
    if (st.rsNh === "20d" && !s.rsNh20) return;
    if (st.rsNh === "6m" && !s.rsNh6m) return;
    if (st.rsNh === "any" && !s.rsNh20 && !s.rsNh6m) return;
    if (st.nh52 !== "off" && (s.nhDays == null || s.nhDays > NH_DAYS[st.nh52])) return;
    if (st.stage2 && s.stage !== 2) return;
    if (st.maxFromHigh > 0 && (s.fromHigh == null || Math.abs(s.fromHigh) > st.maxFromHigh)) return;
    if (st.fundsAdding && !s.fundsAdding) return;
    out.push({ ...s, rating: r, order });
  });
  const key: Record<ListSettings["sort"], (a: ViewRow, b: ViewRow) => number> = {
    list: (a, b) => a.order - b.order,
    rating: (a, b) => (b.rating ?? -1) - (a.rating ?? -1) || a.order - b.order,
    change: (a, b) => (b.change1d ?? -999) - (a.change1d ?? -999),
    symbol: (a, b) => a.symbol.localeCompare(b.symbol),
  };
  out.sort(key[st.sort]);
  return out;
}

/** Use the export builder's section names and ranking. Keep the selected stock sort within each section. */
export function sectionRows(rows: ViewRow[], mode: SectionMode, period: Period, themes: ReadonlyMap<string, string>): ViewRow[] {
  if (mode === "original") return rows;
  if (mode === "none") return rows.map(row => row.group ? { ...row, group: undefined } : row);
  const members = new Map<string, ViewRow[]>();
  const items = rows.map(row => {
    const group = sectionForStock(row.symbol, row.industry, mode, themes);
    const section = members.get(group) ?? [];
    section.push({ ...row, group });
    members.set(group, section);
    return { symbol: row.symbol, group, score: row.rs[period] ?? null };
  });
  return rankedGroups(items).flatMap(({ name }) => members.get(name) ?? []);
}

/** Short labels for the active settings, shown as removable chips. */
export function activeChips(st: ListSettings, def: ListSettings): { key: keyof ListSettings; label: string }[] {
  const c: { key: keyof ListSettings; label: string }[] = [];
  if (st.period !== "overall") c.push({ key: "period", label: `RS ${st.period.toUpperCase()}` });
  if (st.minRs > 0) c.push({ key: "minRs", label: `RS ≥ ${st.minRs}` });
  if (st.rsNh !== "off") c.push({ key: "rsNh", label: `RS NH ${st.rsNh === "any" ? "any" : st.rsNh.toUpperCase()}` });
  if (st.nh52 !== "off") c.push({ key: "nh52", label: `52w high ${st.nh52.toUpperCase()}` });
  if (st.stage2) c.push({ key: "stage2", label: "Stage 2" });
  if (st.maxFromHigh > 0) c.push({ key: "maxFromHigh", label: `≤ ${st.maxFromHigh}% off high` });
  if (st.fundsAdding) c.push({ key: "fundsAdding", label: "Funds adding" });
  void def;
  return c;
}
/** The value a chip's × resets its setting to. */
export function cleared<K extends keyof ListSettings>(k: K): ListSettings[K] {
  return BASE[k];
}
