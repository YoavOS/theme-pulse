import { useEffect, useMemo, useRef, useState } from "react";
import { CatalystPriceTarget } from "@/components/chart/CatalystReportHover";
import { useQuery } from "@tanstack/react-query";
import { appearanceCatalyst, chartIssuerAppearances, readCatalystHistory, scanCatalystHistory } from "@/lib/chartCatalystHistory";
import { catalystAnchors, catalystLabel, groupCatalystPositions } from "@/lib/chartCatalysts";
import { nyNow } from "../../../supabase/functions/_shared/usMarketDates";
import { Minus, Plus, RotateCcw } from "lucide-react";

/** How far past the last candle you can pull the chart: up to all but MIN_REAL of the visible slots can be empty. */
const MIN_REAL = 5;
const AUTO_KEY = "chart-autoscale";
import { emaSeries, smaSeries, type Bars } from "@/lib/portfolio/engine";
import { CHART } from "@/components/lens/QuarterlyChart";

/**
 * Daily candle chart used across the app (chart pop-up, Portfolio): volume, 9 EMA, 21 EMA, 200 SMA,
 * a crosshair with the hovered day's numbers, and optional levels (entry, stop, target) and markers
 * (buys, earnings). Averages are computed on the full history, so the 200 SMA is right from the first
 * visible day when enough bars exist.
 */
export const MA = [
  { key: "e9", label: "9 EMA", color: "hsl(190,85%,60%)" },
  { key: "e21", label: "21 EMA", color: "hsl(222,82%,66%)" },
  { key: "s200", label: "200 SMA", color: "hsl(40,90%,58%)" },
] as const;
export type Range = "3M" | "6M" | "1Y" | "2Y";
const RANGE_BARS: Record<Range, number> = { "3M": 63, "6M": 126, "1Y": 252, "2Y": 504 };

export interface Level { price: number; label: string; color: string; dash?: string; lineOpacity?: number }
export interface Marker { date: string; kind: "buy" | "earnings" | "sell"; title?: string }

export function StockChart({ bars, levels = [], markers = [], height = 360, range: rangeProp, onRange, note, mini = false, eventSubject }: {
  bars: Bars; levels?: Level[]; markers?: Marker[]; height?: number; range?: Range; onRange?: (r: Range) => void; note?: string | null;
  /** compact preview: just the candles and averages — no controls or hints */
  mini?: boolean;
  eventSubject?: { symbol: string; company?: string | null };
}) {
  const [rangeState, setRangeState] = useState<Range>("6M");
  const range = rangeProp ?? rangeState;
  const setRange = onRange ?? setRangeState;
  const eventSymbol = mini ? undefined : eventSubject?.symbol;
  const [eventsOpen,setEventsOpen] = useState(false);
  const [eventDays,setEventDays] = useState<string[]>([]);
  const [eventSearch,setEventSearch] = useState("");
  useEffect(() => { setEventDays([]); setEventSearch(""); },[eventSymbol]);
  const eventHistory = useQuery({
    queryKey:["stock-chart-events",eventSymbol],
    enabled:!!eventSymbol && eventsOpen,
    staleTime:15 * 60_000,
    queryFn:async () => {
      const saved = readCatalystHistory(eventSymbol!);
      if (saved?.to === nyNow().date && !saved.stale && !saved.filingsLimited && saved.checked === saved.total) return saved;
      return scanCatalystHistory(eventSymbol!,eventSubject?.company ?? null,183).catch(error => {
        if (saved) return {...saved,stale:true};
        throw error;
      });
    },
  });
  const history = eventHistory.data;
  const events = useMemo(() => {
    if (!history || !eventSymbol) return [];
    const appearances = chartIssuerAppearances(history.news ?? [],history.appearances ?? [],eventSymbol,eventSubject?.company);
    return [...history.events,...appearances.map(appearanceCatalyst)].sort((a,b) => b.date.localeCompare(a.date));
  },[history,eventSymbol,eventSubject?.company]);
  const anchors = useMemo(() => catalystAnchors(events,bars.d,bars.d),[events,bars.d]);
  const eventIndex = useMemo(() => new Map(anchors.flatMap(anchor => anchor.events.map(event => [event,anchor.index] as const))),[anchors]);
  const [hover, setHover] = useState<number | null>(null);
  const [cursorY, setCursorY] = useState<number | null>(null); // mouse height in chart units — the crosshair follows it
  const all = useMemo(() => ({ e9: emaSeries(bars.c, 9), e21: emaSeries(bars.c, 21), s200: smaSeries(bars.c, 200) }), [bars]);
  // zoom/pan window: `count` bars ending at bar `end` (exclusive). Range buttons reset it.
  const N = bars.c.length;
  const [view, setView] = useState(() => ({ end: N, count: Math.min(N, RANGE_BARS[range]) }));
  useEffect(() => { setView({ end: N, count: Math.min(N, RANGE_BARS[range]) }); }, [range, N]);
  // `end` may run past the last candle (N): the extra slots on the right stay empty.
  const clampView = (end: number, count: number) => {
    const c = Math.max(15, Math.min(N, Math.round(count)));
    return { count: c, end: Math.max(c, Math.min(N - Math.min(MIN_REAL, N) + c, Math.round(end))) };
  };
  // Auto-scale (default on): the price scale follows the visible candles. Off: the scale stays where it is;
  // drag up/down to move it, drag on the price axis to stretch it. Remembered across charts.
  const [autoScale, setAutoScaleState] = useState<boolean>(() => { try { return localStorage.getItem(AUTO_KEY) !== "off"; } catch { return true; } });
  const [manual, setManual] = useState<{ lo: number; hi: number } | null>(null);
  // with auto-scale off, lock whatever scale is showing (also after a reset or for a new stock)
  const shown = useRef({ lo: 0, hi: 1 });
  useEffect(() => { setManual(null); }, [bars]);
  useEffect(() => { if (!autoScale && !manual && !mini) setManual({ ...shown.current }); }, [autoScale, manual, mini, view]);
  const setAutoScale = (on: boolean, current?: { lo: number; hi: number }) => {
    setAutoScaleState(on); setManual(on ? null : current ?? null);
    try { localStorage.setItem(AUTO_KEY, on ? "on" : "off"); } catch { /* ignore */ }
  };
  const zoom = (factor: number, anchor = 1) => setView((v) => {
    // anchor: 0 = left edge stays, 1 = right edge stays
    const c = Math.max(15, Math.min(N, Math.round(v.count * factor)));
    const left = v.end - v.count + (v.count - c) * anchor;
    return clampView(left + c, c);
  });
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; end: number; lo: number; hi: number; axis: boolean } | null>(null);
  const data = useMemo(() => {
    const start = Math.max(0, view.end - view.count);
    return Array.from({ length: Math.max(0, Math.min(N, view.end) - start) }, (_, k) => {
      const i = start + k;
      return { d: bars.d[i], o: bars.o[i], h: bars.h[i], l: bars.l[i], c: bars.c[i], v: bars.v[i], prev: i > 0 ? bars.c[i - 1] : null, e9: all.e9[i], e21: all.e21[i], s200: all.s200[i] };
    });
  }, [bars, view, all]);
  // The wheel listener is attached once per chart; it reads the latest zoom through a ref.
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const hasData = data.length > 0;
  useEffect(() => {
    const el = svgRef.current;
    if (!el || mini) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width * 0.93)));
      zoomRef.current(e.deltaY > 0 ? 1.15 : 1 / 1.15, frac);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [mini, hasData]);
  // crosshair updates: at most one per screen frame
  const frame = useRef(0);
  const pending = useRef<{ i: number | null; y: number | null } | null>(null);
  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); }, []);
  const queueHover = (i: number | null, cy: number | null) => {
    pending.current = { i, y: cy };
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => { frame.current = 0; const p = pending.current; if (p) { setHover(p.i); setCursorY(p.y); } });
  };
  const search = eventSearch.trim().toLowerCase();
  const listedEvents = eventsOpen ? events.filter(event =>
    (!eventDays.length || eventDays.includes(event.date)) &&
    (!search || [event.date,event.kind,event.title,event.detail].some(value => value?.toLowerCase().includes(search)))) : [];
  if (!data.length) return <p className="py-10 text-center text-sm text-muted-foreground">No daily prices.</p>;

  const W = 900, H = height, padL = 6, padR = 64, padT = 8, volH = Math.round(H * 0.16), padB = 18;
  const plotH = H - padT - padB - volH - 6;
  const inView = (v: number | null | undefined) => v != null && Number.isFinite(v);
  const lvl = levels.filter((l) => inView(l.price)).map((l) => l.price);
  const maVals = data.flatMap((b) => [b.e9, b.e21, b.s200].filter(inView) as number[]);
  const dataLo = Math.min(...data.map((x) => x.l)), dataHi = Math.max(...data.map((x) => x.h));
  // averages and levels widen the scale only when they are near the candles (a far 200 SMA shouldn't squash them)
  const near = (v: number) => v >= dataLo * 0.7 && v <= dataHi * 1.3;
  let lo = Math.min(dataLo, ...lvl.filter(near), ...maVals.filter(near)), hi = Math.max(dataHi, ...lvl.filter(near), ...maVals.filter(near));
  const span = hi - lo || 1; lo -= span * 0.04; hi += span * 0.06;
  const scaleOff = !autoScale && !mini;
  if (scaleOff && manual && manual.hi > manual.lo) { lo = manual.lo; hi = manual.hi; }
  // one slot per visible day — slots past the last candle stay empty
  const step = (W - padL - padR) / view.count;
  shown.current = { lo, hi };
  const x = (i: number) => padL + step * (i + 0.5);
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * plotH;
  const maxV = Math.max(1, ...data.map((b) => b.v));
  const vy = (v: number) => H - padB - (v / maxV) * volH;
  const path = (k: "e9" | "e21" | "s200") => {
    let d = "", pen = false;
    data.forEach((b, i) => { const v = b[k]; if (v == null || v < lo || v > hi) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
    return d;
  };
  const idx = new Map(data.map((b, i) => [b.d, i]));
  const monthly = data.map((b, i) => ({ i, m: b.d.slice(0, 7) })).filter((t, k, a) => k === 0 || t.m !== a[k - 1].m).slice(1);
  const ticks = monthly.length > 9 ? monthly.filter((_, k) => k % 2 === 0) : monthly;
  const yTicks = (() => { const n = 5, raw = (hi - lo) / n || 1, mag = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw) ?? raw; const out: number[] = []; for (let v = Math.ceil(lo / s) * s; v <= hi; v += s) out.push(v); return out; })();
  const fmt = (v: number) => v >= 1000 ? v.toFixed(0) : v >= 100 ? v.toFixed(1) : v.toFixed(2);
  const hov = hover != null && hover < data.length ? hover : null;
  const hi_ = hov ?? data.length - 1, hb = data[hi_];
  const chg = hb.prev ? (hb.c / hb.prev - 1) * 100 : null;
  const tag = (v: number, color: string, text: string, key: string, dash?: string, line = true, lineOpacity = 0.75) => v < lo || v > hi ? null : (
    <g key={key}>
      {line && <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke={color} strokeWidth={1} strokeDasharray={dash} opacity={lineOpacity} />}
      <rect x={W - padR + 2} y={y(v) - 8} width={padR - 4} height={16} rx={3} fill={color} opacity={0.2} />
      <text x={W - padR + 5} y={y(v) + 4} fontSize={10} fill={color} className="font-mono">{text}</text>
    </g>
  );

  return (
    <div className="select-none" dir="ltr">
      <div className="mb-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px]">
        <span className="font-mono text-muted-foreground">{new Date(`${hb.d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}</span>
        <span className="font-mono">O <b>{fmt(hb.o)}</b> H <b>{fmt(hb.h)}</b> L <b>{fmt(hb.l)}</b> C <b>{fmt(hb.c)}</b>
          {chg != null && <span className="ms-1.5" style={{ color: chg >= 0 ? CHART.positive : CHART.negative }}>{chg >= 0 ? "+" : ""}{chg.toFixed(2)}%</span>}</span>
        <span className="font-mono text-muted-foreground">Vol {Intl.NumberFormat("en-US", { notation: "compact" }).format(hb.v)}</span>
        {MA.map((m) => <span key={m.key} className="font-mono" style={{ color: m.color }}>{m.label} {hb[m.key] != null ? fmt(hb[m.key] as number) : "—"}</span>)}
        {!mini && <>
        {eventSymbol && <button type="button" aria-pressed={eventsOpen} onClick={() => {
          setEventsOpen(!eventsOpen); setEventDays([]); setEventSearch("");
        }} className="rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground aria-pressed:text-primary">
          Events{history ? " · " + events.length : ""}
        </button>}
        <div className="ms-auto flex items-center gap-1" role="group" aria-label="Zoom">
          <button type="button" onClick={() => zoom(1 / 1.4)} disabled={view.count <= 15} title="Zoom in (or scroll on the chart)" className="rounded border border-border p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"><Plus size={13} /></button>
          <button type="button" onClick={() => zoom(1.4)} disabled={view.count >= N} title="Zoom out" className="rounded border border-border p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"><Minus size={13} /></button>
          <button type="button" onClick={() => { setView({ end: N, count: Math.min(N, RANGE_BARS[range]) }); setManual(null); }} title="Back to today (or double-click the chart)" className="rounded border border-border p-0.5 text-muted-foreground hover:text-foreground"><RotateCcw size={12} /></button>
          <span className="ms-1 font-mono text-[10.5px] text-muted-foreground">{view.count}d</span>
          <button type="button" onClick={() => setAutoScale(!autoScale, { lo, hi })} aria-pressed={autoScale}
            title={autoScale ? "Auto-scale is on: the price scale follows the candles. Click to lock it." : "Auto-scale is off: drag up/down to move the price scale, drag the price axis to stretch it. Click to turn it back on."}
            className={`ms-1 rounded border px-1.5 py-0.5 font-mono text-[10.5px] ${autoScale ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}>Auto</button>
        </div>
        <div className="flex overflow-hidden rounded-md border border-border" role="group" aria-label="Range">
          {(Object.keys(RANGE_BARS) as Range[]).map((r) => (
            <button key={r} onClick={() => setRange(r)} aria-pressed={range === r} disabled={bars.c.length < RANGE_BARS[r] * 0.6 && r !== "3M"}
              className={`px-2 py-0.5 font-mono text-[11px] disabled:opacity-30 ${range === r ? "bg-primary/20 font-semibold text-primary" : "text-muted-foreground hover:text-foreground"}`}>{r}</button>
          ))}
        </div>
        </>}
      </div>
      <div className="relative" onPointerLeave={() => { if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; } setHover(null); setCursorY(null); drag.current = null; }}>
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className={`w-full touch-none ${drag.current ? "cursor-grabbing" : "cursor-crosshair"}`} role="img" aria-label="Daily candles with 9 EMA, 21 EMA and 200 SMA — scroll to zoom, drag to move"
          onPointerDown={(e) => {
            const r = svgRef.current?.getBoundingClientRect();
            const sx = r ? ((e.clientX - r.left) / r.width) * W : 0;
            drag.current = { x: e.clientX, y: e.clientY, end: view.end, lo, hi, axis: !mini && sx > W - padR };
            (e.target as Element).setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!svgRef.current) return;
            // which candle and which price the mouse is on: anywhere in a candle's column counts, wick included
            const r = svgRef.current.getBoundingClientRect();
            const sx = ((e.clientX - r.left) / r.width) * W, sy = ((e.clientY - r.top) / r.height) * H;
            if (!drag.current) {
              const i = Math.floor((sx - padL) / step);
              queueHover(i >= 0 && i < data.length ? i : null, sy >= padT && sy <= padT + plotH ? sy : null);
              return;
            }
            // read the drag start now — by the time React applies the update the drag may already be over
            const d0 = drag.current;
            const dy = ((e.clientY - d0.y) / r.height) * H; // in chart units
            if (d0.axis) {
              // dragging the price axis stretches the scale (down = wider) and turns auto-scale off
              const f = Math.exp(dy * 0.006), mid = (d0.lo + d0.hi) / 2, half = ((d0.hi - d0.lo) / 2) * f;
              if (autoScale) { setAutoScaleState(false); try { localStorage.setItem(AUTO_KEY, "off"); } catch { /* ignore */ } }
              setManual({ lo: mid - half, hi: mid + half });
              return;
            }
            const px = r.width * ((W - padL - padR) / W) / view.count;
            const moved = Math.round((e.clientX - d0.x) / Math.max(0.5, px));
            if (moved) setView((v) => clampView(d0.end - moved, v.count));
            if (scaleOff) { const shift = (dy / plotH) * (d0.hi - d0.lo); setManual({ lo: d0.lo + shift, hi: d0.hi + shift }); }
          }}
          onPointerUp={() => { drag.current = null; }}
          onDoubleClick={() => { setView({ end: N, count: Math.min(N, RANGE_BARS[range]) }); setAutoScale(true); }}>
          {yTicks.map((v) => <g key={v}><line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke="hsl(var(--border))" strokeWidth={0.5} opacity={0.6} />
            <text x={W - padR + 5} y={y(v) + 3} fontSize={9.5} fill="hsl(var(--muted-foreground))" className="font-mono">{fmt(v)}</text></g>)}
          {ticks.map((t) => <text key={t.m} x={x(t.i) - step / 2 + 2} y={H - 4} fontSize={9.5} fill="hsl(var(--muted-foreground))">{new Date(`${t.m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", ...(t.m.endsWith("-01") ? { year: "2-digit" } : {}), timeZone: "UTC" })}</text>)}
          {hov != null && <line x1={x(hov)} x2={x(hov)} y1={padT} y2={H - padB} stroke="hsl(var(--muted-foreground))" strokeWidth={0.6} strokeDasharray="3 3" opacity={0.7} />}
          {data.map((b, i) => {
            const up = b.c >= b.o, col = up ? CHART.positive : CHART.negative, bw = Math.max(1, step * 0.66);
            return (
              <g key={b.d}>
                <rect x={x(i) - bw / 2} y={vy(b.v)} width={bw} height={H - padB - vy(b.v)} fill={col} opacity={0.22} />
                <line x1={x(i)} x2={x(i)} y1={y(b.h)} y2={y(b.l)} stroke={col} strokeWidth={step > 4 ? 1 : 0.8} />
                <rect x={x(i) - bw / 2} y={y(Math.max(b.o, b.c))} width={bw} height={Math.max(0.8, Math.abs(y(b.o) - y(b.c)))} fill={up ? "hsl(var(--background))" : col} stroke={col} strokeWidth={step > 4 ? 1 : 0.6} />
              </g>
            );
          })}
          {MA.map((m) => <path key={m.key} d={path(m.key)} fill="none" stroke={m.color} strokeWidth={m.key === "s200" ? 1.6 : 1.3} opacity={0.95} />)}
          {levels.map((l, k) => tag(l.price, l.color, l.label, `l${k}`, l.dash ?? "4 3", true, l.lineOpacity))}
          {groupCatalystPositions(anchors.flatMap(anchor => {
            const local = idx.get(bars.d[anchor.index]);
            return local === undefined ? [] : [{...anchor,x:x(local)}];
          }),13).map(({indices,x:center,events: onDayEvents}) => {
            const first = onDayEvents[0];
            const hasWebcast = onDayEvents.some(event => event.kind === "Webcast / presentation");
            const aria = onDayEvents.map(event => event.date + " · " + event.title).join(" | ");
            function openNearby() {
              setEventsOpen(true); setEventSearch(""); setEventDays(onDayEvents.map(event => event.date));
            }
            return <g key={indices[0]} role="button" tabIndex={0} aria-label={aria} className="cursor-pointer"
              onPointerDown={event => event.stopPropagation()} onClick={openNearby}
              onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openNearby(); } }}>
              <title>{aria}</title>
              <circle cx={center} cy={padT + 7} r={hasWebcast ? 6 : 4} fill={hasWebcast ? "#61d2c8" : first.color} stroke="hsl(var(--background))" />
              {hasWebcast && <text x={center} y={padT + 9.8} fontSize={7.5} textAnchor="middle"
                fontWeight="700" fill="hsl(var(--background))" pointerEvents="none">W</text>}
            </g>;
          })}
          {markers.map((m, k) => {
            const i = idx.get(m.date); if (i == null) return null;
            if (m.kind === "earnings") return <g key={`m${k}`}><title>{m.title ?? `Earnings ${m.date}`}</title><circle cx={x(i)} cy={H - padB - volH - 8} r={6} fill={CHART.growth} opacity={0.25} /><text x={x(i)} y={H - padB - volH - 5} fontSize={8} textAnchor="middle" fill={CHART.growth}>E</text></g>;
            const up = m.kind === "buy";
            return <path key={`m${k}`} d={up ? `M${x(i)},${y(data[i].l) + 5} l-5,9 h10 z` : `M${x(i)},${y(data[i].h) - 5} l-5,-9 h10 z`} fill={up ? "hsl(var(--primary))" : CHART.negative}><title>{m.title ?? m.kind}</title></path>;
          })}
          {hov != null && cursorY != null && (() => {
            const price = lo + (1 - (cursorY - padT) / plotH) * (hi - lo);
            return <g pointerEvents="none">
              <line x1={padL} x2={W - padR} y1={cursorY} y2={cursorY} stroke="hsl(var(--muted-foreground))" strokeWidth={0.6} strokeDasharray="3 3" opacity={0.8} />
              <rect x={W - padR + 2} y={cursorY - 8} width={padR - 4} height={16} rx={3} fill="hsl(var(--foreground))" />
              <text x={W - padR + 5} y={cursorY + 4} fontSize={10} fill="hsl(var(--background))" className="font-mono">{fmt(price)}</text>
            </g>;
          })()}
          {hov == null && tag(data[data.length - 1].c, data[data.length - 1].c >= (data[data.length - 1].prev ?? 0) ? CHART.positive : CHART.negative, fmt(data[data.length - 1].c), "last", undefined, false)}
        </svg>
      </div>
      {eventsOpen && eventSymbol && <section aria-label="Stock chart events" className="mt-2 max-h-60 overflow-auto rounded-md border border-border p-2 text-xs">
        <div className="flex items-center gap-2 pb-2">
          <input aria-label="Search stock chart events" placeholder="Search events" value={eventSearch} onChange={event => setEventSearch(event.target.value)}
            className="min-w-0 grow rounded border border-border bg-background px-2 py-1" />
          {!!eventDays.length && <button type="button" onClick={() => setEventDays([])} className="text-primary hover:underline">All events</button>}
        </div>
        {eventHistory.isFetching && !history ? <p className="text-muted-foreground">Loading company events…</p> : null}
        {eventHistory.isError && !history ? <p className="text-muted-foreground">Event sources are unavailable. <button type="button" onClick={() => void eventHistory.refetch()} className="text-primary hover:underline">Retry</button></p> : null}
        {history && (history.stale || history.filingsLimited || history.checked < history.total) && <p className="pb-1 text-muted-foreground">Partial source coverage</p>}
        {history && !listedEvents.length && <p className="text-muted-foreground">No events match this view.</p>}
        {listedEvents.map(event => {
          const index = eventIndex.get(event);
          return <article key={event.date + "|" + event.title} className="space-y-1 border-t border-border py-2">
            <p><b style={{color:event.color}}>{catalystLabel(event)}</b><span className="ml-2 text-muted-foreground">{event.date}</span></p>
            <p className="break-words font-medium">{event.title}</p>
            <CatalystPriceTarget event={event} price={bars.c[bars.c.length - 1]} />
            {event.detail && event.detail !== event.title && <p className="text-muted-foreground">{event.detail}</p>}
            <div className="flex flex-wrap gap-x-3">
              {event.url && <a href={event.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">{event.source}</a>}
              {event.related?.filter(report => report.url && report.url !== event.url).map(report => (
                <a key={report.url} href={report.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">{report.title}</a>
              ))}
              {index !== undefined && <button type="button" onClick={() => setView(old => clampView(index + Math.floor(old.count / 2),old.count))}
                className="text-primary hover:underline">Show candle</button>}
            </div>
          </article>;
        })}
      </section>}
      {!mini && <p className="mt-1 text-[10.5px] text-muted-foreground">Scroll on the chart to zoom · drag to move in time (also past today) · Auto off: drag up/down to move prices, drag the price axis to stretch · double-click to reset.{note ? ` ${note}` : ""}</p>}
    </div>
  );
}
