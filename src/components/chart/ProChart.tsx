import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ColorType, CrosshairMode, LineStyle, PriceScaleMode, createChart,
  type IChartApi, type IPriceLine, type ISeriesApi, type Logical, type Time, type UTCTimestamp,
} from "lightweight-charts";
import { Eraser, Magnet, Minus, MousePointer2, MoveDiagonal, MoveRight, Ruler, Square, Trash2, Waves } from "lucide-react";
import { emaSeries, smaSeries, type Bars } from "@/lib/portfolio/engine";
import { anchoredVwap, distToSegment, measure, pointAt, pointIndex, rayEnd, rsLine, toWeekly, weeklyRs, type ChartPoint } from "@/lib/proChart";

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
type Draw = { id: string; type: Exclude<Tool, "cursor" | "measure">; a: ChartPoint; b?: ChartPoint; color: string };
export interface ProLevel { price: number; label: string; color: string }
export interface ProMarker { date: string; label: string; title?: string; color?: string }

const COLORS = ["#5b8def", "#f0a830", "#2fbf71", "#e0558f", "#a173e6"];
const AVWAP_COLOR = "#20b2aa";
const IND = [
  { key: "e9", label: "9 EMA", color: "#3cc6e8" },
  { key: "e21", label: "21 EMA", color: "#f0a830" },
  { key: "s50", label: "50 SMA", color: "#4aa8e8" },
  { key: "s200", label: "200 SMA", color: "#e0558f" },
] as const;
type IndKey = (typeof IND)[number]["key"] | "vol" | "rs";
const RANGES = [["1M", 21], ["3M", 63], ["6M", 126], ["1Y", 252], ["2Y", 504], ["All", 99999]] as const;
const store = { get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } }, set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } } };
const fmtP = (v: number) => (Math.abs(v) >= 1000 ? v.toFixed(0) : Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(2));
const uid = () => Math.random().toString(36).slice(2, 9);
const ts = (d: string) => (Date.parse(`${d}T00:00:00Z`) / 1000) as UTCTimestamp;
/** The app's theme colours as rgb() strings (the chart engine can't read CSS variables). */
function cssColor(expr: string) {
  const el = document.createElement("span");
  el.style.color = expr; el.style.display = "none"; document.body.appendChild(el);
  const c = getComputedStyle(el).color; el.remove();
  return c || "#888";
}

export function ProChart({ symbol, daily, spy, markers = [], levels = [], className = "" }: {
  symbol: string; daily: Bars; spy?: Bars | null; markers?: ProMarker[]; levels?: ProLevel[]; className?: string;
}) {
  // ---- settings ----
  const [interval, setIntervalS] = useState<"D" | "W">(() => store.get("pc-interval", "D"));
  const [ind, setInd] = useState<Record<IndKey, boolean>>(() => ({ e9: false, e21: true, s50: true, s200: true, vol: true, rs: true, ...store.get("pc-ind", {}) }));
  const [log, setLog] = useState<boolean>(() => store.get("pc-log", false));
  const [magnet, setMagnet] = useState<boolean>(() => store.get("pc-magnet", true));
  const [rangeKey, setRangeKey] = useState<string>(() => store.get("pc-range", "6M"));
  useEffect(() => store.set("pc-interval", interval), [interval]);
  useEffect(() => store.set("pc-ind", ind), [ind]);
  useEffect(() => store.set("pc-log", log), [log]);
  useEffect(() => store.set("pc-magnet", magnet), [magnet]);
  useEffect(() => store.set("pc-range", rangeKey), [rangeKey]);

  // ---- data ----
  const bars = useMemo(() => (interval === "W" ? toWeekly(daily) : daily), [daily, interval]);
  const N = bars.c.length;
  const series = useMemo(() => ({
    e9: emaSeries(bars.c, 9), e21: emaSeries(bars.c, 21), s50: smaSeries(bars.c, 50), s200: smaSeries(bars.c, 200),
    rs: interval === "W" ? weeklyRs(bars, spy ?? null) : rsLine(bars, spy ?? null),
  }), [bars, spy, interval]);
  const hasRs = ind.rs && !!spy && series.rs.some((v) => v != null);

  // ---- drawings ----
  const dkey = `pc-draw-${symbol}`;
  const [draws, setDraws] = useState<Draw[]>(() => store.get(dkey, []));
  const [sel, setSel] = useState<string | null>(null);
  const [hoverHit, setHoverHit] = useState<string | null>(null);
  useEffect(() => { setDraws(store.get(dkey, [])); setSel(null); }, [dkey]);
  const saveDraws = useCallback((f: (d: Draw[]) => Draw[]) => setDraws((d) => { const n = f(d); store.set(dkey, n); return n; }), [dkey]);
  const [tool, setTool] = useState<Tool>("cursor");
  const [pending, setPending] = useState<{ type: Tool; a: ChartPoint; b: ChartPoint } | null>(null);
  const [meas, setMeas] = useState<{ a: { i: number; p: number }; b: { i: number; p: number }; done: boolean } | null>(null);

  // ---- chart engine ----
  const wrap = useRef<HTMLDivElement>(null);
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
  const theme = useMemo(() => ({
    up: cssColor("hsl(var(--up))"), down: cssColor("hsl(var(--down))"), text: cssColor("hsl(var(--muted-foreground))"),
    grid: cssColor("hsl(var(--border) / 0.45)"), border: cssColor("hsl(var(--border))"), fg: cssColor("hsl(var(--foreground))"), bg: cssColor("hsl(var(--card))"),
  }), []);

  useEffect(() => {
    if (!mainEl.current) return;
    const base = {
      autoSize: true,
      layout: { attributionLogo: false, background: { type: ColorType.Solid, color: theme.bg }, textColor: theme.text, fontSize: 11, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      rightPriceScale: { borderColor: theme.border, minimumWidth: 64 },
      timeScale: { borderColor: theme.border, rightOffset: 8, barSpacing: 7, minBarSpacing: 0.6, timeVisible: false },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { labelBackgroundColor: theme.fg }, horzLine: { labelBackgroundColor: theme.fg } },
      kineticScroll: { mouse: true, touch: true },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      localization: { priceFormatter: fmtP },
    };
    const c = createChart(mainEl.current, base);
    chart.current = c;
    candle.current = c.addCandlestickSeries({ upColor: theme.up, downColor: theme.down, wickUpColor: theme.up, wickDownColor: theme.down, borderVisible: false });
    vol.current = c.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
    c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    for (const x of IND) lines.current[x.key] = c.addLineSeries({ color: x.color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    c.subscribeCrosshairMove((p) => setLegendI(p.logical != null && p.point ? Math.round(p.logical) : null));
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

  // data
  useEffect(() => {
    const c = chart.current; if (!c || !candle.current) return;
    const t = bars.d.map(ts);
    candle.current.setData(bars.c.map((_, i) => ({ time: t[i], open: bars.o[i], high: bars.h[i], low: bars.l[i], close: bars.c[i] })));
    vol.current!.setData(bars.v.map((v, i) => ({ time: t[i], value: v, color: bars.c[i] >= bars.o[i] ? `${theme.up.replace("rgb", "rgba").replace(")", ", 0.28)")}` : `${theme.down.replace("rgb", "rgba").replace(")", ", 0.28)")}` })));
    for (const x of IND) lines.current[x.key].setData(series[x.key].map((v, i) => (v == null ? { time: t[i] } : { time: t[i], value: v })));
    rsSeries.current?.setData(series.rs.map((v, i) => (v == null ? { time: t[i] } : { time: t[i], value: v })));
    const mk = markers.map((m) => ({ i: Math.max(0, pointIndex(bars.d, { t: m.date, p: 0 })), m })).filter((x) => x.i < N).sort((a, b) => a.i - b.i);
    candle.current.setMarkers(mk.map(({ i, m }) => ({ time: t[i], position: "belowBar" as const, color: m.color ?? "#5b8def", shape: "circle" as const, text: m.label })));
  }, [bars, series, markers, theme, N]);

  // visible range: a fresh stock, interval or range button starts at the right edge
  const fit = useCallback((key: string) => {
    const r = RANGES.find((x) => x[0] === key) ?? RANGES[2];
    const n = Math.min(N, interval === "W" ? Math.ceil(r[1] / 5) : r[1]);
    chart.current?.timeScale().setVisibleLogicalRange({ from: N - n - 0.5, to: N + 6 } as never);
    chart.current?.priceScale("right").applyOptions({ autoScale: true });
  }, [N, interval]);
  useEffect(() => { fit(rangeKey); }, [symbol, interval, fit]); // eslint-disable-line react-hooks/exhaustive-deps

  // indicators, log scale, levels
  useEffect(() => {
    for (const x of IND) lines.current[x.key]?.applyOptions({ visible: ind[x.key] });
    vol.current?.applyOptions({ visible: ind.vol });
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
    for (const d of draws) if (d.type === "hline") hlinePL.current.set(d.id, c.createPriceLine({ price: d.a.p, color: d.color, lineWidth: sel === d.id || hoverHit === d.id ? 2 : 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: "" }));
  }, [draws, sel, hoverHit]); // eslint-disable-line react-hooks/exhaustive-deps
  // anchored VWAP lines are real chart lines (they scale and show on the price axis like any study)
  const avwapData = useMemo(() => new Map(draws.filter((d) => d.type === "avwap").map((d) => [d.id, anchoredVwap(bars, pointIndex(bars.d, d.a))])), [draws, bars]);
  useEffect(() => {
    const c = chart.current; if (!c) return;
    const t = bars.d.map(ts);
    for (const [id, s] of avwapSeries.current) if (!avwapData.has(id)) { c.removeSeries(s); avwapSeries.current.delete(id); }
    for (const [id, data] of avwapData) {
      const d = draws.find((x) => x.id === id)!;
      let s = avwapSeries.current.get(id);
      if (!s) { s = c.addLineSeries({ lineWidth: 2, priceLineVisible: false, crosshairMarkerVisible: false, lastValueVisible: true, title: "AVWAP" }); avwapSeries.current.set(id, s); }
      s.applyOptions({ color: d.color, lineWidth: sel === id ? 3 : 2 });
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
  /** Magnet: the nearest open/high/low/close of the bar under the mouse. */
  const snap = (i: number, y: number) => {
    const p = pOfY(y);
    if (!magnet) return p;
    const k = Math.round(i); if (k < 0 || k >= N) return p;
    return [bars.o[k], bars.h[k], bars.l[k], bars.c[k]].reduce((a, b) => (Math.abs(yOfP(b) - y) < Math.abs(yOfP(a) - y) ? b : a));
  };
  const ptAt = (x: number, y: number) => { const i = iOfX(x); return pointAt(bars.d, i, snap(i, y)); };
  const xy = (pt: ChartPoint) => ({ x: xOfI(pointIndex(bars.d, pt)), y: yOfP(pt.p) });

  const hit = (x: number, y: number): { id: string; part: "a" | "b" | "body" } | null => {
    for (const d of [...draws].reverse()) {
      const A = xy(d.a), B = d.b ? xy(d.b) : null;
      if (d.type !== "hline" && Math.hypot(x - A.x, y - (d.type === "avwap" ? yOfP(avwapData.get(d.id)?.[pointIndex(bars.d, d.a)] ?? d.a.p) : A.y)) < 8) return { id: d.id, part: "a" };
      if (B && Math.hypot(x - B.x, y - B.y) < 8) return { id: d.id, part: "b" };
      if (d.type === "hline" && Math.abs(y - A.y) < 5) return { id: d.id, part: "body" };
      if ((d.type === "trend" || d.type === "ray") && B && distToSegment(x, y, A.x, A.y, B.x, B.y, d.type === "ray") < 5) return { id: d.id, part: "body" };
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
    const d: Draw = { id: uid(), type: pending.type as Draw["type"], a: pending.a, b, color: COLORS[draws.length % COLORS.length] };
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
    if (tool === "hline") { const d: Draw = { id: uid(), type: "hline", a: ptAt(x, y), color: COLORS[draws.length % COLORS.length] }; saveDraws((ds) => [...ds, d]); setSel(d.id); setTool("cursor"); return; }
    if (tool === "avwap") { const i = Math.max(0, Math.min(N - 1, Math.round(iOfX(x)))); const d: Draw = { id: uid(), type: "avwap", a: pointAt(bars.d, i, bars.l[i]), color: AVWAP_COLOR }; saveDraws((ds) => [...ds, d]); setSel(d.id); setTool("cursor"); return; }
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
  const startDrag = (h: { id: string; part: "a" | "b" | "body" }, x: number, y: number) => {
    setSel(h.id); setMeas(null);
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
    const { x, y } = local(e);
    const p0 = placing.current; placing.current = null;
    const dragged = p0 && Math.hypot(x - p0.x, y - p0.y) > 6;
    if (pending && dragged) finishPending(ptAt(x, y));
    if (meas && !meas.done && dragged) { setMeas({ ...meas, b: { i: iOfX(x), p: pOfY(y) }, done: true }); setTool("cursor"); }
  };

  // keys: Delete removes the selected drawing, Escape drops the tool
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input,textarea,select")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && sel) { e.preventDefault(); saveDraws((d) => d.filter((x) => x.id !== sel)); setSel(null); }
      if (e.key === "Escape") { setTool("cursor"); setPending(null); setMeas(null); setSel(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel, saveDraws]);

  // ---- overlay drawing ----
  void tick;
  const drawing = tool !== "cursor";
  const overlayActive = drawing || !!hoverHit || !!drag.current;
  const handle = (x: number, y: number, color: string, k: string) => <circle key={k} cx={x} cy={y} r={4.5} fill={theme.bg} stroke={color} strokeWidth={1.8} />;
  const renderDraw = (d: Draw, preview = false) => {
    const on = preview || sel === d.id || hoverHit === d.id, w = on ? 2 : 1.5;
    const A = xy(d.a);
    if (d.type === "hline") return on ? <g key={d.id}>{handle(paneW / 2, A.y, d.color, "h")}</g> : null;
    if (d.type === "avwap") {
      const i = pointIndex(bars.d, d.a), v = avwapData.get(d.id)?.[i];
      return on && v != null ? <g key={d.id}>{handle(xOfI(i), yOfP(v), d.color, "a")}<text x={xOfI(i) + 8} y={yOfP(v) + 16} fontSize={10.5} fill={d.color}>AVWAP from {bars.d[Math.min(N - 1, i)]}</text></g> : null;
    }
    if (!d.b) return null;
    const B = xy(d.b);
    if (d.type === "rect") return <g key={d.id}><rect x={Math.min(A.x, B.x)} y={Math.min(A.y, B.y)} width={Math.abs(B.x - A.x)} height={Math.abs(B.y - A.y)} fill={d.color} fillOpacity={0.12} stroke={d.color} strokeWidth={w * 0.8} />{on && <>{handle(A.x, A.y, d.color, "a")}{handle(B.x, B.y, d.color, "b")}</>}</g>;
    const E = d.type === "ray" ? rayEnd(A.x, A.y, B.x, B.y, paneW, paneH) : B;
    return <g key={d.id}><line x1={A.x} y1={A.y} x2={E.x} y2={E.y} stroke={d.color} strokeWidth={w} strokeLinecap="round" />{on && <>{handle(A.x, A.y, d.color, "a")}{handle(B.x, B.y, d.color, "b")}</>}</g>;
  };
  const snapDot = drawing && hover && inPane(hover.x, hover.y) && tool !== "measure" ? (() => { const i = iOfX(hover.x), p = tool === "avwap" ? bars.l[Math.max(0, Math.min(N - 1, Math.round(i)))] : snap(i, hover.y); return { x: xOfI(Math.round(i)), y: yOfP(p), p }; })() : null;
  const m = meas ? measure(meas.a, meas.b) : null;
  const li = legendI != null && legendI >= 0 && legendI < N ? legendI : N - 1;
  const chg = li > 0 ? (bars.c[li] / bars.c[li - 1] - 1) * 100 : null;
  const selDraw = draws.find((d) => d.id === sel);
  const btn = (on: boolean) => `flex h-7 w-7 items-center justify-center rounded ${on ? "bg-primary/20 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`;
  const TOOLS: [Tool, string, JSX.Element][] = [
    ["cursor", "Move and select (Esc)", <MousePointer2 size={15} />], ["trend", "Trend line — click the start, then click the end (or drag)", <MoveDiagonal size={15} />],
    ["ray", "Extended line — a trend line that keeps going right", <MoveRight size={15} />], ["hline", "Horizontal line — click a price", <Minus size={15} />],
    ["rect", "Rectangle — click two corners (or drag)", <Square size={14} />], ["avwap", "Anchored VWAP — click the bar to start from", <Waves size={15} />],
    ["measure", "Measure — click two points (or drag) for % change and bars", <Ruler size={15} />],
  ];

  return (
    <div className={`flex min-h-0 flex-col ${className}`} dir="ltr">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-1.5 text-[11.5px]">
        <div className="flex overflow-hidden rounded-md border border-border">
          {(["D", "W"] as const).map((k) => <button key={k} onClick={() => setIntervalS(k)} className={`px-2 py-0.5 font-mono ${interval === k ? "bg-primary/20 font-semibold text-primary" : "text-muted-foreground hover:text-foreground"}`}>{k === "D" ? "Daily" : "Weekly"}</button>)}
        </div>
        <div className="flex overflow-hidden rounded-md border border-border">
          {RANGES.map(([k]) => <button key={k} onClick={() => { setRangeKey(k); fit(k); }} className={`px-1.5 py-0.5 font-mono ${rangeKey === k ? "bg-primary/20 font-semibold text-primary" : "text-muted-foreground hover:text-foreground"}`}>{k}</button>)}
        </div>
        <div className="flex flex-wrap gap-1">
          {[...IND, { key: "vol", label: "Volume", color: theme.text }, { key: "rs", label: "RS line", color: "#5b8def" }].map((x) => (
            <button key={x.key} onClick={() => setInd((s) => ({ ...s, [x.key]: !s[x.key as IndKey] }))} aria-pressed={ind[x.key as IndKey]}
              className={`rounded border px-1.5 py-0.5 ${ind[x.key as IndKey] ? "border-border" : "border-transparent text-muted-foreground line-through opacity-60"}`} style={ind[x.key as IndKey] ? { color: x.color } : undefined}>{x.label}</button>
          ))}
        </div>
        <div className="ms-auto flex gap-1">
          <button onClick={() => chart.current?.priceScale("right").applyOptions({ autoScale: true })} className="rounded border border-border px-1.5 py-0.5 font-mono text-muted-foreground hover:text-foreground" title="Fit prices to the visible bars (or double-click the price axis)">Auto</button>
          <button onClick={() => setLog((v) => !v)} className={`rounded border px-1.5 py-0.5 font-mono ${log ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground"}`} title="Log scale: equal % moves look the same size">Log</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 px-1 pb-1 font-mono text-[11px]">
        <span className="text-muted-foreground">{bars.d[li]}</span>
        <span>O {fmtP(bars.o[li])} H {fmtP(bars.h[li])} L {fmtP(bars.l[li])} C {fmtP(bars.c[li])}{chg != null && <span className="ms-1" style={{ color: chg >= 0 ? theme.up : theme.down }}>{chg >= 0 ? "+" : ""}{chg.toFixed(2)}%</span>}</span>
        <span className="text-muted-foreground">Vol {Intl.NumberFormat("en-US", { notation: "compact" }).format(bars.v[li])}</span>
        {IND.filter((x) => ind[x.key]).map((x) => <span key={x.key} style={{ color: x.color }}>{x.label} {series[x.key][li] != null ? fmtP(series[x.key][li]!) : "—"}</span>)}
        {selDraw && <span className="ms-auto flex items-center gap-1 font-sans">
          {[...COLORS, AVWAP_COLOR].map((c) => <button key={c} onClick={() => saveDraws((ds) => ds.map((d) => (d.id === sel ? { ...d, color: c } : d)))} className="h-3.5 w-3.5 rounded-full border border-background" style={{ background: c }} aria-label="Color" />)}
          <button onClick={() => { saveDraws((ds) => ds.filter((d) => d.id !== sel)); setSel(null); }} className="ms-1 inline-flex items-center gap-1 rounded border border-border px-1.5 text-[11px] text-muted-foreground hover:text-foreground"><Trash2 size={11} />Delete</button>
        </span>}
      </div>

      <div ref={wrap} className="flex min-h-0 flex-1 gap-1">
        <div className="flex shrink-0 flex-col gap-0.5 rounded-md border border-border bg-card p-0.5">
          {TOOLS.map(([k, title, icon]) => <button key={k} title={title} aria-label={title} onClick={() => { setTool(k); setPending(null); if (k !== "measure") setMeas(null); }} className={btn(tool === k)}>{icon}</button>)}
          <span className="my-0.5 h-px bg-border" />
          <button title={magnet ? "Magnet on: points snap to the candle's open, high, low or close" : "Magnet off: points go exactly where you click"} aria-label="Magnet" aria-pressed={magnet} onClick={() => setMagnet((v) => !v)} className={btn(magnet)}><Magnet size={14} /></button>
          <button title="Remove every drawing on this stock" aria-label="Remove every drawing" onClick={() => { if (draws.length) { saveDraws(() => []); setSel(null); } }} className={btn(false)}><Eraser size={14} /></button>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={paneBox} className="relative min-h-0 flex-1">
            <div ref={mainEl} className="absolute inset-0" />
            <svg className="absolute left-0 top-0 z-[5]" width={paneW} height={paneH}
              style={{ pointerEvents: overlayActive ? "auto" : "none", cursor: drawing ? "crosshair" : drag.current ? "grabbing" : hoverHit ? "move" : "default" }}
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => { setHover(null); if (!drag.current) setHoverHit(null); }}>
              {draws.map((d) => renderDraw(d))}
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
          <div className="relative shrink-0" style={{ height: hasRs ? "17%" : 0, display: hasRs ? undefined : "none" }}>
            <div ref={rsEl} className="absolute inset-0" />
            <span className="pointer-events-none absolute left-2 top-1 z-[2] text-[10.5px] text-muted-foreground">RS line vs SPY</span>
          </div>
          <p className="pt-0.5 text-end text-[9.5px] text-muted-foreground">Chart engine: <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer" className="hover:underline">TradingView Lightweight Charts™</a></p>
        </div>
      </div>
    </div>
  );
}
