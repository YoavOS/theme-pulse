/**
 * Chart view (RS Alpha): which list to walk through and its settings. One settings shape for every list;
 * each list keeps its own copy, and a combination can be saved as a named setup. Pure; tested.
 */
export type Period = "overall" | "1d" | "1w" | "1m" | "3m" | "6m";
export type SourceKey = "rs" | "leaders" | "industry" | "highs" | "smart" | "funds" | "insiders" | "portfolio";
export interface ListSettings {
  period: Period;
  minRs: number;           // 0 = off
  rsNh: "off" | "20d" | "6m" | "any";
  nh52: "off" | "1w" | "1m" | "3m";
  stage2: boolean;
  minPrice: number;        // 0 = off
  minDollarVolM: number;   // average daily $ volume in millions, 0 = off
  maxFromHigh: number;     // % below the 52-week high, 0 = off
  near21: number;          // within ±% of the 21-day EMA, 0 = off
  hideReportingDays: number; // 0 = off
  fundsAdding: boolean;
  sort: "list" | "rating" | "change" | "symbol";
  sections: "industry" | "none";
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
const BASE: ListSettings = { period: "overall", minRs: 0, rsNh: "off", nh52: "off", stage2: false, minPrice: 0, minDollarVolM: 0, maxFromHigh: 0, near21: 0, hideReportingDays: 0, fundsAdding: false, sort: "list", sections: "none" };
export const DEFAULTS: Record<SourceKey, ListSettings> = {
  rs: { ...BASE, minRs: 75, sort: "rating", sections: "industry" },
  leaders: BASE, industry: BASE,
  highs: { ...BASE, nh52: "1w", sort: "rating", sections: "industry" },
  smart: { ...BASE, minRs: 80 }, funds: { ...BASE, minRs: 70, sort: "rating" }, insiders: { ...BASE, minRs: 60, sort: "rating" }, portfolio: BASE,
};

export interface ViewStock {
  symbol: string; company: string | null; industry: string | null; price: number | null; dollarVol: number | null; change1d: number | null;
  rs: Partial<Record<Period, number | null>>; rsNh20: boolean; rsNh6m: boolean;
  nhDays: number | null;         // days since the last 52-week high
  stage: number | null; fromHigh: number | null; ema21Pct: number | null;
  nextReport: string | null; fundsAdding: boolean;
}
export interface ViewRow extends ViewStock { rating: number | null; order: number }

const NH_DAYS = { off: Infinity, "1w": 7, "1m": 31, "3m": 92 } as const;

/** RS rating 1–99 for one period, ranked across the whole universe. */
export function ratingsFor(stocks: ViewStock[], period: Period): Map<string, number> {
  const vals = stocks.filter((s) => typeof s.rs[period] === "number").sort((a, b) => (a.rs[period] as number) - (b.rs[period] as number));
  const m = new Map<string, number>();
  vals.forEach((s, i) => m.set(s.symbol, Math.max(1, Math.min(99, Math.round(((i + 1) / vals.length) * 99)))));
  return m;
}

/** Apply a list's settings to the stocks of that list (`order` = the list's own order). */
export function applySettings(list: string[], by: Map<string, ViewStock>, st: ListSettings, rating: Map<string, number>, today: string): ViewRow[] {
  const soon = st.hideReportingDays > 0 ? new Date(Date.parse(today) + st.hideReportingDays * 864e5).toISOString().slice(0, 10) : null;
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
    if (st.minPrice > 0 && (s.price == null || s.price < st.minPrice)) return;
    if (st.minDollarVolM > 0 && (s.dollarVol == null || s.dollarVol < st.minDollarVolM * 1e6)) return;
    if (st.maxFromHigh > 0 && (s.fromHigh == null || Math.abs(s.fromHigh) > st.maxFromHigh)) return;
    if (st.near21 > 0 && (s.ema21Pct == null || Math.abs(s.ema21Pct) > st.near21)) return;
    if (soon && s.nextReport && s.nextReport >= today && s.nextReport <= soon) return;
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
  if (st.sections === "industry") {
    // industries ordered by their best stock's position, stocks keep their order inside
    const first = new Map<string, number>();
    out.forEach((r, i) => { const g = r.industry ?? "Other"; if (!first.has(g)) first.set(g, i); });
    out.sort((a, b) => first.get(a.industry ?? "Other")! - first.get(b.industry ?? "Other")! || 0);
  }
  return out;
}

/** Short labels for the active settings, shown as removable chips. */
export function activeChips(st: ListSettings, def: ListSettings): { key: keyof ListSettings; label: string }[] {
  const c: { key: keyof ListSettings; label: string }[] = [];
  if (st.period !== "overall") c.push({ key: "period", label: `RS ${st.period.toUpperCase()}` });
  if (st.minRs > 0) c.push({ key: "minRs", label: `RS ≥ ${st.minRs}` });
  if (st.rsNh !== "off") c.push({ key: "rsNh", label: `RS NH ${st.rsNh === "any" ? "any" : st.rsNh.toUpperCase()}` });
  if (st.nh52 !== "off") c.push({ key: "nh52", label: `52w high ${st.nh52.toUpperCase()}` });
  if (st.stage2) c.push({ key: "stage2", label: "Stage 2" });
  if (st.minPrice > 0) c.push({ key: "minPrice", label: `Price ≥ $${st.minPrice}` });
  if (st.minDollarVolM > 0) c.push({ key: "minDollarVolM", label: `$Vol ≥ ${st.minDollarVolM}M` });
  if (st.maxFromHigh > 0) c.push({ key: "maxFromHigh", label: `≤ ${st.maxFromHigh}% off high` });
  if (st.near21 > 0) c.push({ key: "near21", label: `±${st.near21}% of 21 EMA` });
  if (st.hideReportingDays > 0) c.push({ key: "hideReportingDays", label: `No report ≤ ${st.hideReportingDays}d` });
  if (st.fundsAdding) c.push({ key: "fundsAdding", label: "Funds adding" });
  void def;
  return c;
}
/** The value a chip's × resets its setting to. */
export function cleared<K extends keyof ListSettings>(k: K): ListSettings[K] {
  return BASE[k];
}
