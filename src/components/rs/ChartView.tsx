import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, BarChart3, Briefcase, Building2, ChevronDown, Cpu, Database, Factory, Fuel, Gem, HeartPulse, Landmark, Layers, Radio, ShoppingBag, Zap, ExternalLink, GraduationCap, Loader2, Maximize2, Minimize2, PanelLeft, PanelRight, Search, Settings2, Star, Table2, Trophy, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { RsStock } from "@/hooks/useRsAlpha";
import { useStockStages } from "@/hooks/useStockStages";
import { useSuperperformance } from "@/hooks/useSuperperformance";
import { useSponsorship } from "@/hooks/useSponsorship";
import { useInsiderBuys } from "@/hooks/useInsiderBuys";
import { fundView } from "@/lib/sponsorship";
import { getStockBars } from "@/lib/stockBars";
import { openChart } from "@/lib/chart";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ChartPaneResize, useChartPaneSize } from "@/components/chart/ChartPaneResize";
import { earningsSummaries, historicalEarningsSummary } from "@/lib/earningsSummary";
import { ProChart, type ProLevel, type ProMarker } from "@/components/chart/ProChart";
import { useChartFilings, WhoIsBehind, WhoStats } from "@/components/stock/WhoIsBehind";
import { chartCatalysts, isChartCatalyst, mentions, type ChartCatalyst } from "@/lib/chartCatalysts";
import { appearanceKind } from "../../../supabase/functions/_shared/issuerAppearances";
import { futureEvents, lockupEvent, type FutureEvent } from "../../../supabase/functions/_shared/futureEvents";
import { UpcomingList } from "./UpcomingList";
import { CHART_LIST_BUILDERS, CHART_LIST_OPEN, chartListSnapshot, lastCleanEmaList, refreshChartList, removeChartList, selectChartList, subscribeChartLists, type ChartList, type ChartListBuilder, type ChartListRecipe } from "@/lib/chartLists";
import { runCleanEmaScan, sortEmaRows } from "@/lib/cleanEmaScan";
import { useOpenChartList } from "./ChartListButton";
import { useCuratedThemes } from "@/hooks/useCuratedThemes";
import { readLiveWatchlist } from "@/hooks/useLiveSnapshot";
import { hlWindowDays, type HlStock, type HlWindow } from "./HighsLowsPanel";
import { EarningsCompanyLogo } from "@/components/earnings/EarningsCompanyLogo";
import ChartEarnings from "./ChartEarnings";
import { CHART_CATALYST_SCANNER_VERSION, appearanceCatalyst, bulkCatalystNews, bulkCatalystStatus, chartIssuerAppearances, readCatalystHistory, scanCatalystHistory, scanRecentCatalystNews, stockNewsBackfill, type BulkCatalystStatus, type CatalystHistory, type StockBackfill } from "@/lib/chartCatalystHistory";
import { isTradingDay, nextTradingDay, nyNow, prevTradingDay } from "../../../supabase/functions/_shared/usMarketDates";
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
function listSettingsKey(source: SourceKey, savedId?: string | null) {
  return source === "saved" && savedId ? "cv-set-saved:" + savedId : "cv-set-" + source;
}

function readListSettings(source: SourceKey, savedId?: string | null) {
  const savedDefaults = source === "saved" && savedId ? store.get("cv-set-saved",DEFAULTS.saved) : DEFAULTS[source];
  return store.get(listSettingsKey(source,savedId),savedDefaults);
}

const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null || v === 0 ? undefined : v > 0 ? CHART.positive : CHART.negative);
const PERIODS: Period[] = ["overall", "1d", "1w", "1m", "3m", "6m"];
const rsOf = (s: RsStock, p: Period) => (p === "1d" ? s.rs1d : p === "1w" ? s.rs1w : p === "1m" ? s.rs1m : p === "3m" ? s.rs3m : p === "6m" ? s.rs6m : s.rsOverall);
interface Setup { name: string; source: SourceKey; settings: ListSettings; savedId?: string }
interface ListChoice { id: string; label: string; open: () => void; favoriteOpen?: () => void; remove?: () => void; active?: boolean; disabled?: boolean; help?: string }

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

export default function ChartView({ stocks, overallRs, nhDays, highLowStocks, highLowRange, onExit, onOpenBuilder, onRefreshUniverse }: {
  stocks: RsStock[]; overallRs: (stock: RsStock) => number | null; nhDays: Map<string, number | null>; highLowStocks: HlStock[]; highLowRange: HlWindow;
  onExit: () => void; onOpenBuilder: (builder: ChartListBuilder) => void; onRefreshUniverse: () => Promise<void>;
}) {
  const [side, setSide] = useState<"left" | "right">(() => store.raw("cv-side", "left"));
  useEffect(() => store.set("cv-side", side), [side]);
  const [source, setSource] = useState<SourceKey>(() => store.raw("cv-source", "rs"));
  useEffect(() => store.set("cv-source", source), [source]);
  const listState = useSyncExternalStore(subscribeChartLists,chartListSnapshot);
  const savedList = listState.lists.find(list => list.id === listState.active);
  const savedId = source === "saved" ? savedList?.id : undefined;
  const [settings, setSettings] = useState<ListSettings>(() => readListSettings(source,savedId));
  useEffect(() => setSettings(readListSettings(source,savedId)), [source,savedId]);
  const set = <K extends keyof ListSettings>(k: K, v: ListSettings[K]) => setSettings(current => {
    const next = { ...current, [k]:v };
    store.set(listSettingsKey(source,savedId),next);
    return next;
  });
  const [favorites,setFavorites] = useState<string[]>(() => store.raw("cv-favorite-lists",[]));
  useEffect(() => store.set("cv-favorite-lists",favorites),[favorites]);
  const toggleFavorite = (id: string) => setFavorites(current => current.includes(id)
    ? current.filter(item => item !== id) : [...current,id]);
  const refreshTask = useRef<AbortController | null>(null);
  const [listRefresh,setListRefresh] = useState<{ text:string; pending?:boolean; error?:boolean } | null>(null);
  const cancelRefresh = useCallback(() => {
    refreshTask.current?.abort();
    refreshTask.current = null;
    setListRefresh(null);
  },[]);
  useEffect(() => () => refreshTask.current?.abort(),[]);
  const [setups, setSetups] = useState<Setup[]>(() => store.raw("cv-setups", []));
  const [picker, setPicker] = useState<"lists" | "settings" | null>(null);
  const [stockSearch, setStockSearch] = useState(false);
  const [preview, setPreview] = useState<ViewStock | null>(null);
  const findListsButton = useRef<HTMLButtonElement>(null);
  const closePicker = useCallback(() => {
    setPicker(null);
    findListsButton.current?.focus();
  },[]);
  const [q, setQ] = useState("");
  const [listOptionsVisible,setListOptionsVisible] = useState(() => store.raw("cv-list-options-visible",true));
  const [listVisible,setListVisible] = useState(() => store.raw("cv-list-visible",true));
  const [detailsVisible,setDetailsVisible] = useState(() => store.raw("cv-details-visible",window.innerWidth >= 1280));
  const queryClient = useQueryClient();
  const bulkKey = ["chart-bulk-news-status"];
  // while the market scan runs, the open chart view also moves it forward (one step every 20 s; steps hold a lease,
  // so this and the PC's per-minute job never fetch the same page twice)
  const bulkJob = useQuery({ queryKey:bulkKey, queryFn:({ queryKey }) => bulkCatalystStatus(queryClient.getQueryData<BulkCatalystStatus>(queryKey)?.status === "running" ? "tick" : false),
    staleTime:10_000, refetchInterval:query => query.state.data?.status === "running" ? 20_000 : false, refetchIntervalInBackground:true });
  const pauseBulk = useMutation({ mutationFn:() => bulkCatalystStatus("pause"), onSuccess:data => queryClient.setQueryData(bulkKey,data) });
  const startBulk = useMutation({ mutationFn:() => bulkCatalystStatus(true),
    onSuccess:data => queryClient.setQueryData(bulkKey,data) });
  const bulk = bulkJob.data;
  useEffect(() => {
    if (bulk?.hasIndex) void queryClient.invalidateQueries({ queryKey:["chart-bulk-news-symbol"] });
  }, [bulk?.hasIndex, bulk?.pages, bulk?.through, queryClient]);
  const [focus,setFocus] = useState(false);
  const [listSize,setListSize,saveListSize] = useChartPaneSize("cv-list-width",focus);
  const revealList = useCallback(() => {
    setListVisible(true);
    if (listSize === 0) setListSize(null);
    setMarkedOnly(false);
    setPreview(null);
    setQ("");
    setPicker(null);
  }, [listSize, setListSize]);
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
  const dockPicker = picker && !maximized && workspaceWidth >= 960;
  const pickerWidth = Math.min(344, Math.max(296,Math.round(workspaceWidth * 0.24)));
  const workspaceListWidth = dockPicker ? pickerWidth : listWidth;
  const detailsWidth = Math.min(requestedDetails,880,Math.max(0,sidebarRoom - workspaceListWidth));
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
  useEffect(() => {
    const open = () => { cancelRefresh(); setSource("saved"); setSettings(readListSettings("saved",chartListSnapshot().active)); revealList(); };
    window.addEventListener(CHART_LIST_OPEN,open);
    return () => window.removeEventListener(CHART_LIST_OPEN,open);
  },[revealList,cancelRefresh]);

  // ---- data for the lists ----
  const { bySymbol: stages } = useStockStages(true);
  const { rows: sp } = useSuperperformance(true);
  const sponsors = useSponsorship(true);
  const insiders = useInsiderBuys(true);
  const portfolio = useQuery({
    queryKey: ["chart-list-positions"], enabled: source === "portfolio" || !!picker, staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("trade_positions").select("symbol").eq("status","open");
      if (error) throw error;
      return [...new Set<string>((data ?? []).map((row: { symbol: string }) => row.symbol.toUpperCase()))];
    },
  });
  const smartLists = useQuery({
    queryKey: ["chart-smart-lists"], enabled: source === "smart" || !!picker, staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("smart-money", { body: { action: "lists" } });
      if (error) throw error;
      return (data?.lists ?? {}) as SmartLists;
    },
  });
  const smart = smartLists.data ?? null;

  const openSaved = (id: string) => {
    cancelRefresh();
    selectChartList(id);
    setSource("saved");
    setSettings(readListSettings("saved",id));
    revealList();
  };
  const openSavedFavorite = (list: ChartList) => {
    openSaved(list.id);
    const recipe = list.ema;
    if (!recipe) {
      setListRefresh({ text:"Loaded saved tickers with their list settings." });
      return;
    }
    refreshEma(list.id,list.name,recipe);
  };
  const refreshEma = (id: string, label: string, recipe: ChartListRecipe) => {
    if (!stocks.length) {
      setListRefresh({ text:"The RS universe is loading. Open the favorite again to refresh.", error:true });
      return;
    }
    const controller = new AbortController();
    refreshTask.current = controller;
    setListRefresh({ text:"Refreshing " + label + "…", pending:true });
    const symbols = [...new Set(stocks.map(stock => stock.symbol))].sort();
    void runCleanEmaScan(symbols,recipe.settings,{ signal:controller.signal }).then(({ rows,partial }) => {
      if (controller.signal.aborted) return;
      if (partial) {
        setListRefresh({ text:"EMA refresh was incomplete. Showing the saved results.", error:true });
        return;
      }
      const scores = recipe.sort === "rating" ? ratingsFor(allViews,"overall") : null;
      const sorted = sortEmaRows(rows,recipe.sort,symbol => scores?.get(symbol) ?? recipe.scores?.[symbol]);
      refreshChartList(id,[{name:"",symbols:sorted.map(row => row.symbol)}]);
      setListRefresh({ text:"Refreshed · " + sorted.length + " tickers" });
    }).catch(() => {
      if (!controller.signal.aborted) setListRefresh({ text:"EMA refresh failed. Showing the saved results.", error:true });
    }).finally(() => {
      if (refreshTask.current === controller) refreshTask.current = null;
    });
  };
  const applyList = (key: SourceKey, st: ListSettings, id = savedList?.id) => {
    cancelRefresh();
    if (key === "saved" && id) selectChartList(id);
    setSource(key);
    store.set(listSettingsKey(key,id),st);
    setSettings(st);
    revealList();
  };
  const openPreferred = (key: SourceKey, st = readListSettings(key), id?: string) => {
    const saved = key === "saved" ? listState.lists.find(list => list.id === id) ?? savedList : undefined;
    if (key === "saved" && !saved) return;
    applyList(key,st,saved?.id);
    if (saved?.ema) refreshEma(saved.id,saved.name,saved.ema);
    else if (key === "portfolio") void portfolio.refetch();
    else if (key === "smart") void smartLists.refetch();
    else if (key === "rs" || key === "highs") void onRefreshUniverse();
  };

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

  const listFor = useCallback((key: SourceKey, scores: Map<string, number>): { symbols: string[]; note?: string } => {
    const saved = (k: string) => store.raw<{ at: string; symbols: string[] } | null>(k, null);
    switch (key) {
      case "rs": case "highs": return { symbols: allViews.map(v => v.symbol) };
      case "leaders": { const x = saved("chartview-list-leaders"); return x ? { symbols: x.symbols, note: `Built ${new Date(x.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} — open the Leaders shortlist to rebuild it` } : { symbols: [], note: "Open the Leaders shortlist once; the chart view then walks through the list it builds." }; }
      case "industry": { const x = saved("chartview-list-industry"); return x ? { symbols: x.symbols, note: `Built ${new Date(x.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} — open Industry leaders to rebuild it` } : { symbols: [], note: "Open Industry leaders once; the chart view then walks through each industry's leader." }; }
      case "funds": return { symbols: [...sponsors.entries()].map(([s, r]) => ({ s, f: fundView(r) })).filter((x) => x.f?.trend === "adding" || x.f?.trend === "new").sort((a, b) => (b.f!.pct ?? 999) - (a.f!.pct ?? 999)).map((x) => x.s), note: sponsors.size ? undefined : "No fund numbers yet — Fill missing data fetches them." };
      case "insiders": return { symbols: [...insiders.entries()].filter(([, i]) => i.buyers > 0).sort((a, b) => Number(b[1].cluster) - Number(a[1].cluster) || b[1].value - a[1].value).map(([s]) => s) };
      case "smart": return smart ? { symbols: backedLeaders(signalsBySymbol(smart, sponsors), new Map(allViews.map((v) => [v.symbol, { rating: scores.get(v.symbol) ?? null, company: v.company, industry: v.industry }])), 0).map((b) => b.symbol) } : { symbols: [], note: smartLists.isError ? "Smart Money lists could not load. Reopen Find lists to retry." : "Loading the smart-money lists…" };
      case "portfolio": return { symbols: portfolio.data ?? [], note: portfolio.isError ? "Portfolio could not load. Reopen Find lists to retry." : portfolio.isPending ? "Loading open positions…" : undefined };
      case "saved": return { symbols: savedList?.sections.flatMap(section => section.symbols) ?? [] };
    }
  }, [allViews, sponsors, insiders, smart, smartLists.isError, portfolio.data, portfolio.isError, portfolio.isPending, savedList]);
  const baseList = useMemo(() => listFor(source,rating), [listFor,source,rating]);
  const resolveRows = useCallback((key: SourceKey, st: ListSettings, scores: Map<string,number>, symbols: string[]) => {
    if (key !== "saved" && key !== "portfolio") return applySettings(symbols,views,st,scores);
    const listViews = new Map(symbols.map(symbol => [symbol, views.get(symbol) ?? chartStock(symbol)]));
    if (key !== "saved") return applySettings(symbols,listViews,st,scores);
    if (st.sections === "original") {
      return savedList?.sections.flatMap(section => applySettings(section.symbols,listViews,st,scores)
        .map(row => ({ ...row, group: section.name || undefined }))) ?? [];
    }
    return applySettings(symbols,listViews,st,scores);
  }, [views,savedList]);
  const draftStatus = (key: SourceKey, st: ListSettings) => {
    const scores = st.period === settings.period ? rating : ratingsFor(allViews,st.period);
    const list = listFor(key,scores);
    return { note: list.note, count: resolveRows(key,st,scores,list.symbols).length };
  };
  const rows = useMemo(() => {
    const r = markedOnly ? marks.map((symbol,order): ViewRow => ({
      ...(views.get(symbol) ?? chartStock(symbol)), rating:rating.get(symbol) ?? null, order,
    })) : resolveRows(source,settings,rating,baseList.symbols);
    const needle = q.trim().toUpperCase();
    const visible = needle ? r.filter((x) => x.symbol.startsWith(needle) || (x.company ?? "").toUpperCase().includes(needle)) : r;
    return sectionRows(visible,sectionMode,settings.period,sectionThemes);
  }, [baseList, views, settings, rating, q, source, resolveRows, markedOnly, marks, sectionMode, sectionThemes]);

  // ---- position in the list ----
  const [sym, setSym] = useState<string | null>(() => store.raw("cv-sym", null));
  const openMarks = () => {
    setPreview(null);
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
  const listStock = rows[idx] ?? null;
  const cur = preview ? { ...preview, rating:rating.get(preview.symbol) ?? null, order:-1 } : listStock;
  useEffect(() => { if (!cur) setMaximized(false); },[cur]);
  useEffect(() => { if (listStock && listStock.symbol !== sym) setSym(listStock.symbol); }, [listStock, sym]);
  useEffect(() => { if (sym) store.set("cv-sym", sym); }, [sym]);
  const [seen, setSeen] = useState<Set<string>>(() => { const x = store.raw<{ d: string; s: string[] }>("cv-seen", { d: "", s: [] }); return new Set(x.d === new Date().toISOString().slice(0, 10) ? x.s : []); });
  useEffect(() => { if (!sym) return; setSeen((s) => { if (s.has(sym)) return s; const n = new Set(s); n.add(sym); store.set("cv-seen", { d: new Date().toISOString().slice(0, 10), s: [...n] }); return n; }); }, [sym]);
  const go = useCallback((d: number, section = false) => {
    if (preview) { setPreview(null); return; }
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
  }, [rows, idx, preview]);
  const lastA = useRef<{ symbol: string; time: number } | null>(null);
  useEffect(() => { lastA.current = null; },[cur?.symbol]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (picker && !e.defaultPrevented && !e.isComposing && e.key === "Escape") {
        e.preventDefault();
        closePicker();
        return;
      }
      if (e.defaultPrevented || e.isComposing || target?.closest?.("input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=dialog],[data-chart-list-picker],[data-chart-events],[data-chart-resize]")
        || document.querySelector('[role="dialog"][data-state="open"]') || e.ctrlKey || e.metaKey || e.altKey) {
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
  }, [go,cur,picker,closePicker,maximized,toggleMark]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.querySelector(`[data-sym="${cur?.symbol}"]`)?.scrollIntoView({ block: "nearest" }); }, [cur?.symbol]);

  const chips = markedOnly ? [] : activeChips(settings, DEFAULTS[source]);
  const srcLabel = markedOnly ? "Marked stocks" : source === "saved" ? savedList?.name ?? "Saved lists" : SOURCES.find(s => s.key === source)?.label ?? "RS Alpha";
  const list = (
    <aside aria-label="Stock list" style={{ width:listWidth }} className="flex shrink-0 flex-col overflow-hidden bg-background">
      <div className="space-y-2 border-b border-border p-2.5">
        <div className="flex gap-1.5">
        <button onClick={() => setPicker("lists")} className="flex w-full items-center gap-2 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 text-start text-[13px]">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">List</span><b className="truncate">{srcLabel}</b>{!markedOnly && settings.period !== "overall" && <span className="text-[11px] text-muted-foreground">· {settings.period.toUpperCase()}</span>}<ChevronDown size={13} className="ms-auto text-muted-foreground" />
        </button>
        {!markedOnly && <button type="button" onClick={() => setPicker("settings")} title="Edit current list settings" aria-label="Edit current list settings"
          className="shrink-0 rounded-md border border-border bg-card px-2 text-primary hover:bg-primary/15"><Settings2 size={14} /></button>}
        </div>
        {chips.length > 0 && <div className="flex flex-wrap gap-1">{chips.map((c) => <button key={c.key} onClick={() => set(c.key, cleared(c.key))} className="rounded-full bg-muted px-2 py-0.5 text-[11px] hover:bg-muted/70" title="Remove">{c.label} ×</button>)}</div>}
        <label className="flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-[12px]"><Search size={12} className="text-muted-foreground" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${rows.length} stocks…`} className="w-full bg-transparent outline-none" /></label>
        <div className="flex items-center justify-end gap-1.5 text-[11px] text-muted-foreground">
          <div id="chart-list-display-options" hidden={!listOptionsVisible} className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {!markedOnly && <label className="flex items-center gap-1">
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
        {listRefresh && <p role="status" className={"flex items-center gap-1.5 px-3 py-2 text-[11px] " + (listRefresh.error ? "text-amber-300" : "text-muted-foreground")}>
          {listRefresh.pending && <Loader2 size={12} className="shrink-0 animate-spin" />}{listRefresh.text}
        </p>}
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
              <button data-sym={r.symbol} onClick={() => { setPreview(null); setSym(r.symbol); }}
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
        <button ref={findListsButton} type="button" onClick={() => setPicker(open => open ? null : "lists")} aria-expanded={!!picker} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-accent aria-expanded:bg-primary/15"><Search size={12} className="me-1 inline" />Find lists</button>
        <Popover open={stockSearch} onOpenChange={setStockSearch}>
          <PopoverTrigger asChild><button type="button" className="rounded-md border border-border px-2 py-1 text-xs hover:bg-accent">
            <Search size={12} className="me-1 inline" />Find stock
          </button></PopoverTrigger>
          {stockSearch && <PopoverContent align="start" className="w-[min(320px,calc(100vw-16px))] p-2">
            <ChartStockSearch stocks={allViews} onSelect={stock => {
              setStockSearch(false);
              if (rows.some(row => row.symbol === stock.symbol)) {
                setPreview(null);
                setSym(stock.symbol);
              } else {
                setPreview(stock);
              }
            }} />
          </PopoverContent>}
        </Popover>
        {preview && <button type="button" onClick={() => setPreview(null)} title="Return to the current list position"
          className="rounded-md border border-primary/40 px-2 py-1 text-xs text-primary hover:bg-primary/10">
          <ArrowLeft size={12} className="me-1 inline" />Back to list
        </button>}
        <button type="button" onClick={openMarks} aria-pressed={markedOnly}
          className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent aria-pressed:border-amber-500/40 aria-pressed:text-amber-300"><Star size={12} />Marked stocks <span className="tabular-nums text-muted-foreground">{marks.length}</span></button>
        <button type="button" disabled={startBulk.isPending || pauseBulk.isPending} onClick={() => (bulk?.status === "running" ? pauseBulk.mutate() : startBulk.mutate())}
          title={[bulk?.message, bulk?.pages ? (bulk.matches?.toLocaleString() ?? 0) + " candidate headlines · " + (bulk.articles?.toLocaleString() ?? 0) + " articles checked" : null,
            bulk?.status === "running" ? "Click to pause." : bulk?.status === "complete" && !bulk.fullWindow ? "The saved index covers only part of the six months (or older headline rules): this runs the full six months." : null,
            "Scan Massive headlines across the market. The six-month index takes about 40 minutes; it keeps going while this page is open, and every minute on the PC after the next app start."].filter(Boolean).join("\n")}
          className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 px-2 py-1 text-xs text-primary hover:bg-primary/10 disabled:opacity-70">
          {bulk?.status === "running" || startBulk.isPending ? <Loader2 size={13} className="animate-spin" /> : <Database size={13} />}
          {startBulk.isPending ? "Starting…"
            : bulk?.status === "running" ? `Market scan · ${bulk.percent ?? 0}%`
            : bulk?.status === "paused" ? "Resume catalyst backfill"
            : bulk?.status === "complete" && bulk.fullWindow ? "Refresh 6-month catalysts" : "Backfill 6 months"}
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
      {!maximized && <p role="status" className={startBulk.error ? "px-3 py-1 text-xs text-destructive" : "sr-only"}>
        {startBulk.error?.message ?? bulk?.message ?? (bulk?.status === "complete" ? "Market catalyst scan complete" : "")}
      </p>}
      <div className={`relative flex min-h-0 flex-1 ${side === "right" ? "flex-row-reverse" : ""}`}>
        {picker && !maximized && <ListPicker source={source} activeLabel={srcLabel} activeSaved={source === "saved" ? savedList?.id : undefined} savedName={savedList?.name}
          side={side} docked={dockPicker} width={pickerWidth} settings={settings} setups={setups} initialPanel={picker}
          draftStatus={draftStatus}
          highLowStocks={highLowStocks} highLowRange={highLowRange}
          lists={listState.lists} smart={smart} onBuilder={builder => { setPicker(null); onOpenBuilder(builder); }}
          favorites={favorites} onToggleFavorite={toggleFavorite} onSaved={openSaved} onSavedFavorite={openSavedFavorite}
          onOpenPreferred={openPreferred} onRefreshSmart={async () => (await smartLists.refetch()).data ?? null}
          onRefreshEma={refreshEma}
          onClose={closePicker}
          onApply={applyList}
          onSaveSetup={(name, s, st) => { const n = [...setups.filter((x) => x.name !== name), { name, source: s, settings: st, savedId:s === "saved" ? savedList?.id : undefined }]; setSetups(n); store.set("cv-setups", n); }}
          onDeleteSetup={(name) => { setFavorites(previous => previous.filter(id => id !== "setup:" + name)); const n = setups.filter((x) => x.name !== name); setSetups(n); store.set("cv-setups", n); }} />}
        {!dockPicker && listWidth > 0 && list}
        {!dockPicker && showListHandle && <ChartPaneResize label="Resize stock list" axis="x" direction={side === "left" ? 1 : -1}
          size={listWidth} min={146} max={Math.min(540,sidebarRoom - detailsWidth)} onResize={setListSize} onCommit={saveListSize} />}
        {cur ? <StockPane key={cur.symbol} row={cur} detailsWidth={detailsWidth}
          detailsHandle={showDetailsHandle && <ChartPaneResize label="Resize stock details and earnings" axis="x" direction={-1}
            size={detailsWidth} min={220} max={Math.min(880,sidebarRoom - workspaceListWidth)} onResize={setDetailsSize} onCommit={saveDetailsSize} />}
          bulkIndexed={!!bulk?.hasIndex} compactPanels={focus} maximized={maximized}
          onMaximize={() => { setMaximized(!maximized); setPicker(null); }} marked={marked.has(cur.symbol)} onMark={() => toggleMark(cur.symbol)} prev={preview ? listStock?.symbol ?? null : rows[idx - 1]?.symbol ?? null} next={preview ? listStock?.symbol ?? null : rows[idx + 1]?.symbol ?? null} onGo={go} />
          : <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{markedOnly ? "Open another list and mark a stock to view it here." : "Pick a list on the " + side + "."}</div>}
      </div>

    </div>
  );
}

function chartStock(symbol: string, company: string | null = null, industry: string | null = null): ViewStock {
  return { symbol, company, industry, price:null, dollarVol:null, change1d:null, rs:{}, rsNh20:false,
    rsNh6m:false, nhDays:null, stage:null, fromHigh:null, ema21Pct:null, nextReport:null, fundsAdding:false };
}

function ChartStockSearch({ stocks, onSelect }: { stocks: ViewStock[]; onSelect: (stock: ViewStock) => void }) {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const needle = query.trim().replace(/[^a-z0-9 ./&-]/gi,"").toUpperCase().slice(0,60);
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(needle), 240);
    return () => window.clearTimeout(timer);
  }, [needle]);
  const lookup = useQuery({
    queryKey:["chart-stock-search",term], enabled:term.length >= 2 && term === needle, staleTime:300_000,
    queryFn:async () => {
      const { data, error } = await supabase.from("market_universe").select("symbol,name,gics_sub")
        .or("symbol.ilike." + term + "%,name.ilike.%" + term + "%").order("symbol").limit(20);
      if (error) throw error;
      return data.map(row => chartStock(row.symbol,row.name,row.gics_sub));
    },
  });
  const local = needle ? stocks.filter(stock => stock.symbol.startsWith(needle) || stock.company?.toUpperCase().includes(needle)) : [];
  const matches = [...new Map([...(term === needle ? lookup.data ?? [] : []), ...local]
    .map(stock => [stock.symbol, stock])).values()]
    .sort((a,b) => rank(a) - rank(b) || a.symbol.localeCompare(b.symbol)).slice(0,8);
  function rank(stock: ViewStock) { return stock.symbol === needle ? 0 : stock.symbol.startsWith(needle) ? 1 : 2; }
  const exact = matches.find(stock => stock.symbol === needle);
  const direct = !exact && /^[A-Z][A-Z0-9./-]{0,14}$/.test(needle) ? chartStock(needle) : null;
  return <>
    <form onSubmit={event => {
      event.preventDefault();
      const stock = exact ?? matches[0] ?? direct;
      if (stock) onSelect(stock);
    }}>
      <input autoFocus type="search" aria-label="Ticker or company" placeholder="Ticker or company" value={query}
        onChange={event => setQuery(event.target.value)} className="w-full rounded-md border border-primary/30 bg-background px-2.5 py-1.5 text-sm" />
    </form>
    <div className="mt-1 max-h-72 overflow-y-auto">
      {!needle && <p className="px-2 py-2 text-xs text-muted-foreground">Search stocks across the market from your current list.</p>}
      {matches.map(stock => <button type="button" key={stock.symbol} onClick={() => onSelect(stock)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-primary/15">
        <EarningsCompanyLogo symbol={stock.symbol} />
        <span className="font-mono text-xs font-semibold text-primary">{stock.symbol}</span>
        <span className="truncate text-xs text-muted-foreground">{stock.company}</span>
      </button>)}
      {direct && <button type="button" onClick={() => onSelect(direct)} className="w-full rounded-md px-2 py-1.5 text-left text-xs text-primary hover:bg-primary/15">Open ticker {direct.symbol}</button>}
      {!!needle && (lookup.isFetching || (needle.length >= 2 && term !== needle)) && <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">Searching market directory…</p>}
      {!!needle && !lookup.isFetching && !matches.length && !direct && term === needle &&
        <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">{lookup.isError ? "Market directory unavailable. Try a ticker." : "No matching companies."}</p>}
    </div>
  </>;
}

/** The list browser and settings share the chart-side panel. */
const smartListNames = {
  "funds-top-buys":"Most shares bought", "funds-new-positions":"Biggest new fund positions", "funds-most-new-holders":"Most new fund holders",
  "insider-clusters":"Insider buying clusters", squeeze:"Short squeeze", "flow-bullish":"Bullish options flow", "flow-bearish":"Bearish options flow",
  "options-unusual":"Unusual options", "darkpool-daily":"Dark pool activity", ipos:"Recent IPOs", movers:"Smart Money movers",
} as const;
const otherTools = [
  ["Earnings Calendar","/earnings"],["Earnings Gappers, Power Earnings Growth, and AI lists","/ai"],
  ["Stage Analysis lists","/stages"],["Dashboard Top Leaders, base scans and theme groups","/"],["Top Movers & Catalysts","/?brief=1"],
] as const;

function ChartListGroup({ label, count, initialOpen = false, searching, children }: {
  label: string; count: number; initialOpen?: boolean; searching: boolean; children: ReactNode;
}) {
  const [open,setOpen] = useState(initialOpen);
  if (!count) return null;
  const expanded = searching || open;
  return <section className="border-b border-border/70 pb-1 last:border-0" aria-label={label}>
    {searching ? <h3 className="px-2 py-1.5 text-[11px] font-semibold text-muted-foreground">{label}</h3>
      : <button type="button" aria-expanded={expanded} onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
        <ChevronDown size={12} className={expanded ? "" : "-rotate-90"} aria-hidden="true" />
        {label}<span className="ml-auto font-mono text-[10px] font-normal">{count}</span>
      </button>}
    {expanded && <div className="space-y-0.5 pb-1">{children}</div>}
  </section>;
}

function ListPicker({ source, activeLabel, activeSaved, savedName, side, docked, width, settings, setups, draftStatus, initialPanel, lists, smart, highLowStocks, highLowRange, favorites, onToggleFavorite, onSaved, onSavedFavorite, onOpenPreferred, onRefreshSmart, onRefreshEma, onBuilder, onClose, onApply, onSaveSetup, onDeleteSetup }: {
  source: SourceKey; activeLabel: string; activeSaved?: string; savedName?: string; side: "left" | "right"; docked: boolean; width: number;
  settings: ListSettings; setups: Setup[]; initialPanel: "lists" | "settings";
  draftStatus: (src: SourceKey, st: ListSettings) => { count: number; note?: string };
  lists: ChartList[]; smart: SmartLists | null; onSaved: (id: string) => void; onBuilder: (builder: ChartListBuilder) => void;
  highLowStocks: HlStock[]; highLowRange: HlWindow;
  favorites: string[]; onToggleFavorite: (id: string) => void; onSavedFavorite: (list: ChartList) => void;
  onOpenPreferred: (key: SourceKey, st?: ListSettings, savedId?: string) => void;
  onRefreshSmart: () => Promise<SmartLists | null>;
  onRefreshEma: (id: string, label: string, recipe: ChartListRecipe) => void;
  onClose: () => void; onApply: (s: SourceKey, st: ListSettings) => void; onSaveSetup: (name: string, s: SourceKey, st: ListSettings) => void; onDeleteSetup: (name: string) => void;
}) {
  const [src, setSrc] = useState<SourceKey>(source === "saved" && !activeSaved ? "rs" : source);
  const [st, setSt] = useState<ListSettings>(source === "saved" && !activeSaved ? store.get("cv-set-rs",DEFAULTS.rs) : settings);
  const [find,setFind] = useState("");
  const [panel,setPanel] = useState<"lists" | "settings">(initialPanel);
  const [allSaved,setAllSaved] = useState(false);
  const [loadingChoice,setLoadingChoice] = useState<string | null>(null);
  const [choiceError,setChoiceError] = useState("");
  const activePicker = useRef(true);
  useEffect(() => { activePicker.current = true; return () => { activePicker.current = false; }; },[]);
  const terms = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searching = terms.length > 0;
  const matches = (label: string) => terms.every(term => label.toLowerCase().includes(term));
  const { themes } = useCuratedThemes();
  const openList = useOpenChartList();
  const liveWatchlist = readLiveWatchlist();
  const lastEma = lastCleanEmaList();
  const cutoff = hlWindowDays(highLowRange);
  const highsLows = (["hi","lo"] as const).map(metric => ({
    id:"scan:" + metric, name:`52-week ${metric === "hi" ? "highs" : "lows"} · ${highLowRange}`,
    symbols:highLowStocks.filter(stock => stock[metric] != null && stock[metric]! <= cutoff)
      .sort((a,b) => a[metric]! - b[metric]! || (b.rating ?? -1) - (a.rating ?? -1)).map(stock => stock.symbol),
  }));
  const marketLists = (Object.entries(smartListNames) as [keyof typeof smartListNames,string][]).flatMap(([key,label]) => {
    const symbols = smart?.[key]?.data.rows.flatMap(row => row.symbol ? [row.symbol] : []) ?? [];
    return matches(label) && (symbols.length || favorites.includes("smart:" + key)) ? [{key,label,symbols}] : [];
  });
  const pick = (s: SourceKey) => { setSrc(s); setSt(s === source ? settings : store.get("cv-set-" + s,DEFAULTS[s])); setPanel("settings"); };
  const up = <K extends keyof ListSettings>(k: K, v: ListSettings[K]) => setSt((p) => ({ ...p, [k]: v }));
  const [name, setName] = useState("");
  const status = panel === "settings" ? draftStatus(src,st) : null;
  const rebuild = src === "leaders" || src === "industry" ? src : null;
  const seg = <T extends string>(k: keyof ListSettings, opts: [T, string][]) => (
    <div className="inline-flex overflow-hidden rounded-md border border-border">{opts.map(([v, l]) => <button key={v} onClick={() => up(k, v as never)} className={`px-2 py-0.5 text-[11.5px] ${st[k] === v ? "bg-primary/15 font-semibold text-primary" : "text-muted-foreground hover:text-foreground"}`}>{l}</button>)}</div>
  );
  const num = (k: keyof ListSettings, label: string, unit: string, step: number, max: number) => (
    <label className="block"><span className="mb-1 flex justify-between text-[11px] text-muted-foreground"><span>{label}</span><b className="font-mono text-foreground">{Number(st[k]) ? `${st[k]}${unit}` : "off"}</b></span>
      <input type="range" min={0} max={max} step={step} value={Number(st[k])} onChange={(e) => up(k, Number(e.target.value) as never)} className="w-full accent-[hsl(var(--primary))]" /></label>
  );
  const savedMatches = lists.filter(list => matches(list.name) && !favorites.includes("saved:" + list.id));
  const activeSavedList = savedMatches.find(list => list.id === activeSaved);
  const savedRows = searching || allSaved ? savedMatches
    : activeSavedList ? [activeSavedList,...savedMatches.filter(list => list.id !== activeSaved).slice(0,3)]
    : savedMatches.slice(0,4);
  const savedSetups = setups.filter(setup => matches(setup.name));
  const builders = CHART_LIST_BUILDERS.map(item => ({
    ...item, label:item.id === "leaders" ? "Build leaders shortlist" : item.id === "industry" ? "Build industry leaders" : item.label,
  })).filter(item => matches(item.label));
  const sourceItems = SOURCES.filter(item => matches(item.label));
  const rankedSources = sourceItems.filter(item => item.group === "Ranked lists");
  const ownSources = sourceItems.filter(item => item.group === "Mine");
  const scanSources = sourceItems.filter(item => item.group === "Scans");
  const smartSources = sourceItems.filter(item => item.group === "Smart money");
  const scanLists: { id: string; name: string; symbols: string[]; ema?: ChartListRecipe }[] = [
    ...(lastEma ? [{...lastEma,id:"scan:ema"}] : []),
    ...highsLows,
    {id:"scan:live",name:"Live Execution Watchlist",symbols:liveWatchlist},
  ].filter(item => matches(item.name));
  const themeMatches = themes.filter(theme => matches(theme.name) && theme.symbols.length);
  const tools = otherTools.filter(([label]) => matches(label));
  const results = savedMatches.length + savedSetups.length + builders.length + sourceItems.length +
    scanLists.length + themeMatches.length + marketLists.length + tools.length;
  const selectedSource = src === "saved" ? { label:savedName ?? "Saved list", help:"Filter and organize the stocks in this saved list." } : SOURCES.find(item => item.key === src)!;
  const rowClass = "block w-full rounded px-2 py-1.5 text-left text-xs hover:bg-primary/10 disabled:opacity-40";
  const tabClass = "flex-1 rounded px-2 py-1 text-xs text-muted-foreground hover:text-foreground aria-pressed:bg-primary/20 aria-pressed:font-semibold aria-pressed:text-primary";
  const sourceChoice = (item: (typeof SOURCES)[number]): ListChoice => ({
    id:"source:" + item.key, label:item.key === "highs" ? "52-week highs with RS filters" : item.label,
    help:item.help, active:source === item.key, open:() => pick(item.key),
    favoriteOpen:() => onOpenPreferred(item.key),
  });
  const savedChoice = (list: ChartList): ListChoice => ({
    id:"saved:" + list.id, label:list.name, active:list.id === activeSaved, open:() => onSaved(list.id),
    favoriteOpen:() => onSavedFavorite(list), help:list.ema ? "Reruns the saved EMA scan" : "Saved ticker list",
    remove:() => { if (favorites.includes("saved:" + list.id)) onToggleFavorite("saved:" + list.id); removeChartList(list.id); },
  });
  const setupChoice = (setup: Setup): ListChoice => ({
    id:"setup:" + setup.name, label:setup.name,
    open:() => {
      if (setup.source === "saved" && setup.savedId !== activeSaved) {
        onOpenPreferred(setup.source,setup.settings,setup.savedId);
        return;
      }
      setSrc(setup.source); setSt(setup.settings); setPanel("settings");
    },
    favoriteOpen:() => onOpenPreferred(setup.source,setup.settings,setup.savedId),
    remove:() => onDeleteSetup(setup.name),
  });
  const scanChoice = (item: (typeof scanLists)[number]): ListChoice => {
    const ema = item.ema;
    const open = () => openList(item.name,[{ name:"",symbols:item.symbols }],ema);
    return { id:item.id, label:item.name, disabled:!item.symbols.length,
      open, favoriteOpen:ema ? () => {
        const saved = lists.find(list => list.name === item.name);
        if (saved) onSavedFavorite({...saved,ema});
        else {
          open();
          const id = chartListSnapshot().active;
          if (id) onRefreshEma(id,item.name,ema);
        }
      } : open };
  };
  const themesChoices: ListChoice[] = themeMatches.map(theme => ({
    id:"theme:" + theme.id, label:theme.name, open:() => openList(theme.name,[{name:"",symbols:theme.symbols}]),
  }));
  const marketChoices: ListChoice[] = marketLists.map(item => ({
    id:"smart:" + item.key, label:item.label, disabled:!item.symbols.length,
    open:() => openList(item.label,[{ name:"",symbols:item.symbols }]),
    favoriteOpen:async () => {
      setChoiceError("");
      setLoadingChoice("smart:" + item.key);
      const current = await onRefreshSmart().catch(() => null);
      if (!activePicker.current) return;
      setLoadingChoice(null);
      const symbols = current?.[item.key]?.data.rows.flatMap(row => row.symbol ? [row.symbol] : []) ?? item.symbols;
      if (symbols.length) openList(item.label,[{name:"",symbols}]);
      else setChoiceError("No stocks are available for " + item.label + ".");
    },
  }));
  const choices = [...sourceItems.map(sourceChoice), ...lists.filter(list => matches(list.name)).map(savedChoice),
    ...savedSetups.map(setupChoice), ...scanLists.map(scanChoice), ...themesChoices, ...marketChoices];
  const byId = new Map(choices.map(choice => [choice.id,choice]));
  const pinned = favorites.flatMap(id => byId.get(id) ?? []);
  const renderChoice = (choice: ListChoice, pinned = false) => {
    const favorite = favorites.includes(choice.id);
    return <div className="group/list-row flex items-center gap-0.5" key={choice.id}>
      <button type="button" onClick={pinned ? choice.favoriteOpen ?? choice.open : choice.open}
        disabled={loadingChoice != null || (choice.disabled && !(pinned && choice.favoriteOpen))}
        aria-current={choice.active ? "true" : undefined} title={choice.help ?? choice.label}
        className={rowClass + " min-w-0 flex-1 truncate aria-current:bg-primary/15 aria-current:text-primary" + (pinned ? " bg-amber-500/5" : "")}>
        {choice.label}{loadingChoice === choice.id && <Loader2 size={11} className="ms-1 inline animate-spin" />}
      </button>
      <button type="button" onClick={() => onToggleFavorite(choice.id)} aria-pressed={favorite}
        aria-label={(favorite ? "Remove favorite " : "Mark as favorite ") + choice.label}
        title={favorite ? "Remove favorite" : "Mark as favorite"}
        className="shrink-0 rounded p-1.5 text-muted-foreground/65 hover:bg-amber-400/10 hover:text-amber-300 focus-visible:text-amber-300 aria-pressed:text-amber-300">
        <Star size={12} fill={favorite ? "currentColor" : "none"} />
      </button>
      {!pinned && choice.remove && <button type="button" onClick={choice.remove} aria-label={"Remove " + choice.label}
        className="shrink-0 rounded p-1.5 text-muted-foreground/65 hover:bg-muted hover:text-foreground"><X size={12} /></button>}
    </div>;
  };
  const unpinned = (items: ListChoice[]) => items.filter(item => !favorites.includes(item.id));
  const group = (label: string, items: ListChoice[], initialOpen = false) => {
    const remaining = unpinned(items);
    return <ChartListGroup label={label} count={remaining.length} initialOpen={initialOpen} searching={searching}>
      {remaining.map(item => renderChoice(item))}
    </ChartListGroup>;
  };
  return (
    <aside data-chart-list-picker aria-label="Choose a list" className={"flex min-h-0 shrink-0 flex-col overflow-hidden bg-background " +
      (docked ? (side === "left" ? "border-r" : "border-l") + " border-border" :
        "absolute inset-y-2 z-50 rounded-lg border border-border shadow-xl " + (side === "left" ? "left-2" : "right-2"))}
      style={{width:docked ? width : "min(344px,calc(100vw - 16px))"}}>
      <div className="shrink-0 space-y-2 border-b border-primary/20 bg-card p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">Choose a list</h2>
            <p className="truncate text-[11px] text-muted-foreground" title={activeLabel}>On chart · {activeLabel}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close list picker" title="Close list picker (Esc)"
            className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><X size={16} /></button>
        </div>
        <div role="group" aria-label="List picker view" className="flex gap-1 rounded-md border border-border bg-background p-0.5">
          <button type="button" onClick={() => setPanel("lists")} aria-pressed={panel === "lists"} className={tabClass}>Lists</button>
          <button type="button" onClick={() => setPanel("settings")} aria-pressed={panel === "settings"} className={tabClass}>Settings</button>
        </div>
        {panel === "lists" && <input autoFocus type="search" aria-label="Find a list or scanner" placeholder="Find a list or scanner…" value={find}
          onChange={event => setFind(event.target.value)} className="w-full rounded border border-border bg-background px-2 py-1.5 text-xs" />}
      </div>

      {panel === "lists" ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {searching && !results && <p className="px-2 py-3 text-xs text-muted-foreground">No lists or scanners match your search.</p>}
          <ChartListGroup label="Favorites" count={pinned.length} initialOpen searching={searching}>
            {pinned.map(item => renderChoice(item,true))}
          </ChartListGroup>
          {choiceError && <p role="status" className="px-2 py-1.5 text-xs text-amber-300">{choiceError}</p>}
          <ChartListGroup label="Your lists" count={savedMatches.length + unpinned(ownSources.map(sourceChoice)).length} initialOpen searching={searching}>
            {savedRows.map(list => renderChoice(savedChoice(list)))}
            {!searching && savedMatches.length > 4 && <button type="button" className={rowClass + " text-primary"}
              onClick={() => setAllSaved(!allSaved)}>{allSaved ? "Show fewer saved lists" : "Show all saved lists"}</button>}
            {unpinned(ownSources.map(sourceChoice)).map(item => renderChoice(item))}
          </ChartListGroup>
          {group("Ranked lists",rankedSources.map(sourceChoice),true)}
          <ChartListGroup label="Build and import" count={builders.length} searching={searching}>
            {builders.map(item => <button type="button" key={item.id} onClick={() => onBuilder(item.id)} title={item.description} className={rowClass}>{item.label}</button>)}
          </ChartListGroup>
          {group("Scans and watchlists",[...scanSources.map(sourceChoice),...scanLists.map(scanChoice)])}
          {group("Theme watchlists",themesChoices)}
          {group("Smart Money",[...smartSources.map(sourceChoice),...marketChoices])}
          {group("Saved setups",savedSetups.map(setupChoice))}
          <ChartListGroup label="Other screens" count={tools.length} searching={searching}>
            {tools.map(([label,path]) => <Link key={label} to={path} className={rowClass} onClick={onClose}>
              {label}<ExternalLink size={10} className="ms-1 inline" />
            </Link>)}
          </ChartListGroup>
        </div>
      ) : (
        <>
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
          <div className="space-y-1 rounded-md border border-primary/20 bg-primary/5 p-2.5">
            <h3 className="text-sm font-semibold">{selectedSource.label}</h3>
            <p className="text-xs text-muted-foreground">{selectedSource.help}</p>
            {status?.note && <p className="text-[11px] text-muted-foreground">{status.note}</p>}
            {rebuild && <button type="button" onClick={() => onBuilder(rebuild)} className="block text-xs font-medium text-primary hover:underline">
              Open builder to update list
            </button>}
            <button type="button" onClick={() => onBuilder("custom")} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
              <Settings2 size={12} /> Full custom list settings
            </button>
          </div>
          <section aria-label="Relative strength" className="space-y-2.5 rounded-md border border-border bg-card p-2.5">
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
          </section>
          <section aria-label="List filters" className="space-y-2 rounded-md border border-border bg-card p-2.5">
            <h4 className="text-xs font-medium text-primary">List filters</h4>
            <div className="space-y-2">
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <div><p className="mb-1 text-[11px] text-muted-foreground">RS line new high before price</p>{seg("rsNh", [["off", "Off"], ["20d", "20D"], ["6m", "6M"], ["any", "Any"]])}</div>
                <div><p className="mb-1 text-[11px] text-muted-foreground">New 52-week high within</p>{seg("nh52", [["off", "Off"], ["1w", "1W"], ["1m", "1M"], ["3m", "3M"]])}</div>
              </div>
              {num("maxFromHigh", "Max below the 52-week high", "%", 5, 50)}
              <div className="flex flex-wrap gap-4 text-[12.5px]">
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={st.stage2} onChange={(e) => up("stage2", e.target.checked)} />Stage 2 only</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={st.fundsAdding} onChange={(e) => up("fundsAdding", e.target.checked)} />Funds adding (13F)</label>
              </div>
            </div>
          </section>
          <section aria-label="List display" className="flex flex-wrap items-center gap-2.5 rounded-md border border-border bg-card p-2.5 text-[11px]">
            <label className="flex items-center gap-1.5 text-muted-foreground">Sections
              <SectionPicker value={st.sections} original={src === "saved"} onChange={mode => up("sections",mode)} />
            </label>
            <label className="flex items-center gap-1.5 text-muted-foreground">Sort
              <select value={st.sort} onChange={event => up("sort",event.target.value as ListSettings["sort"])}
                className="rounded border border-border bg-background px-1 py-0.5 text-foreground">
                <option value="list">List order</option><option value="rating">RS rating</option><option value="change">Today's change</option><option value="symbol">A–Z</option>
              </select>
            </label>
          </section>
        </div>
        <div className="shrink-0 space-y-2 border-t border-primary/20 bg-card p-2.5">
          <div className="flex items-center gap-2">
            <input aria-label="Setup name" value={name} onChange={event => setName(event.target.value)} placeholder="Setup name"
              className="h-7 min-w-0 flex-1 rounded border border-border bg-background px-2 text-xs" />
            <button type="button" disabled={!name.trim()} onClick={() => { onSaveSetup(name.trim(),src,st); setName(""); }}
              className="h-7 shrink-0 rounded border border-border px-2 text-xs disabled:opacity-40"><Star size={11} className="me-1 inline" />Save as setup</button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span role="status" className="text-[11px] text-muted-foreground">
              {status?.count ? status.count + " stocks match" : "No stocks match"}
            </span>
            <button onClick={() => setSt(DEFAULTS[src])} className="text-[12px] text-muted-foreground hover:text-foreground">Reset</button>
            <span className="flex-1" />
            <button type="button" disabled={!status?.count} onClick={() => onApply(src, st)}
              className="h-7 rounded-md bg-primary px-3 text-[12px] font-semibold text-primary-foreground hover:brightness-110 disabled:opacity-40">
              {src === source ? "Update list" : "Load list"}
            </button>
          </div>
        </div>
        </>
      )}
    </aside>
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

/** The chart view's chart for one stock, anywhere else in the app (the stock side panel): the same chart, data and
 *  notes as RS Alpha's chart view, without the list navigation and the details column. */
export function StockChartPane({ symbol, company = null, industry = null }: { symbol: string; company?: string | null; industry?: string | null }) {
  const row = useMemo(() => ({ ...chartStock(symbol, company, industry), rating: null, order: 0 }), [symbol, company, industry]);
  return <StockPane key={symbol} row={row} prev={null} next={null} onGo={() => {}} detailsWidth={0} detailsHandle={null} bulkIndexed
    compactPanels={false} maximized={false} onMaximize={() => {}} marked={false} onMark={() => {}} embedded />;
}

function StockPane({ row, prev, next, onGo, detailsWidth, detailsHandle, bulkIndexed, compactPanels, maximized, onMaximize, marked, onMark, embedded = false }: {
  row: ViewRow; prev: string | null; next: string | null; onGo: (d: number) => void; detailsWidth: number; detailsHandle: ReactNode; bulkIndexed: boolean;
  compactPanels: boolean; maximized: boolean; onMaximize: () => void; marked: boolean; onMark: () => void;
  /** inside another panel that already shows the name and price */
  embedded?: boolean;
}) {
  const symbol = row.symbol;
  const [bars, setBars] = useState<Bars | null>(null);
  const [spy, setSpy] = useState<Bars | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "none">("loading");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [earn, setEarn] = useState<EarnRow[]>([]);
  const [news, setNews] = useState<NewsItem[] | null>(null);
  const [history,setHistory] = useState<CatalystHistory | null>(() => readCatalystHistory(symbol));
  const [historyRange,setHistoryRange] = useState(() => history?.days ?? 183);
  const [scanning,setScanning] = useState(false);
  const [scanError,setScanError] = useState(false);
  const scanInFlight = useRef(false);
  const autoAttempts = useRef(0);
  const [tab, setTab] = useState<"story" | "earnings" | "news">(() => store.raw("cv-tab", "story"));
  const bulkNews = useQuery({ queryKey:["chart-bulk-news-symbol",symbol], queryFn:() => bulkCatalystNews(symbol),
    enabled:true, staleTime:60_000 }); // per-stock backfills fill the same index even when the market scan hasn't run
  // ---- this stock's six months of Massive news, on demand ----
  const [stockFill,setStockFill] = useState<StockBackfill | null>(null);
  const [stockFilling,setStockFilling] = useState(false);
  const queryClientPane = useQueryClient();
  useEffect(() => { let live = true; setStockFill(null);
    void stockNewsBackfill(symbol,false).then(s => { if (live) setStockFill(s); }).catch(() => {});
    return () => { live = false; }; }, [symbol]);
  const fillStock = useCallback(async () => {
    setStockFilling(true);
    try {
      for (let i = 0; i < 12; i++) {
        const s = await stockNewsBackfill(symbol,true);
        setStockFill(s);
        if (s.error || s.status === "complete") break;
        // waiting for the allowance or a failed page: try again shortly (5 calls a minute on the free plan)
        await new Promise(res => setTimeout(res, s.message ? 15_000 : 1_000));
      }
    } catch (e) { setStockFill(o => ({ ...(o ?? { status:"idle" }), error:e instanceof Error ? e.message : String(e) })); }
    finally { setStockFilling(false); void queryClientPane.invalidateQueries({ queryKey:["chart-bulk-news-symbol",symbol] }); }
  }, [symbol,queryClientPane]);
  const filings = useChartFilings(symbol,state === "ready",tab === "story");
  const company = row.company ?? quote?.name ?? null;
  const liveBars = useMemo(() => withLiveCandle(bars, quote), [bars, quote]);
  const latestMove = useMemo(() => {
    if (!liveBars || liveBars.d.length < 2) return null;
    const last = liveBars.d.length - 1;
    const date = liveBars.d[last], today = nyNow().date;
    const prior = liveBars.c[last - 1];
    if (date < prevTradingDay(today) || date > today || !(prior > 0)) return null;
    return Math.max(Math.abs(liveBars.c[last] / prior - 1), Math.abs(liveBars.o[last] / prior - 1)) >= 0.10 ? date : null;
  },[liveBars]);
  const [recentDay,setRecentDay] = useState<string | null>(null);
  useEffect(() => {
    if (!latestMove) { setRecentDay(null); return; }
    const timer = window.setTimeout(() => setRecentDay(latestMove),4500);
    return () => window.clearTimeout(timer);
  },[latestMove]);
  const recentNews = useQuery({
    queryKey:["chart-recent-catalysts",symbol,recentDay], enabled:recentDay != null,
    queryFn:() => scanRecentCatalystNews(symbol,company), staleTime:10 * 60_000, retry:false,
    refetchInterval:10 * 60_000,
  });
  const liveNews = useMemo(() => [...(news ?? []), ...(recentNews.data?.items ?? []), ...(bulkNews.data ?? [])],
    [news,recentNews.data,bulkNews.data]);
  const appearances = useMemo(() => chartIssuerAppearances(
    [...liveNews,...(history?.news ?? [])],history?.appearances ?? [],symbol,company,
  ),[symbol,company,liveNews,history]);
  const companyCatalysts = useMemo(() => {
    // the scan's saved sources are read together with today's news, filings and earnings rows (one note per report)
    const raw = !!history?.filings || !!history?.news;
    const current = chartCatalysts([...liveNews,...(history?.news ?? [])],
      [...filings,...(raw ? history?.filings ?? [] : [])],earn,{symbol,company}).filter(isChartCatalyst);
    if (raw) return current;
    const seen = new Set(current.map(event => `${event.date}:${event.title.toLowerCase()}`));
    return [...current,...(history?.events ?? []).filter(event => !seen.has(`${event.date}:${event.title.toLowerCase()}`))];
  },[liveNews,filings,earn,history,symbol,company]);
  // ---- big moves without company news: did the industry or the whole market move too, and what was the story? ----
  const quietDays = useMemo(() => {
    if (!bars || bars.c.length < 3) return [] as string[];
    const from = new Date(Date.now() - 183 * 864e5).toISOString().slice(0,10);
    const companySessions = new Set(companyCatalysts.map(c => c.timing === "After the close" || !isTradingDay(c.date) ? nextTradingDay(c.date) : c.date));
    const days: { d: string; m: number }[] = [];
    for (let i = 1; i < bars.c.length; i++) {
      if (bars.d[i] < from || !(bars.c[i - 1] > 0)) continue;
      const m = (bars.c[i] / bars.c[i - 1] - 1) * 100, gap = (bars.o[i] / bars.c[i - 1] - 1) * 100;
      if ((Math.abs(m) >= 4 || Math.abs(gap) >= 3) && !companySessions.has(bars.d[i])) days.push({ d: bars.d[i], m: Math.max(Math.abs(m), Math.abs(gap)) });
    }
    return days.sort((a, b) => b.m - a.m).slice(0, 15).map(x => x.d).sort();
  }, [bars, companyCatalysts]);
  const [sectorDays, setSectorDays] = useState<SectorDay[]>([]);
  const quietKey = quietDays.join(",");
  useEffect(() => {
    if (!quietDays.length || scanning) return;
    let live = true;
    const h = window.setTimeout(() => {
      void supabase.functions.invoke("portfolio-live", { body: { action: "chart-sector-days", symbol, dates: quietDays } })
        .then(({ data }) => { if (live && Array.isArray(data?.days)) setSectorDays(data.days); }).catch(() => {});
    }, 3500);
    return () => { live = false; window.clearTimeout(h); };
  }, [symbol, quietKey, scanning]); // eslint-disable-line react-hooks/exhaustive-deps
  const catalysts = useMemo(() => [...companyCatalysts,
    ...appearances.filter(event => event.date <= nyNow().date).map(appearanceCatalyst),
    ...sectorDays
    .filter(x => quietDays.includes(x.date)).flatMap(x => sectorEvent(symbol,x))], [companyCatalysts,appearances,sectorDays,symbol,quietDays]);
  const recentCatalystFound = latestMove != null && companyCatalysts.some(event =>
    (event.timing === "After the close" || !isTradingDay(event.date) ? nextTradingDay(event.date) : event.date) === latestMove);
  const findCatalysts = useCallback(async (days: number) => {
    if (scanInFlight.current) return;
    scanInFlight.current = true;
    setScanning(true); setScanError(false);
    try { setHistory(await scanCatalystHistory(symbol,company,days)); }
    catch { setScanError(true); }
    finally { scanInFlight.current = false; setScanning(false); }
  }, [symbol,company]);
  // Debounce briefly when browsing the list. Retry partial coverage within the providers' cooldowns.
  useEffect(() => {
    if (scanning || autoAttempts.current >= 2) return;
    const current = history?.scannerVersion === CHART_CATALYST_SCANNER_VERSION && history.to === nyNow().date && history.days != null;
    const newsIncomplete = current && history.checked < history.total;
    if (current && !newsIncomplete && !history.filingsLimited && !history.stale && !scanError) return;
    const cooldown = scanError || newsIncomplete ? 10 * 60_000 : 60 * 60_000;
    const wait = scanError ? cooldown : current && history.appearances != null ? Math.max(3000, (history.attemptedAt ?? 0) + cooldown - Date.now()) : 3000;
    const timer = window.setTimeout(() => {
      autoAttempts.current++;
      void findCatalysts(history?.days ?? 183);
    },wait);
    return () => window.clearTimeout(timer);
  }, [findCatalysts,history,scanError,scanning]);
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

  const last = bars?.c.at(-1) ?? null;
  const price = quote?.price ?? last, base = quote?.price != null ? quote.prevClose : bars && bars.c.length > 1 ? bars.c[bars.c.length - 2] : null;
  const chg = price != null && base ? (price / base - 1) * 100 : null;
  const plan = nextEarnings(earn);
  const today = nyNow().date;
  const nextDate = plan?.date ?? (row.nextReport && row.nextReport >= today && !earn.some(report => report.date === row.nextReport && hasReportedEarnings(report)) ? row.nextReport : null);
  const upcoming = nextDate && /^\d{4}-\d{2}-\d{2}$/.test(nextDate) && Number.isFinite(Date.parse(nextDate)) && Date.parse(nextDate) - Date.parse(today) < 365 * 864e5
    ? {date:nextDate,timing:plan ? bellText(plan.bell) : "Time unavailable",epsEstimate:plan?.epsEstimate,revenueEstimate:plan?.revenueEstimate} : undefined;
  const summaries = useMemo(() => earningsSummaries(earn, bars), [earn, bars]);
  const markers: ProMarker[] = useMemo(() => {
    const byDate = new Map<string, ProMarker>();
    for (const e of earn.filter(hasReportedEarnings)) {
      const date = e.verified?.reportDate ?? e.date;
      if (date <= today) byDate.set(date,{ date,label:"E",title:`Earnings ${date}`,summary:summaries.get(e.date),
        reportHour:e.hour,lookupReport:e.epsActual == null || e.revenueActual == null || e.epsEstimate == null || e.revenueEstimate == null });
    }
    const fromRows = [...byDate.values()];
    // older reports the earnings feed no longer lists: their results release (filing or press release) marks the day
    const near = (d: string) => fromRows.some((m) => Math.abs(Date.parse(m.date) - Date.parse(d)) <= 3 * 864e5);
    const fromReleases = new Map<string, ProMarker>();
    for (const c of catalysts) if (c.kind === "Earnings" && c.date <= today && !near(c.date) && !fromReleases.has(c.date)) {
      const reportHour = c.timing === "After the close" ? "amc" : c.timing === "Before the open" ? "bmo" : null;
      const summary = bars ? historicalEarningsSummary(c.date,reportHour,bars) : undefined;
      fromReleases.set(c.date,{ date:c.date,label:"E",title:`Earnings ${c.date}`,reportHour,lookupReport:true,summary });
    }
    return [...fromRows, ...fromReleases.values()];
  }, [earn,today,summaries,catalysts,bars]);
  // ---- upcoming events: the company's own words in loaded news and filings, a web search, and the IPO lock-up ----
  const [webUpcoming, setWebUpcoming] = useState<FutureEvent[] | null>(null);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  useEffect(() => {
    setWebUpcoming(null); setSearchNote(null);
    let live = true;
    const h = window.setTimeout(() => {
      void supabase.functions.invoke("portfolio-live", { body: { action: "chart-upcoming", symbol, company: row.company ?? null } })
        .then(({ data }) => {
          if (!live) return;
          setWebUpcoming(Array.isArray(data?.events) ? data.events : []);
          const until = typeof data?.searchUntil === "number" ? new Date(data.searchUntil).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) : null;
          setSearchNote(data?.search === "unavailable" ? `Web search unavailable today: the free daily allowance is used up${until ? ` (it resets at ${until} ET)` : ""}. Showing dates from the news and filings only.`
            : data?.search === "failed" ? "The web search didn't answer this time. Showing dates from the news and filings only." : null);
        }).catch(() => { if (live) setWebUpcoming([]); });
    }, 2500); // only once the list rests on the stock
    return () => { live = false; window.clearTimeout(h); };
  }, [symbol]); // eslint-disable-line react-hooks/exhaustive-deps
  const future = useMemo(() => {
    const about = mentions({ symbol, company: row.company ?? quote?.name ?? null });
    const dayOf = (t: number | null) => (t ? nyNow(new Date(t * 1000)).date : today);
    const sources = [...(news ?? []), ...(bulkNews.data ?? []), ...(history?.news ?? [])].filter((n) => about(n.headline))
      .map((n) => ({ title: n.headline, text: n.summary ?? "", source: n.source || "News", url: n.url, published: dayOf(n.time) }));
    for (const f of [...filings, ...(history?.filings ?? [])]) if (f.text) sources.push({ title: "", text: f.text, source: `SEC ${f.form ?? "8-K"} filing`, url: f.url ?? "", published: f.date });
    const all: FutureEvent[] = [...futureEvents(sources, today), ...(webUpcoming ?? []),
      ...appearances.filter(event => event.date > today).map(event => ({ ...event, kind:appearanceKind, exact:true }))];
    // a stock that listed in the last ~6 months: the usual 180-day lock-up
    if (bars && bars.d.length > 5 && bars.d.length < 130) { const l = lockupEvent(bars.d[0], today); if (l) all.push(l); }
    const out: FutureEvent[] = [];
    for (const e of all.sort((a, b) => Number(!!b.exact) - Number(!!a.exact) || Number(!!b.url) - Number(!!a.url))) {
      if (e.kind === "Earnings" && upcoming && Math.abs(Date.parse(e.date) - Date.parse(upcoming.date)) <= 5 * 864e5) continue; // already on the chart
      if (out.some((x) => x.kind === e.kind && (e.kind === appearanceKind ? x.date === e.date && x.title === e.title : Math.abs(Date.parse(x.date) - Date.parse(e.date)) <= 3 * 864e5))) continue;
      out.push(e);
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }, [news, bulkNews.data, history, filings, webUpcoming, appearances, bars, today, upcoming?.date, symbol, row.company, quote?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const action = "inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded border border-border px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground";
  const menuLink = "flex items-center gap-2 rounded px-2 py-1.5 hover:bg-accent";

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 px-2 pt-1.5 pb-1.5">
        <header aria-label="Selected stock" className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {embedded ? <div className="flex-1" /> : <div className="min-w-[min(100%,12rem)] flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="shrink-0 font-mono text-xl font-bold leading-tight">{symbol}</h2>
              <MarkStock symbol={symbol} marked={marked} onClick={onMark} shortcut />
              <p className="shrink-0 font-mono text-[13px] tabular-nums">
                <span className="text-base">{price != null ? price.toFixed(2) : "—"}</span> <span style={{ color:tone(chg) }}>{pct(chg,2)}</span>
              </p>
            </div>
            {!maximized && (row.company || row.industry) && <p className="truncate text-[11px] leading-4 text-muted-foreground"
              title={[row.company,row.industry].filter(Boolean).join(" · ")}>
              {row.company}{row.company && row.industry && <span className="mx-1.5 text-muted-foreground/50">·</span>}
              {row.industry && <span className="text-primary">{row.industry}</span>}
            </p>}
          </div>}
          <div className="flex flex-wrap items-center gap-1">
            {!maximized && <>
              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" className={action} aria-label="Catalyst scan" title="Find past catalysts">
                    {scanning ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
                    <span className={scanError ? "text-destructive" : undefined}>{scanError ? "Scan failed" : scanning ? "Scanning…" : "News scan"}</span>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" aria-label="Catalyst scan" className="w-72 max-w-[calc(100vw-1rem)] space-y-2 p-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select aria-label="Catalyst scan history" value={historyRange} onChange={event => setHistoryRange(Number(event.target.value))}
                      className="h-7 rounded border border-border bg-background px-1.5">
                      <option value={183}>6 months</option><option value={365}>1 year</option><option value={730}>2 years</option>
                    </select>
                    <button type="button" className={action} disabled={scanning} onClick={() => void findCatalysts(historyRange)}>
                      {scanning ? "Scanning news…" : "Find past catalysts"}
                    </button>
                  </div>
                  <div className="space-y-1 border-t border-border/60 pt-2">
                    <button type="button" className={action} disabled={stockFilling} onClick={() => void fillStock()}
                      title={"Read every Massive headline about " + symbol + " from the last six months into the market news index (the same as the market-wide backfill, for this stock only)."}>
                      {stockFilling ? <><Loader2 size={12} className="animate-spin" />Backfilling {stockFill?.percent ?? 0}%</> : "Backfill 6 months · " + symbol}
                    </button>
                    <p role="status" className={stockFill?.error ? "text-destructive" : "text-muted-foreground"}>
                      {stockFill?.error ?? (stockFill?.status === "complete" ? `Done: ${stockFill.articles ?? 0} articles read, ${stockFill.matches ?? 0} kept as possible catalysts.`
                        : stockFill?.message ?? (stockFill?.status === "running" ? `Part done (${stockFill.percent ?? 0}%). Press again to continue.` : "Not back-filled yet."))}
                    </p>
                  </div>
                  {latestMove && !recentCatalystFound && <p role="status" className="rounded border border-primary/20 bg-primary/5 p-2 text-muted-foreground">
                    {recentNews.isFetching || recentDay == null ? "Checking recent news for the sharp price move…"
                      : recentNews.isError || recentNews.data?.partial ? "Recent news coverage is incomplete for the sharp move on " + latestMove + "."
                      : "No verified company catalyst found for the sharp move on " + latestMove + "."}
                  </p>}
                  {scanError ? <p role="status" className="text-destructive">Historical search failed. Try again.</p>
                    : history && <p role="status" className="text-muted-foreground">
                      {history.events.length} catalyst events · {history.from} to {history.to}
                      {history.stale && " · includes saved results"}
                      {history.checked < history.total && <span title={history.incomplete?.map(slice => slice.from + " to " + slice.to + " · " + slice.reason).join("\n")}>
                        {" · " + history.checked + "/" + history.total + " news windows checked"}</span>}
                      {history.filingsLimited && (history.undescribed ? " · " + history.undescribed + " SEC filings lack descriptions" : " · limited filing coverage")}
                    </p>}
                </PopoverContent>
              </Popover>
              {!embedded && <><Popover>
                <PopoverTrigger asChild><button type="button" className={action}>Research <ChevronDown size={12} /></button></PopoverTrigger>
                <PopoverContent align="end" aria-label="Stock research" className="w-44 p-1 text-xs">
                  <a href={"https://www.tradingview.com/chart/?symbol=" + encodeURIComponent(symbol)} target="_blank" rel="noreferrer" className={menuLink}><ExternalLink size={12} />TradingView</a>
                  <Link to={"/lens?symbol=" + symbol} className={menuLink}><GraduationCap size={12} />Fundamentals</Link>
                  <Link to={"/minervini?symbol=" + symbol} className={menuLink}><Trophy size={12} />Minervini</Link>
                  <Link to={"/portfolio?add=" + symbol} className={menuLink}><Briefcase size={12} />Portfolio</Link>
                </PopoverContent>
              </Popover>
              <div role="group" aria-label="Move through the stock list" className="flex gap-0.5">
                <button type="button" onClick={() => onGo(-1)} disabled={!prev} aria-label={prev ? "Previous stock " + prev : "Previous stock"}
                  title={prev ? "Previous · " + prev : "Previous stock"} className={action + " px-1.5 disabled:opacity-30"}><ArrowLeft size={13} /></button>
                <button type="button" onClick={() => onGo(1)} disabled={!next} aria-keyshortcuts="D" aria-label={next ? "Next stock " + next : "Next stock"}
                  title={next ? "Next · " + next + " (D)" : "Next stock"} className={action + " px-1.5 disabled:opacity-30"}><ArrowRight size={13} /></button>
              </div></>}
            </>}
            {!embedded && <button type="button" className={action + " border-primary/40 px-1.5 text-primary"} aria-pressed={maximized} onClick={onMaximize}
              title={maximized ? "Restore chart layout" : "Maximize chart"} aria-label={maximized ? "Restore chart layout" : "Maximize chart"}>
              {maximized ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}
            </button>}
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-border bg-card p-1">
          {state === "ready" && bars ? <ProChart symbol={symbol} daily={liveBars ?? bars} spy={spy} markers={markers} catalysts={catalysts} upcoming={upcoming} levels={dark} compactPanels={compactPanels} maximized={maximized} future={future} className="h-full" />
            : <p className="m-auto flex items-center gap-2 text-sm text-muted-foreground">{state === "none" ? `No daily prices for ${symbol}.` : <><Loader2 size={14} className="animate-spin" />Loading prices…</>}</p>}
        </div>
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
              <UpcomingList events={future} loading={webUpcoming === null} note={searchNote} />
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
  const head = x.headlines.find((h) => h.about === (sector ? "group" : "market"));
  const story = x.driver ?? (head ? { title: head.title, summary: "", url: head.url } : null);
  return [{
    date: x.date, kind: sector ? "Sector move" : "Market move", color: sector ? "#c084fc" : "#94a3b8",
    title: sector ? `${x.group ?? "Industry"} stocks also ${dir > 0 ? "rose" : "fell"}` : `Major indexes also ${dir > 0 ? "rose" : "fell"}`,
    detail: [facts, story?.title && `Related coverage: ${story.title}`, story?.summary].filter(Boolean).join(" · "),
    source: x.driver ? "Related market coverage" : head?.source ?? "Daily prices",
    url: story?.url ?? undefined, priority: 1,
  }];
}
