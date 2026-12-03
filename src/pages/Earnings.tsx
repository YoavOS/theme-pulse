import { CalendarFinancialPreviews, EarningsLogoPreview } from "@/components/earnings/EarningsLogoPreview";
import type { QuarterReport } from "@/lib/quarterConsensus";
import { scanEarningsWithCoverage } from "@/lib/earningsCoverage";
import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft, RefreshCw, Loader2, TrendingUp, Sparkles,
  Filter as FilterIcon, Clock, ChevronLeft, ChevronRight, CircleAlert, Info, Download,
  Sunrise, Sun, Moon, CircleDashed,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import EarningsCalendarBoard from "@/components/earnings/EarningsCalendarBoard";
import EarningsAnalysisPanel from "@/components/earnings/EarningsAnalysisPanel";
import { EarningsGapDriver } from "@/components/earnings/EarningsGapDriver";
import { openingGapContext, type EarningsAnalysisContext } from "@/lib/earningsAnalysis";
import { isTradingDay, nextTradingDay, nyNow } from "@/lib/portfolio/engine";
import { ChartButton } from "@/components/chart/ChartButton";
import { EarningsCompanyLogo } from "@/components/earnings/EarningsCompanyLogo";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const exportDay = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const calendarStart = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const calendarDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const toolbarButton = "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-muted/30 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:opacity-40";
const filterSelect = "h-8 rounded-md border border-border bg-background px-2 text-foreground";

// Types matching the two edge functions
// ────────────────────────────────────────────────────────────────────
type CalendarWindow = "today" | "next" | "week";
const calendarLabels = { today: "Today", next: "Next Session", week: "This Week" } as const;
function daysFrom(date: string, n: number) {
  return new Date(Date.parse(date + "T00:00:00Z") + n * 86400_000).toISOString().slice(0, 10);
}
function calendarRange(window: CalendarWindow, weekOffset: number) {
  const { date } = nyNow();
  if (window === "next") {
    const next = nextTradingDay(date);
    return { date: next, endDate: next };
  }
  if (window === "week") {
    const weekday = new Date(date + "T00:00:00Z").getUTCDay();
    const monday = daysFrom(date, -((weekday + 6) % 7) + weekOffset * 7);
    return { date: monday, endDate: daysFrom(monday, 6) };
  }
  return { date, endDate: date };
}

interface TodayRow {
  verified?: EarningsAnalysisContext["verified"];
  symbol: string;
  company: string | null;
  sector?: string | null;
  marketCap: number | null;
  reportTime: "BMO" | "AMC" | "DMH" | null;
  epsEstimate: number | null;
  epsActual: number | null;
  revenueEstimate: number | null;
  revenueActual: number | null;
  currentPrice: number | null;
  previousClose: number | null;
  quoteTime?: number | null;
  gapPct: number | null;
  date: string;
}

interface GapperRow {
  symbol: string;
  company: string | null;
  reportDate: string;
  reactionDate?: string | null;
  reportTime: "BMO" | "AMC" | "DMH" | null;
  gapPct: number;
  prevClose: number;
  openPrice: number;
  marketCap: number | null;
  sector: string | null;
  industry?: string | null;
  epsEstimate: number | null;
  epsActual: number | null;
  epsSurprisePct: number | null;
  revenueEstimate: number | null;
  revenueActual: number | null;
  revenueSurprisePct: number | null;
  rsRating: number | null;
  aiAnalysis?: string | null;
}

// ────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────
const fmtMcap = (m: number | null) => {
  if (m === null) return "—";
  if (m >= 1e12) return `${(m / 1e12).toFixed(2)}T`;
  if (m >= 1e9) return `${(m / 1e9).toFixed(1)}B`;
  if (m >= 1e6) return `${(m / 1e6).toFixed(0)}M`;
  return m.toFixed(0);
};
const fmtRev = (r: number | null) => {
  if (r === null) return "—";
  if (r >= 1e9) return `$${(r / 1e9).toFixed(2)}B`;
  if (r >= 1e6) return `$${(r / 1e6).toFixed(1)}M`;
  return `$${r.toFixed(0)}`;
};
const fmtPct = (n: number | null, dp = 2) => n === null || n === undefined ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(dp)}%`;
const gapColor = (g: number | null) => {
  if (g === null) return "text-muted-foreground";
  if (g >= 5) return "text-[hsl(222,82%,71%)]";
  if (g > 0) return "text-[hsl(222,82%,71%)]";
  if (g <= -5) return "text-destructive";
  if (g < 0) return "text-[hsl(330,72%,58%)]";
  return "text-muted-foreground";
};
const reportTimeBadge = (t: TodayRow["reportTime"]) => {
  if (t === "BMO") return <span className="rounded border border-[hsl(40,80%,55%)]/40 bg-[hsl(40,80%,55%)]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[hsl(40,90%,60%)]" title="Before Market Open">BMO</span>;
  if (t === "AMC") return <span className="rounded border border-[hsl(280,70%,60%)]/40 bg-[hsl(280,70%,60%)]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[hsl(280,80%,70%)]" title="After Market Close">AMC</span>;
  if (t === "DMH") return <span className="rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground" title="During Market Hours">DMH</span>;
  return <span className="text-[10px] text-muted-foreground">—</span>;
};

// Report-time switch: same colours as the BMO / AMC badges.
type TimeFilter = "all" | "BMO" | "DMH" | "AMC" | "TBA";
const TIME_OPTIONS: { id: TimeFilter; label: string; short: string; title: string; Icon?: typeof Sun; on: string }[] = [
  { id: "all", label: "All", short: "All", title: "All report times", on: "bg-primary/15 text-primary" },
  { id: "BMO", label: "Before open", short: "BMO", title: "Before the market opens", Icon: Sunrise, on: "bg-[hsl(40,80%,55%)]/15 text-[hsl(40,90%,62%)]" },
  { id: "DMH", label: "During session", short: "DMH", title: "During market hours", Icon: Sun, on: "bg-foreground/10 text-foreground" },
  { id: "AMC", label: "After close", short: "AMC", title: "After the market closes", Icon: Moon, on: "bg-[hsl(280,70%,60%)]/15 text-[hsl(280,80%,74%)]" },
  { id: "TBA", label: "Unannounced", short: "TBA", title: "Time not announced yet", Icon: CircleDashed, on: "bg-muted text-foreground" },
];
const matchesTime = (t: TodayRow["reportTime"], f: TimeFilter) => f === "all" || (f === "TBA" ? t == null : t === f);

// ────────────────────────────────────────────────────────────────────
// Page
// ────────────────────────────────────────────────────────────────────
type Scope = "qualified" | "all";

export default function Earnings() {
  // shared filters
  const [scope, setScope] = useState<Scope>("all");
  const [minMcap, setMinMcap] = useState<number>(0);
  const [reportTimeFilter, setReportTimeFilter] = useState<TimeFilter>("all");

  // today
  const [today, setToday] = useState<TodayRow[]>([]);
  const [todayLoading, setTodayLoading] = useState(false);
  const todayRequest = useRef(0);
  const [todayError,setTodayError] = useState<string|null>(null);
  const [coverage,setCoverage] = useState<{calendarTotal:number;excludedByUniverse:number;excludedByMarketCap:number;unknownMarketCap:number;source:string;fetchedAt:string;warnings:string[]}|null>(null);
  const [calendarWindow, setCalendarWindow] = useState<CalendarWindow>("week");
  const [weekOffset, setWeekOffset] = useState(0);
  const [calendarView, setCalendarView] = useState<"calendar" | "table">("calendar");
  const [reportedRange, setReportedRange] = useState<{ date: string; endDate: string } | null>(null);

  const lastVisibleDate = reportedRange && calendarWindow === "week"
    ? today.reduce((last, row) => row.date > last ? row.date : last, daysFrom(reportedRange.endDate, -2))
    : reportedRange?.endDate;

  // historical
  const [lookbackDays, setLookbackDays] = useState<number>(60);
  const [minGap, setMinGap] = useState<number>(10);
  const [enableAi, setEnableAi] = useState<boolean>(false);
  const [gappers, setGappers] = useState<GapperRow[]>([]);
  const [gappersLoading, setGappersLoading] = useState(false);
  const [gapBackfill, setGapBackfill] = useState(false);
  const [missingGapPairs, setMissingGapPairs] = useState(0);
  const [unverifiedGapTiming, setUnverifiedGapTiming] = useState(0);
  const gapRequest = useRef<AbortController | null>(null);
  useEffect(() => () => gapRequest.current?.abort(), []);

  // AI panel
  const [analysisCtx, setAnalysisCtx] = useState<EarningsAnalysisContext | null>(null);
  const openReport = (r: TodayRow) => setAnalysisCtx({
    symbol: r.symbol, company: r.company, reportDate: r.date, reportTime: r.reportTime,
    moveKind: "quote", gapPct: r.gapPct, verified: r.verified,
    calendarFigures: { epsActual: r.epsActual, epsEstimate: r.epsEstimate, revenueActual: r.revenueActual, revenueEstimate: r.revenueEstimate },
    epsSurprisePct: r.epsActual != null && r.epsEstimate != null && Math.abs(r.epsEstimate) > 0.01
      ? (r.epsActual - r.epsEstimate) / Math.abs(r.epsEstimate) * 100 : null,
    revenueSurprisePct: r.revenueActual != null && r.revenueEstimate != null && r.revenueEstimate > 0
      ? (r.revenueActual - r.revenueEstimate) / r.revenueEstimate * 100 : null,
  });

  // Build the universe array when scope = qualified
  const fetchUniverse = useCallback(async (): Promise<string[] | null> => {
    if (scope !== "qualified") return null;
    const symbols:string[]=[];
    for(let from=0;;from+=1000){
      const {data,error}=await supabase.from("qualified_rs_universe").select("symbol").order("symbol").range(from,from+999);
      if(error)throw new Error("Could not load the RS universe. Choose Full Market or retry.");
      symbols.push(...(data??[]).map(r=>String(r.symbol).toUpperCase()));
      if(!data || data.length<1000)break;
    }
    return symbols;
  }, [scope]);

  const loadToday = useCallback(async (enrich=false) => {
    const requestId=++todayRequest.current;
    const { date, endDate } = calendarRange(calendarWindow, weekOffset);
    setReportedRange({ date, endDate });
    setTodayLoading(true); setTodayError(null); setToday([]); setCoverage(null);
    try {
      const universe = await fetchUniverse();
      const { data, error } = await supabase.functions.invoke("earnings-calendar", {
        body: { date, endDate, minMarketCap: minMcap, universe, verifyTiming: enrich, enrich: enrich && calendarWindow === "today" },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if(requestId!==todayRequest.current)return;
      setCoverage(data?.coverage??null);
      setToday(Array.isArray(data?.rows) ? data.rows : []);
      if (!enrich) {
        setTodayLoading(false);
        const verified = await supabase.functions.invoke("earnings-calendar", {
          body: { date, endDate, minMarketCap: minMcap, universe, verifyTiming: true },
        }).catch(() => null);
        if (requestId === todayRequest.current && verified && !verified.error && Array.isArray(verified.data?.rows)) {
          setToday(verified.data.rows);
          setCoverage(verified.data.coverage ?? null);
        }
      }
    } catch (e: any) {
      if(requestId===todayRequest.current) { setTodayError(e?.message ?? "Failed to load today's earnings"); toast.error(e?.message ?? "Failed to load today's earnings"); }
    } finally {
      if(requestId===todayRequest.current)setTodayLoading(false);
    }
  }, [fetchUniverse, minMcap, calendarWindow, weekOffset]);

  const loadGappers = useCallback(async () => {
    gapRequest.current?.abort();
    const controller = new AbortController();
    gapRequest.current = controller;
    setGappersLoading(true);
    setGapBackfill(false);
    try {
      const universe = await fetchUniverse();
      if (controller.signal.aborted) return;
      type Result = { rows: GapperRow[]; diagnostics?: { missingReactionBars?: number; unconfirmedTiming?: number; coverageRetryMs?: number | null; missingMarketSessions?: number } };
      await scanEarningsWithCoverage<Result>({
        lookbackDays, minGapPct: minGap, minMarketCap: minMcap, universe, enableAi, maxAiRows: 10, fillMissingPrices: true,
      }, controller.signal, data => {
        setGappers(data.rows);
        setMissingGapPairs(data.diagnostics?.missingReactionBars ?? 0);
        setUnverifiedGapTiming(data.diagnostics?.unconfirmedTiming ?? 0);
      }, () => setGapBackfill(true), (first, next) => {
        const analysis = new Map(first.rows.filter(row => row.aiAnalysis).map(row => [
          [row.symbol, row.reportDate, row.reportTime, row.gapPct].join(":"), row.aiAnalysis,
        ]));
        return {...next, rows: next.rows.map(row => ({
          ...row, aiAnalysis: analysis.get([row.symbol, row.reportDate, row.reportTime, row.gapPct].join(":")),
        }))};
      });
    } catch (e: any) {
      if (!controller.signal.aborted) toast.error(e?.message ?? "Failed to load historical gappers");
    } finally {
      if (!controller.signal.aborted) { setGappersLoading(false); setGapBackfill(false); }
    }
  }, [fetchUniverse, lookbackDays, minGap, minMcap, enableAi]);

  // Cost-saving: load once on mount; no 5-minute auto-refresh.
  useEffect(() => {
    void loadToday();
    return () => { ++todayRequest.current; };
  }, [loadToday]);

  // Filtered today rows by reportTime
  const filteredToday = useMemo(() => {
    if (reportTimeFilter === "all") return today;
    return today.filter(r => matchesTime(r.reportTime, reportTimeFilter));
  }, [today, reportTimeFilter]);
  const timeCounts = useMemo(() => Object.fromEntries(TIME_OPTIONS.map(o => [o.id, today.filter(r => matchesTime(r.reportTime, o.id)).length])) as Record<TimeFilter, number>, [today]);

  // ── Export helpers ──
  const exportSymbols = async (symbols: string[], fileLabel: string) => {
    if (symbols.length === 0) {
      toast.info("Nothing to export.");
      return;
    }
    const copy = navigator.clipboard?.writeText(symbols.join(",")).then(() => true, () => false);
    const blob = new Blob([symbols.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Earnings_${fileLabel}_${symbols.length}tickers.txt`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
    if (await copy) toast.success("Copied " + symbols.length + " symbols and downloaded the TradingView watchlist.");
    else toast.success("Downloaded the TradingView watchlist with " + symbols.length + " symbols.");
  };

  const exportDates = [...new Set(filteredToday.map(row => row.date))].sort();
  const exportCalendar = (date?: string) => {
    const rows = date ? filteredToday.filter(row => row.date === date) : filteredToday;
    const symbols = [...new Set(rows.map(row => row.symbol))];
    return exportSymbols(symbols, date ? "Calendar_Day_" + date : "Calendar_" + (reportedRange?.date ?? ""));
  };

  // ────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-background">
      <main className="mx-auto w-full max-w-[1920px] space-y-5 px-2 py-4 sm:px-4 lg:py-6">
        <section aria-labelledby="earnings-calendar-title" className="rounded-xl border border-border bg-card sm:mx-[max(0px,calc(3.5vw_-_1rem))]">
          <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 pb-3 pt-4 sm:px-5">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <Link to="/" className={toolbarButton + " w-8 p-0"} aria-label="Back to Dashboard" title="Back to Dashboard">
                <ArrowLeft size={15} />
              </Link>
              <h1 id="earnings-calendar-title" className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">Earnings Calendar</h1>
              <div role="group" aria-label="Earnings view" className="flex gap-1.5">
                {(["calendar", "table"] as const).map(view => <button type="button" key={view} aria-pressed={calendarView === view}
                  onClick={() => setCalendarView(view)}
                  className={"rounded-md px-3 py-1.5 text-xs font-semibold transition-colors " + (calendarView === view ? "bg-primary/20 text-primary" : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground")}>
                  {view === "calendar" ? "Calendar" : "Table"}
                </button>)}
              </div>
              <a href="#earnings-gappers" className="rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">Gappers</a>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex h-8 items-center rounded-md border border-border bg-muted/30 text-xs">
                {calendarWindow === "week" && <button type="button" aria-label="Previous week" disabled={todayLoading}
                  onClick={() => setWeekOffset(n => n - 1)} className="grid h-full w-7 place-items-center rounded-l-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40">
                  <ChevronLeft size={14} />
                </button>}
                <span className="whitespace-nowrap px-1.5 font-medium tabular-nums text-foreground" aria-live="polite">
                  {reportedRange && reportedRange.date !== lastVisibleDate && calendarStart.format(Date.parse(reportedRange.date)) + " – "}
                  {lastVisibleDate ? calendarDate.format(Date.parse(lastVisibleDate)) : calendarLabels[calendarWindow]}
                </span>
                {calendarWindow === "week" && <button type="button" aria-label="Next week" disabled={todayLoading}
                  onClick={() => setWeekOffset(n => n + 1)} className="grid h-full w-7 place-items-center rounded-r-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40">
                  <ChevronRight size={14} />
                </button>}
              </div>

              <div role="radiogroup" aria-label="Report time" className="flex h-8 items-center gap-0.5 rounded-md border border-border bg-muted/30 p-0.5 text-xs">
                {TIME_OPTIONS.filter(o => o.id !== "TBA" || timeCounts.TBA > 0 || reportTimeFilter === "TBA").map(({ id, label, short, title, Icon, on }) => {
                  const active = reportTimeFilter === id;
                  return <button key={id} type="button" role="radio" aria-checked={active} title={`${title} · ${timeCounts[id]} ${timeCounts[id] === 1 ? "report" : "reports"}`}
                    onClick={() => setReportTimeFilter(id)}
                    className={"inline-flex h-full items-center gap-1 rounded px-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary "
                      + (active ? on + " shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
                    {Icon && <Icon size={13} aria-hidden />}
                    <span className="hidden lg:inline">{label}</span><span className="lg:hidden">{Icon ? <span className="sr-only">{label}</span> : short}</span>
                    {!todayLoading && <span className={"tabular-nums text-[10px] " + (active ? "opacity-90" : "opacity-60")}>{timeCounts[id]}</span>}
                  </button>;
                })}
              </div>

              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" className={toolbarButton + (scope !== "all" || minMcap !== 0 ? " border-primary/50 text-primary" : "")}>
                    <FilterIcon size={13} /> Filters
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" aria-label="Calendar filters" className="grid w-64 gap-3 p-3">
                  <label className="grid gap-1 text-xs text-muted-foreground">Date range
                    <select value={calendarWindow === "week" && weekOffset !== 0 ? "other" : calendarWindow} onChange={event => {
                      setWeekOffset(0);
                      setCalendarWindow(event.target.value as CalendarWindow);
                    }} className={filterSelect}>
                      {calendarWindow === "week" && weekOffset !== 0 && <option value="other" disabled>Selected week</option>}
                      {(Object.keys(calendarLabels) as CalendarWindow[]).map(window => <option value={window} key={window}>{calendarLabels[window]}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs text-muted-foreground">Stock universe
                    <select value={scope} onChange={event => setScope(event.target.value as Scope)} className={filterSelect}>
                      <option value="all">Full Market</option><option value="qualified">RS Universe</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs text-muted-foreground">Minimum market cap
                    <select value={minMcap} onChange={event => setMinMcap(Number(event.target.value))} className={filterSelect}>
                      <option value={0}>No minimum</option>
                      {[500_000_000, 1_000_000_000, 2_000_000_000, 5_000_000_000, 10_000_000_000].map(cap =>
                        <option value={cap} key={cap}>{fmtMcap(cap)}</option>)}
                    </select>
                  </label>
                  {calendarWindow === "today" && <button type="button" onClick={() => loadToday(true)} disabled={todayLoading}
                    className={toolbarButton}>Refresh quotes (up to 10)</button>}
                </PopoverContent>
              </Popover>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className={toolbarButton + " w-8 p-0"} disabled={!filteredToday.length}
                    aria-label="Export watchlist for TradingView" title="Export watchlist for TradingView">
                    <img src="/tradingview.ico" alt="" width={20} height={20} className="rounded" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => exportCalendar()}>
                    <Download size={13} className="mr-2" /> All visible reports
                  </DropdownMenuItem>
                  {exportDates.length > 1 && <>
                    <DropdownMenuSeparator />
                    {exportDates.map(date => <DropdownMenuItem key={date} onSelect={() => exportCalendar(date)}>
                      {exportDay.format(Date.parse(date))}
                    </DropdownMenuItem>)}
                  </>}
                </DropdownMenuContent>
              </DropdownMenu>
              <button type="button" onClick={() => loadToday(true)} disabled={todayLoading} className={toolbarButton + " w-8 p-0"}
                aria-label="Refresh earnings calendar" title="Refresh earnings calendar">
                {todayLoading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              </button>
              {coverage && <Popover>
                <PopoverTrigger asChild>
                  <button type="button"
                    className={toolbarButton + " w-8 p-0 " + (coverage.warnings.length ? "text-amber-400" : "")}
                    aria-label={coverage.warnings.length ? "Data coverage warnings" : "Data coverage"}>
                    {coverage.warnings.length ? <CircleAlert size={15} /> : <Info size={15} />}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" aria-label="Calendar data coverage" className="space-y-2 p-3 text-xs leading-relaxed text-muted-foreground">
                  <p className="font-semibold text-foreground">{filteredToday.length} {filteredToday.length === 1 ? "report" : "reports"} shown</p>
                  {coverage.warnings.map(warning => <p key={warning} className="text-amber-400">{warning}</p>)}
                  <p>{scope === "all" ? "Full provider calendar" : "RS universe only"} · {minMcap === 0 ? "No market-cap minimum" : "Minimum market cap $" + fmtMcap(minMcap)} · Dates use New York time.</p>
                  <p>{coverage.source} · {coverage.calendarTotal} reporters · {coverage.excludedByUniverse} outside selected universe · {coverage.excludedByMarketCap} below cap filter · Updated {new Date(coverage.fetchedAt).toLocaleTimeString()}.</p>
                  <p>{coverage.unknownMarketCap} reporters with unknown market cap remain included. Provider calendars can be incomplete or revised.</p>
                </PopoverContent>
              </Popover>}
            </div>
          </header>

          <CalendarFinancialPreviews key={calendarView} rows={filteredToday}>
          {todayLoading ? <div role="status" className="px-3 py-8 text-center text-xs text-muted-foreground">
            <Loader2 size={14} className="mx-auto mb-2 animate-spin" /> Loading earnings calendar…
          </div> : todayError ? <p role="alert" className="px-3 py-8 text-center text-xs text-destructive">{todayError} · Use Refresh to retry.</p>
          : !filteredToday.length ? <p className="px-3 py-8 text-center text-xs text-muted-foreground">
            {(coverage?.calendarTotal ?? 0) > 0 ? "Reports were found, but none match the current filters."
              : coverage?.warnings.some(w => w.includes("calendar unavailable")) ? "The available provider returned no reports. Calendar coverage is incomplete."
              : reportedRange && reportedRange.date === reportedRange.endDate && !isTradingDay(reportedRange.date) ? "No reports returned for this market-closed date. Try Next Session."
              : "The providers returned no reports for this date range."}
          </p> : calendarView === "calendar" && reportedRange
            ? <EarningsCalendarBoard rows={filteredToday} range={reportedRange} onReport={openReport} />
            : <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-border bg-muted/20 text-[10px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left">Ticker</th>
                  <th className="px-3 py-2 text-left">Company</th>
                  <th className="px-3 py-2 text-right">Mcap</th>
                  <th className="px-3 py-2 text-left">Report date</th>
                  <th className="px-3 py-2 text-center">Time</th>
                  <th className="px-3 py-2 text-right">EPS Est</th>
                  <th className="px-3 py-2 text-right">Rev Est</th>
                  <th className="px-3 py-2 text-right">Quote move</th>
                </tr>
              </thead>
              <tbody>
                {filteredToday.map((r) => (
                    <tr
                      key={`${r.symbol}-${r.date}`}
                      onClick={() => openReport(r)}
                      className="cursor-pointer border-b border-border/50 transition-colors hover:bg-accent/40"
                    >
                      <td className="px-3 py-1.5 font-mono font-bold text-foreground"><span className="inline-flex items-center gap-1.5"><EarningsLogoPreview row={r} /><ChartButton symbol={r.symbol} /></span></td>
                      <td className="px-3 py-1.5 text-foreground/90 truncate max-w-[200px]">{r.company ?? "—"}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{fmtMcap(r.marketCap)}</td>
                      <td className="px-3 py-1.5 font-mono">{r.date}</td>
                      <td className="px-3 py-1.5 text-center">{reportTimeBadge(r.reportTime)}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{r.epsEstimate !== null ? r.epsEstimate.toFixed(2) : "—"}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{fmtRev(r.revenueEstimate)}</td>
                      <td className={`px-3 py-1.5 text-right font-mono font-semibold ${gapColor(r.gapPct)}`}>
                        {fmtPct(r.gapPct)}
                        {r.quoteTime && <div className="text-[10px] font-normal text-muted-foreground">{new Date(r.quoteTime * 1000).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}</div>}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>}
          </CalendarFinancialPreviews>
        </section>

        {/* ──────────────── HISTORICAL BIG GAPPERS ──────────────── */}
        <section id="earnings-gappers" aria-labelledby="earnings-gappers-title" className="scroll-mt-3 rounded-lg border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div className="flex items-center gap-2">
              <TrendingUp size={15} className="text-[hsl(222,82%,68%)]" />
              <h2 id="earnings-gappers-title" className="text-lg font-semibold tracking-tight text-foreground">
                Recent Big Earnings Winners
              </h2>
              <span className="rounded bg-[hsl(222,82%,68%)]/10 px-1.5 py-0.5 font-mono text-[10px] text-[hsl(222,82%,68%)]">
                {gappers.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <Clock size={11} /> Lookback
                <select value={lookbackDays} onChange={(e) => setLookbackDays(Number(e.target.value))} className="rounded border border-border bg-background px-1.5 py-0.5 font-mono">
                  <option value={30}>30d</option>
                  <option value={60}>60d</option>
                  <option value={90}>90d</option>
                </select>
              </label>
              <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <FilterIcon size={11} /> Min Gap
                <select value={minGap} onChange={(e) => setMinGap(Number(e.target.value))} className="rounded border border-border bg-background px-1.5 py-0.5 font-mono">
                  <option value={5}>+5%</option>
                  <option value={10}>+10%</option>
                  <option value={15}>+15%</option>
                  <option value={20}>+20%</option>
                </select>
              </label>
              <label className="flex items-center gap-1 rounded-md border border-border bg-muted/30 px-2 py-0.5 text-[11px] cursor-pointer">
                <input type="checkbox" checked={enableAi} onChange={(e) => setEnableAi(e.target.checked)} className="accent-primary" />
                <Sparkles size={11} className="text-primary" />
                <span className="text-foreground">AI stats summary</span>
              </label>

              <button
                onClick={loadGappers}
                disabled={gappersLoading}
                className="inline-flex items-center gap-1.5 rounded-md border border-[hsl(222,82%,68%)]/50 bg-[hsl(222,82%,68%)]/10 px-2.5 py-1 text-[11px] font-semibold text-[hsl(222,82%,68%)] hover:bg-[hsl(222,82%,68%)]/20 disabled:opacity-50"
              >
                {gappersLoading ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
                {gappers.length === 0 ? "Scan Now" : "Rescan"}
              </button>

              <button type="button" className={toolbarButton} disabled={gappers.length === 0}
                onClick={() => exportSymbols(gappers.map(row => row.symbol), "Winners_" + lookbackDays + "d")}
                aria-label="Export scan results" title="Export scan results (.txt)">
                <Download size={13} /> Export results
              </button>
            </div>
          </div>

          {gapBackfill && <p role="status" className="px-4 py-2 text-xs text-muted-foreground">
            Checking additional earnings figures and price history.
            <button type="button" className="ms-2 underline" onClick={() => {
              gapRequest.current?.abort(); setGappersLoading(false); setGapBackfill(false);
            }}>Stop updating</button>
          </p>}
          {!!(missingGapPairs || unverifiedGapTiming) && <p className="px-4 py-2 text-xs text-muted-foreground">
            {missingGapPairs} reports missing the opening-gap price pair · {unverifiedGapTiming} reports awaiting publication-time verification
          </p>}
          {gappersLoading && !gapBackfill ? (
            <div className="flex items-center justify-center py-12 text-muted-foreground">
              <Loader2 size={16} className="mr-2 animate-spin" />
              Scanning earnings history… this can take 30-60s for 60-day window.
            </div>
          ) : gappers.length === 0 ? (
            <div className="px-4 py-12 text-center text-xs text-muted-foreground">
              Click "Scan Now" to find stocks that gapped ≥ {minGap}% the day after earnings in the last {lookbackDays} days.
            </div>
          ) : (
            (() => {
              const sorted = [...gappers].sort((a, b) => {
                const d = (b.reportDate || "").localeCompare(a.reportDate || "");
                if (d !== 0) return d;
                return (b.gapPct ?? 0) - (a.gapPct ?? 0);
              });
              const firstResults = new Set(sorted.slice(0, 3));
              const groups: { date: string; rows: typeof sorted }[] = [];
              for (const g of sorted) {
                const last = groups[groups.length - 1];
                if (last && last.date === g.reportDate) last.rows.push(g);
                else groups.push({ date: g.reportDate, rows: [g] });
              }
              const dateLabel = (iso: string) => {
                try {
                  const d = new Date(iso + "T00:00:00");
                  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
                } catch { return iso; }
              };
              return (
                <div className="divide-y divide-border/70">
                  {groups.map((grp) => (
                    <div key={grp.date}>
                      <div className="sticky top-0 z-[1] flex items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-4 py-1.5 backdrop-blur">
                        <div className="flex items-center gap-2">
                          <span className="font-['Syne',sans-serif] text-[11px] font-semibold uppercase tracking-wider text-foreground">{dateLabel(grp.date)}</span>
                          <span className="font-mono text-[10px] text-muted-foreground">{grp.date}</span>
                        </div>
                        <span className="rounded bg-background/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{grp.rows.length}</span>
                      </div>
                      <div className="grid gap-2 px-2 py-2 sm:px-3">
                        {grp.rows.map(g => {
                          const ctx = openingGapContext(g);
                          const metrics = [
                            { label: "Market cap", value: fmtMcap(g.marketCap) },
                            { label: "EPS surprise", value: fmtPct(g.epsSurprisePct, 1), change: g.epsSurprisePct },
                            { label: "Revenue surprise", value: fmtPct(g.revenueSurprisePct, 1), change: g.revenueSurprisePct },
                            { label: "Open / prev. close", value: g.openPrice.toFixed(2) + " / " + g.prevClose.toFixed(2) },
                          ];
                          return <article key={g.symbol + ":" + g.reportDate}
                            className="grid min-w-0 items-stretch gap-4 rounded-lg border border-border bg-muted/30 p-3 sm:p-4 md:grid-cols-[minmax(0,1fr)_clamp(18.5rem,42%,42rem)] lg:gap-5">
                            <div className="flex min-w-0 flex-col justify-center gap-2.5 px-1">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-2">
                                  <EarningsCompanyLogo symbol={g.symbol} />
                                  <span className="text-lg font-bold text-foreground">{g.symbol}</span><ChartButton symbol={g.symbol} />
                                  {reportTimeBadge(g.reportTime)}
                                  <span className="hidden truncate text-sm text-muted-foreground sm:inline" title={[g.company, g.industry ?? g.sector].filter(Boolean).join(" · ") || undefined}>
                                    {g.industry ?? g.company ?? g.sector ?? ""}
                                  </span>
                                </div>
                                <div className="shrink-0 text-right">
                                  <div className={"font-mono text-xl font-bold leading-tight " + gapColor(g.gapPct)}>{fmtPct(g.gapPct, 1)}</div>
                                  <div className="text-[10px] text-muted-foreground">Opening gap</div>
                                </div>
                              </div>
                              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border/70 pt-3 text-sm lg:grid-cols-4">
                                {metrics.map(metric => (
                                  <div key={metric.label}>
                                    <dt className="text-xs text-muted-foreground">{metric.label}</dt>
                                    <dd className={"mt-0.5 font-mono font-semibold " + (metric.change == null ? "text-foreground" : gapColor(metric.change))}>{metric.value}</dd>
                                  </div>
                                ))}
                              </dl>
                              {g.aiAnalysis && (
                                <div className="flex items-start gap-2 rounded-md bg-primary/[0.04] px-2 py-1.5 text-xs leading-relaxed text-foreground/90">
                                  <Sparkles size={12} className="mt-0.5 shrink-0 text-primary" />
                                  <span>{g.aiAnalysis}</span>
                                </div>
                              )}
                            </div>
                            <EarningsGapDriver ctx={ctx} eager={firstResults.has(g)} onDetails={() => setAnalysisCtx(ctx)} />
                          </article>
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()
          )}
        </section>
      </main>
      <EarningsAnalysisPanel ctx={analysisCtx} onClose={() => setAnalysisCtx(null)} />
    </div>
  );
}
