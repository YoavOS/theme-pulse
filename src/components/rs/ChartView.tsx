import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, BarChart3, Briefcase, Building2, ChevronDown, Cpu, Database, Factory, Fuel, Gem, HeartPulse, Landmark, Layers, Radio, ShoppingBag, Zap, ExternalLink, GraduationCap, Loader2, Maximize2, Minimize2, PanelLeft, PanelRight, Search, Settings2, Star, Table2, Trophy, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { RsStock } from "@/hooks/useRsAlpha";
import { useStockStages } from "@/hooks/useStockStages";
import { useSuperperformance } from "@/hooks/useSuperperformance";
import { useSponsorship } from "@/hooks/useSponsorship";
import { useInsiderBuys } from "@/hooks/useInsiderBuys";
import { fundView } from "@/lib/sponsorship";
import { getStockBars } from "@/lib/stockBars";
import { openChart } from "@/lib/chart";
import { ChartPaneResize, useChartPaneSize } from "@/components/chart/ChartPaneResize";
import { earningsSummaries } from "@/lib/earningsSummary";
import { ProChart, type ProLevel, type ProMarker } from "@/components/chart/ProChart";
import { useChartFilings, WhoIsBehind, WhoStats } from "@/components/stock/WhoIsBehind";
import { chartCatalysts, isChartCatalyst, mentions, type ChartCatalyst } from "@/lib/chartCatalysts";
import { futureEvents, lockupEvent, type FutureEvent } from "../../../supabase/functions/_shared/futureEvents";
import { UpcomingList } from "./UpcomingList";
import { CHART_LIST_BUILDERS, CHART_LIST_OPEN, chartListSnapshot, lastCleanEmaList, removeChartList, selectChartList, subscribeChartLists, type ChartList, type ChartListBuilder } from "@/lib/chartLists";
import { useOpenChartList } from "./ChartListButton";
import { useCuratedThemes } from "@/hooks/useCuratedThemes";
import { readLiveWatchlist } from "@/hooks/useLiveSnapshot";
import { hlWindowDays, type HlStock, type HlWindow } from "./HighsLowsPanel";
import { EarningsCompanyLogo } from "@/components/earnings/EarningsCompanyLogo";
import ChartEarnings from "./ChartEarnings";
import { bulkCatalystNews, bulkCatalystStatus, readCatalystHistory, scanCatalystHistory, type CatalystHistory } from "@/lib/chartCatalystHistory";
import { nyNow } from "../../../supabase/functions/_shared/usMarketDates";
import { CHART } from "@/components/lens/QuarterlyChart";
import { backedLeaders, signalsBySymbol, type SmartLists } from "@/lib/smartMoney";
import { bellText, hasReportedEarnings, nextEarnings, type Bars, type EarnRow, type NewsItem, type Quote } from "@/lib/portfolio/engine";
import { DEFAULTS, SOURCES, activeChips, applySettings, cleared, ratingsFor, sectionRows, type ListSettings, type SectionMode, type Period, type SourceKey, type ViewRow, type ViewStock } from "@/lib/chartViewLists";
import { colorForGroup, GROUP_MODE_LABEL, themeBySymbol, type GroupMode } from "@/lib/groupColors";
import { classifyIndustry } from "@/lib/sectorTaxonomy";


/**
 * RS Alpha "Chart view": a list on one side, the chart and what we know about the stock beside it.
 * Up/down or D moves through the list, A twice toggles the current stock’s mark. Enter opens the full chart.
 * The list comes from a source (RS Alpha, Leaders shortlist, Industry leaders, 52-week highs, smart-money
 * lists, portfolio) with its own settings; a combination can be saved as a setup.
 * While moving through a list nothing paid is fetched: fund/insider/short data shows what is saved,
 * with a button to load more for the stock on screen.
 */
const store = { get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? { ...d, ...(JSON.parse(v) as T) } : d; } catch { return d; } }, raw<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } }, set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } } };
const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null || v === 0 ? undefined : v > 0 ? CHART.positive : CHART.negative);
const PERIODS: Period[] = ["overall", "1d", "1w", "1m", "3m", "6m"];
const rsOf = (s: RsStock, p: Period) => (p === "1d" ? s.rs1d : p === "1w" ? s.rs1w : p === "1m" ? s.rs1m : p === "3m" ? s.rs3m : p === "6m" ? s.rs6m : s.rsOverall);
interface Setup { name: string; source: SourceKey; settings: ListSettings }

const SECTION_MODES: GroupMode[] = ["industry", "subIndustry", "sector", "theme"];
const sectorIcons = {
  "Information Technology": Cpu, "Health Care": HeartPulse, "Energy": Fuel, "Industrials": Factory,
  "Financials": Landmark, "Real Estate": Building2, "Materials": Gem, "Communication Services": Radio,
  "Consumer Discretionary": ShoppingBag, "Consumer Staples": ShoppingBag, "Utilities": Zap,
};

function SectionPicker({ value, onChange, original = false }: { value: SectionMode; onChange: (mode: SectionMode) => void; original?: boolean }) {
  return <select aria-label="Sections by" value={value} onChange={event => onChange(event.target.value as SectionMode)}
    className="min-w-0 rounded border border-border bg-background px-1 py-0.5 text-[11px] text-foreground">
    {original && <option value="original">As saved</option>}
    <option value="none">None</option>
    {SECTION_MODES.map(mode => <option value={mode} key={mode}>{GROUP_MODE_LABEL[mode]}</option>)}
  </select>;
}

function SectionTitle({ name, mode, raw }: { name: string; mode: SectionMode; raw: string | null }) {
  const sector = classifyIndustry(name).sector;
  const mapped = sectorIcons[sector as keyof typeof sectorIcons];
  const fromStock = classifyIndustry(raw).sector;
  const iconFromName = /\b(?:semiconductor|chip|software|cyber|artificial intelligence|AI)\b/i.test(name) ? Cpu
    : /\b(?:biotech|pharma|health|medical)\b/i.test(name) ? HeartPulse : undefined;
  const Icon = mapped ?? iconFromName ?? (mode === "theme" ? Layers : sectorIcons[fromStock as keyof typeof sectorIcons] ?? Layers);
  const color = colorForGroup(name, mode === "none" || mode === "original" ? "theme" : mode);
  return <p className="sticky top-0 z-[1] flex items-center gap-1.5 bg-background/95 px-2.5 pb-0.5 pt-2 text-[10px] uppercase tracking-wider text-muted-foreground">
    <Icon size={12} aria-hidden="true" className="shrink-0" style={{ color }} />
    <span className="truncate" title={name}>{name}</span>
  </p>;
}

export default function ChartView({ stocks, overallRs, nhDays, highLowStocks, highLowRange, onExit, onOpenBuilder }: {
  stocks: RsStock[]; overallRs: (stock: RsStock) => number | null; nhDays: Map<string, number | null>; highLowStocks: HlStock[]; highLowRange: HlWindow;
  onExit: () => void; onOpenBuilder: (builder: ChartListBuilder) => void;
}) {
  const [side, setSide] = useState<"left" | "right">(() => store.raw("cv-side", "left"));
  useEffect(() => store.set("cv-side", side), [side]);
  const [source, setSource] = useState<SourceKey>(() => store.raw("cv-source", "rs"));
  useEffect(() => store.set("cv-source", source), [source]);
  const [settings, setSettings] = useState<ListSettings>(() => store.get(`cv-set-${source}`, DEFAULTS[source]));
  useEffect(() => setSettings(store.get(`cv-set-${source}`, DEFAULTS[source])), [source]);
  const set = <K extends keyof ListSettings>(k: K, v: ListSettings[K]) => setSettings((s) => { const n = { ...s, [k]: v }; store.set(`cv-set-${source}`, n); return n; });
  const [setups, setSetups] = useState<Setup[]>(() => store.raw("cv-setups", []));
  const [picker, setPicker] = useState(false);
  const [q, setQ] = useState("");
  const [listOptionsVisible,setListOptionsVisible] = useState(() => store.raw("cv-list-options-visible",true));
  const [listVisible,setListVisible] = useState(() => store.raw("cv-list-visible",true));
  const [detailsVisible,setDetailsVisible] = useState(() => store.raw("cv-details-visible",window.innerWidth >= 1280));
  const queryClient = useQueryClient();
  const bulkKey = ["chart-bulk-news-status"];
  const bulkJob = useQuery({ queryKey:bulkKey, queryFn:() => bulkCatalystStatus(), staleTime:10_000,
    refetchInterval:query => query.state.data?.status === "running" ? 10_000 : false });
  const startBulk = useMutation({ mutationFn:() => bulkCatalystStatus(true),
    onSuccess:data => queryClient.setQueryData(bulkKey,data) });
  const bulk = bulkJob.data;
  useEffect(() => {
    if (bulk?.hasIndex) void queryClient.invalidateQueries({ queryKey:["chart-bulk-news-symbol"] });
  }, [bulk?.hasIndex, bulk?.pages, bulk?.through, queryClient]);
  const [focus,setFocus] = useState(false);
  const [listSize,setListSize,saveListSize] = useChartPaneSize("cv-list-width",focus);
  const [detailsSize,setDetailsSize,saveDetailsSize] = useChartPaneSize("cv-details-width",focus);
  const [workspaceWidth,setWorkspaceWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const update = () => setWorkspaceWidth(window.innerWidth);
    window.addEventListener("resize",update);
    return () => window.removeEventListener("resize",update);
  }, []);
  const [maximized,setMaximized] = useState(false);
  const showListHandle = listVisible && !maximized;
  const showDetailsHandle = detailsVisible && !maximized;
  const sidebarRoom = Math.max(0,workspaceWidth - Math.min(360,workspaceWidth * 0.55) - 16);
  const listDefault = focus ? Math.max(154,Math.min(212,workspaceWidth * 0.14)) : 300;
  const detailsDefault = focus ? Math.max(240,Math.min(315,workspaceWidth * 0.21)) : Math.min(380,workspaceWidth * 0.42);
  const requestedDetails = showDetailsHandle ? detailsSize ?? detailsDefault : 0;
  const listWidth = showListHandle ? Math.min(listSize ?? listDefault,540,Math.max(0,sidebarRoom - Math.min(220,requestedDetails))) : 0;
  const detailsWidth = Math.min(requestedDetails,880,sidebarRoom - listWidth);
  const denseList = listWidth < 260;
  const [markedOnly,setMarkedOnly] = useState(false);
  const [markedSections,setMarkedSections] = useState<SectionMode>(() => store.raw("cv-marked-sections","none"));
  const sectionMode = markedOnly ? markedSections : settings.sections;
  const { themes } = useCuratedThemes(sectionMode === "theme");
  const sectionThemes = useMemo(() => themeBySymbol(themes),[themes]);
  useEffect(() => store.set("cv-marked-sections",markedSections),[markedSections]);
  const [marks,setMarks] = useState<string[]>(() => store.raw("cv-marked-stocks",[]));
  const marked = useMemo(() => new Set(marks),[marks]);
  const previousSymbol = useRef<string | null>(null);
  useEffect(() => store.set("cv-marked-stocks",marks),[marks]);
  const toggleMark = useCallback((symbol: string) => setMarks(previous => previous.includes(symbol)
    ? previous.filter(item => item !== symbol) : [symbol,...previous]),[]);
  useEffect(() => store.set("cv-list-visible",listVisible),[listVisible]);
  useEffect(() => store.set("cv-details-visible",detailsVisible),[detailsVisible]);
  const listState = useSyncExternalStore(subscribeChartLists,chartListSnapshot);
  const savedList = listState.lists.find(list => list.id === listState.active);
  useEffect(() => {
    const open = () => { setSource("saved"); setSettings(store.get("cv-set-saved",DEFAULTS.saved)); setMarkedOnly(false); setQ(""); setPicker(false); };
    window.addEventListener(CHART_LIST_OPEN,open);
    return () => window.removeEventListener(CHART_LIST_OPEN,open);
  },[]);

  // ---- data for the lists ----
  const { bySymbol: stages } = useStockStages(true);
  const { rows: sp } = useSuperperformance(true);
  const sponsors = useSponsorship(true);
  const insiders = useInsiderBuys(true);
  const [positions, setPositions] = useState<string[]>([]);
  const [smart, setSmart] = useState<SmartLists | null>(null);
  useEffect(() => {
    if (source === "portfolio" && !positions.length) void (supabase as any).from("trade_positions").select("symbol, status").then(({ data }: { data: { symbol: string; status: string }[] | null }) => setPositions([...new Set((data ?? []).filter((p) => p.status === "open").map((p) => p.symbol.toUpperCase()))]));
    if ((source === "smart" || picker) && !smart) void supabase.functions.invoke("smart-money", { body: { action: "lists" } }).then(({ data }) => setSmart((data?.lists ?? {}) as SmartLists));
  }, [source, positions.length, smart,picker]);

  const nextBy = useMemo(() => new Map(sp.map((r) => [r.symbol.toUpperCase(), r.next_report ?? null])), [sp]);
  const views = useMemo(() => {
    const m = new Map<string, ViewStock>();
    for (const s of stocks) {
      const sym = s.symbol.toUpperCase(), st = stages.get(sym), f = st?.features;
      m.set(sym, {
        symbol: sym, company: s.companyName, industry: s.sector, price: s.price, dollarVol: s.avgDollarVolume, change1d: s.return1d,
        rs: Object.fromEntries(PERIODS.map((p) => [p, p === "overall" ? overallRs(s) : rsOf(s, p)])), rsNh20: !!s.rsNh20d, rsNh6m: !!s.rsNh6m,
        nhDays: nhDays.get(s.symbol) ?? null, stage: st?.stage ?? null, fromHigh: typeof f?.pctFrom52wHigh === "number" ? f.pctFrom52wHigh : null,
        ema21Pct: typeof f?.dly?.ema21Pct === "number" ? f.dly.ema21Pct : null, nextReport: nextBy.get(sym) ?? null, fundsAdding: fundView(sponsors.get(sym))?.trend === "adding",
      });
    }
    return m;
  }, [stocks, overallRs, stages, nhDays, nextBy, sponsors]);
  const allViews = useMemo(() => [...views.values()], [views]);
  const rating = useMemo(() => ratingsFor(allViews, settings.period), [allViews, settings.period]);

  const saved = (k: string) => store.raw<{ at: string; symbols: string[] } | null>(k, null);
  const baseList = useMemo((): { symbols: string[]; note?: string } => {
    const all = allViews.map((v) => v.symbol);
    switch (source) {
      case "rs": case "highs": return { symbols: all };
      case "leaders": { const x = saved("chartview-list-leaders"); return x ? { symbols: x.symbols, note: `Built ${new Date(x.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} — open the Leaders shortlist to rebuild it` } : { symbols: [], note: "Open the Leaders shortlist once; the chart view then walks through the list it builds." }; }
      case "industry": { const x = saved("chartview-list-industry"); return x ? { symbols: x.symbols, note: `Built ${new Date(x.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} — open Industry leaders to rebuild it` } : { symbols: [], note: "Open Industry leaders once; the chart view then walks through each industry's leader." }; }
      case "funds": return { symbols: [...sponsors.entries()].map(([s, r]) => ({ s, f: fundView(r) })).filter((x) => x.f?.trend === "adding" || x.f?.trend === "new").sort((a, b) => (b.f!.pct ?? 999) - (a.f!.pct ?? 999)).map((x) => x.s), note: sponsors.size ? undefined : "No fund numbers yet — Fill missing data fetches them." };
      case "insiders": return { symbols: [...insiders.entries()].filter(([, i]) => i.buyers > 0).sort((a, b) => Number(b[1].cluster) - Number(a[1].cluster) || b[1].value - a[1].value).map(([s]) => s) };
      case "smart": return smart ? { symbols: backedLeaders(signalsBySymbol(smart, sponsors), new Map(allViews.map((v) => [v.symbol, { rating: rating.get(v.symbol) ?? null, company: v.company, industry: v.industry }])), 0).map((b) => b.symbol) } : { symbols: [], note: "Loading the smart-money lists…" };
      case "portfolio": return { symbols: positions };
      case "saved": return { symbols: savedList?.sections.flatMap(section => section.symbols) ?? [] };
    }
  }, [source, allViews, sponsors, insiders, smart, positions, rating, savedList]);
  const rows = useMemo(() => {
    const sections = markedOnly ? [{name:"",symbols:marks}] : savedList?.sections ?? [];
    const r = markedOnly || source === "saved" ? sections.flatMap(section => section.symbols.map((symbol,order): ViewRow => ({
      ...(views.get(symbol) ?? { symbol,company:null,industry:null,price:null,dollarVol:null,change1d:null,rs:{},rsNh20:false,rsNh6m:false,
        nhDays:null,stage:null,fromHigh:null,ema21Pct:null,nextReport:null,fundsAdding:false }),
      rating:rating.get(symbol) ?? null, order, group:section.name || undefined,
    }))) : applySettings(baseList.symbols, views, settings, rating);
    const needle = q.trim().toUpperCase();
    const visible = needle ? r.filter((x) => x.symbol.startsWith(needle) || (x.company ?? "").toUpperCase().includes(needle)) : r;
    return sectionRows(visible,sectionMode,settings.period,sectionThemes);
  }, [baseList, views, settings, rating, q, source, savedList, markedOnly, marks, sectionMode, sectionThemes]);

  // ---- position in the list ----
  const [sym, setSym] = useState<string | null>(() => store.raw("cv-sym", null));
  const openMarks = () => {
    if (markedOnly) setSym(previousSymbol.current);
    else {
      previousSymbol.current = sym;
      setListVisible(true);
      if (!listSize) setListSize(null);
    }
    setMarkedOnly(!markedOnly);
    setQ("");
  };
  const idx = Math.max(0, rows.findIndex((r) => r.symbol === sym));
  const cur = rows[idx] ?? null;
  useEffect(() => { if (!cur) setMaximized(false); },[cur]);
  useEffect(() => { if (cur && cur.symbol !== sym) setSym(cur.symbol); }, [cur, sym]);
  useEffect(() => { if (sym) store.set("cv-sym", sym); }, [sym]);
  const [seen, setSeen] = useState<Set<string>>(() => { const x = store.raw<{ d: string; s: string[] }>("cv-seen", { d: "", s: [] }); return new Set(x.d === new Date().toISOString().slice(0, 10) ? x.s : []); });
  useEffect(() => { if (!sym) return; setSeen((s) => { if (s.has(sym)) return s; const n = new Set(s); n.add(sym); store.set("cv-seen", { d: new Date().toISOString().slice(0, 10), s: [...n] }); return n; }); }, [sym]);
  const go = useCallback((d: number, section = false) => {
    if (!rows.length) return;
    let i = idx;
    if (section && rows[idx]?.group) {
      if (d > 0) {
        const next = rows.findIndex((row, k) => k > idx && row.group !== rows[idx].group);
        i = next < 0 ? rows.length - 1 : next;
      } else {
        i = idx - 1;
        while (i > 0 && rows[i - 1].group === rows[i].group) i--;
        i = Math.max(0,i);
      }
    }
    else i = Math.max(0, Math.min(rows.length - 1, idx + d));
    setSym(rows[i].symbol);
  }, [rows, idx]);
  const lastA = useRef<{ symbol: string; time: number } | null>(null);
  useEffect(() => { lastA.current = null; },[cur?.symbol]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.isComposing || target?.closest?.("input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=dialog],[data-chart-events],[data-chart-resize]")
        || picker || document.querySelector('[role="dialog"][data-state="open"]') || e.ctrlKey || e.metaKey || e.altKey) {
        lastA.current = null;
        return;
      }
      const key = e.key.toLowerCase();
      if (key !== "a") lastA.current = null;
      if (key === "a" && cur && !e.repeat) {
        const previous = lastA.current;
        const time = Date.now();
        if (previous?.symbol === cur.symbol && time - previous.time <= 450) {
          e.preventDefault();
          lastA.current = null;
          toggleMark(cur.symbol);
        } else {
          lastA.current = { symbol:cur.symbol,time };
        }
      } else if (key === "d" && cur && !e.repeat) {
        e.preventDefault();
        go(1);
      } else if (key === "arrowdown" || key === "arrowup") {
        e.preventDefault();
        go(key === "arrowdown" ? 1 : -1,e.shiftKey);
      } else if (key === "escape" && maximized) setMaximized(false);
      else if (key === "enter" && cur && !target?.closest?.("button,a")) openChart(cur.symbol);
      else if (key === "t" && cur) window.open(`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(cur.symbol)}`,"_blank","noopener");
    };
    window.addEventListener("keydown",onKey);
    return () => window.removeEventListener("keydown",onKey);
  }, [go,cur,picker,maximized,toggleMark]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.querySelector(`[data-sym="${cur?.symbol}"]`)?.scrollIntoView({ block: "nearest" }); }, [cur?.symbol]);

  const chips = markedOnly ? [] : activeChips(settings, DEFAULTS[source]);
  const srcLabel = markedOnly ? "Marked stocks" : source === "saved" ? savedList?.name ?? "Saved lists" : SOURCES.find(s => s.key === source)?.label ?? "RS Alpha";
  const list = (
    <aside aria-label="Stock list" style={{ width:listWidth }} className="flex shrink-0 flex-col overflow-hidden bg-background">
      <div className="space-y-2 border-b border-border p-2.5">
        <button onClick={() => setPicker(true)} className="flex w-full items-center gap-2 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 text-start text-[13px]">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">List</span><b className="truncate">{srcLabel}</b>{!markedOnly && settings.period !== "overall" && <span className="text-[11px] text-muted-foreground">· {settings.period.toUpperCase()}</span>}<ChevronDown size={13} className="text-muted-foreground" /><Settings2 size={13} className="ms-auto text-muted-foreground" />
        </button>
        {chips.length > 0 && <div className="flex flex-wrap gap-1">{chips.map((c) => <button key={c.key} onClick={() => set(c.key, cleared(c.key))} className="rounded-full bg-muted px-2 py-0.5 text-[11px] hover:bg-muted/70" title="Remove">{c.label} ×</button>)}</div>}
        <label className="flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-[12px]"><Search size={12} className="text-muted-foreground" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${rows.length} stocks…`} className="w-full bg-transparent outline-none" /></label>
        <div className="flex items-center justify-end gap-1.5 text-[11px] text-muted-foreground">
          <div id="chart-list-display-options" hidden={!listOptionsVisible} className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {!markedOnly && source !== "saved" && <label className="flex items-center gap-1">
                Sort
                <select value={settings.sort} onChange={event => set("sort",event.target.value as ListSettings["sort"])}
                  className="rounded border border-border bg-background px-1 py-0.5 text-[11px] text-foreground">
                  <option value="list">List order</option><option value="rating">RS rating</option><option value="change">Today's change</option><option value="symbol">A–Z</option>
                </select>
              </label>}
              <label className="flex min-w-0 items-center gap-1">Sections
                <SectionPicker value={sectionMode} original={!markedOnly && source === "saved"}
                  onChange={mode => markedOnly ? setMarkedSections(mode) : set("sections",mode)} />
              </label>
            </div>
          </div>
          <button type="button" aria-controls="chart-list-display-options" aria-expanded={listOptionsVisible}
            aria-label={listOptionsVisible ? "Hide sort and sections" : "Show sort and sections"}
            className="shrink-0 rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground"
            onClick={() => {
              setListOptionsVisible(!listOptionsVisible);
              store.set("cv-list-options-visible",!listOptionsVisible);
            }}>{listOptionsVisible ? "Hide" : "Show"}</button>
        </div>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
        {!markedOnly && baseList.note && <p className="px-3 py-2 text-[11px] text-muted-foreground">{baseList.note}</p>}
        {rows.length === 0 && (markedOnly || !baseList.note) && <p className="px-3 py-4 text-[12px] text-muted-foreground">
          {markedOnly ? marks.length ? "No marked stocks match the search." : "Use the star beside a ticker to save it here."
            : "No stock passes these settings. Remove a chip above or open the list settings."}
        </p>}
        {rows.map((r, i) => (
          <div key={r.symbol}>
            {r.group && (i === 0 || rows[i - 1].group !== r.group) &&
              <SectionTitle name={r.group} mode={sectionMode} raw={r.industry} />}
            <div className="flex items-center pe-1">
              <button data-sym={r.symbol} onClick={() => setSym(r.symbol)}
                title={r.company ?? undefined}
                className={`grid min-w-0 flex-1 items-center ${denseList ? "grid-cols-[24px_minmax(0,1fr)_22px_41px] gap-0.5 !ps-1" : "grid-cols-[24px_50px_minmax(0,1fr)_29px_49px] gap-1.5"} border-s-2 ps-2 pe-1 py-1 text-start ${r.symbol === cur?.symbol ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted/40"}`}>
                <EarningsCompanyLogo symbol={r.symbol} />
                <span className={`font-mono text-[12.5px] font-semibold ${seen.has(r.symbol) && r.symbol !== cur?.symbol ? "text-muted-foreground" : ""}`}>{r.symbol}</span>
                {!denseList && <span className="truncate text-[11px] text-muted-foreground">{r.company}</span>}
                <span className="rounded bg-muted text-center font-mono text-[11px]">{r.rating ?? "—"}</span>
                <span className="text-end font-mono text-[11.5px]" style={{ color: tone(r.change1d) }}>{pct(r.change1d)}</span>
              </button>
              <MarkStock symbol={r.symbol} marked={marked.has(r.symbol)} onClick={() => toggleMark(r.symbol)} />
            </div>
          </div>
        ))}
      </div>
      <p className="flex justify-between border-t border-border px-3 py-1.5 text-[10.5px] text-muted-foreground"><span>{rows.length ? `${idx + 1} of ${rows.length}` : "—"} · {seen.size} viewed today</span><span title="Up/down to move · Shift + arrow to jump sections · A twice to mark">D next · AA mark</span></p>
    </aside>
  );

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-background">
      {!maximized && <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <h1 className="font-['Syne',sans-serif] text-lg font-bold tracking-tight">RS Alpha</h1>
        <div className="inline-flex rounded-md border border-border p-0.5 text-[12px]">
          <button onClick={onExit} className="flex items-center gap-1 rounded px-2.5 py-1 text-muted-foreground hover:text-foreground"><Table2 size={13} />Table</button>
          <span className="flex items-center gap-1 rounded bg-primary/15 px-2.5 py-1 font-semibold text-primary"><BarChart3 size={13} />Chart view</span>
        </div>
        <div className="inline-flex rounded-md border border-border p-0.5 text-[12px]">
          <button onClick={() => setSide("left")} aria-pressed={side === "left"} className={`flex items-center gap-1 rounded px-2 py-1 ${side === "left" ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}><PanelLeft size={13} />List left</button>
          <button onClick={() => setSide("right")} aria-pressed={side === "right"} className={`flex items-center gap-1 rounded px-2 py-1 ${side === "right" ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}>List right<PanelRight size={13} /></button>
        </div>
        <button type="button" onClick={() => setPicker(true)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"><Search size={12} className="me-1 inline" />Find lists</button>
        <button type="button" onClick={openMarks} aria-pressed={markedOnly}
          className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent aria-pressed:border-amber-500/40 aria-pressed:text-amber-300"><Star size={12} />Marked stocks <span className="tabular-nums text-muted-foreground">{marks.length}</span></button>
        <button type="button" disabled={startBulk.isPending || bulk?.status === "running"} onClick={() => startBulk.mutate()}
          title="Scan Massive headlines across the market. The first six-month index takes about 30 minutes."
          className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 px-2 py-1 text-xs text-primary hover:bg-primary/10 disabled:opacity-70">
          {bulk?.status === "running" || startBulk.isPending ? <Loader2 size={13} className="animate-spin" /> : <Database size={13} />}
          {startBulk.isPending ? "Starting…"
            : bulk?.status === "running" ? `Market scan · ${bulk.percent ?? 0}%`
            : bulk?.status === "paused" ? "Resume catalyst backfill"
            : bulk?.status === "complete" ? "Refresh 6-month catalysts" : "Backfill 6 months"}
        </button>
        <div className="ms-auto flex items-center gap-1">
          <button type="button" aria-pressed={listWidth > 0} onClick={() => { if (listSize === 0) setListSize(null); setListVisible(!listWidth); }}
            className="rounded-md border border-border px-2 py-1 text-xs hover:bg-accent aria-pressed:bg-primary/15">Stock list</button>
          <button type="button" aria-pressed={detailsWidth > 0} onClick={() => { if (detailsSize === 0) setDetailsSize(null); setDetailsVisible(!detailsWidth); }}
            className="rounded-md border border-border px-2 py-1 text-xs hover:bg-accent aria-pressed:bg-primary/15">Stock details</button>
          <button type="button" aria-pressed={focus} title="Give the chart more room with narrower side panels" onClick={() => setFocus(!focus)}
            className="rounded-md border border-primary/35 px-2 py-1 text-xs text-primary hover:bg-accent aria-pressed:bg-primary/15">{focus ? "Exit chart focus" : "Focus chart"}</button>
        </div>
        <button onClick={onExit} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Back to the table"><X size={16} /></button>
      </header>}
      {!maximized && (bulk?.status === "running" || bulk?.status === "paused" || bulk?.status === "complete" || startBulk.error) &&
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-card px-3 py-1.5 text-[11px] text-muted-foreground">
          {bulk?.status === "running" && <progress aria-label="Market catalyst scan progress" value={bulk.percent ?? 0} max={100} className="h-1.5 w-24 accent-primary" />}
          <span>{startBulk.error?.message ?? bulk?.message ?? (bulk?.status === "complete" ? "Market catalyst scan complete" : "Scanning market-wide news in the background")}</span>
          {!!bulk?.pages && <span>{bulk.matches?.toLocaleString() ?? 0} candidate headlines · {bulk.articles?.toLocaleString() ?? 0} articles checked</span>}
        </div>}
      <div className={`flex min-h-0 flex-1 ${side === "right" ? "flex-row-reverse" : ""}`}>
        {listWidth > 0 && list}
        {showListHandle && <ChartPaneResize label="Resize stock list" axis="x" direction={side === "left" ? 1 : -1}
          size={listWidth} min={146} max={Math.min(540,sidebarRoom - detailsWidth)} onResize={setListSize} onCommit={saveListSize} />}
        {cur ? <StockPane key={cur.symbol} row={cur} detailsWidth={detailsWidth}
          detailsHandle={showDetailsHandle && <ChartPaneResize label="Resize stock details and earnings" axis="x" direction={-1}
            size={detailsWidth} min={220} max={Math.min(880,sidebarRoom - listWidth)} onResize={setDetailsSize} onCommit={saveDetailsSize} />}
          bulkIndexed={!!bulk?.hasIndex} compactPanels={focus} maximized={maximized}
          onMaximize={() => setMaximized(!maximized)} marked={marked.has(cur.symbol)} onMark={() => toggleMark(cur.symbol)} prev={rows[idx - 1]?.symbol ?? null} next={rows[idx + 1]?.symbol ?? null} onGo={go} />
          : <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{markedOnly ? "Open another list and mark a stock to view it here." : "Pick a list on the " + side + "."}</div>}
      </div>
      {picker && <ListPicker source={source} settings={settings} setups={setups}
        count={st => applySettings(baseList.symbols,views,st,st.period === settings.period ? rating : ratingsFor(allViews,st.period)).length}
        highLowStocks={highLowStocks} highLowRange={highLowRange}
        lists={listState.lists} smart={smart} onBuilder={builder => { setPicker(false); onOpenBuilder(builder); }}
        onSaved={id => { selectChartList(id); setSource("saved"); setSettings(store.get("cv-set-saved",DEFAULTS.saved)); setMarkedOnly(false); setQ(""); setPicker(false); }}
        onClose={() => setPicker(false)}
        onApply={(s, st) => { setSource(s); setMarkedOnly(false); store.set(`cv-set-${s}`, st); setSettings(st); setQ(""); setPicker(false); }}
        onSaveSetup={(name, s, st) => { const n = [...setups.filter((x) => x.name !== name), { name, source: s, settings: st }]; setSetups(n); store.set("cv-setups", n); }}
        onDeleteSetup={(name) => { const n = setups.filter((x) => x.name !== name); setSetups(n); store.set("cv-setups", n); }} />}
    </div>
  );
}

/** The list picker: lists on the left, the chosen list's settings on the right. */
const smartListNames = {
  "funds-top-buys":"Most shares bought", "funds-new-positions":"Biggest new fund positions", "funds-most-new-holders":"Most new fund holders",
  "insider-clusters":"Insider buying clusters", squeeze:"Short squeeze", "flow-bullish":"Bullish options flow", "flow-bearish":"Bearish options flow",
  "options-unusual":"Unusual options", "darkpool-daily":"Dark pool activity", ipos:"Recent IPOs", movers:"Smart Money movers",
} as const;
const otherTools = [
  ["Earnings Calendar","/earnings"],["Earnings Gappers, Power Earnings Growth, and AI lists","/ai"],
  ["Stage Analysis lists","/stages"],["Dashboard Top Leaders, base scans and theme groups","/"],["Top Movers & Catalysts","/?brief=1"],
] as const;

function ListPicker({ source, settings, setups, count, lists, smart, highLowStocks, highLowRange, onSaved, onBuilder, onClose, onApply, onSaveSetup, onDeleteSetup }: {
  source: SourceKey; settings: ListSettings; setups: Setup[]; count: (st: ListSettings) => number;
  lists: ChartList[]; smart: SmartLists | null; onSaved: (id: string) => void; onBuilder: (builder: ChartListBuilder) => void;
  highLowStocks: HlStock[]; highLowRange: HlWindow;
  onClose: () => void; onApply: (s: SourceKey, st: ListSettings) => void; onSaveSetup: (name: string, s: SourceKey, st: ListSettings) => void; onDeleteSetup: (name: string) => void;
}) {
  const [src, setSrc] = useState<SourceKey>(source === "saved" ? "rs" : source);
  const [st, setSt] = useState<ListSettings>(source === "saved" ? store.get("cv-set-rs",DEFAULTS.rs) : settings);
  const [find,setFind] = useState("");
  const matches = (label: string) => label.toLowerCase().includes(find.trim().toLowerCase());
  const { themes } = useCuratedThemes();
  const openList = useOpenChartList();
  const liveWatchlist = readLiveWatchlist();
  const lastEma = lastCleanEmaList();
  const cutoff = hlWindowDays(highLowRange);
  const highsLows = (["hi","lo"] as const).map(metric => ({
    name:`52-week ${metric === "hi" ? "highs" : "lows"} · ${highLowRange}`,
    symbols:highLowStocks.filter(stock => stock[metric] != null && stock[metric]! <= cutoff)
      .sort((a,b) => a[metric]! - b[metric]! || (b.rating ?? -1) - (a.rating ?? -1)).map(stock => stock.symbol),
  }));
  const marketLists = (Object.entries(smartListNames) as [keyof typeof smartListNames,string][]).flatMap(([key,label]) => {
    const symbols = smart?.[key]?.data.rows.flatMap(row => row.symbol ? [row.symbol] : []) ?? [];
    return symbols.length && matches(label) ? [{label,symbols}] : [];
  });
  const pick = (s: SourceKey) => { setSrc(s); setSt(s === source ? settings : store.get(`cv-set-${s}`, DEFAULTS[s])); };
  const up = <K extends keyof ListSettings>(k: K, v: ListSettings[K]) => setSt((p) => ({ ...p, [k]: v }));
  const [name, setName] = useState("");
  const n = src === source ? count(st) : null;
  const seg = <T extends string>(k: keyof ListSettings, opts: [T, string][]) => (
    <div className="inline-flex overflow-hidden rounded-md border border-border">{opts.map(([v, l]) => <button key={v} onClick={() => up(k, v as never)} className={`px-2 py-0.5 text-[11.5px] ${st[k] === v ? "bg-primary/15 font-semibold text-primary" : "text-muted-foreground hover:text-foreground"}`}>{l}</button>)}</div>
  );
  const num = (k: keyof ListSettings, label: string, unit: string, step: number, max: number) => (
    <label className="block"><span className="mb-1 flex justify-between text-[11px] text-muted-foreground"><span>{label}</span><b className="font-mono text-foreground">{Number(st[k]) ? `${st[k]}${unit}` : "off"}</b></span>
      <input type="range" min={0} max={max} step={step} value={Number(st[k])} onChange={(e) => up(k, Number(e.target.value) as never)} className="w-full accent-[hsl(var(--primary))]" /></label>
  );
  const groups = [...new Set(SOURCES.map((s) => s.group))];
  return (
    <div className="fixed inset-0 z-50 bg-black/40" onClick={onClose} role="dialog" aria-label="Choose a list">
      <div className="absolute left-3 top-14 grid w-[min(720px,calc(100vw-24px))] grid-cols-[220px_1fr] overflow-hidden rounded-xl border border-border bg-card shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="max-h-[78vh] overflow-y-auto border-e border-border p-2">
          <input autoFocus aria-label="Find a list or scanner" placeholder="Find a list or scanner…" value={find} onChange={event => setFind(event.target.value)}
            className="sticky top-0 z-[2] mb-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs" />
          <p className="px-2 pb-1 pt-2 text-[10px] uppercase tracking-wider text-muted-foreground">Build a list</p>
          {CHART_LIST_BUILDERS.filter(item => matches(item.label)).map(item => <button key={item.id} onClick={() => onBuilder(item.id)}
            title={item.description} className="block w-full rounded-md px-2 py-1.5 text-start text-[12.5px] hover:bg-muted">{item.label}</button>)}
          {lists.some(list => matches(list.name)) && <p className="px-2 pb-1 pt-2 text-[10px] uppercase tracking-wider text-muted-foreground">Saved stock lists</p>}
          {lists.filter(list => matches(list.name)).map(list => <div className="flex items-center" key={list.id}>
            <button onClick={() => onSaved(list.id)} className="min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-start text-[12.5px] hover:bg-muted">{list.name}</button>
            <button onClick={() => removeChartList(list.id)} aria-label={`Remove saved list ${list.name}`} className="p-1 text-muted-foreground hover:text-foreground"><X size={12} /></button>
          </div>)}
          {lastEma && matches(lastEma.name) && <button onClick={() => openList(lastEma.name,[{name:"",symbols:lastEma.symbols}])}
            className="block w-full rounded-md px-2 py-1.5 text-start text-[12.5px] hover:bg-muted">{lastEma.name}</button>}
          {groups.map((g) => <div key={g}><p className="px-2 pb-1 pt-2 text-[10px] uppercase tracking-wider text-muted-foreground">{g}</p>
            {SOURCES.filter((s) => s.group === g && matches(s.label)).map((s) => <button key={s.key} onClick={() => pick(s.key)} title={s.help} className={`block w-full rounded-md px-2 py-1.5 text-start text-[12.5px] ${src === s.key ? "bg-primary/15 text-primary" : "hover:bg-muted"}`}>{s.label}</button>)}</div>)}
          {matches("Live Execution Watchlist") && <button disabled={!liveWatchlist.length} onClick={() => openList("Live Execution Watchlist",[{name:"",symbols:liveWatchlist}])}
            className="block w-full rounded-md px-2 py-1.5 text-start text-[12.5px] hover:bg-muted disabled:opacity-40">Live Execution Watchlist</button>}
          {highsLows.filter(item => matches(item.name)).map(item => <button key={item.name} disabled={!item.symbols.length}
            onClick={() => openList(item.name,[{name:"",symbols:item.symbols}])}
            className="block w-full rounded-md px-2 py-1.5 text-start text-[12.5px] hover:bg-muted disabled:opacity-40">{item.name}</button>)}
          {themes.some(theme => matches(theme.name) && theme.symbols.length) && <p className="px-2 pb-1 pt-2 text-[10px] uppercase tracking-wider text-muted-foreground">Theme watchlists</p>}
          {themes.filter(theme => matches(theme.name) && theme.symbols.length).map(theme => <button key={theme.id}
            className="block w-full truncate rounded-md px-2 py-1.5 text-start text-[12.5px] hover:bg-muted"
            onClick={() => openList(theme.name,[{name:"",symbols:theme.symbols}])}>{theme.name}</button>)}
          {marketLists.length > 0 && <p className="px-2 pb-1 pt-2 text-[10px] uppercase tracking-wider text-muted-foreground">Smart Money results</p>}
          {marketLists.map(list => <button key={list.label} className="block w-full rounded-md px-2 py-1.5 text-start text-[12.5px] hover:bg-muted"
            onClick={() => openList(list.label,[{name:"",symbols:list.symbols}])}>{list.label}</button>)}
          {setups.some(item => matches(item.name)) && <><p className="px-2 pb-1 pt-3 text-[10px] uppercase tracking-wider text-muted-foreground">Saved setups</p>
            {setups.filter(item => matches(item.name)).map((s) => <div key={s.name} className="group flex items-center"><button onClick={() => onApply(s.source, s.settings)} className="flex-1 rounded-md px-2 py-1.5 text-start text-[12.5px] hover:bg-muted"><Star size={11} className="me-1 inline text-amber-400" />{s.name}</button><button onClick={() => onDeleteSetup(s.name)} className="px-1 text-muted-foreground opacity-0 group-hover:opacity-100" aria-label={`Delete ${s.name}`}><X size={12} /></button></div>)}</>}
          {otherTools.some(([label]) => matches(label)) && <p className="px-2 pb-1 pt-2 text-[10px] uppercase tracking-wider text-muted-foreground">Other list tools</p>}
          {otherTools.filter(([label]) => matches(label)).map(([label,path]) => <Link key={label} to={path}
            className="block rounded-md px-2 py-1.5 text-xs hover:bg-muted">{label}<ExternalLink size={10} className="ms-1 inline" /></Link>)}
        </div>
        <div className="max-h-[78vh] space-y-3 overflow-y-auto p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-muted-foreground">{SOURCES.find((s) => s.key === src)!.help}</p>
            <button type="button" onClick={() => onBuilder("custom")} className="inline-flex items-center gap-1 rounded border border-primary/40 px-2 py-1 text-xs text-primary hover:bg-primary/10">
              <Settings2 size={12} /> Full custom list settings
            </button>
          </div>
          <div><p className="mb-1 text-[11px] text-muted-foreground">RS period (for the rating)</p>{seg("period", [["overall", "Overall"], ["1d", "1D"], ["1w", "1W"], ["1m", "1M"], ["3m", "3M"], ["6m", "6M"]])}</div>
          <div>
            <label className="mb-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
              Minimum RS rating
              <input type="number" min={0} max={99} step={1} value={st.minRs || ""} placeholder="Off"
                onChange={event => up("minRs",Math.min(99,Math.max(0,Math.trunc(Number(event.target.value) || 0))))}
                className="w-14 rounded border border-border bg-background px-1.5 py-0.5 text-end font-mono text-foreground" />
            </label>
            <input type="range" aria-label="Minimum RS rating slider" min={0} max={99} step={1} value={st.minRs}
              onChange={event => up("minRs",Number(event.target.value))} className="w-full accent-[hsl(var(--primary))]" />
          </div>
          <label className="flex items-center gap-2 text-[11px] text-muted-foreground">Sections
            <SectionPicker value={st.sections} onChange={mode => up("sections",mode)} />
          </label>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <div><p className="mb-1 text-[11px] text-muted-foreground">RS line new high before price</p>{seg("rsNh", [["off", "Off"], ["20d", "20D"], ["6m", "6M"], ["any", "Any"]])}</div>
            <div><p className="mb-1 text-[11px] text-muted-foreground">New 52-week high within</p>{seg("nh52", [["off", "Off"], ["1w", "1W"], ["1m", "1M"], ["3m", "3M"]])}</div>
          </div>
          {num("maxFromHigh", "Max below the 52-week high", "%", 5, 50)}
          <div className="flex flex-wrap gap-4 text-[12.5px]">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={st.stage2} onChange={(e) => up("stage2", e.target.checked)} />Stage 2 only</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={st.fundsAdding} onChange={(e) => up("fundsAdding", e.target.checked)} />Funds adding (13F)</label>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <span className="text-[12px] text-muted-foreground">{n != null ? `${n} stocks match` : ""}</span>
            <button onClick={() => setSt(DEFAULTS[src])} className="text-[12px] text-muted-foreground hover:text-foreground">Reset</button>
            <span className="flex-1" />
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Setup name" className="h-7 w-32 rounded-md border border-border bg-background px-2 text-[12px]" />
            <button disabled={!name.trim()} onClick={() => { onSaveSetup(name.trim(), src, st); setName(""); }} className="h-7 rounded-md border border-border px-2.5 text-[12px] disabled:opacity-40"><Star size={11} className="me-1 inline" />Save as setup</button>
            <button onClick={() => onApply(src, st)} className="h-7 rounded-md bg-primary px-3 text-[12px] font-semibold text-primary-foreground">Show list</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The middle and right side: header, key numbers, the chart, and the story tabs. */
function MarkStock({ symbol, marked, onClick, shortcut = false }: { symbol: string; marked: boolean; onClick: () => void; shortcut?: boolean }) {
  const label = marked ? "Remove " + symbol + " from marked stocks" : "Mark " + symbol;
  return <button type="button" aria-label={label} title={shortcut ? label + " · Press A twice" : label} aria-pressed={marked} onClick={onClick}
    className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-amber-300 aria-pressed:text-amber-300">
    <Star size={13} fill={marked ? "currentColor" : "none"} />
  </button>;
}

function StockPane({ row, prev, next, onGo, detailsWidth, detailsHandle, bulkIndexed, compactPanels, maximized, onMaximize, marked, onMark }: {
  row: ViewRow; prev: string | null; next: string | null; onGo: (d: number) => void; detailsWidth: number; detailsHandle: ReactNode; bulkIndexed: boolean;
  compactPanels: boolean; maximized: boolean; onMaximize: () => void; marked: boolean; onMark: () => void;
}) {
  const symbol = row.symbol;
  const [bars, setBars] = useState<Bars | null>(null);
  const [spy, setSpy] = useState<Bars | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "none">("loading");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [earn, setEarn] = useState<EarnRow[]>([]);
  const [news, setNews] = useState<NewsItem[] | null>(null);
  const [history,setHistory] = useState<CatalystHistory | null>(() => readCatalystHistory(symbol));
  const [historyRange,setHistoryRange] = useState(365);
  const [scanning,setScanning] = useState(false);
  const [scanError,setScanError] = useState(false);
  const [tab, setTab] = useState<"story" | "earnings" | "news">(() => store.raw("cv-tab", "story"));
  const bulkNews = useQuery({ queryKey:["chart-bulk-news-symbol",symbol], queryFn:() => bulkCatalystNews(symbol),
    enabled:bulkIndexed, staleTime:60_000 });
  const filings = useChartFilings(symbol,state === "ready",tab === "story");
  const companyCatalysts = useMemo(() => {
    // the scan's saved sources are read together with today's news, filings and earnings rows (one note per report)
    const raw = !!history?.filings || !!history?.news;
    const current = chartCatalysts([...(news ?? []),...(bulkNews.data ?? []),...(raw ? history?.news ?? [] : [])],
      [...filings,...(raw ? history?.filings ?? [] : [])],earn,{symbol,company:row.company ?? quote?.name ?? null}).filter(isChartCatalyst);
    if (raw) return current;
    const seen = new Set(current.map(event => `${event.date}:${event.title.toLowerCase()}`));
    return [...current,...(history?.events ?? []).filter(event => !seen.has(`${event.date}:${event.title.toLowerCase()}`))];
  },[news,bulkNews.data,filings,earn,history,symbol,row.company,quote?.name]);
  // ---- big moves without company news: did the industry or the whole market move too, and what was the story? ----
  const quietDays = useMemo(() => {
    if (!bars || bars.c.length < 3) return [] as string[];
    const from = new Date(Date.now() - 183 * 864e5).toISOString().slice(0,10);
    const has = (d: string) => companyCatalysts.some(c => { const g = (Date.parse(d) - Date.parse(c.date)) / 864e5; return g >= 0 && g <= 3; });
    const days: { d: string; m: number }[] = [];
    for (let i = 1; i < bars.c.length; i++) {
      if (bars.d[i] < from || !(bars.c[i - 1] > 0)) continue;
      const m = (bars.c[i] / bars.c[i - 1] - 1) * 100, gap = (bars.o[i] / bars.c[i - 1] - 1) * 100;
      if ((Math.abs(m) >= 4 || Math.abs(gap) >= 3) && !has(bars.d[i])) days.push({ d: bars.d[i], m: Math.max(Math.abs(m), Math.abs(gap)) });
    }
    return days.sort((a, b) => b.m - a.m).slice(0, 15).map(x => x.d).sort();
  }, [bars, companyCatalysts]);
  const [sectorDays, setSectorDays] = useState<{ symbol: string; days: SectorDay[] } | null>(null);
  const quietKey = quietDays.join(",");
  useEffect(() => {
    if (!quietDays.length || scanning) return;
    let live = true;
    const h = window.setTimeout(() => {
      void supabase.functions.invoke("portfolio-live", { body: { action: "chart-sector-days", symbol, dates: quietDays } })
        .then(({ data }) => { if (live && Array.isArray(data?.days)) setSectorDays({ symbol, days: data.days }); }).catch(() => {});
    }, 3500);
    return () => { live = false; window.clearTimeout(h); };
  }, [symbol, quietKey, scanning]); // eslint-disable-line react-hooks/exhaustive-deps
  const catalysts = useMemo(() => {
    if (sectorDays?.symbol !== symbol) return companyCatalysts;
    return [...companyCatalysts, ...sectorDays.days.flatMap((x) => sectorEvent(symbol, x))];
  }, [companyCatalysts, sectorDays, symbol]);
  // the past catalysts are looked up by themselves once the list rests on a stock (saved for the day)
  useEffect(() => {
    if (history && history.to >= nyNow().date) return;
    const h = window.setTimeout(() => { void findCatalysts(); }, 3000);
    return () => window.clearTimeout(h);
  }, [symbol]); // eslint-disable-line react-hooks/exhaustive-deps
  async function findCatalysts() {
    setScanning(true); setScanError(false);
    try { setHistory(await scanCatalystHistory(symbol,row.company ?? quote?.name ?? null,historyRange)); }
    catch { setScanError(true); }
    finally { setScanning(false); }
  }
  useEffect(() => store.set("cv-tab", tab), [tab]);
  const [dark, setDark] = useState<ProLevel[]>([]);
  const onDark = useCallback((l: { price: number; label: string }[]) => setDark(l.map((x) => ({ ...x, color: "hsl(265 70% 65%)" }))), []);

  useEffect(() => {
    let live = true;
    void getStockBars("SPY").then((b) => { if (live) setSpy(b); });
    void getStockBars(symbol).then(async (b) => {
      if (!live) return;
      if (b?.c.length) { setBars(b); setState("ready"); }
      // a short pause before downloading or asking for live data, so holding ↓ doesn't fire requests for every stock passed
      await new Promise((r) => setTimeout(r, 450));
      if (!live) return;
      const full = await getStockBars(symbol, true);
      if (live) { setBars(full); setState(full ? "ready" : "none"); }
    });
    const t = window.setTimeout(() => {
      void supabase.functions.invoke("portfolio-live", { body: { symbols: [symbol] } }).then(({ data }) => {
        if (!live) return;
        const n = data?.news?.[symbol];
        setQuote(data?.quotes?.[symbol] ?? null);
        setEarn(Array.isArray(data?.earnings?.[symbol]?.rows) ? data.earnings[symbol].rows : []);
        setNews(Array.isArray(n) ? n : Array.isArray(n?.items) ? n.items : []);
      }).catch(() => { if (live) setNews([]); });
    }, 600);
    // keep today's candle moving: the price every 20 seconds while the market is open (quotes only)
    const poll = window.setInterval(() => {
      if (document.hidden) return;
      const ny = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" })), mins = ny.getHours() * 60 + ny.getMinutes();
      if (ny.getDay() === 0 || ny.getDay() === 6 || mins < 570 || mins > 965) return;
      void supabase.functions.invoke("portfolio-live", { body: { symbols: [symbol], parts: ["quotes"], force: true } }).then(({ data }) => {
        const q = data?.quotes?.[symbol]; if (live && q?.price != null) setQuote((o) => ({ ...(o ?? {}), ...q }));
      }).catch(() => {});
    }, 20_000);
    return () => { live = false; window.clearTimeout(t); window.clearInterval(poll); };
  }, [symbol]);

  // the saved daily bars end at the last close: add or update today's candle from the live quote
  const liveBars = useMemo(() => withLiveCandle(bars, quote), [bars, quote]);
  const last = bars?.c.at(-1) ?? null;
  const price = quote?.price ?? last, base = quote?.price != null ? quote.prevClose : bars && bars.c.length > 1 ? bars.c[bars.c.length - 2] : null;
  const chg = price != null && base ? (price / base - 1) * 100 : null;
  const plan = nextEarnings(earn);
  const today = nyNow().date;
  const nextDate = plan?.date ?? (row.nextReport && row.nextReport >= today && !earn.some(report => report.date === row.nextReport && hasReportedEarnings(report)) ? row.nextReport : null);
  const upcoming = nextDate && /^\d{4}-\d{2}-\d{2}$/.test(nextDate) && Number.isFinite(Date.parse(nextDate)) && Date.parse(nextDate) - Date.parse(today) < 365 * 864e5
    ? {date:nextDate,timing:plan ? bellText(plan.bell) : "Time unavailable"} : undefined;
  const summaries = useMemo(() => earningsSummaries(earn, bars), [earn, bars]);
  const markers: ProMarker[] = useMemo(() => {
    const fromRows = earn.filter((e) => e.date <= today && hasReportedEarnings(e)).map((e) => ({ date: e.date, label: "E", title: `Earnings ${e.date}`, summary: summaries.get(e.date) }));
    // older reports the earnings feed no longer lists: their results release (filing or press release) marks the day
    const near = (d: string) => fromRows.some((m) => Math.abs(Date.parse(m.date) - Date.parse(d)) <= 3 * 864e5);
    const fromReleases = new Map<string, ProMarker>();
    for (const c of catalysts) if (c.kind === "Earnings" && c.date <= today && !near(c.date) && !fromReleases.has(c.date))
      fromReleases.set(c.date, { date: c.date, label: "E", title: `Earnings ${c.date}`, summary: { title: "Results released", when: `${c.date}${c.timing ? ` · ${c.timing.toLowerCase()}` : ""}`, lines: [{ label: c.source, value: c.title.slice(0, 180) }] } });
    return [...fromRows, ...fromReleases.values()];
  }, [earn, today, summaries, catalysts]);
  // ---- upcoming events: the company's own words in loaded news and filings, a web search, and the IPO lock-up ----
  const [webUpcoming, setWebUpcoming] = useState<FutureEvent[] | null>(null);
  useEffect(() => {
    setWebUpcoming(null);
    let live = true;
    const h = window.setTimeout(() => {
      void supabase.functions.invoke("portfolio-live", { body: { action: "chart-upcoming", symbol, company: row.company ?? null } })
        .then(({ data }) => { if (live) setWebUpcoming(Array.isArray(data?.events) ? data.events : []); }).catch(() => { if (live) setWebUpcoming([]); });
    }, 2500); // only once the list rests on the stock
    return () => { live = false; window.clearTimeout(h); };
  }, [symbol]); // eslint-disable-line react-hooks/exhaustive-deps
  const future = useMemo(() => {
    const about = mentions({ symbol, company: row.company ?? quote?.name ?? null });
    const dayOf = (t: number | null) => (t ? nyNow(new Date(t * 1000)).date : today);
    const sources = [...(news ?? []), ...(bulkNews.data ?? []), ...(history?.news ?? [])].filter((n) => about(n.headline))
      .map((n) => ({ title: n.headline, text: n.summary ?? "", source: n.source || "News", url: n.url, published: dayOf(n.time) }));
    for (const f of [...filings, ...(history?.filings ?? [])]) if (f.text) sources.push({ title: "", text: f.text, source: `SEC ${f.form ?? "8-K"} filing`, url: f.url ?? "", published: f.date });
    const all = [...futureEvents(sources, today), ...(webUpcoming ?? [])];
    // a stock that listed in the last ~6 months: the usual 180-day lock-up
    if (bars && bars.d.length > 5 && bars.d.length < 130) { const l = lockupEvent(bars.d[0], today); if (l) all.push(l); }
    const out: FutureEvent[] = [];
    for (const e of all.sort((a, b) => Number(!!b.exact) - Number(!!a.exact) || Number(!!b.url) - Number(!!a.url))) {
      if (e.kind === "Earnings" && upcoming && Math.abs(Date.parse(e.date) - Date.parse(upcoming.date)) <= 5 * 864e5) continue; // already on the chart
      if (out.some((x) => x.kind === e.kind && Math.abs(Date.parse(x.date) - Date.parse(e.date)) <= 3 * 864e5)) continue;
      out.push(e);
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }, [news, bulkNews.data, history, filings, webUpcoming, bars, today, upcoming?.date, symbol, row.company, quote?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const link = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[12px] hover:text-primary";

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col px-3 pt-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="min-w-0">
            {!maximized && <p className="truncate text-[11px] font-semibold uppercase tracking-widest text-primary">{row.industry ?? "—"}</p>}
            <p className="flex items-baseline gap-2"><span className="font-mono text-2xl font-bold">{symbol}</span><span className="truncate text-sm text-muted-foreground">{row.company}</span></p>
          </div>
          <MarkStock symbol={symbol} marked={marked} onClick={onMark} shortcut />
          <p className="font-mono"><span className="text-lg">{price != null ? price.toFixed(2) : "—"}</span> <span style={{ color: tone(chg) }}>{pct(chg, 2)}</span></p>
          <div className="ms-auto flex flex-wrap gap-1.5 pb-1">
            {!maximized && <><select aria-label="Catalyst scan history" value={historyRange} onChange={event => setHistoryRange(Number(event.target.value))}
              className="rounded-md border border-border bg-background px-1.5 text-xs">
              <option value={183}>6 months</option><option value={365}>1 year</option><option value={730}>2 years</option>
            </select>
            <button type="button" className={link} disabled={scanning} onClick={() => void findCatalysts()}>{scanning ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
              {scanning ? "Scanning news…" : "Find past catalysts"}</button>
            <a href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(symbol)}`} target="_blank" rel="noreferrer" className={link}><ExternalLink size={12} />TradingView</a>
            <Link to={`/lens?symbol=${symbol}`} className={link}><GraduationCap size={12} />Fundamentals</Link>
            <Link to={`/minervini?symbol=${symbol}`} className={link}><Trophy size={12} />Minervini</Link>
            <Link to={`/portfolio?add=${symbol}`} className={`${link} border-primary/40 bg-primary/10 text-primary`}><Briefcase size={12} />Portfolio</Link></>}
            <button type="button" className={link + " border-primary/40 text-primary"} aria-pressed={maximized} onClick={onMaximize}>
              {maximized ? <Minimize2 size={13}/> : <Maximize2 size={13}/>}
              {maximized ? "Restore chart layout" : "Maximize chart"}
            </button>
          </div>
        </div>
        {!maximized && (scanError ? <p role="status" className="px-1 text-[11px] text-muted-foreground">Historical search failed. Try again.</p>
          : history && <p role="status" className="px-1 text-[11px] text-muted-foreground">
            {history.events.length} catalyst events · {history.from} to {history.to}
            {history.stale ? " · showing saved results" : history.checked < history.total ? " · partial news coverage" : ""}
            {history.filingsLimited && " · limited filing coverage"}
          </p>)}
        <div className="mt-2 flex min-h-0 flex-1 flex-col rounded-lg border border-border bg-card p-1.5">
          {state === "ready" && bars ? <ProChart symbol={symbol} daily={liveBars ?? bars} spy={spy} markers={markers} catalysts={catalysts} upcoming={upcoming} levels={dark} compactPanels={compactPanels} maximized={maximized} future={future} className="h-full" />
            : <p className="m-auto flex items-center gap-2 text-sm text-muted-foreground">{state === "none" ? `No daily prices for ${symbol}.` : <><Loader2 size={14} className="animate-spin" />Loading prices…</>}</p>}
        </div>
        {!maximized && <div className="flex items-center gap-3 py-1.5 text-[12px] text-muted-foreground">
          <button onClick={() => onGo(-1)} disabled={!prev} className="flex items-center gap-1 disabled:opacity-30"><ArrowUp size={13} />previous: <b className="font-mono text-foreground">{prev ?? "—"}</b></button>
          <span className="flex-1" />
          <button onClick={() => onGo(1)} aria-keyshortcuts="D" title="Next stock · D" disabled={!next} className="flex items-center gap-1 disabled:opacity-30">next: <b className="font-mono text-foreground">{next ?? "—"}</b><ArrowDown size={13} /></button>
        </div>}
      </div>
      {detailsHandle}
      {detailsWidth > 0 && <aside aria-label="Stock details" style={{ width:detailsWidth }} className="flex shrink-0 flex-col overflow-hidden">
        <div className="flex border-b border-border px-2">
          {([["story", "Who's behind it"], ["earnings", "Earnings"], ["news", "News"]] as const).map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-2.5 py-2 text-[12.5px] ${tab === k ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{l}</button>)}
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {tab === "story" && <><WhoStats symbol={symbol} price={price} auto={false} compact /><WhoIsBehind symbol={symbol} price={price} onDarkLevels={onDark} auto={false} compact /></>}
          {tab === "earnings" && (
            <div className="space-y-2 text-[12.5px]">
              {plan ? <p>Next report <b>{plan.date}</b>, {bellText(plan.bell)} — {plan.sessionsLeft <= 0 ? "already in the price" : `${plan.sessionsLeft} session${plan.sessionsLeft === 1 ? "" : "s"} away`}.</p> : <p className="text-muted-foreground">{news === null ? "Loading…" : "No upcoming report date yet."}</p>}
              <UpcomingList events={future} loading={webUpcoming === null} />
              <ChartEarnings symbol={symbol} bars={liveBars ?? bars} />
            </div>
          )}
          {tab === "news" && (news === null ? <p className="text-sm text-muted-foreground">Loading…</p> : news.length === 0 ? <p className="text-sm text-muted-foreground">No news in the last 10 days.</p>
            : <ul className="divide-y divide-border/60">{news.slice(0, 12).map((n, i) => <li key={i} className="py-1.5"><a href={n.url} target="_blank" rel="noreferrer" className="text-[12.5px] hover:text-primary">{n.headline}</a><p className="text-[10.5px] text-muted-foreground">{n.source}</p></li>)}</ul>)}
        </div>
      </aside>}
    </div>
  );
}

/** Today's candle from a live quote (Yahoo: time, open, high, low, price, volume) on top of the saved daily bars. */
export function withLiveCandle(b: Bars | null, q: { time?: number | null; open?: number | null; price?: number | null; dayHigh?: number | null; dayLow?: number | null; volume?: number | null } | null): Bars | null {
  if (!b || !b.d.length || !q?.price || !q.time) return b;
  const d = new Date(q.time * 1000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const lastD = b.d[b.d.length - 1];
  if (d < lastD) return b;
  const o = q.open ?? (d === lastD ? b.o[b.o.length - 1] : b.c[b.c.length - 1]);
  const h = Math.max(q.dayHigh ?? q.price, q.price, o), l = Math.min(q.dayLow ?? q.price, q.price, o), v = q.volume ?? 0;
  if (d === lastD) {
    const n = b.d.length - 1;
    return { d: b.d, o: b.o.map((x, i) => (i === n ? o : x)), h: b.h.map((x, i) => (i === n ? h : x)), l: b.l.map((x, i) => (i === n ? l : x)), c: b.c.map((x, i) => (i === n ? q.price! : x)), v: b.v.map((x, i) => (i === n ? Math.max(x, v) : x)) };
  }
  return { d: [...b.d, d], o: [...b.o, o], h: [...b.h, h], l: [...b.l, l], c: [...b.c, q.price], v: [...b.v, v] };
}


type SectorDay = { date: string; stock: number | null; group: string | null; peers: number | null; peerCount: number; sameWay: number;
  spy: number | null; qqq: number | null; driver: { title: string; summary: string; url: string | null } | null;
  headlines: { title: string; url: string; source: string | null; about?: "group" | "market" }[] };
const signed = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}%`;
/** A note for a day the stock moved with its industry or with the whole market (no company news that day). */
export function sectorEvent(symbol: string, x: SectorDay): ChartCatalyst[] {
  if (x.stock == null) return [];
  const dir = Math.sign(x.stock);
  const sector = x.peers != null && x.peerCount >= 3 && Math.sign(x.peers) === dir && Math.abs(x.peers) >= Math.max(1.5, Math.abs(x.stock) * 0.3);
  const market = (x.spy != null && Math.sign(x.spy) === dir && Math.abs(x.spy) >= 1.2) || (x.qqq != null && Math.sign(x.qqq) === dir && Math.abs(x.qqq) >= 1.5);
  if (!sector && !market) return [];
  const facts = [`${symbol} ${signed(x.stock)}`,
    x.peers != null ? `${x.group ?? "industry"} peers ${signed(x.peers)} median (${x.sameWay} of ${x.peerCount} moved the same way)` : null,
    x.spy != null ? `S&P 500 ${signed(x.spy)}` : null, x.qqq != null ? `Nasdaq-100 ${signed(x.qqq)}` : null].filter(Boolean).join(" · ");
  const head = x.headlines.find((h) => h.about === (sector ? "group" : "market")) ?? (market ? x.headlines.find((h) => h.about === "market") : undefined);
  const story = x.driver ?? (head ? { title: head.title, summary: "", url: head.url } : null);
  return [{
    date: x.date, kind: sector ? "Sector move" : "Market move", color: sector ? "#c084fc" : "#94a3b8",
    title: story?.title ?? (sector ? `${x.group ?? "Industry"} stocks ${dir > 0 ? "rose" : "fell"} together (median ${signed(x.peers!)})` : `The whole market ${dir > 0 ? "rose" : "fell"} (S&P 500 ${signed(x.spy ?? 0)}, Nasdaq-100 ${signed(x.qqq ?? 0)})`),
    detail: [facts, story?.summary].filter(Boolean).join(" — "),
    source: x.driver ? "Market drivers (Movers page)" : head?.source ?? "Daily prices",
    url: story?.url ?? undefined, priority: 1,
  }];
}
