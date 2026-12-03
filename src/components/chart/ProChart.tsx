import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Eraser, Magnet, Minus, MousePointer2, MoveDiagonal, MoveRight, Ruler, Square, Trash2, Waves } from "lucide-react";
import { CHART } from "@/components/lens/QuarterlyChart";
import { emaSeries, smaSeries, type Bars } from "@/lib/portfolio/engine";
import { anchoredVwap, distToSegment, measure, niceTicks, pointAt, pointIndex, rayEnd, rsLine, toWeekly, weeklyRs, type ChartPoint } from "@/lib/proChart";

/**
 * TradingView-style chart for the RS Alpha chart view.
 *   Move: drag the chart · scroll to zoom where the mouse is · drag the price axis to stretch prices ·
 *         drag the time axis to zoom time · double-click the price axis for auto-scale · double-click the chart to reset.
 *   Draw: trend line, extended line, horizontal line, rectangle, anchored VWAP, measure. Click a drawing to select it,
 *         drag it or its ends to move, Delete to remove. Drawings are saved per stock on this device.
 * Daily or weekly bars, 9/21 EMA, 50/200 SMA, volume, RS line vs SPY, earnings marks and extra levels.
 */
export type Tool = "cursor" | "trend" | "ray" | "hline" | "rect" | "avwap" | "measure";
type Draw = { id: string; type: Exclude<Tool, "cursor" | "measure">; a: ChartPoint; b?: ChartPoint; color: string };
export interface ProLevel { price: number; label: string; color: string }
export interface ProMarker { date: string; label: string; title?: string; color?: string }

const AX_R = 62, AX_B = 22, TOOLBAR = 36;
const UP = CHART.positive, DN = CHART.negative;
const COLORS = ["hsl(222 82% 66%)", "hsl(38 90% 58%)", "hsl(152 60% 50%)", "hsl(330 72% 62%)", "hsl(265 70% 68%)"];
const IND = [
  { key: "e9", label: "9 EMA", color: "hsl(190 85% 60%)" },
  { key: "e21", label: "21 EMA", color: "hsl(38 90% 58%)" },
  { key: "s50", label: "50 SMA", color: "hsl(200 80% 62%)" },
  { key: "s200", label: "200 SMA", color: "hsl(330 70% 62%)" },
] as const;
type IndKey = (typeof IND)[number]["key"] | "vol" | "rs";
const RANGES = [["1M", 21], ["3M", 63], ["6M", 126], ["1Y", 252], ["2Y", 504], ["All", 99999]] as const;
const store = { get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } }, set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } } };
const fmtP = (v: number) => (Math.abs(v) >= 1000 ? v.toFixed(0) : Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(2));
const uid = () => Math.random().toString(36).slice(2, 9);

export function ProChart({ symbol, daily, spy, markers = [], levels = [], className = "" }: {
  symbol: string; daily: Bars; spy?: Bars | null; markers?: ProMarker[]; levels?: ProLevel[]; className?: string;
}) {
  // ---- size ----
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(320, e.contentRect.width), h: Math.max(240, e.contentRect.height) }));
    ro.observe(el); return () => ro.disconnect();
  }, []);

  // ---- settings ----
  const [interval, setIntervalS] = useState<"D" | "W">(() => store.get("pc-interval", "D"));
  const [ind, setInd] = useState<Record<IndKey, boolean>>(() => store.get("pc-ind", { e9: false, e21: true, s50: true, s200: true, vol: true, rs: true }));
  const [log, setLog] = useState<boolean>(() => store.get("pc-log", false));
  const [magnet, setMagnet] = useState<boolean>(() => store.get("pc-magnet", true));
  useEffect(() => store.set("pc-interval", interval), [interval]);
  useEffect(() => store.set("pc-ind", ind), [ind]);
  useEffect(() => store.set("pc-log", log), [log]);
  useEffect(() => store.set("pc-magnet", magnet), [magnet]);

  // ---- data ----
  const bars = useMemo(() => (interval === "W" ? toWeekly(daily) : daily), [daily, interval]);
  const N = bars.c.length;
  const series = useMemo(() => ({
    e9: emaSeries(bars.c, 9), e21: emaSeries(bars.c, 21), s50: smaSeries(bars.c, 50), s200: smaSeries(bars.c, 200),
    rs: interval === "W" ? weeklyRs(bars, spy ?? null) : rsLine(bars, spy ?? null),
  }), [bars, spy, interval]);

  // ---- drawings ----
  const dkey = `pc-draw-${symbol}`;
  const [draws, setDraws] = useState<Draw[]>(() => store.get(dkey, []));
  useEffect(() => { setDraws(store.get(dkey, [])); setSel(null); }, [dkey]);
  const saveDraws = useCallback((f: (d: Draw[]) => Draw[]) => setDraws((d) => { const n = f(d); store.set(dkey, n); return n; }), [dkey]);
  const [tool, setTool] = useState<Tool>("cursor");
  const [sel, setSel] = useState<string | null>(null);
  const [pending, setPending] = useState<{ a: ChartPoint; b: ChartPoint; type: Tool } | null>(null);
  const [meas, setMeas] = useState<{ a: { i: number; p: number }; b: { i: number; p: number } } | null>(null);
  const avwaps = useMemo(() => {
    const m = new Map<string, (number | null)[]>();
    for (const d of draws) if (d.type === "avwap") m.set(d.id, anchoredVwap(bars, pointIndex(bars.d, d.a)));
    return m;
  }, [draws, bars]);

  // ---- view: bar width in px and the (fractional) bar index at the right edge of the plot ----
  const plotW = size.w - AX_R - TOOLBAR;
  const rsH = ind.rs && spy ? Math.round(size.h * 0.17) : 0;
  const mainH = size.h - AX_B - rsH;
  const [view, setView] = useState({ barW: 7, end: N + 3 });
  const fit = useCallback((n: number) => { const count = Math.min(N, n); setView({ barW: Math.max(1.2, Math.min(40, (plotW - 40) / Math.max(10, count))), end: N + 3 }); }, [N, plotW]);
  const [rangeKey, setRangeKey] = useState<string>(() => store.get("pc-range", "6M"));
  useEffect(() => { const r = RANGES.find((x) => x[0] === rangeKey) ?? RANGES[2]; fit(interval === "W" ? Math.ceil(r[1] / 5) : r[1]); store.set("pc-range", rangeKey); }, [rangeKey, interval, symbol, fit]);
  const start = view.end - plotW / view.barW;
  const xOf = (i: number) => TOOLBAR + (i - start + 0.5) * view.barW;
  const iOf = (x: number) => (x - TOOLBAR) / view.barW + start - 0.5;
  const i0 = Math.max(0, Math.floor(start)), i1 = Math.min(N - 1, Math.ceil(view.end));

  // ---- price scale ----
  const [manual, setManual] = useState<{ lo: number; hi: number } | null>(null);
  useEffect(() => setManual(null), [symbol, interval]);
  const auto = useMemo(() => {
    let lo = Infinity, hi = -Infinity;
    for (let i = i0; i <= i1; i++) { lo = Math.min(lo, bars.l[i]); hi = Math.max(hi, bars.h[i]); }
    if (!Number.isFinite(lo)) { lo = Math.min(...bars.l.slice(-50)); hi = Math.max(...bars.h.slice(-50)); }
    const pad = (hi - lo) * 0.08 || hi * 0.05;
    return { lo: Math.max(log ? hi * 0.01 : -Infinity, lo - pad), hi: hi + pad };
  }, [bars, i0, i1, log]);
  const sc = manual ?? auto;
  const volTop = mainH * 0.8;
  const T = (v: number) => (log ? Math.log(Math.max(v, 1e-9)) : v);
  const yOf = (v: number) => 6 + (1 - (T(v) - T(sc.lo)) / (T(sc.hi) - T(sc.lo))) * (mainH - 12);
  const pOf = (y: number) => { const t = T(sc.lo) + (1 - (y - 6) / (mainH - 12)) * (T(sc.hi) - T(sc.lo)); return log ? Math.exp(t) : t; };

  // ---- interaction ----
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<null | { kind: "pan" | "price" | "time" | "move" | "end-a" | "end-b" | "draw" | "measure"; x: number; y: number; view: typeof view; sc: { lo: number; hi: number }; id?: string; orig?: Draw }>(null);
  const local = (e: { clientX: number; clientY: number }) => { const r = svg.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const snap = (i: number, p: number) => {
    if (!magnet) return p;
    const k = Math.round(i); if (k < 0 || k >= N) return p;
    const c = [bars.o[k], bars.h[k], bars.l[k], bars.c[k]];
    const best = c.reduce((a, b) => (Math.abs(yOf(b) - yOf(p)) < Math.abs(yOf(a) - yOf(p)) ? b : a));
    return Math.abs(yOf(best) - yOf(p)) < 14 ? best : p;
  };

  const handles = (d: Draw) => {
    const ax = xOf(pointIndex(bars.d, d.a)), ay = yOf(d.a.p);
    const b = d.b ? { x: xOf(pointIndex(bars.d, d.b)), y: yOf(d.b.p) } : null;
    return { ax, ay, b };
  };
  const hit = (x: number, y: number): { id: string; part: "a" | "b" | "body" } | null => {
    for (const d of [...draws].reverse()) {
      const { ax, ay, b } = handles(d);
      if (Math.hypot(x - ax, y - ay) < 7 && d.type !== "hline") return { id: d.id, part: "a" };
      if (b && Math.hypot(x - b.x, y - b.y) < 7) return { id: d.id, part: "b" };
      if (d.type === "hline" && Math.abs(y - ay) < 5) return { id: d.id, part: "body" };
      if ((d.type === "trend" || d.type === "ray") && b && distToSegment(x, y, ax, ay, b.x, b.y, d.type === "ray") < 5) return { id: d.id, part: "body" };
      if (d.type === "rect" && b && x >= Math.min(ax, b.x) && x <= Math.max(ax, b.x) && y >= Math.min(ay, b.y) && y <= Math.max(ay, b.y)) return { id: d.id, part: "body" };
      if (d.type === "avwap") {
        const s = avwaps.get(d.id), k = Math.round(iOf(x));
        if (s && k >= 0 && k < N && s[k] != null && Math.abs(yOf(s[k]!) - y) < 5) return { id: d.id, part: "body" };
      }
    }
    return null;
  };

  // wheel: zoom where the mouse is (shift = pan)
  const viewRef = useRef(view); viewRef.current = view;
  useEffect(() => {
    const el = svg.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { x } = local(e), v = viewRef.current;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { const d = (e.deltaX || e.deltaY) / v.barW; setView({ ...v, end: Math.min(N + plotW / v.barW - 5, Math.max(10, v.end + d)) }); return; }
      const f = e.deltaY > 0 ? 1 / 1.12 : 1.12, barW = Math.max(1, Math.min(60, v.barW * f));
      const st = v.end - plotW / v.barW, at = (x - TOOLBAR) / v.barW + st; // bar under the mouse stays put
      const nst = at - (x - TOOLBAR) / barW;
      setView({ barW, end: nst + plotW / barW });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [N, plotW]);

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

  const onDown = (e: React.PointerEvent) => {
    const { x, y } = local(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const base = { x, y, view, sc: { ...sc } };
    if (x > TOOLBAR + plotW) { drag.current = { kind: "price", ...base }; return; }
    if (y > size.h - AX_B) { drag.current = { kind: "time", ...base }; return; }
    if (y > mainH) { drag.current = { kind: "pan", ...base }; return; }
    const i = iOf(x), p = pOf(y);
    if (tool === "measure") { setMeas({ a: { i, p }, b: { i, p } }); drag.current = { kind: "measure", ...base }; return; }
    if (tool !== "cursor") {
      const pt = pointAt(bars.d, i, snap(i, p));
      if (tool === "hline" || tool === "avwap") {
        const d: Draw = { id: uid(), type: tool, a: tool === "avwap" ? pointAt(bars.d, i, bars.l[Math.max(0, Math.min(N - 1, Math.round(i)))]) : pt, color: tool === "avwap" ? "hsl(175 70% 50%)" : COLORS[draws.length % COLORS.length] };
        saveDraws((ds) => [...ds, d]); setSel(d.id); setTool("cursor"); return;
      }
      setPending({ a: pt, b: pt, type: tool }); drag.current = { kind: "draw", ...base }; return;
    }
    const h = hit(x, y);
    setMeas(null);
    if (h) { setSel(h.id); const orig = draws.find((d) => d.id === h.id)!; drag.current = { kind: h.part === "a" ? "end-a" : h.part === "b" ? "end-b" : "move", ...base, id: h.id, orig }; return; }
    setSel(null);
    drag.current = { kind: "pan", ...base };
  };

  const onMove = (e: React.PointerEvent) => {
    const { x, y } = local(e);
    setHover({ x, y });
    const g = drag.current; if (!g) return;
    const dx = x - g.x, dy = y - g.y;
    if (g.kind === "pan") {
      setView({ ...g.view, end: Math.min(N + plotW / g.view.barW - 5, Math.max(10, g.view.end - dx / g.view.barW)) });
      if (manual) { const span = g.sc.hi - g.sc.lo, sh = (dy / (mainH - 12)) * span; setManual({ lo: g.sc.lo + sh, hi: g.sc.hi + sh }); }
    } else if (g.kind === "price") {
      const f = Math.exp(dy * 0.005), mid = (g.sc.lo + g.sc.hi) / 2, half = ((g.sc.hi - g.sc.lo) / 2) * f;
      setManual({ lo: mid - half, hi: mid + half });
    } else if (g.kind === "time") {
      const barW = Math.max(1, Math.min(60, g.view.barW * Math.exp(dx * 0.006)));
      setView({ barW, end: g.view.end });
    } else if (g.kind === "draw" && pending) {
      const i = iOf(x); setPending({ ...pending, b: pointAt(bars.d, i, snap(i, pOf(y))) });
    } else if (g.kind === "measure" && meas) {
      setMeas({ a: meas.a, b: { i: iOf(x), p: pOf(y) } });
    } else if (g.orig && g.id) {
      const o = g.orig;
      const shiftPt = (pt: ChartPoint) => { const i = pointIndex(bars.d, pt) + Math.round(dx / view.barW); return pointAt(bars.d, i, pOf(yOf(pt.p) + dy)); };
      const at = (pt: ChartPoint) => { const i = iOf(x); return pointAt(bars.d, i, snap(i, pOf(y))); };
      const next: Draw = g.kind === "move" ? { ...o, a: o.type === "hline" ? { ...o.a, p: pOf(yOf(o.a.p) + dy) } : shiftPt(o.a), b: o.b ? shiftPt(o.b) : undefined }
        : g.kind === "end-a" ? { ...o, a: o.type === "avwap" ? (() => { const i = Math.round(iOf(x)); return pointAt(bars.d, i, bars.l[Math.max(0, Math.min(N - 1, i))]); })() : at(o.a) } : { ...o, b: at(o.b!) };
      setDraws((ds) => ds.map((d) => (d.id === g.id ? next : d)));
    }
  };

  const onUp = () => {
    const g = drag.current; drag.current = null;
    if (!g) return;
    if (g.kind === "draw" && pending) {
      const moved = Math.abs(xOf(pointIndex(bars.d, pending.b)) - xOf(pointIndex(bars.d, pending.a))) + Math.abs(yOf(pending.b.p) - yOf(pending.a.p)) > 6;
      if (moved) { const d: Draw = { id: uid(), type: pending.type as Draw["type"], a: pending.a, b: pending.b, color: COLORS[draws.length % COLORS.length] }; saveDraws((ds) => [...ds, d]); setSel(d.id); }
      setPending(null); setTool("cursor");
    }
    if (g.kind === "measure") setTool("cursor");
    if (g.id) store.set(dkey, draws);
  };

  const onDbl = (e: React.MouseEvent) => {
    const { x } = local(e);
    if (x > TOOLBAR + plotW) { setManual(null); return; }
    setManual(null); const r = RANGES.find((q) => q[0] === rangeKey) ?? RANGES[2]; fit(interval === "W" ? Math.ceil(r[1] / 5) : r[1]);
  };

  // ---- drawing helpers ----
  const pricePath = (s: (number | null)[], yf = yOf) => { let d = "", pen = false; for (let i = i0; i <= i1; i++) { const v = s[i]; if (v == null) { pen = false; continue; } d += `${pen ? "L" : "M"}${xOf(i).toFixed(1)},${yf(v).toFixed(1)}`; pen = true; } return d; };
  const hi = hover && hover.x > TOOLBAR && hover.x < TOOLBAR + plotW ? Math.round(iOf(hover.x)) : null;
  const hb = hi != null && hi >= 0 && hi < N ? hi : N - 1;
  const chg = hb > 0 ? (bars.c[hb] / bars.c[hb - 1] - 1) * 100 : null;
  const maxV = Math.max(1, ...bars.v.slice(i0, i1 + 1));
  const bw = Math.max(1, view.barW * 0.7);
  const ticks = niceTicks(sc.lo, sc.hi, Math.max(3, Math.round(mainH / 70)));
  const timeTicks = useMemo(() => {
    const out: { i: number; label: string }[] = [];
    let last = "";
    const every = view.barW < 2.5 ? (interval === "W" ? 12 : 3) : view.barW < 5 ? (interval === "W" ? 6 : 1) : 1;
    let n = 0;
    for (let i = i0; i <= i1; i++) {
      const m = bars.d[i].slice(0, 7);
      if (m !== last) { last = m; if (n++ % every === 0) { const dt = new Date(`${bars.d[i]}T12:00:00Z`); out.push({ i, label: m.endsWith("-01") ? String(dt.getUTCFullYear()) : dt.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }) }); } }
    }
    return out;
  }, [bars, i0, i1, view.barW, interval]);
  const rsVis = series.rs.slice(i0, i1 + 1).filter((v): v is number => v != null);
  const rsLo = Math.min(...rsVis), rsHi = Math.max(...rsVis);
  const yRs = (v: number) => mainH + 6 + (1 - (v - rsLo) / (rsHi - rsLo || 1)) * (rsH - 12);
  const rsNewHigh = rsVis.length > 0 && series.rs[N - 1] != null && series.rs[N - 1]! >= Math.max(...series.rs.slice(Math.max(0, N - (interval === "W" ? 52 : 252))).filter((v): v is number => v != null));
  const lastUp = bars.c[N - 1] >= (bars.c[N - 2] ?? bars.c[N - 1]);

  const renderDraw = (d: Draw, preview = false) => {
    const { ax, ay, b } = handles(d), on = sel === d.id || preview, w = on ? 2 : 1.4;
    const H = on && !preview ? <>{d.type !== "hline" && <circle cx={ax} cy={ay} r={4} fill="hsl(var(--background))" stroke={d.color} strokeWidth={1.5} />}{b && <circle cx={b.x} cy={b.y} r={4} fill="hsl(var(--background))" stroke={d.color} strokeWidth={1.5} />}</> : null;
    if (d.type === "hline") return <g key={d.id}><line x1={TOOLBAR} x2={TOOLBAR + plotW} y1={ay} y2={ay} stroke={d.color} strokeWidth={w} /></g>;
    if (d.type === "avwap") {
      const s = avwaps.get(d.id) ?? [];
      return <g key={d.id}><path d={pricePath(s)} fill="none" stroke={d.color} strokeWidth={w} /><circle cx={ax} cy={yOf(bars.l[Math.min(N - 1, pointIndex(bars.d, d.a))]) + 8} r={3.5} fill={d.color} />{on && <text x={ax + 6} y={yOf(bars.l[Math.min(N - 1, pointIndex(bars.d, d.a))]) + 20} fontSize={10} fill={d.color}>AVWAP from {d.a.t}</text>}</g>;
    }
    if (!b) return null;
    if (d.type === "rect") return <g key={d.id}><rect x={Math.min(ax, b.x)} y={Math.min(ay, b.y)} width={Math.abs(b.x - ax)} height={Math.abs(b.y - ay)} fill={d.color} fillOpacity={0.12} stroke={d.color} strokeWidth={w * 0.8} />{H}</g>;
    const e = d.type === "ray" ? rayEnd(ax, ay, b.x, b.y, TOOLBAR + plotW, mainH) : b;
    return <g key={d.id}><line x1={ax} y1={ay} x2={e.x} y2={e.y} stroke={d.color} strokeWidth={w} />{H}</g>;
  };

  const btn = (on: boolean) => `flex h-7 w-7 items-center justify-center rounded ${on ? "bg-primary/20 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`;
  const TOOLS: [Tool, string, JSX.Element][] = [
    ["cursor", "Move and select (Esc)", <MousePointer2 size={15} />], ["trend", "Trend line — drag from one point to another", <MoveDiagonal size={15} />],
    ["ray", "Extended line — a trend line that continues to the right", <MoveRight size={15} />], ["hline", "Horizontal line — click a price", <Minus size={15} />],
    ["rect", "Rectangle — drag over a zone", <Square size={14} />], ["avwap", "Anchored VWAP — click the day to start from", <Waves size={15} />],
    ["measure", "Measure — drag to see % change and bars", <Ruler size={15} />],
  ];
  const selDraw = draws.find((d) => d.id === sel);
  const m = meas ? measure(meas.a, meas.b) : null;

  return (
    <div className={`flex min-h-0 flex-col ${className}`} dir="ltr">
      {/* top bar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-1.5 text-[11.5px]">
        <div className="flex overflow-hidden rounded-md border border-border">
          {(["D", "W"] as const).map((k) => <button key={k} onClick={() => setIntervalS(k)} className={`px-2 py-0.5 font-mono ${interval === k ? "bg-primary/20 font-semibold text-primary" : "text-muted-foreground hover:text-foreground"}`}>{k === "D" ? "Daily" : "Weekly"}</button>)}
        </div>
        <div className="flex overflow-hidden rounded-md border border-border">
          {RANGES.map(([k]) => <button key={k} onClick={() => { setRangeKey(k); const r = RANGES.find((q) => q[0] === k)!; fit(interval === "W" ? Math.ceil(r[1] / 5) : r[1]); setManual(null); }} className={`px-1.5 py-0.5 font-mono ${rangeKey === k ? "bg-primary/20 font-semibold text-primary" : "text-muted-foreground hover:text-foreground"}`}>{k}</button>)}
        </div>
        <div className="flex flex-wrap gap-1">
          {[...IND, { key: "vol", label: "Volume", color: "hsl(var(--muted-foreground))" }, { key: "rs", label: "RS line", color: "hsl(222 82% 66%)" }].map((x) => (
            <button key={x.key} onClick={() => setInd((s) => ({ ...s, [x.key]: !s[x.key as IndKey] }))} aria-pressed={ind[x.key as IndKey]}
              className={`rounded border px-1.5 py-0.5 ${ind[x.key as IndKey] ? "border-border" : "border-transparent text-muted-foreground line-through opacity-60"}`} style={ind[x.key as IndKey] ? { color: x.color } : undefined}>{x.label}</button>
          ))}
        </div>
        <div className="ms-auto flex gap-1">
          <button onClick={() => setManual(null)} className={`rounded border px-1.5 py-0.5 font-mono ${!manual ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground"}`} title="Auto-scale: prices fit the visible bars (or double-click the price axis)">Auto</button>
          <button onClick={() => setLog((v) => !v)} className={`rounded border px-1.5 py-0.5 font-mono ${log ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground"}`} title="Log scale: equal % moves look the same size">Log</button>
        </div>
      </div>
      {/* legend */}
      <div className="flex flex-wrap items-center gap-x-3 px-2 pb-1 font-mono text-[11px]">
        <span className="text-muted-foreground">{bars.d[hb]}</span>
        <span>O {fmtP(bars.o[hb])} H {fmtP(bars.h[hb])} L {fmtP(bars.l[hb])} C {fmtP(bars.c[hb])}{chg != null && <span className="ms-1" style={{ color: chg >= 0 ? UP : DN }}>{chg >= 0 ? "+" : ""}{chg.toFixed(2)}%</span>}</span>
        <span className="text-muted-foreground">Vol {Intl.NumberFormat("en-US", { notation: "compact" }).format(bars.v[hb])}</span>
        {IND.filter((x) => ind[x.key]).map((x) => <span key={x.key} style={{ color: x.color }}>{x.label} {series[x.key][hb] != null ? fmtP(series[x.key][hb]!) : "—"}</span>)}
        {selDraw && <span className="ms-auto flex items-center gap-1 font-sans">
          {COLORS.map((c) => <button key={c} onClick={() => saveDraws((ds) => ds.map((d) => (d.id === sel ? { ...d, color: c } : d)))} className="h-3.5 w-3.5 rounded-full border border-background" style={{ background: c }} aria-label="Color" />)}
          <button onClick={() => { saveDraws((ds) => ds.filter((d) => d.id !== sel)); setSel(null); }} className="ms-1 inline-flex items-center gap-1 rounded border border-border px-1.5 text-[11px] text-muted-foreground hover:text-foreground"><Trash2 size={11} />Delete</button>
        </span>}
      </div>

      <div ref={box} className="relative min-h-0 flex-1">
        {/* drawing tools */}
        <div className="absolute left-0 top-0 z-10 flex flex-col gap-0.5 rounded-md border border-border bg-card p-0.5" style={{ width: TOOLBAR - 4 }}>
          {TOOLS.map(([k, title, icon]) => <button key={k} title={title} aria-label={title} onClick={() => { setTool(k); setPending(null); }} className={btn(tool === k)}>{icon}</button>)}
          <span className="my-0.5 h-px bg-border" />
          <button title={magnet ? "Magnet on: points snap to the candle's open, high, low or close" : "Magnet off"} onClick={() => setMagnet((v) => !v)} className={btn(magnet)}><Magnet size={14} /></button>
          <button title="Remove every drawing on this stock" onClick={() => { if (draws.length) { saveDraws(() => []); setSel(null); } }} className={btn(false)}><Eraser size={14} /></button>
        </div>
        <svg ref={svg} width={size.w} height={size.h} className={`absolute inset-0 touch-none select-none ${tool !== "cursor" ? "cursor-crosshair" : drag.current?.kind === "pan" ? "cursor-grabbing" : "cursor-crosshair"}`}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => setHover(null)} onDoubleClick={onDbl}>
          <defs><clipPath id={`pc-clip-${symbol}`}><rect x={TOOLBAR} y={0} width={plotW} height={mainH} /></clipPath><clipPath id={`pc-clip-rs-${symbol}`}><rect x={TOOLBAR} y={mainH} width={plotW} height={rsH} /></clipPath></defs>
          {/* grid */}
          {ticks.map((v) => <line key={v} x1={TOOLBAR} x2={TOOLBAR + plotW} y1={yOf(v)} y2={yOf(v)} stroke="hsl(var(--border))" strokeWidth={0.6} opacity={0.7} />)}
          {timeTicks.map((t) => <line key={t.i} x1={xOf(t.i)} x2={xOf(t.i)} y1={0} y2={size.h - AX_B} stroke="hsl(var(--border))" strokeWidth={0.6} opacity={0.45} />)}
          <g clipPath={`url(#pc-clip-${symbol})`}>
            {ind.vol && Array.from({ length: i1 - i0 + 1 }, (_, k) => { const i = i0 + k, h = (bars.v[i] / maxV) * (mainH - volTop); return <rect key={`v${i}`} x={xOf(i) - bw / 2} y={mainH - h} width={bw} height={h} fill={bars.c[i] >= bars.o[i] ? UP : DN} opacity={0.18} />; })}
            {levels.map((l, k) => <line key={`lv${k}`} x1={TOOLBAR} x2={TOOLBAR + plotW} y1={yOf(l.price)} y2={yOf(l.price)} stroke={l.color} strokeDasharray="6 4" strokeWidth={1}><title>{l.label}</title></line>)}
            {Array.from({ length: i1 - i0 + 1 }, (_, k) => {
              const i = i0 + k, up = bars.c[i] >= bars.o[i], col = up ? UP : DN;
              return <g key={i}><line x1={xOf(i)} x2={xOf(i)} y1={yOf(bars.h[i])} y2={yOf(bars.l[i])} stroke={col} strokeWidth={1} />
                <rect x={xOf(i) - bw / 2} y={yOf(Math.max(bars.o[i], bars.c[i]))} width={bw} height={Math.max(1, Math.abs(yOf(bars.o[i]) - yOf(bars.c[i])))} fill={col} /></g>;
            })}
            {IND.filter((x) => ind[x.key]).map((x) => <path key={x.key} d={pricePath(series[x.key])} fill="none" stroke={x.color} strokeWidth={1.3} />)}
            {markers.map((mk, k) => { const i = Math.max(0, pointIndex(bars.d, { t: mk.date, p: 0 })); if (i < i0 || i > i1) return null; return <g key={`mk${k}`}><title>{mk.title ?? mk.label}</title><circle cx={xOf(i)} cy={mainH - 10} r={7} fill={mk.color ?? "hsl(var(--primary))"} /><text x={xOf(i)} y={mainH - 6.5} fontSize={9} textAnchor="middle" fill="#fff" fontWeight={700}>{mk.label}</text></g>; })}
            {draws.map((d) => renderDraw(d))}
            {pending && renderDraw({ id: "pending", type: pending.type as Draw["type"], a: pending.a, b: pending.b, color: COLORS[draws.length % COLORS.length] }, true)}
            {meas && m && (() => {
              const ax = xOf(meas.a.i), bx = xOf(meas.b.i), ay = yOf(meas.a.p), by = yOf(meas.b.p), up = m.diff >= 0, col = up ? "hsl(222 82% 66%)" : DN;
              return <g><rect x={Math.min(ax, bx)} y={Math.min(ay, by)} width={Math.abs(bx - ax)} height={Math.abs(by - ay)} fill={col} fillOpacity={0.15} stroke={col} strokeDasharray="3 2" />
                <rect x={(ax + bx) / 2 - 62} y={(up ? Math.min(ay, by) - 40 : Math.max(ay, by) + 6)} width={124} height={34} rx={4} fill={col} />
                <text x={(ax + bx) / 2} y={(up ? Math.min(ay, by) - 26 : Math.max(ay, by) + 20)} fontSize={11} textAnchor="middle" fill="#fff" className="font-mono">{`${m.diff >= 0 ? "+" : ""}${fmtP(m.diff)} (${m.pct >= 0 ? "+" : ""}${m.pct.toFixed(2)}%)`}</text>
                <text x={(ax + bx) / 2} y={(up ? Math.min(ay, by) - 12 : Math.max(ay, by) + 34)} fontSize={10.5} textAnchor="middle" fill="#fff" className="font-mono">{`${m.bars} ${interval === "W" ? "weeks" : "bars"}`}</text></g>;
            })()}
          </g>
          {/* RS pane */}
          {rsH > 0 && rsVis.length > 1 && <g clipPath={`url(#pc-clip-rs-${symbol})`}>
            <line x1={TOOLBAR} x2={TOOLBAR + plotW} y1={mainH} y2={mainH} stroke="hsl(var(--border))" />
            <text x={TOOLBAR + 6} y={mainH + 14} fontSize={10} fill="hsl(var(--muted-foreground))">RS line vs SPY{rsNewHigh ? " — at a 52-week high" : ""}</text>
            <path d={pricePath(series.rs, yRs)} fill="none" stroke="hsl(222 82% 66%)" strokeWidth={1.4} />
            {rsNewHigh && series.rs[N - 1] != null && N - 1 >= i0 && N - 1 <= i1 && <circle cx={xOf(N - 1)} cy={yRs(series.rs[N - 1]!)} r={3.5} fill={UP} />}
          </g>}
          {/* price axis */}
          <rect x={TOOLBAR + plotW} y={0} width={AX_R} height={size.h - AX_B} fill="hsl(var(--background))" className="cursor-ns-resize" />
          <line x1={TOOLBAR + plotW} x2={TOOLBAR + plotW} y1={0} y2={size.h - AX_B} stroke="hsl(var(--border))" />
          {ticks.map((v) => yOf(v) > 4 && yOf(v) < mainH - 4 && <text key={`t${v}`} x={TOOLBAR + plotW + 6} y={yOf(v) + 3.5} fontSize={10.5} fill="hsl(var(--muted-foreground))" className="pointer-events-none font-mono">{fmtP(v)}</text>)}
          {levels.map((l, k) => yOf(l.price) > 0 && yOf(l.price) < mainH && <g key={`lt${k}`} className="pointer-events-none"><rect x={TOOLBAR + plotW + 1} y={yOf(l.price) - 8} width={AX_R - 2} height={16} rx={3} fill={l.color} opacity={0.85} /><text x={TOOLBAR + plotW + 5} y={yOf(l.price) + 4} fontSize={10.5} fill="#fff" className="font-mono">{fmtP(l.price)}</text></g>)}
          <g className="pointer-events-none"><rect x={TOOLBAR + plotW + 1} y={yOf(bars.c[N - 1]) - 8} width={AX_R - 2} height={16} rx={3} fill={lastUp ? UP : DN} /><text x={TOOLBAR + plotW + 5} y={yOf(bars.c[N - 1]) + 4} fontSize={10.5} fill="#fff" className="font-mono">{fmtP(bars.c[N - 1])}</text>
            <line x1={TOOLBAR} x2={TOOLBAR + plotW} y1={yOf(bars.c[N - 1])} y2={yOf(bars.c[N - 1])} stroke={lastUp ? UP : DN} strokeDasharray="1 3" opacity={0.8} /></g>
          {draws.map((d) => {
            const v = d.type === "hline" ? d.a.p : d.type === "avwap" ? avwaps.get(d.id)?.[N - 1] ?? null : null;
            if (v == null || yOf(v) < 0 || yOf(v) > mainH) return null;
            return <g key={`ax${d.id}`} className="pointer-events-none"><rect x={TOOLBAR + plotW + 1} y={yOf(v) - 8} width={AX_R - 2} height={16} rx={3} fill={d.color} /><text x={TOOLBAR + plotW + 5} y={yOf(v) + 4} fontSize={10.5} fill="#fff" className="font-mono">{fmtP(v)}</text></g>;
          })}
          {/* time axis */}
          <rect x={TOOLBAR} y={size.h - AX_B} width={plotW} height={AX_B} fill="hsl(var(--background))" className="cursor-ew-resize" />
          <line x1={TOOLBAR} x2={TOOLBAR + plotW + AX_R} y1={size.h - AX_B} y2={size.h - AX_B} stroke="hsl(var(--border))" />
          {timeTicks.map((t) => xOf(t.i) > TOOLBAR + 10 && xOf(t.i) < TOOLBAR + plotW - 10 && <text key={`x${t.i}`} x={xOf(t.i)} y={size.h - 7} fontSize={10.5} textAnchor="middle" fill="hsl(var(--muted-foreground))" className="pointer-events-none">{t.label}</text>)}
          {/* crosshair */}
          {hover && hover.x > TOOLBAR && hover.x < TOOLBAR + plotW && hover.y < size.h - AX_B && (
            <g className="pointer-events-none">
              <line x1={xOf(Math.round(iOf(hover.x)))} x2={xOf(Math.round(iOf(hover.x)))} y1={0} y2={size.h - AX_B} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" strokeWidth={0.8} />
              {hover.y < mainH && <><line x1={TOOLBAR} x2={TOOLBAR + plotW} y1={hover.y} y2={hover.y} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" strokeWidth={0.8} />
                <rect x={TOOLBAR + plotW + 1} y={hover.y - 9} width={AX_R - 2} height={18} rx={3} fill="hsl(var(--foreground))" /><text x={TOOLBAR + plotW + 5} y={hover.y + 4} fontSize={10.5} fill="hsl(var(--background))" className="font-mono">{fmtP(pOf(hover.y))}</text></>}
              {hb >= 0 && <><rect x={xOf(Math.round(iOf(hover.x))) - 40} y={size.h - AX_B + 2} width={80} height={18} rx={3} fill="hsl(var(--foreground))" /><text x={xOf(Math.round(iOf(hover.x)))} y={size.h - 7} fontSize={10.5} textAnchor="middle" fill="hsl(var(--background))" className="font-mono">{Math.round(iOf(hover.x)) < N ? bars.d[Math.max(0, Math.round(iOf(hover.x)))] : "—"}</text></>}
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}
