import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CURRENT_PRICE_LINE_OPACITY } from "@/lib/chart";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { CatalystPriceTarget, CatalystReportHover } from "@/components/chart/CatalystReportHover";
import {
  ColorType, CrosshairMode, LineStyle, PriceScaleMode, TickMarkType, createChart,
  type IChartApi, type IPriceLine, type ISeriesApi, type Logical, type SeriesMarker, type Time, type UTCTimestamp,
} from "lightweight-charts";
import { ArrowRightToLine, Eraser, ExternalLink, Magnet, Minus, MousePointer2, MoveDiagonal, MoveRight, Ruler, Square, Waves, X } from "lucide-react";
import { ChartPaneResize, useChartPaneSize } from "@/components/chart/ChartPaneResize";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DrawSettings, DrawToolbar, NO_STATS, dashArray, extRight, isLine, templateFor, type Draw } from "@/components/chart/DrawingSettings";
import { emaSeries, smaSeries, type Bars } from "@/lib/portfolio/engine";
import { anchoredVwap, distToSegment, measure, pointAt, pointIndex, projectedSessions, rayEnd, rsLine, sessionOpen, toWeekly, weeklyRs, type ChartPoint } from "@/lib/proChart";
import { historicalEarningsSummary, type EarningsSummary, type HistoricalEarningsReport } from "@/lib/earningsSummary";
import { appearanceKind } from "../../../supabase/functions/_shared/issuerAppearances";
import type { FutureEvent } from "../../../supabase/functions/_shared/futureEvents";
import { catalystAnchors, catalystLabel, catalystRank, groupCatalystPositions, type ChartCatalyst } from "@/lib/chartCatalysts";

/**
 * TradingView-style chart for the RS Alpha chart view, built on TradingView's own open-source chart
 * engine (lightweight-charts), so moving it feels the same: drag with momentum, scroll to zoom,
 * drag the price or time axis to stretch, double-click an axis to reset, crosshair on every bar.
 * Drawings sit on top in an SVG layer and follow the chart:
 *   trend line, extended line, horizontal line, rectangle, anchored VWAP, measure.
 *   Click–click or click-and-drag to draw; click a drawing to select it, drag it or its ends;
 *   Delete removes it, Esc drops the tool. The magnet snaps points to the candle's open/high/low/close.
 * Drawings are saved per stock on this device.
 */
export type Tool = "cursor" | "trend" | "ray" | "hline" | "rect" | "avwap" | "measure";
export interface ProLevel { price: number; label: string; color: string }
export interface ProMarker { date: string; label: string; title?: string; color?: string; summary?: EarningsSummary; reportHour?: string | null; lookupReport?: boolean }
export interface ProEarnings { date: string; timing: string; epsEstimate?: number | null; revenueEstimate?: number | null }

const COLORS = ["#5b8def", "#f0a830", "#2fbf71", "#e0558f", "#a173e6"];
const AVWAP_COLOR = "#20b2aa";
const IND = [
  { key: "e9", label: "9 EMA", color: "#3cc6e8" },
  { key: "e21", label: "21 EMA", color: "#f0a830" },
  { key: "s200", label: "200 SMA", color: "#e0558f" },
] as const;
type IndKey = (typeof IND)[number]["key"] | "rs";
const RANGES = [["1M", 21], ["3M", 63], ["6M", 126], ["1Y", 252], ["2Y", 504], ["All", 99999]] as const;
const TIMELINE_HEIGHT = 68;
const NOTE_GAP = 8;
const NOTE_DATE = new Intl.DateTimeFormat("en-US",{ month:"short",day:"numeric",timeZone:"UTC" });
function timelineHeadline(event: ChartCatalyst) {
  if (!event.source.startsWith("SEC ") || !/^On [A-Z][a-z]+ \d{1,2}, \d{4},? /i.test(event.title)) return event.title;
  const news = event.title.replace(/^On .{1,160}?\b(?:issued|published) (?:a |its )?press release (?:announcing|reporting|regarding|about) /i, "");
  if (news !== event.title) return news.charAt(0).toUpperCase() + news.slice(1);
  return event.title.replace(/^On [A-Z][a-z]+ \d{1,2}, \d{4},? /i, "").replace(/\s*\(the ["“]Company["”]\)/i, "");
}
const store = { get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } }, set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } } };
const fmtP = (v: number) => (Math.abs(v) >= 1000 ? v.toFixed(0) : Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(2));
const uid = () => Math.random().toString(36).slice(2, 9);
/** A colour with transparency, for the chart engine (hex or rgb in, rgba out). */
function withAlpha(c: string, a = 1) {
  if (a >= 1) return c;
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (m) return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${a})`;
  const r = /rgba?\(([^)]+)\)/.exec(c); if (r) { const [x, y, z] = r[1].split(",").map((v) => v.trim()); return `rgba(${x}, ${y}, ${z}, ${a})`; }
  return c;
}
const lwDash = (d?: string) => (d === "dashed" ? LineStyle.Dashed : d === "dotted" ? LineStyle.Dotted : LineStyle.Solid);
const ts = (date: string) => (Date.parse(date) / 1000) as UTCTimestamp;
const ET_TIME = new Intl.DateTimeFormat("en-GB",{timeZone:"America/New_York",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const ET_DATE_TIME = new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const ET_DAY = new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric"});

async function twoHourSeries(symbol: string): Promise<{bars:Bars;source:string}> {
  const {data,error} = await supabase.functions.invoke("portfolio-live",{body:{action:"chart-bars-2h",symbol}});
  if (error || !data?.series?.bars?.d?.length) throw new Error("Two-hour bars are unavailable for this ticker.");
  return data.series;
}
/** The app's theme colours as rgb() strings (the chart engine can't read CSS variables). */
function cssColor(expr: string) {
  const el = document.createElement("span");
  el.style.color = expr; el.style.display = "none"; document.body.appendChild(el);
  const c = getComputedStyle(el).color; el.remove();
  return c || "#888";
}

export function ProChart({ symbol, daily, spy, markers = [], catalysts, upcoming, levels = [], compactPanels = false, maximized = false, className = "", future = [] }: {
  symbol: string; daily: Bars; spy?: Bars | null; markers?: ProMarker[]; catalysts?: ChartCatalyst[]; upcoming?: ProEarnings; levels?: ProLevel[]; compactPanels?: boolean; maximized?: boolean; className?: string;
  /** Upcoming company events (FDA dates, trial data, votes…), drawn to the right of today. */
  future?: FutureEvent[];
}) {
  // ---- settings ----
  const [choice,setIntervalS] = useState<"D" | "W" | "2H">(() => store.get("pc-interval", "D"));
  const intraday = useQuery({queryKey:["chart-bars-2h",symbol],queryFn:() => twoHourSeries(symbol),
    enabled:choice === "2H",staleTime:10 * 60_000,refetchInterval:choice === "2H" ? 10 * 60_000 : false,retry:false});
  const intradaySpy = useQuery({queryKey:["chart-bars-2h","SPY"],queryFn:() => twoHourSeries("SPY"),
    enabled:choice === "2H",staleTime:10 * 60_000,refetchInterval:choice === "2H" ? 10 * 60_000 : false,retry:false});
  const interval = choice === "2H" && !intraday.data ? "D" : choice;
  const isTwoHour = interval === "2H";
  const waitingForBars = choice === "2H" && !intraday.data;
  const [ind, setInd] = useState<Record<IndKey, boolean>>(() => ({ e9: false, e21: true, s200: true, rs: true, ...store.get("pc-ind", {}) }));
  const [log, setLog] = useState<boolean>(() => store.get("pc-log", false));
  const [magnet, setMagnet] = useState<boolean>(() => store.get("pc-magnet", true));
  const [rangeKey] = useState<string>(() => store.get("pc-range", "6M"));
  const [showNotes, setShowNotes] = useState<boolean>(() => store.get("pc-catalysts", true));
  const [analystOnly,setAnalystOnly] = useState(false);
  const [showRatingMarkers,setShowRatingMarkers] = useState(() => store.get("pc-rating-markers",true));
  useEffect(() => store.set("pc-rating-markers",showRatingMarkers),[showRatingMarkers]);
  const [ratingsOpen,setRatingsOpen] = useState(false);
  const [ratingFilter,setRatingFilter] = useState("All");
  const [eventSearch,setEventSearch] = useState("");
  const [eventKind,setEventKind] = useState("");
  const [notesOpen, setNotesOpen] = useState<number[] | "all" | null>(null);
  const [highlightedNote,setHighlightedNote] = useState<number | null>(null);
  const [reportAnchor,setReportAnchor] = useState<DOMRect | null>(null);
  useEffect(() => store.set("pc-catalysts",showNotes),[showNotes]);
  useEffect(() => { setNotesOpen(null); setHighlightedNote(null); setReportAnchor(null); },[symbol,choice]);
  useEffect(() => store.set("pc-interval",choice), [choice]);
  useEffect(() => store.set("pc-ind", ind), [ind]);
  useEffect(() => store.set("pc-log", log), [log]);
  useEffect(() => store.set("pc-magnet", magnet), [magnet]);

  // ---- data ----
  const bars = useMemo(() => isTwoHour && intraday.data ? intraday.data.bars : interval === "W" ? toWeekly(daily) : daily,
    [daily,interval,isTwoHour,intraday.data]);
  const allNoteAnchors = useMemo(() => catalystAnchors(catalysts ?? [],daily.d,bars.d,isTwoHour),[catalysts,daily.d,bars.d,isTwoHour]);
  const analystAnchors = useMemo(() => allNoteAnchors.flatMap(anchor => {
    const events = anchor.events.filter(event => event.kind === "Analyst");
    return events.length ? [{ ...anchor,events }] : [];
  }),[allNoteAnchors]);
  const analystRatings = useMemo(() => (catalysts ?? []).filter(event => event.kind === "Analyst")
    .sort((a,b) => b.date.localeCompare(a.date)),[catalysts]);
  const appearanceAnchors = useMemo(() => allNoteAnchors.flatMap(anchor => {
    const events = anchor.events.filter(event => event.kind === appearanceKind);
    return events.length ? [{ ...anchor,events }] : [];
  }),[allNoteAnchors]);
  const allEvents = useMemo(() => (catalysts ?? []).filter(event => catalystRank(event) > 0)
    .sort((a,b) => b.date.localeCompare(a.date) || catalystRank(b) - catalystRank(a)),[catalysts]);
  const eventKinds = useMemo(() => [...new Set(allEvents.map(event => event.kind))].sort(),[allEvents]);
  const noteAnchors = analystOnly ? analystAnchors : allNoteAnchors;
  const N = bars.c.length;
  const lastDate = (isTwoHour ? bars.d : daily.d).at(-1)?.slice(0,10) ?? "", upcomingDate = upcoming?.date;
  // the empty sessions to the right reach the next earnings and the upcoming events within a year
  const furthest = useMemo(() => {
    const limit = lastDate ? new Date(Date.parse(lastDate) + 364 * 864e5).toISOString().slice(0,10) : "";
    return [upcomingDate ?? "",...future.map(e => (e.end && e.end <= limit ? e.end : e.date))].filter(d => d && d <= limit).sort().at(-1) ?? "";
  },[upcomingDate,future,lastDate]);
  const futureDates = useMemo(() => {
    const dates = furthest ? projectedSessions(lastDate,furthest,interval === "W") : [];
    return isTwoHour ? dates.map(sessionOpen) : dates;
  },[furthest,lastDate,interval,isTwoHour]);
  /** Logical index of the first projected session on or after a date (-1 when it isn't on the chart). */
  const futureIndex = useCallback((date: string) => {
    const k = futureDates.findIndex(d => d.slice(0,10) >= date);
    return k < 0 ? -1 : N + k;
  },[futureDates,N]);
  const upcomingIndex = upcoming ? futureIndex(upcoming.date) : -1;
  const shownFuture = useMemo(() => future.filter(e => futureIndex(e.date) >= 0), [future,futureIndex]);
  const [futHover,setFutHover] = useState<{ e: FutureEvent; x: number } | null>(null);
  const series = useMemo(() => ({
    e9: emaSeries(bars.c, 9), e21: emaSeries(bars.c, 21), s200: smaSeries(bars.c, 200),
    rs: interval === "W" ? weeklyRs(bars,spy ?? null) : rsLine(bars,isTwoHour ? intradaySpy.data?.bars ?? null : spy ?? null),
  }), [bars,spy,interval,isTwoHour,intradaySpy.data]);
  const canShowRs = !maximized && ind.rs && series.rs.some((v) => v != null);
  const [rsSize,setRsSize,saveRsSize] = useChartPaneSize("pc-rs-pane-height",compactPanels);

  // ---- drawings ----
  const dkey = `pc-draw-${symbol}${isTwoHour ? "-2h" : ""}`;
  const [draws, setDraws] = useState<Draw[]>(() => store.get(dkey, []));
  const [sel, setSel] = useState<string | null>(null);
  const [hoverHit, setHoverHit] = useState<string | null>(null);
  useEffect(() => { setDraws(store.get(dkey, [])); setSel(null); }, [dkey]);
  const saveDraws = useCallback((f: (d: Draw[]) => Draw[]) => setDraws((d) => { const n = f(d); store.set(dkey, n); return n; }), [dkey]);
  const shown = useMemo(() => draws.filter(d => isTwoHour || (d.vis?.[interval === "W" ? "W" : "D"] ?? true)), [draws,interval,isTwoHour]);
  const [editing, setEditing] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("cursor");
  const [pending, setPending] = useState<{ type: Tool; a: ChartPoint; b: ChartPoint } | null>(null);
  const [meas, setMeas] = useState<{ a: { i: number; p: number }; b: { i: number; p: number }; done: boolean } | null>(null);

  // ---- chart engine ----
  const wrap = useRef<HTMLDivElement>(null);
  const chartHeight = wrap.current?.clientHeight ?? 640;
  const rsMax = Math.round(chartHeight * 0.55);
  const rsHeight = canShowRs ? Math.min(rsMax,rsSize ?? Math.round(chartHeight * (compactPanels ? 0.10 : 0.17))) : 0;
  const mainEl = useRef<HTMLDivElement>(null);
  const rsEl = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const rsChart = useRef<IChartApi | null>(null);
  const candle = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const vol = useRef<ISeriesApi<"Histogram"> | null>(null);
  const lines = useRef<Record<string, ISeriesApi<"Line">>>({});
  const rsSeries = useRef<ISeriesApi<"Line"> | null>(null);
  const avwapSeries = useRef<Map<string, ISeriesApi<"Line">>>(new Map());
  const priceLines = useRef<IPriceLine[]>([]);
  const [tick, setTick] = useState(0); // re-draw the overlay when the chart moves
  const [legendI, setLegendI] = useState<number | null>(null);
  // the earnings marker under the mouse (the chart engine reports the hovered marker's id)
  const [markHover, setMarkHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const hoveredReport = markers.find(marker => `mk:${marker.date}` === markHover?.id);
  const hoveredAppearance = markHover?.id.startsWith("webcast:")
    ? appearanceAnchors.find(anchor => anchor.index === Number(markHover.id.slice("webcast:".length)))?.events : undefined;
  const hoveredRatings = showRatingMarkers && markHover?.id.startsWith("rating:")
    ? analystAnchors.find(anchor => anchor.index === Number(markHover.id.slice("rating:".length)))?.events : undefined;
  const [reportsOpen,setReportsOpen] = useState(false);
  const [selectedReport,setSelectedReport] = useState<string | null>(null);
  const reports = useMemo(() => [...markers].sort((a,b) => b.date.localeCompare(a.date)),[markers]);
  const upcomingSelected = !!upcoming && (selectedReport === "upcoming" || !reports.length);
  const pinnedReport = upcomingSelected ? undefined : reports.find(marker => marker.date === selectedReport) ?? reports[0];
  const activeReport = reportsOpen ? pinnedReport : hoveredReport;
  const lookupDate = activeReport?.lookupReport ? activeReport.date : null;
  const [reportDate,setReportDate] = useState<string | null>(null);
  useEffect(() => {
    if (!lookupDate) { setReportDate(null); return; }
    const timer = window.setTimeout(() => setReportDate(lookupDate),275);
    return () => window.clearTimeout(timer);
  },[lookupDate,symbol]);
  const historical = useQuery({
    queryKey:["chart-earnings-report",symbol,reportDate],enabled:!!reportDate && reportDate === lookupDate,
    staleTime:15 * 60_000, retry:false, refetchOnWindowFocus:false,
    queryFn:async ({signal}):Promise<HistoricalEarningsReport> => {
      const {data,error} = await supabase.functions.invoke("portfolio-live",{body:{action:"chart-earnings-report",symbol,date:reportDate},signal});
      if (error || !data?.row) throw new Error("Report figures unavailable");
      return data;
    },
  });
  const theme = useMemo(() => ({
    up: cssColor("hsl(var(--up))"), down: cssColor("hsl(var(--down))"), text: cssColor("hsl(var(--muted-foreground))"),
    grid: cssColor("hsl(var(--border) / 0.45)"), border: cssColor("hsl(var(--border))"), fg: cssColor("hsl(var(--foreground))"), bg: cssColor("hsl(var(--card))"),
  }), []);

  function reportContent(marker: ProMarker) {
    const enriched = reportDate === marker.date && historical.data && marker.lookupReport
      ? historicalEarningsSummary(marker.date,marker.reportHour ?? null,daily,historical.data) : undefined;
    const summary = enriched ?? marker.summary;
    const loading = marker.lookupReport && (reportDate !== marker.date || historical.isFetching);
    return <>
      <p className="font-semibold">{summary?.title ?? marker.title}</p>
      {summary && <p className="text-[10.5px] text-muted-foreground">{summary.when}</p>}
      {summary?.lines.map(line => <p key={line.label} className="mt-1"><span className="text-muted-foreground">{line.label}: </span>
        <span style={line.tone ? {color:line.tone === "up" ? theme.up : theme.down} : undefined}>{line.value}</span></p>)}
      {summary?.highlights?.map((highlight,index) => <p key={highlight} className={`mt-1 line-clamp-3 ${index === 0 ? "border-t border-border pt-1.5" : "text-muted-foreground"}`}>{highlight}</p>)}
      {summary?.source && <p className="mt-1 text-[10.5px] text-muted-foreground">{summary.source}</p>}
      {loading && <p className="mt-1 text-muted-foreground">Looking up figures and analyst estimates…</p>}
      {!loading && marker.lookupReport && !summary?.lines.some(line => line.label.startsWith("Analyst") || line.value.includes(" expected")) &&
        <p className="mt-1 text-muted-foreground">{historical.isError ? "Analyst estimate lookup unavailable." : "No matching analyst estimate available."}</p>}
      {!loading && marker.lookupReport && !summary?.lines.some(line => /EPS|Revenue|Earnings per share/i.test(line.label)) &&
        <p className="mt-1 text-muted-foreground">Report figures unavailable from verified sources.</p>}
    </>;
  }

  useEffect(() => {
    if (!mainEl.current) return;
    const base = {
      autoSize: true,
      layout: { attributionLogo: false, background: { type: ColorType.Solid, color: theme.bg }, textColor: theme.text, fontSize: 11, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      rightPriceScale: { borderColor: theme.border, minimumWidth: 56, scaleMargins:{top:0.12,bottom:0.10} },
      timeScale: {
        borderColor: theme.border, rightOffset: 3, barSpacing: 7, minBarSpacing: 0.6, timeVisible: false,
        shiftVisibleRangeOnNewBar:false, lockVisibleTimeRangeOnResize:true,
      },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { labelBackgroundColor: theme.fg }, horzLine: { labelBackgroundColor: theme.fg } },
      kineticScroll: { mouse: true, touch: true },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      localization: { priceFormatter: fmtP },
    };
    const c = createChart(mainEl.current, base);
    chart.current = c;
    candle.current = c.addCandlestickSeries({
      upColor: theme.up, downColor: theme.down, wickUpColor: theme.up, wickDownColor: theme.down, borderVisible: false,
      priceLineVisible: false,
    });
    vol.current = c.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
    c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    for (const x of IND) lines.current[x.key] = c.addLineSeries({ color: x.color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    c.subscribeCrosshairMove((p) => {
      setLegendI(p.logical != null && p.point ? Math.round(p.logical) : null);
      const id = typeof p.hoveredObjectId === "string" && /^(?:mk|rating|webcast):/.test(p.hoveredObjectId) ? p.hoveredObjectId : null;
      setMarkHover((cur) => (id && p.point ? (cur?.id === id ? cur : { id, x: p.point.x, y: p.point.y }) : null));
    });
    c.subscribeClick(({hoveredObjectId}) => {
      if (typeof hoveredObjectId !== "string" || !hoveredObjectId.startsWith("webcast:")) return;
      setAnalystOnly(false);
      setNotesOpen([Number(hoveredObjectId.slice("webcast:".length))]);
    });
    // RS line in its own pane, kept in step with the main chart
    let rc: IChartApi | null = null;
    if (rsEl.current) {
      rc = createChart(rsEl.current, { ...base, timeScale: { ...base.timeScale, visible: false }, crosshair: { mode: CrosshairMode.Normal, vertLine: { visible: true, labelVisible: false }, horzLine: { visible: false } }, handleScroll: false, handleScale: false });
      rsChart.current = rc;
      rsSeries.current = rc.addLineSeries({ color: "#5b8def", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      rc.priceScale("right").applyOptions({ scaleMargins: { top: 0.12, bottom: 0.08 } });
      c.timeScale().subscribeVisibleLogicalRangeChange((r) => { if (r) rc!.timeScale().setVisibleLogicalRange(r); });
    }
    return () => { c.remove(); rc?.remove(); chart.current = null; rsChart.current = null; avwapSeries.current.clear(); priceLines.current = []; };
  }, [theme]);

  useEffect(() => {
    chart.current?.applyOptions({
      timeScale: { timeVisible:isTwoHour, tickMarkFormatter:(time,type) => {
        if (!isTwoHour || typeof time !== "number") return null;
        const date = new Date(time * 1000);
        if (type === TickMarkType.Time || type === TickMarkType.TimeWithSeconds) return ET_TIME.format(date);
        if (type === TickMarkType.DayOfMonth) return ET_DAY.format(date);
        return null;
      }},
      localization: { timeFormatter:time => typeof time === "number"
        ? (isTwoHour ? ET_DATE_TIME.format(new Date(time * 1000)) + " ET" : new Date(time * 1000).toISOString().slice(0,10))
        : String(time) },
    });
  },[isTwoHour,theme]);

  // data
  useEffect(() => {
    const c = chart.current; if (!c || !candle.current) return;
    const t = bars.d.map(ts);
    candle.current.setData([
      ...bars.c.map((_, i) => ({ time: t[i], open: bars.o[i], high: bars.h[i], low: bars.l[i], close: bars.c[i] })),
      ...futureDates.map(date => ({ time:ts(date) })),
    ]);
    vol.current!.setData(bars.v.map((v, i) => ({ time: t[i], value: v, color: bars.c[i] >= bars.o[i] ? `${theme.up.replace("rgb", "rgba").replace(")", ", 0.28)")}` : `${theme.down.replace("rgb", "rgba").replace(")", ", 0.28)")}` })));
    for (const x of IND) lines.current[x.key].setData(series[x.key].map((v, i) => (v == null ? { time: t[i] } : { time: t[i], value: v })));
    rsSeries.current?.setData([...series.rs.map((v, i) => (v == null ? { time: t[i] } : { time: t[i], value: v })),
      ...futureDates.map(date => ({ time:ts(date) }))]);
  }, [bars,series,theme,N,futureDates]);

  useEffect(() => {
    const plotted: { index: number; marker: SeriesMarker<Time> }[] = [];
    for (const m of markers) {
      const index = isTwoHour ? bars.d.findIndex(date => date.startsWith(m.date)) : Math.max(0,pointIndex(bars.d,{t:m.date,p:0}));
      if (index < 0 || index >= N) continue;
      plotted.push({ index, marker: { time:ts(bars.d[index]), position:"belowBar", color:m.color ?? "#5b8def",
        shape:"circle", text:m.label, id:"mk:" + m.date } });
    }
    if (showRatingMarkers) {
      for (const {index,events} of analystAnchors) {
        const label = catalystLabel(events[0]);
        const mixed = events.some(event => catalystLabel(event) !== label);
        const shape = mixed ? "square" : label === "Analyst upgrade" ? "arrowUp" : label === "Analyst downgrade" ? "arrowDown" : "square";
        plotted.push({ index, marker: { time:ts(bars.d[index]), position:"aboveBar", color:mixed ? "#9fb3ff" : events[0].color,
          shape, text:events.length > 1 ? "A" + events.length : "A", id:"rating:" + index } });
      }
    }
    for (const {index,events} of appearanceAnchors) {
      plotted.push({ index, marker: { time:ts(bars.d[index]), position:"aboveBar", color:events[0].color,
        shape:"circle", text:events.length > 1 ? "W" + events.length : "W", id:"webcast:" + index } });
    }
    candle.current?.setMarkers(plotted.sort((a,b) => a.index - b.index).map(item => item.marker));
  }, [bars,markers,analystAnchors,appearanceAnchors,showRatingMarkers,theme,N,isTwoHour]);

  // A fresh stock or interval starts at the right edge with the saved opening range.
  const fit = useCallback((key: string) => {
    const r = RANGES.find((x) => x[0] === key) ?? RANGES[2];
    const n = Math.min(N, isTwoHour ? 92 : interval === "W" ? Math.ceil(r[1] / 5) : r[1]);
    // Keep projected sessions available without allocating chart width to them on open.
    chart.current?.timeScale().setVisibleLogicalRange({ from:N - n - 0.5,to:N + 3 });
    chart.current?.priceScale("right").applyOptions({ autoScale: true });
  }, [N,interval,isTwoHour]);
  useEffect(() => { fit(rangeKey); }, [symbol, rangeKey, fit]);

  // indicators, log scale, levels
  useEffect(() => {
    for (const x of IND) lines.current[x.key]?.applyOptions({ visible: ind[x.key] });
  }, [ind]);
  useEffect(() => { chart.current?.priceScale("right").applyOptions({ mode: log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal }); }, [log]);
  useEffect(() => {
    const s = candle.current; if (!s) return;
    for (const p of priceLines.current) s.removePriceLine(p);
    priceLines.current = levels.map((l) => s.createPriceLine({ price: l.price, color: l.color, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: l.label }));
  }, [levels]);
  // horizontal lines are the chart's own price lines (label on the price axis, like TradingView)
  const hlinePL = useRef<Map<string, IPriceLine>>(new Map());
  useEffect(() => {
    const c = candle.current; if (!c) return;
    for (const [, pl] of hlinePL.current) c.removePriceLine(pl);
    hlinePL.current.clear();
    for (const d of shown) if (d.type === "hline") hlinePL.current.set(d.id, c.createPriceLine({ price: d.a.p, color: withAlpha(d.color, d.opacity ?? 1), lineWidth: Math.min(4, (d.width ?? 1) + (sel === d.id || hoverHit === d.id ? 1 : 0)) as 1 | 2 | 3 | 4, lineStyle: lwDash(d.dash), axisLabelVisible: true, title: d.text ?? "" }));
  }, [shown, sel, hoverHit]); // eslint-disable-line react-hooks/exhaustive-deps
  // anchored VWAP lines are real chart lines (they scale and show on the price axis like any study)
  const avwapData = useMemo(() => new Map(shown.filter((d) => d.type === "avwap").map((d) => [d.id, anchoredVwap(bars, pointIndex(bars.d, d.a))])), [shown, bars]);
  useEffect(() => {
    const c = chart.current; if (!c) return;
    const t = bars.d.map(ts);
    for (const [id, s] of avwapSeries.current) if (!avwapData.has(id)) { c.removeSeries(s); avwapSeries.current.delete(id); }
    for (const [id, data] of avwapData) {
      const d = draws.find((x) => x.id === id)!;
      let s = avwapSeries.current.get(id);
      if (!s) { s = c.addLineSeries({ lineWidth: 2, priceLineVisible: false, crosshairMarkerVisible: false, lastValueVisible: true, title: "AVWAP" }); avwapSeries.current.set(id, s); }
      s.applyOptions({ color: withAlpha(d.color, d.opacity ?? 1), lineWidth: (sel === id ? 3 : 2) as 2 | 3, title: d.text || "AVWAP" });
      s.setData(data.map((v, i) => (v == null ? { time: t[i] } : { time: t[i], value: v })).filter((p, i) => i >= pointIndex(bars.d, d.a)));
    }
  }, [avwapData, draws, bars, sel]);

  // follow the chart every frame it moves (scroll, zoom, price-axis drag have no single event)
  useEffect(() => {
    let raf = 0, last = "";
    const loop = () => {
      const c = chart.current, s = candle.current;
      if (c && s) {
        const r = c.timeScale().getVisibleLogicalRange();
        const sig = `${r?.from.toFixed(3)}|${r?.to.toFixed(3)}|${s.priceToCoordinate(bars.c[N - 1])?.toFixed(2)}|${s.priceToCoordinate(bars.c[N - 1] * 1.1)?.toFixed(2)}|${mainEl.current?.clientWidth}|${mainEl.current?.clientHeight}`;
        if (sig !== last) { last = sig; setTick((x) => x + 1); }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [bars, N]);

  // ---- coordinates ----
  const xOfI = (i: number) => chart.current?.timeScale().logicalToCoordinate(i as Logical) ?? -9999;
  const iOfX = (x: number) => chart.current?.timeScale().coordinateToLogical(x) ?? 0;
  const yOfP = (p: number) => candle.current?.priceToCoordinate(p) ?? -9999;
  const pOfY = (y: number) => candle.current?.coordinateToPrice(y) ?? 0;
  const paneW = chart.current ? chart.current.timeScale().width() : 0;
  const paneH = chart.current && mainEl.current ? mainEl.current.clientHeight - chart.current.timeScale().height() : 0;
  const scheduledX = upcomingIndex >= 0 ? xOfI(upcomingIndex) : -1;
  const currentPriceY = N ? yOfP(bars.c[N - 1]) : -1;
  const showUpcoming = !!upcoming && scheduledX >= 0 && scheduledX < paneW && paneH > 0;
  const upcomingDescription = upcoming ? [
    `Earnings · ${NOTE_DATE.format(new Date(upcoming.date))} · ${upcoming.timing}`,
    upcoming.epsEstimate == null ? null : `Analyst EPS estimate ${upcoming.epsEstimate.toFixed(3)}`,
    upcoming.revenueEstimate == null ? null : `Analyst revenue estimate ${Intl.NumberFormat("en-US",{style:"currency",currency:"USD",notation:"compact",maximumFractionDigits:2}).format(upcoming.revenueEstimate)}`,
  ].filter(Boolean).join("\n") : "";
  const timelineEnabled = showNotes && paneW >= 156;
  const labelWidth = Math.min(230, Math.max(144, Math.floor(paneW / 3) - NOTE_GAP));
  const noteLabels: { index: number; events: ChartCatalyst[]; x: number; left: number; grouped: number[]; extra: number }[] = [];
  const visibleAnchors = timelineEnabled ? noteAnchors.filter(anchor => catalystRank(anchor.events[0]) > 0)
    .map(anchor => ({...anchor,x:xOfI(anchor.index)})).filter(anchor => anchor.x >= 0 && anchor.x < paneW) : [];
  const hasTimeline = timelineEnabled && (showUpcoming || visibleAnchors.length > 0);
  const ticks = groupCatalystPositions(visibleAnchors,13);
  if (hasTimeline) {
    const candidates = [...visibleAnchors].sort((a,b) => catalystRank(b.events[0]) - catalystRank(a.events[0]) || b.events[0].priority - a.events[0].priority || b.index - a.index);
    for (const anchor of candidates) {
      const left = Math.min(paneW - 4 - labelWidth, Math.max(4, anchor.x - labelWidth / 2));
      const nearby = noteLabels.filter(note => Math.abs(note.left - left) < labelWidth + NOTE_GAP)
        .sort((a,b) => Math.abs(a.x - anchor.x) - Math.abs(b.x - anchor.x))[0];
      if (nearby) {
        nearby.grouped.push(anchor.index);
        nearby.extra += anchor.events.length;
      } else {
        noteLabels.push({ ...anchor,left,grouped:[anchor.index],extra:anchor.events.length - 1 });
      }
    }
    noteLabels.sort((a,b) => a.x - b.x);
  }
  const indexedEvents = useMemo(() => new Map(noteAnchors.flatMap(anchor => anchor.events.map(event => [event,anchor.index] as const))),[noteAnchors]);
  const query = eventSearch.trim().toLowerCase();
  const noteDetails = notesOpen === "all"
    ? (analystOnly ? analystRatings : allEvents)
        .filter(event => (!eventKind || event.kind === eventKind || analystOnly) &&
          (!query || [event.date,event.title,event.detail,event.kind,event.source].some(field => field?.toLowerCase().includes(query))))
        .map(event => ({index:indexedEvents.get(event),events:[event]}))
    : notesOpen?.flatMap(index => noteAnchors.filter(anchor => anchor.index === index)) ?? [];
  const activeIndex = highlightedNote ?? (Array.isArray(notesOpen) ? notesOpen[0] : null);
  const activeEvent = noteAnchors.find(anchor => anchor.index === activeIndex)?.events[0];
  const activeX = activeIndex != null ? xOfI(activeIndex) : -1;
  const activeLow = activeIndex != null ? yOfP(bars.l[activeIndex]) : -1;
  function toggleAnalystRatings() {
    setAnalystOnly(!analystOnly);
    setNotesOpen(null);
    setHighlightedNote(null);
    setReportAnchor(null);
    if (analystOnly) return;
    setShowNotes(true);
  }
  function showRatingCandle(index: number) {
    setRatingsOpen(false);
    setAnalystOnly(true);
    setShowNotes(true);
    setHighlightedNote(null);
    setReportAnchor(null);
    setNotesOpen([index]);
    focusCandle(index);
  }
  function openEventIndex() {
    setAnalystOnly(false);
    setEventKind("");
    setEventSearch("");
    setNotesOpen("all");
  }
  function focusCandle(index: number) {
    const x = xOfI(index);
    if (x >= 0 && x < paneW) return;
    const timeScale = chart.current?.timeScale();
    const range = timeScale?.getVisibleLogicalRange();
    if (!range) return;
    const width = range.to - range.from;
    const right = Math.min(N + 3,index + width / 3);
    timeScale?.setVisibleLogicalRange({ from:right - width,to:right });
  }
  /** Magnet: the nearest open/high/low/close of the bar under the mouse. */
  const snap = (i: number, y: number) => {
    const p = pOfY(y);
    if (!magnet) return p;
    const k = Math.round(i); if (k < 0 || k >= N) return p;
    return [bars.o[k], bars.h[k], bars.l[k], bars.c[k]].reduce((a, b) => (Math.abs(yOfP(b) - y) < Math.abs(yOfP(a) - y) ? b : a));
  };
  const ptAt = (x: number, y: number) => { const i = iOfX(x); return pointAt(bars.d, i, snap(i, y)); };
  const xy = (pt: ChartPoint) => ({ x: xOfI(pointIndex(bars.d, pt)), y: yOfP(pt.p) });

  /** A line's two drawn ends, after "Extend left/right". */
  const lineEnds = (d: Draw) => {
    const A = xy(d.a), B = d.b ? xy(d.b) : A;
    const W = paneW || 2000, H = paneH || 2000;
    return { A, B, P1: d.extL ? rayEnd(B.x, B.y, A.x, A.y, W, H) : A, P2: extRight(d) ? rayEnd(A.x, A.y, B.x, B.y, W, H) : B };
  };
  const hit = (x: number, y: number): { id: string; part: "a" | "b" | "body" } | null => {
    for (const d of [...shown].reverse()) {
      const A = xy(d.a), B = d.b ? xy(d.b) : null;
      if (d.type !== "hline" && Math.hypot(x - A.x, y - (d.type === "avwap" ? yOfP(avwapData.get(d.id)?.[pointIndex(bars.d, d.a)] ?? d.a.p) : A.y)) < 8) return { id: d.id, part: "a" };
      if (B && Math.hypot(x - B.x, y - B.y) < 8) return { id: d.id, part: "b" };
      if (d.type === "hline" && Math.abs(y - A.y) < 5) return { id: d.id, part: "body" };
      if (isLine(d) && B) { const e = lineEnds(d); if (distToSegment(x, y, e.P1.x, e.P1.y, e.P2.x, e.P2.y) < 5) return { id: d.id, part: "body" }; }
      if (d.type === "rect" && B && x >= Math.min(A.x, B.x) - 3 && x <= Math.max(A.x, B.x) + 3 && y >= Math.min(A.y, B.y) - 3 && y <= Math.max(A.y, B.y) + 3) return { id: d.id, part: "body" };
      if (d.type === "avwap") { const v = avwapData.get(d.id)?.[Math.round(iOfX(x))]; if (v != null && Math.abs(yOfP(v) - y) < 5) return { id: d.id, part: "body" }; }
    }
    return null;
  };

  // ---- pointer handling on the overlay ----
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<null | { id: string; part: "a" | "b" | "body"; x: number; y: number; orig: Draw; moved: boolean }>(null);
  const placing = useRef<{ x: number; y: number; t: number } | null>(null);
  const local = (e: { clientX: number; clientY: number }) => { const r = mainEl.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const inPane = (x: number, y: number) => x >= 0 && x <= paneW && y >= 0 && y <= paneH;

  // Watch the mouse over the chart (without taking it from the chart) to know when it is over a drawing.
  useEffect(() => {
    const el = mainEl.current; if (!el) return;
    const onMove = (e: MouseEvent) => {
      if (drag.current || tool !== "cursor") return;
      const { x, y } = local(e);
      setHoverHit(inPane(x, y) ? hit(x, y)?.id ?? null : null);
    };
    el.addEventListener("mousemove", onMove);
    return () => el.removeEventListener("mousemove", onMove);
  });

  const finishPending = (b: ChartPoint) => {
    if (!pending) return;
    const t = pending.type as Draw["type"];
    const d: Draw = { color: COLORS[draws.length % COLORS.length], ...templateFor(t), id: uid(), type: t, a: pending.a, b };
    saveDraws((ds) => [...ds, d]); setSel(d.id); setPending(null); setTool("cursor");
  };
  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const { x, y } = local(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === "measure") {
      const i = iOfX(x), p = pOfY(y);
      if (meas && !meas.done) { setMeas({ ...meas, b: { i, p }, done: true }); setTool("cursor"); }
      else { setMeas({ a: { i, p }, b: { i, p }, done: false }); placing.current = { x, y, t: Date.now() }; }
      return;
    }
    if (tool === "hline") { const d: Draw = { color: COLORS[draws.length % COLORS.length], ...templateFor("hline"), id: uid(), type: "hline", a: ptAt(x, y) }; saveDraws((ds) => [...ds, d]); setSel(d.id); setTool("cursor"); return; }
    if (tool === "avwap") { const i = Math.max(0, Math.min(N - 1, Math.round(iOfX(x)))); const d: Draw = { color: AVWAP_COLOR, ...templateFor("avwap"), id: uid(), type: "avwap", a: pointAt(bars.d, i, bars.l[i]) }; saveDraws((ds) => [...ds, d]); setSel(d.id); setTool("cursor"); return; }
    if (tool === "trend" || tool === "ray" || tool === "rect") {
      // click–click (TradingView's way) or press–drag–release
      if (pending) { finishPending(ptAt(x, y)); return; }
      const a = ptAt(x, y);
      setPending({ type: tool, a, b: a }); placing.current = { x, y, t: Date.now() };
      return;
    }
    const h = hit(x, y);
    if (h) startDrag(h, x, y);
    else { setSel(null); setMeas(null); }
  };
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const { x, y } = local(e);
    setHover({ x, y });
    if (tool === "cursor" && !drag.current) setHoverHit(hit(x, y)?.id ?? null);
    if (pending) setPending({ ...pending, b: ptAt(x, y) });
    if (meas && !meas.done) setMeas({ ...meas, b: { i: iOfX(x), p: pOfY(y) } });
  };
  /** Moving a drawing (or one of its ends): follows the mouse anywhere on the page until the button is released. */
  const moveDrag = (x: number, y: number) => {
    const g = drag.current; if (!g) return;
    g.moved = true;
    const o = g.orig, di = Math.round(iOfX(x) - iOfX(g.x));
    const shift = (pt: ChartPoint) => pointAt(bars.d, pointIndex(bars.d, pt) + di, pOfY(yOfP(pt.p) + (y - g.y)));
    const next: Draw = g.part === "body"
      ? { ...o, a: o.type === "hline" ? { ...o.a, p: snap(iOfX(x), yOfP(o.a.p) + (y - g.y)) } : shift(o.a), b: o.b ? shift(o.b) : undefined }
      : g.part === "a" ? { ...o, a: o.type === "avwap" ? (() => { const i = Math.max(0, Math.min(N - 1, Math.round(iOfX(x)))); return pointAt(bars.d, i, bars.l[i]); })() : ptAt(x, y) }
      : { ...o, b: ptAt(x, y) };
    setDraws((ds) => ds.map((d) => (d.id === g.id ? next : d)));
  };
  const moveRef = useRef(moveDrag); moveRef.current = moveDrag;
  const lastDown = useRef<{ id: string; t: number } | null>(null);
  const startDrag = (h: { id: string; part: "a" | "b" | "body" }, x: number, y: number) => {
    setSel(h.id); setMeas(null);
    // double-click a drawing opens its settings (as in TradingView)
    const now = Date.now();
    if (lastDown.current?.id === h.id && now - lastDown.current.t < 350) { lastDown.current = null; setEditing(h.id); return; }
    lastDown.current = { id: h.id, t: now };
    if (draws.find((d) => d.id === h.id)?.locked) return;
    drag.current = { ...h, x, y, orig: draws.find((d) => d.id === h.id)!, moved: false };
    const mv = (e: PointerEvent) => { const p = local(e); moveRef.current(p.x, p.y); };
    const upFn = () => {
      window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", upFn);
      if (drag.current?.moved) setDraws((ds) => { store.set(dkey, ds); return ds; });
      drag.current = null; setHoverHit(null);
    };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", upFn);
  };
  // A press on a drawing is taken before the chart sees it (so the chart doesn't scroll instead).
  const paneBox = useRef<HTMLDivElement>(null);
  const startRef = useRef(startDrag); startRef.current = startDrag;
  const hitRef = useRef(hit); hitRef.current = hit;
  const toolRef = useRef(tool); toolRef.current = tool;
  useEffect(() => {
    const el = paneBox.current; if (!el) return;
    const onDownCap = (e: PointerEvent | MouseEvent) => {
      if ((e.target as Element)?.closest?.("[data-draw-toolbar]")) return;
      if (toolRef.current !== "cursor" || ("button" in e && e.button !== 0) || drag.current) { if (drag.current && e.type === "mousedown") e.stopPropagation(); return; }
      const { x, y } = local(e);
      const h = hitRef.current(x, y);
      if (!h) { if (e.type === "pointerdown") { setSel(null); setMeas((m) => (m && m.done ? null : m)); } return; }
      e.stopPropagation(); e.preventDefault();
      if (e.type === "pointerdown") startRef.current(h, x, y);
    };
    el.addEventListener("pointerdown", onDownCap, true);
    el.addEventListener("mousedown", onDownCap, true);
    return () => { el.removeEventListener("pointerdown", onDownCap, true); el.removeEventListener("mousedown", onDownCap, true); };
  }, []);
  const onUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const { x, y } = local(e);
    const p0 = placing.current; placing.current = null;
    const dragged = p0 && Math.hypot(x - p0.x, y - p0.y) > 6;
    if (pending && dragged) finishPending(ptAt(x, y));
    if (meas && !meas.done && dragged) { setMeas({ ...meas, b: { i: iOfX(x), p: pOfY(y) }, done: true }); setTool("cursor"); }
  };

  const cancelPlacement = useCallback(() => {
    placing.current = null;
    setPending(null);
    setMeas(null);
    setTool("cursor");
  }, []);
  const onDrawingContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!pending && (!meas || meas.done)) return;
    event.preventDefault();
    cancelPlacement();
  };

  // keys: Delete removes the selected drawing, Escape drops the tool
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input,textarea,select,[role=dialog]")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && sel) { e.preventDefault(); saveDraws((d) => d.filter((x) => x.id !== sel)); setSel(null); }
      if (e.key === "Escape") { cancelPlacement(); setSel(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel, saveDraws, cancelPlacement]);

  // ---- overlay drawing ----
  void tick;
  const drawing = tool !== "cursor";
  const overlayActive = drawing || !!hoverHit || !!drag.current;
  const handle = (x: number, y: number, color: string, k: string) => <circle key={k} cx={x} cy={y} r={4.5} fill={theme.bg} stroke={color} strokeWidth={1.8} />;
  const fontOf = (d: Draw) => `${d.italic ? "italic " : ""}${d.bold ? "700 " : ""}${d.textSize ?? 12}px Inter, system-ui, sans-serif`;
  const renderDraw = (d: Draw, preview = false) => {
    const on = preview || sel === d.id || hoverHit === d.id;
    const w = (d.width ?? 1) + (on && !preview ? 0.5 : 0), op = d.opacity ?? 1, dash = dashArray(d.dash, d.width ?? 1);
    const A = xy(d.a);
    if (d.type === "hline") return on ? <g key={d.id}>{handle(paneW / 2, A.y, d.color, "h")}</g> : null;
    if (d.type === "avwap") {
      const i = pointIndex(bars.d, d.a), v = avwapData.get(d.id)?.[i];
      return on && v != null ? <g key={d.id}>{handle(xOfI(i), yOfP(v), d.color, "a")}<text x={xOfI(i) + 8} y={yOfP(v) + 16} fontSize={10.5} fill={d.color}>AVWAP from {bars.d[Math.min(N - 1, i)]}</text></g> : null;
    }
    if (!d.b) return null;
    const B = xy(d.b);
    const label = (x: number, y: number, angle: number) => d.text ? (
      <text x={x} y={y} transform={angle ? `rotate(${angle} ${x} ${y})` : undefined} fill={d.textColor ?? d.color} style={{ font: fontOf(d) }}
        textAnchor={d.textH === "left" ? "start" : d.textH === "right" ? "end" : "middle"}>
        {d.text.split("\n").map((ln, k) => <tspan key={k} x={x} dy={k ? "1.2em" : d.textV === "bottom" ? (d.textSize ?? 12) + 4 : d.textV === "middle" ? (d.textSize ?? 12) / 3 : -6}>{ln}</tspan>)}
      </text>) : null;
    if (d.type === "rect") {
      const x0 = Math.min(A.x, B.x), y0 = Math.min(A.y, B.y), x1 = Math.max(A.x, B.x), y1 = Math.max(A.y, B.y);
      const tx = d.textH === "left" ? x0 + 4 : d.textH === "right" ? x1 - 4 : (x0 + x1) / 2, ty = d.textV === "bottom" ? y1 - 6 - (d.textSize ?? 12) : d.textV === "middle" ? (y0 + y1) / 2 : y0 + 6;
      return <g key={d.id}><rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill={d.fill ?? d.color} fillOpacity={d.fillOpacity ?? 0.12} stroke={d.color} strokeOpacity={op} strokeWidth={w} strokeDasharray={dash} />
        {label(tx, ty, 0)}{on && <>{handle(A.x, A.y, d.color, "a")}{handle(B.x, B.y, d.color, "b")}</>}</g>;
    }
    const { P1, P2 } = lineEnds(d);
    const ang = (Math.atan2(B.y - A.y, B.x - A.x) * 180) / Math.PI;
    const upright = ang > 90 || ang < -90 ? ang + 180 : ang;
    const L = B.x >= A.x ? A : B, R = B.x >= A.x ? B : A;
    const tPt = d.textH === "left" ? L : d.textH === "right" ? R : { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
    // stats box (TradingView: price range, % change, bars, date range, angle)
    const st = d.stats ?? NO_STATS;
    const showStats = (d.statsAlways || on) && (st.range || st.pct || st.bars || st.dates || st.angle);
    let statBox: JSX.Element | null = null;
    if (showStats) {
      const ia = pointIndex(bars.d, d.a), ib = pointIndex(bars.d, d.b), diff = d.b.p - d.a.p, pct = d.a.p ? (diff / d.a.p) * 100 : 0;
      const days = Math.round((Date.parse(d.b.t) - Date.parse(d.a.t)) / 864e5 + ((d.b.off ?? 0) - (d.a.off ?? 0)) * (interval === "W" ? 7 : 1.4));
      const lines: string[] = [];
      if (st.range || st.pct) lines.push(`${st.range ? `${diff >= 0 ? "+" : ""}${fmtP(diff)}` : ""}${st.range && st.pct ? " " : ""}${st.pct ? `(${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)` : ""}`);
      if (st.bars || st.dates) lines.push(`${st.bars ? `${ib - ia} ${interval === "W" ? "weeks" : "bars"}` : ""}${st.bars && st.dates ? ", " : ""}${st.dates ? `${days}d` : ""}`);
      if (st.angle) lines.push(`${(-ang).toFixed(1)}°`);
      const pos = d.statsPos ?? "right", anchor = pos === "left" ? L : pos === "right" ? R : { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
      const bw = Math.max(...lines.map((l) => l.length)) * 6.8 + 14, bh = lines.length * 15 + 8;
      const bx = pos === "left" ? anchor.x - bw - 10 : pos === "right" ? anchor.x + 10 : anchor.x - bw / 2, by = anchor.y + (pos === "center" ? 10 : -bh / 2);
      statBox = <g pointerEvents="none"><rect x={bx} y={by} width={bw} height={bh} rx={4} fill={theme.bg} fillOpacity={0.92} stroke={d.color} strokeOpacity={0.6} />
        {lines.map((l, k) => <text key={k} x={bx + 7} y={by + 16 + k * 15} fontSize={11} fill={theme.fg} fontFamily="ui-monospace,monospace">{l}</text>)}</g>;
    }
    return <g key={d.id}>
      <line x1={P1.x} y1={P1.y} x2={P2.x} y2={P2.y} stroke={d.color} strokeOpacity={op} strokeWidth={w} strokeDasharray={dash} strokeLinecap="round" />
      {d.mid && <circle cx={(A.x + B.x) / 2} cy={(A.y + B.y) / 2} r={3} fill={d.color} />}
      {label(tPt.x, tPt.y, upright)}
      {statBox}
      {on && <>{handle(A.x, A.y, d.color, "a")}{handle(B.x, B.y, d.color, "b")}</>}
    </g>;
  };
  const snapDot = drawing && hover && inPane(hover.x, hover.y) && tool !== "measure" ? (() => { const i = iOfX(hover.x), p = tool === "avwap" ? bars.l[Math.max(0, Math.min(N - 1, Math.round(i)))] : snap(i, hover.y); return { x: xOfI(Math.round(i)), y: yOfP(p), p }; })() : null;
  const m = meas ? measure(meas.a, meas.b) : null;
  const li = legendI != null && legendI >= 0 && legendI < N ? legendI : N - 1;
  const chg = li > 0 ? (bars.c[li] / bars.c[li - 1] - 1) * 100 : null;
  const selDraw = draws.find((d) => d.id === sel);
  const btn = (on: boolean) => `flex h-6 w-6 shrink-0 items-center justify-center rounded ${on ? "bg-primary/20 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`;
  const TOOLS: [Tool, string, JSX.Element][] = [
    ["cursor", "Move and select (Esc)", <MousePointer2 size={15} />], ["trend", "Trend line — click the start, then click the end (or drag)", <MoveDiagonal size={15} />],
    ["ray", "Extended line — a trend line that keeps going right", <MoveRight size={15} />], ["hline", "Horizontal line — click a price", <Minus size={15} />],
    ["rect", "Rectangle — click two corners (or drag)", <Square size={14} />], ["avwap", "Anchored VWAP — click the bar to start from", <Waves size={15} />],
    ["measure", "Measure — click two points (or drag) for % change and bars", <Ruler size={15} />],
  ];

  const editDraw = draws.find((d) => d.id === editing) ?? null;
  return (
    <div role="region" aria-label="Stock price chart" className={`relative flex min-h-0 flex-col ${className}`} dir="ltr">
      {editDraw && <DrawSettings d={editDraw} dates={bars.d} onChange={(next) => saveDraws((ds) => ds.map((x) => (x.id === next.id ? next : x)))} onClose={() => setEditing(null)} />}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-1 pb-1 text-[11.5px]">
        <div className="flex overflow-hidden rounded-md border border-border">
          {(["2H","D","W"] as const).map(k => <button key={k} type="button" aria-pressed={choice === k}
            onClick={() => { cancelPlacement(); setIntervalS(k); }}
            className={`px-2 py-0.5 font-mono ${choice === k ? "bg-primary/20 font-semibold text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            {k === "D" ? "Daily" : k === "W" ? "Weekly" : "2H"}</button>)}
        </div>
        <button type="button" onClick={() => fit(rangeKey)} aria-label="Back to latest candles" title="Back to latest candles"
          className="rounded border border-border p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"><ArrowRightToLine size={14} /></button>
        <div className="flex flex-wrap gap-1">
          {[...IND, ...(!maximized ? [{ key:"rs",label:"RS line",color:"#5b8def" } as const] : [])].map(indicator => {
            const collapsed = indicator.key === "rs" && canShowRs && rsHeight === 0;
            const active = ind[indicator.key] && !collapsed;
            return <button key={indicator.key} aria-pressed={active} onClick={() => {
              if (collapsed) { setRsSize(null); saveRsSize(); }
              else setInd(current => ({...current,[indicator.key]:!current[indicator.key]}));
            }} className={`rounded border px-1.5 py-0.5 ${active ? "border-border" : "border-transparent text-muted-foreground line-through opacity-60"}`}
              style={active ? { color:indicator.color } : undefined}>{indicator.label}</button>;
          })}
        </div>
        <div className="contents">
          {(reports.length > 0 || upcoming) && <Popover open={reportsOpen} onOpenChange={setReportsOpen}>
            <PopoverTrigger asChild><button type="button" data-chart-events
              className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-primary" aria-label="Earnings reports" title="Earnings reports">Reports</button></PopoverTrigger>
            <PopoverContent aria-label="Earnings reports" align="end"
              className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1rem)] overflow-auto p-3 text-xs leading-relaxed">
              <label className="flex items-center justify-between gap-2 border-b border-border pb-2 font-medium">
                Report date
                <select value={upcomingSelected ? "upcoming" : pinnedReport?.date ?? ""} onChange={event => setSelectedReport(event.target.value)}
                  className="min-w-0 rounded border border-border bg-background px-2 py-1 text-foreground">
                  {upcoming && <option value="upcoming">Upcoming · {upcoming.date}</option>}
                  {reports.map(marker => <option key={marker.date} value={marker.date}>{marker.date}</option>)}
                </select>
              </label>
              <div className="pt-2" aria-live="polite">
                {upcomingSelected ? <>
                  {upcomingDescription.split("\n").map(line => <p key={line} className="mb-1">{line}</p>)}
                  {upcoming.epsEstimate == null && upcoming.revenueEstimate == null && <p className="text-muted-foreground">No matching analyst estimate available.</p>}
                </> : pinnedReport && reportContent(pinnedReport)}
              </div>
            </PopoverContent>
          </Popover>}
          {upcoming && upcomingIndex >= N && <button type="button" data-chart-events onClick={() => {
            const range = chart.current?.timeScale().getVisibleLogicalRange();
            if (range) chart.current?.timeScale().setVisibleLogicalRange({from:Math.min(range.from,N - 10),to:upcomingIndex + 3});
          }} title={upcomingDescription} aria-label={"Next earnings · " + NOTE_DATE.format(new Date(upcoming.date))}
            className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-amber-300">
            <span aria-hidden="true">E · {NOTE_DATE.format(new Date(upcoming.date))}</span></button>}
          {shownFuture.length > 0 && <button type="button" data-chart-events onClick={() => {
            const last = Math.max(...shownFuture.map(e => futureIndex(e.end ?? e.date) >= 0 ? futureIndex(e.end ?? e.date) : futureIndex(e.date)));
            chart.current?.timeScale().setVisibleLogicalRange({from:N - 40,to:last + 4});
          }} title={shownFuture.map(e => `${e.date} · ${e.title}`).join("\n")}
            className="rounded border border-sky-400/40 bg-sky-400/10 px-1.5 py-0.5 text-sky-300">Upcoming · {shownFuture.length}</button>}
          {catalysts && <button type="button" data-chart-events aria-label="Catalyst notes" title="Catalyst notes" aria-pressed={showNotes} onClick={() => { setShowNotes(!showNotes); setNotesOpen(null); }}
            className={`rounded border px-1.5 py-0.5 ${showNotes ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>Notes</button>}
          {catalysts && <button type="button" data-chart-events aria-pressed={notesOpen === "all" && !analystOnly} onClick={openEventIndex}
            className="rounded border border-border px-1.5 py-0.5 text-muted-foreground hover:text-foreground aria-pressed:border-primary/50 aria-pressed:text-primary">
            Events · {allEvents.length}
          </button>}
          {catalysts && <Popover open={ratingsOpen} onOpenChange={setRatingsOpen}>
            <PopoverTrigger asChild><button type="button" data-chart-events
              className={`rounded border px-1.5 py-0.5 ${analystOnly || ratingsOpen ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
              Analyst ratings · {analystRatings.length}
            </button></PopoverTrigger>
            <PopoverContent aria-label="Analyst ratings" align="end"
              className="flex max-h-[min(29rem,var(--radix-popover-content-available-height))] w-96 max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                <label className="flex items-center gap-2">Rating type
                  <select value={ratingFilter} onChange={event => setRatingFilter(event.target.value)} className="rounded border border-border bg-background px-1.5 py-1">
                    <option value="All">All ratings</option><option value="Analyst upgrade">Upgrades</option>
                    <option value="Analyst downgrade">Downgrades</option><option value="Analyst coverage">Coverage changes</option><option value="Analyst price target">Price target changes</option>
                  </select>
                </label>
                <button type="button" aria-pressed={analystOnly} onClick={toggleAnalystRatings}
                  className="rounded border border-border px-2 py-1 hover:bg-accent aria-pressed:border-primary/50 aria-pressed:text-primary">Analyst-only timeline</button>
              </div>
              <label className="flex items-center gap-2 border-b border-border py-2 text-muted-foreground">
                <input type="checkbox" checked={showRatingMarkers} onChange={event => setShowRatingMarkers(event.target.checked)} />
                Show analyst markers on price candles
              </label>
              <div className="min-h-0 overflow-y-auto">
                {analystRatings.filter(event => ratingFilter === "All" || catalystLabel(event) === ratingFilter).map(event => {
                  const anchor = analystAnchors.find(item => item.events.includes(event));
                  return <article key={JSON.stringify([event.date,event.title])} className="space-y-1 border-b border-border/60 py-2 last:border-0">
                    <p className="flex items-center justify-between gap-2"><b style={{color:event.color}}>{catalystLabel(event)}</b><time className="text-muted-foreground">{event.date}</time></p>
                    <p className="break-words font-medium leading-snug">{event.title}</p>
                    <CatalystPriceTarget event={event} price={daily.c[daily.c.length - 1]} />
                    {event.detail && event.detail !== event.title && <p className="line-clamp-2 text-muted-foreground">{event.detail}</p>}
                    <div className="flex items-center justify-between gap-2">
                      {event.url ? <a href={event.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">{event.source}<ExternalLink size={10} /></a> : <span className="text-muted-foreground">{event.source}</span>}
                      {anchor && <button type="button" className="text-primary hover:underline" onClick={() => showRatingCandle(anchor.index)}>Show candle</button>}
                    </div>
                  </article>;
                })}
                {!analystRatings.some(event => ratingFilter === "All" || catalystLabel(event) === ratingFilter) &&
                  <p className="py-2 text-muted-foreground">{analystRatings.length ? "No ratings of this type in the scan." : "No analyst ratings found in the current scan."}</p>}
              </div>
            </PopoverContent>
          </Popover>}
          <button onClick={() => chart.current?.priceScale("right").applyOptions({ autoScale: true })} className="rounded border border-border px-1.5 py-0.5 font-mono text-muted-foreground hover:text-foreground" title="Fit prices to the visible bars (or double-click the price axis)">Auto</button>
          <button onClick={() => setLog((v) => !v)} className={`rounded border px-1.5 py-0.5 font-mono ${log ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground"}`} title="Log scale: equal % moves look the same size">Log</button>
        </div>
      </div>
      {waitingForBars && <div role="status" className="absolute inset-x-0 top-1/2 z-10 text-center text-sm text-muted-foreground">
        {intraday.isError ? <>Two-hour bars unavailable. <button type="button" onClick={() => void intraday.refetch()}
          className="text-primary hover:underline">Retry</button></> : "Loading two-hour candles…"}
      </div>}
      <div className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-1 pb-1 font-mono text-[11px] ${waitingForBars ? "invisible" : ""}`}>
        <span className="text-muted-foreground">{isTwoHour && bars.d[li] ? ET_DATE_TIME.format(new Date(bars.d[li])) + " ET" : bars.d[li]}</span>
        <span>O {fmtP(bars.o[li])} H {fmtP(bars.h[li])} L {fmtP(bars.l[li])} C {fmtP(bars.c[li])}{chg != null && <span className="ms-1" style={{ color: chg >= 0 ? theme.up : theme.down }}>{chg >= 0 ? "+" : ""}{chg.toFixed(2)}%</span>}</span>
        <span className="text-muted-foreground">Vol {Intl.NumberFormat("en-US", { notation: "compact" }).format(bars.v[li])}</span>
        {isTwoHour && <span className="text-muted-foreground">{intraday.data?.source} · Regular session</span>}
        {IND.filter((x) => ind[x.key]).map((x) => <span key={x.key} style={{ color: x.color }}>{x.label} {series[x.key][li] != null ? fmtP(series[x.key][li]!) : "—"}</span>)}
      </div>

      <div ref={wrap} className={`flex min-h-0 flex-1 ${waitingForBars ? "invisible" : ""}`}>
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={paneBox} className="relative min-h-0 flex-1" data-price-plot onContextMenu={onDrawingContextMenu}>
            <div ref={mainEl} className="absolute inset-0" />
            <div data-draw-toolbar role="group" aria-label="Drawing tools" className="absolute left-1 top-1 z-[6] flex max-h-[calc(100%-0.5rem)] flex-col items-center gap-0.5 overflow-y-auto rounded-md border border-border bg-card/95 p-0.5 shadow-sm">
              {TOOLS.map(([k, title, icon]) => <button key={k} title={k === "trend" || k === "ray" || k === "measure" ? title + " · Right-click to cancel" : title} aria-label={title} aria-pressed={tool === k} onClick={() => { setTool(k); setPending(null); if (k !== "measure") setMeas(null); }} className={btn(tool === k)}>{icon}</button>)}
              <span aria-hidden="true" className="my-0.5 h-px w-4 shrink-0 bg-border" />
              <button title={magnet ? "Magnet on: points snap to the candle's open, high, low or close" : "Magnet off: points go exactly where you click"} aria-label="Magnet" aria-pressed={magnet} onClick={() => setMagnet((v) => !v)} className={btn(magnet)}><Magnet size={14} /></button>
              <button title="Remove every drawing on this stock" aria-label="Remove every drawing" onClick={() => { if (draws.length) { saveDraws(() => []); setSel(null); } }} className={btn(false)}><Eraser size={14} /></button>
            </div>
            {currentPriceY >= 0 && currentPriceY < paneH && paneW > 0 && <div aria-hidden="true" data-current-price-guide
              className="pointer-events-none absolute left-0 z-[3] border-t border-dotted"
              style={{top:Math.round(currentPriceY),width:paneW,borderTopColor:withAlpha(theme.fg,CURRENT_PRICE_LINE_OPACITY)}} />}
            {markHover && mainEl.current && (hoveredAppearance?.length || (hoveredRatings?.length && !ratingsOpen)) ? (() => {
              const rect = mainEl.current!.getBoundingClientRect();
              const anchor = new DOMRect(rect.left + markHover.x - 150,rect.top + markHover.y - 4,0,8);
              return <CatalystReportHover events={hoveredAppearance ?? hoveredRatings!} anchor={anchor} price={daily.c[daily.c.length - 1]}
                label={hoveredAppearance ? "Issuer webcast or presentation" : "Analyst rating on price chart"} showDetail={!!hoveredAppearance} />;
            })() : null}
            {markHover && !reportsOpen && (() => {
              const m = hoveredReport;
              if (!m || (!m.summary && !m.title)) return null;
              const w = Math.min(340,paneW - 8), left = Math.max(4, Math.min(markHover.x - w / 2, paneW - w - 4)), below = markHover.y < paneH * 0.55;
              return <div role="tooltip" aria-label="Earnings summary" className="pointer-events-none absolute z-[7] rounded-lg border border-border bg-popover px-3 py-2 text-[11.5px] leading-snug text-popover-foreground shadow-xl"
                style={{ width: w, left, ...(below ? { top: markHover.y + 14 } : { bottom: paneH - markHover.y + 14 }) }}>
                {reportContent(m)}
              </div>;
            })()}
            {shownFuture.length > 0 && paneH > 0 && <svg className="absolute left-0 top-0 z-[4]" aria-label="Upcoming events" width={paneW} height={paneH} style={{ pointerEvents: "none" }}>
              {shownFuture.map((e, k) => {
                const a = xOfI(futureIndex(e.date)), endI = e.end ? futureIndex(e.end) : -1, b = endI >= 0 ? xOfI(endI) : e.end ? xOfI(N + futureDates.length - 1) : a;
                if (b < 0 || a > paneW) return null;
                const x = Math.max(0, a), w = Math.max(0, Math.min(paneW, b) - x), y = 6 + (k % 3) * 20, label = e.kind === "Earnings" ? "E" : e.kind;
                return <g key={`${e.kind}${e.date}${k}`}>
                  {e.end ? <rect x={x} y={0} width={Math.max(2, w)} height={paneH} fill="#38bdf8" opacity={0.07} />
                    : <line x1={a} x2={a} y1={y + 16} y2={paneH} stroke="#38bdf8" strokeDasharray="3 4" opacity={0.7} />}
                  <g style={{ pointerEvents: "auto", cursor: e.url ? "pointer" : "help" }} onPointerEnter={() => setFutHover({ e, x: a })} onPointerLeave={() => setFutHover(null)}
                    onClick={() => { if (e.url) window.open(e.url, "_blank", "noopener"); }}>
                    <rect x={Math.min(paneW - 8, Math.max(0, a - 2))} y={y} width={label.length * 6.2 + 12} height={16} rx={3} fill="#0c4a6e" stroke="#38bdf8" strokeOpacity={0.6} />
                    <text x={Math.min(paneW - 8, Math.max(0, a - 2)) + 6} y={y + 11.5} fontSize={10} fill="#e0f2fe">{label}</text>
                  </g>
                </g>;
              })}
            </svg>}
            {futHover && <div role="tooltip" aria-label="Upcoming event" className="pointer-events-none absolute z-[7] w-[280px] rounded-lg border border-border bg-popover px-3 py-2 text-[11.5px] leading-snug text-popover-foreground shadow-xl"
              style={{ top: 70, left: Math.max(4, Math.min(futHover.x - 140, paneW - 284)) }}>
              <p className="font-semibold">{futHover.e.title}</p>
              <p className="text-[10.5px] text-muted-foreground">{futHover.e.end ? `Expected ${NOTE_DATE.format(new Date(futHover.e.date))} – ${NOTE_DATE.format(new Date(futHover.e.end))}` : `${futHover.e.exact ? "" : "About "}${NOTE_DATE.format(new Date(futHover.e.date))}`}{futHover.e.kind === "Lock-up expiry" ? " (estimate)" : ""}</p>
              <p className="mt-1 text-foreground/85">“{futHover.e.quote}”</p>
              <p className="mt-1 text-[10.5px] text-muted-foreground">{futHover.e.source}{futHover.e.found ? ` · ${futHover.e.found}` : ""}{futHover.e.url ? " · click to open" : ""}</p>
            </div>}
            {showUpcoming && !hasTimeline && <svg className="pointer-events-none absolute left-0 top-0 z-[4]" aria-label="Scheduled earnings marker" width={paneW} height={paneH}>
              <line x1={scheduledX} x2={scheduledX} y1={0} y2={paneH-20} stroke="#ebba66" opacity={0.6} strokeDasharray="4 4" />
              <circle cx={scheduledX} cy={paneH-13} r={8} fill="#ebba66" />
              <text x={scheduledX} y={paneH-10} textAnchor="middle" fill="#18140c" fontSize={10} fontWeight={700}>E</text>
            </svg>}
            {hasTimeline && activeEvent && activeX >= 0 && activeX < paneW && activeLow >= 0 && activeLow < paneH &&
              <svg aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-[4]" width={paneW} height={paneH} data-catalyst-guides>
                <line x1={activeX} x2={activeX} y1={Math.min(paneH,activeLow + 6)} y2={paneH}
                  stroke={activeEvent.color} strokeDasharray="3 3" strokeOpacity={0.8} />
                {activeLow + 6 < paneH && <circle cx={activeX} cy={activeLow + 5} r={2.5} fill={activeEvent.color} />}
              </svg>}
            {selDraw && !drag.current && !editing && (
              <div data-draw-toolbar className="absolute left-1/2 top-2 z-[6] -translate-x-1/2">
                <DrawToolbar d={selDraw} onChange={(p) => saveDraws((ds) => ds.map((x) => (x.id === selDraw.id ? { ...x, ...p } : x)))} onSettings={() => setEditing(selDraw.id)}
                  onDelete={() => { saveDraws((ds) => ds.filter((x) => x.id !== selDraw.id)); setSel(null); }}
                  onClone={() => { const k = interval === "W" ? 2 : 5; const mv = (pt: Draw["a"]) => pointAt(bars.d, pointIndex(bars.d, pt) + k, pt.p); const c: Draw = { ...selDraw, id: uid(), locked: false, a: selDraw.type === "hline" ? { ...selDraw.a, p: selDraw.a.p * 1.01 } : mv(selDraw.a), b: selDraw.b ? mv(selDraw.b) : undefined }; saveDraws((ds) => [...ds, c]); setSel(c.id); }} />
              </div>
            )}
            {/* line price labels on the price axis */}
            <svg className="pointer-events-none absolute top-0 z-[5]" style={{ left: paneW }} width={Math.max(0, (mainEl.current?.clientWidth ?? 0) - paneW)} height={paneH}>
              {shown.filter((d) => isLine(d) && d.plabels && d.b).flatMap((d) => [d.a, d.b!].map((pt, k) => { const y = yOfP(pt.p); return y < 0 || y > paneH ? null : <g key={`${d.id}${k}`}><rect x={1} y={y - 9} width={62} height={18} rx={3} fill={d.color} /><text x={6} y={y + 4} fontSize={11} fill="#fff" fontFamily="ui-monospace,monospace">{fmtP(pt.p)}</text></g>; }))}
            </svg>
            <svg className="absolute left-0 top-0 z-[5]" width={paneW} height={paneH}
              style={{ pointerEvents: overlayActive ? "auto" : "none", cursor: drawing ? "crosshair" : drag.current ? "grabbing" : hoverHit ? "move" : "default" }}
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => { setHover(null); if (!drag.current) setHoverHit(null); }}>
              {shown.map((d) => renderDraw(d))}
              {pending && renderDraw({ id: "pending", type: pending.type as Draw["type"], a: pending.a, b: pending.b, color: COLORS[draws.length % COLORS.length] }, true)}
              {drawing && hover && inPane(hover.x, hover.y) && <g pointerEvents="none">
                <line x1={0} x2={paneW} y1={snapDot?.y ?? hover.y} y2={snapDot?.y ?? hover.y} stroke={theme.text} strokeDasharray="4 4" strokeWidth={0.8} />
                <line x1={snapDot?.x ?? hover.x} x2={snapDot?.x ?? hover.x} y1={0} y2={paneH} stroke={theme.text} strokeDasharray="4 4" strokeWidth={0.8} />
                {snapDot && <circle cx={snapDot.x} cy={snapDot.y} r={4} fill={theme.fg} />}
              </g>}
              {meas && m && (() => {
                const ax = xOfI(meas.a.i), bx = xOfI(meas.b.i), ay = yOfP(meas.a.p), by = yOfP(meas.b.p), up = m.diff >= 0, col = up ? "#5b8def" : theme.down;
                const top = Math.min(ay, by), bot = Math.max(ay, by), cx = (ax + bx) / 2;
                return <g pointerEvents="none"><rect x={Math.min(ax, bx)} y={top} width={Math.abs(bx - ax)} height={bot - top} fill={col} fillOpacity={0.15} stroke={col} strokeDasharray="3 2" />
                  <line x1={cx} x2={cx} y1={ay} y2={by} stroke={col} markerEnd="" /><rect x={cx - 66} y={up ? top - 40 : bot + 6} width={132} height={34} rx={4} fill={col} />
                  <text x={cx} y={up ? top - 26 : bot + 20} fontSize={11} textAnchor="middle" fill="#fff" fontFamily="ui-monospace,monospace">{`${m.diff >= 0 ? "+" : ""}${fmtP(m.diff)} (${m.pct >= 0 ? "+" : ""}${m.pct.toFixed(2)}%)`}</text>
                  <text x={cx} y={up ? top - 12 : bot + 34} fontSize={10.5} textAnchor="middle" fill="#fff" fontFamily="ui-monospace,monospace">{`${m.bars} ${interval === "W" ? "weeks" : "bars"}`}</text></g>;
              })()}
            </svg>
          </div>
          {hasTimeline && <section data-chart-events aria-label="Catalyst timeline"
            className="relative shrink-0 overflow-hidden border-y border-border/70 bg-card/40" style={{ height:noteLabels.length ? TIMELINE_HEIGHT : 22 }}>
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0" width={paneW} height={58}>
              <line x1={0} x2={paneW} y1={10} y2={10} stroke="currentColor" className="text-border" />
              {noteLabels.map(({index,events,x,left}) => <g key={index} data-session={bars.d[index]}>
                <path d={`M ${x} 10 V 14 L ${Math.min(left + labelWidth - 9, Math.max(left + 9, x))} 23`}
                  fill="none" stroke={events[0].color} strokeOpacity={activeIndex === index ? 1 : 0.65} />
              </g>)}
            </svg>
            {ticks.map(({x,indices,events}) => <button key={indices[0]} type="button"
              className="absolute top-1 z-[2] flex h-3 w-3 -translate-x-1/2 items-center justify-center rounded focus-visible:ring-2 focus-visible:ring-primary"
              style={{left:Math.max(7,Math.min(paneW - 7,x))}}
              aria-label={events.length === 1 ? events[0].date + " · " + events[0].title : events.length + " events near " + events[0].date}
              title={events.map(event => event.date + " · " + event.title).join("\n")}
              onClick={() => { setHighlightedNote(null); setReportAnchor(null); setNotesOpen(indices); }}>
              <span aria-hidden className="rounded-full" style={{background:events[0].color,width:events.length > 1 ? 8 : 5,height:events.length > 1 ? 8 : 5}} />
            </button>)}
            {showUpcoming && upcoming && <span role="img" aria-label={`Scheduled earnings marker, ${upcoming.date}, ${upcoming.timing}`}
              title={upcomingDescription}
              className="absolute top-px z-[1] grid h-3.5 w-3.5 -translate-x-1/2 place-items-center rounded-sm bg-amber-300 text-[9px] font-bold leading-none text-amber-950"
              style={{left:Math.min(paneW - 7, Math.max(7, scheduledX))}}>E</span>}
            {noteLabels.map(({index,events,left,grouped,extra}) => <button key={index} type="button"
              className={`absolute top-[23px] flex h-[43px] flex-col justify-center rounded border border-border bg-card px-2 text-start hover:bg-accent focus-visible:outline focus-visible:outline-primary ${activeIndex === index ? "bg-accent" : ""}`}
              style={{ left,width:labelWidth,borderLeftColor:events[0].color }}
              aria-label={`${catalystLabel(events[0])} on ${events[0].date}. ${events[0].title}${extra ? `. ${extra} more events nearby` : ""}`}
              aria-expanded={Array.isArray(notesOpen) && notesOpen[0] === index}
              onClick={() => setNotesOpen(Array.isArray(notesOpen) && notesOpen[0] === index ? null : grouped)}
              onPointerEnter={event => { setHighlightedNote(index); setReportAnchor(event.currentTarget.getBoundingClientRect()); }}
              onPointerLeave={() => { setHighlightedNote(null); setReportAnchor(null); }}
              onFocus={event => { setHighlightedNote(index); setReportAnchor(event.currentTarget.getBoundingClientRect()); }}
              onBlur={() => { setHighlightedNote(null); setReportAnchor(null); }}>
              <span className="flex w-full items-center gap-1 text-[10px] leading-3">
                <span className="shrink-0 font-semibold tabular-nums" style={{ color:events[0].color }}>{NOTE_DATE.format(new Date(events[0].date))}</span>
                <span className="truncate text-muted-foreground">{catalystLabel(events[0])}</span>
                {extra > 0 && <span className="ms-auto shrink-0 rounded bg-muted px-1 font-semibold">+{extra}</span>}
              </span>
              <span className="line-clamp-2 text-[11px] font-medium leading-[12px]">{timelineHeadline(events[0])}</span>
            </button>)}
            {highlightedNote != null && reportAnchor && activeEvent && activeX >= 0 && activeX < paneW && notesOpen == null &&
              <CatalystReportHover events={[activeEvent]} anchor={reportAnchor} price={daily.c[daily.c.length - 1]} />}
          </section>}
          {canShowRs && <ChartPaneResize label="Resize RS line vs SPY" axis="y" direction={-1}
            size={rsHeight} min={48} max={rsMax} onResize={setRsSize} onCommit={saveRsSize} />}
          <div aria-label="RS line vs SPY pane" className="relative shrink-0 overflow-hidden" style={{ height:rsHeight,display:rsHeight ? undefined : "none" }}>
            <div ref={rsEl} className="absolute inset-0" />
            <span className="pointer-events-none absolute left-2 top-1 z-[2] text-[10.5px] text-muted-foreground">RS line vs SPY</span>
          </div>
          {notesOpen != null && <section data-chart-events aria-label="Chart catalyst details"
            className="mt-1 max-h-[min(24%,10rem)] shrink-0 overflow-y-auto rounded-md border border-border bg-card px-3 pb-2 text-xs">
            <div className="sticky top-0 flex items-center justify-between gap-2 bg-card py-1">
              <h3 className="text-sm font-semibold">{notesOpen === "all" ? analystOnly ? "Analyst ratings" : "Chart events" : notesOpen.length === 1 ? `Events on the ${isTwoHour ? ET_DATE_TIME.format(new Date(bars.d[notesOpen[0]])) + " ET" : bars.d[notesOpen[0]]} candle` : "Nearby chart events"}</h3>
              <div className="flex shrink-0 items-center gap-1">
                {notesOpen !== "all" && <button type="button" onClick={() => setNotesOpen("all")}
                  className="rounded px-1.5 py-1 text-[11px] text-primary hover:bg-accent">{analystOnly ? "All analyst ratings" : "All chart events"}</button>}
                <button type="button" aria-label="Close chart events" onClick={() => setNotesOpen(null)} className="rounded p-1 hover:bg-accent"><X size={14} /></button>
              </div>
            </div>
            {notesOpen === "all" && <div className="flex flex-wrap gap-2 border-t border-border py-2">
              <input aria-label="Search chart events" placeholder="Search events" value={eventSearch} onChange={event => setEventSearch(event.target.value)}
                className="min-w-0 grow rounded border border-border bg-background px-2 py-1" />
              {!analystOnly && <select aria-label="Filter chart events by type" value={eventKind} onChange={event => setEventKind(event.target.value)}
                className="max-w-48 rounded border border-border bg-background px-2 py-1">
                <option value="">All types</option>{eventKinds.map(kind => <option key={kind}>{kind}</option>)}
              </select>}
            </div>}
            {noteDetails.length ? noteDetails.flatMap(({index,events}) => events.map(event =>
              <article key={JSON.stringify([event.date,event.kind,event.title])} className="space-y-1 border-t border-border py-2">
                <p className="text-[11px]"><b style={{ color:event.color }}>{catalystLabel(event)}</b> · {event.source.startsWith("SEC ") ? "Filed " : event.source === "Earnings data" ? "Reported " : "Published "}{event.date}{event.timing ? ` · ${event.timing}` : ""}</p>
                <p className="break-words leading-snug">{event.title}</p>
                <CatalystPriceTarget event={event} price={daily.c[daily.c.length - 1]} />
                {event.detail && event.detail !== event.title && <p className="text-muted-foreground">{event.detail}</p>}
                {typeof index === "number" && interval === "D" && bars.d[index] !== event.date && <p className="text-muted-foreground">Shown on the next trading candle · {bars.d[index]}</p>}
                {event.url ? <a href={event.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">{event.source}<ExternalLink size={10} /></a>
                  : <p className="text-muted-foreground">{event.source}</p>}
                {notesOpen === "all" && typeof index === "number" && <button type="button"
                  className="ml-3 text-primary hover:underline" onClick={() => focusCandle(index)}>Show candle</button>}
                {event.related?.map(report => <p key={JSON.stringify([report.kind,report.title,report.url])} className="text-muted-foreground">
                  {report.kind !== event.kind && <b>{report.kind} · </b>}
                  {report.url && report.url !== event.url ? <a href={report.url} target="_blank" rel="noreferrer" className="text-primary hover:underline" title={report.source}>{report.title}</a> : report.title}
                </p>)}
              </article>)) : <p className="py-2 text-muted-foreground">No events match this view.</p>}
          </section>}
          <p className="pt-0.5 text-end text-[9.5px] text-muted-foreground">Chart engine: <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer" className="hover:underline">TradingView Lightweight Charts™</a></p>
        </div>
      </div>
    </div>
  );
}
