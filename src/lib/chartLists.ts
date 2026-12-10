import type { EmaScanSettings, EmaScanSort } from "./cleanEmaScan";

export type ChartListRecipe = { settings: EmaScanSettings; sort: EmaScanSort; scores?: Record<string, number> };
export type ChartListSection = { name: string; symbols: string[] };
export type ChartList = { id: string; name: string; sections: ChartListSection[]; updatedAt: number; ema?: ChartListRecipe };
export type ChartListBuilder = "custom" | "ema" | "import" | "superperformance" | "leaders" | "industry" | "sectors" | "themes";
export const CHART_LIST_BUILDERS: { id: ChartListBuilder; label: string; description: string }[] = [
  { id:"custom", label:"Create custom list", description:"Use the full RS Alpha Custom List filters and profiles." },
  { id:"ema", label:"Clean EMA Uptrend Scan", description:"Run the EMA scan with the same timeframe, gain and streak settings." },
  { id:"import", label:"Import & Analyze List", description:"Paste tickers or import a TradingView file, then apply your filters." },
  { id:"superperformance", label:"Superperformance Stocks", description:"Open the scan and send its current results to the chart." },
  { id:"leaders", label:"Leaders shortlist", description:"Build or update the RS Alpha shortlist." },
  { id:"industry", label:"Industry leaders", description:"Choose group rankings and export the displayed leaders." },
  { id:"sectors", label:"Sector Distribution", description:"Find sector and industry lists from the filtered RS universe." },
  { id:"themes", label:"Theme Distribution", description:"Find theme lists from the filtered RS universe." },
];
export const CLEAN_EMA_SCAN_KEY = "rs-clean-ema-uptrend-v5-peak";
export function lastCleanEmaList() {
  try {
    const scan = JSON.parse(localStorage.getItem(CLEAN_EMA_SCAN_KEY) ?? "null") as (EmaScanSettings & {
      rows:{symbol:string;gainPct:number}[];
    }) | null;
    if (!scan || !Array.isArray(scan.rows) || !scan.rows.length) return null;
    const { emaLength, timeframe, minGainPct, minPeriod, gainStart } = scan;
    const ema: ChartListRecipe | undefined = Number.isFinite(minGainPct) && Number.isFinite(minPeriod)
      ? { settings:{ emaLength, timeframe:timeframe ?? "daily", minGainPct, minPeriod, gainStart:gainStart ?? "firstAbove" }, sort:"gain" }
      : undefined;
    return { name:`Last Clean ${emaLength} EMA Uptrend`, symbols:[...scan.rows].sort((a,b) => b.gainPct-a.gainPct).map(row => row.symbol), ema };
  } catch { return null; }
}

const STORAGE = "rs-chart-lists-v1";
export const CHART_LIST_OPEN = "theme-pulse:open-chart-list";
type ListState = { active: string | null; lists: ChartList[] };
const listeners = new Set<() => void>();
const empty: ListState = { active:null, lists:[] };
let state: ListState | undefined;
export function chartListSnapshot(): ListState {
  if (!state) {
    try {
      const value = JSON.parse(localStorage.getItem(STORAGE) ?? "null") as ListState | null;
      state = value && Array.isArray(value.lists) ? value : empty;
    } catch { state = empty; }
  }
  return state;
}

export function subscribeChartLists(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function save(next: ListState) {
  state = next;
  try { localStorage.setItem(STORAGE,JSON.stringify(next)); } catch { /* Current session still has the list. */ }
  listeners.forEach(update => update());
}

export function normalizeChartSections(sections: ChartListSection[]) {
  const seen = new Set<string>();
  return sections.flatMap(({name,symbols}) => {
    const clean = symbols.flatMap(value => {
      const symbol = value.trim().toUpperCase().split(":").at(-1) ?? "";
      if (!/^[A-Z][A-Z0-9./-]{0,14}$/.test(symbol) || seen.has(symbol)) return [];
      seen.add(symbol);
      return [symbol];
    });
    return clean.length ? [{name,symbols:clean}] : [];
  });
}

export function publishChartList(name: string, sections: ChartListSection[], ema?: ChartListRecipe) {
  const normalized = normalizeChartSections(sections);
  if (!normalized.length) return false;
  const title = name.trim().slice(0,100) || "Custom list";
  const id = title.toLowerCase();
  save({ active:id, lists:[{ id,name:title,sections:normalized,updatedAt:Date.now(),ema },...chartListSnapshot().lists.filter(list => list.id !== id)] });
  return true;
}

export function refreshChartList(id: string, sections: ChartListSection[]) {
  const current = chartListSnapshot();
  if (!current.lists.some(list => list.id === id)) return;
  const normalized = normalizeChartSections(sections);
  save({ ...current, lists:current.lists.map(list => list.id === id
    ? { ...list, sections:normalized, updatedAt:Date.now() } : list) });
}

export function selectChartList(id: string) {
  save({ ...chartListSnapshot(),active:id });
}

export function removeChartList(id: string) {
  const current = chartListSnapshot();
  save({ active:current.active === id ? null : current.active, lists:current.lists.filter(list => list.id !== id) });
}
