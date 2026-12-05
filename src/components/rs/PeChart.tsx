import { useMemo, useState } from "react";
import type { Bars } from "@/lib/portfolio/engine";
import { fmtPe, peSeries, usualPe, type PeData } from "@/lib/peHistory";

const COLOR = { pe: "#e8b04a", industry: "#e0558f", peers: "#a173e6", usual: "#8a94a6" };
const W = 340, H = 150, L = 6, R = 40, T = 10, B = 18;
const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });

/**
 * P/E over the last 3 years for the Earnings panel: the stock's P/E each week (price ÷ the last 12 months'
 * reported earnings per share), against the industry's usual P/E, its peers' median and its own usual level.
 */
export function PeChart({ pe, bars }: { pe: PeData; bars: Bars | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const data = useMemo(() => {
    if (!bars?.d.length) return null;
    const all = peSeries(bars.d, bars.c, pe.points);
    const usual = usualPe(bars.d, all);
    const from = new Date(Date.parse(`${bars.d[bars.d.length - 1]}T00:00:00Z`) - 3 * 365 * 864e5).toISOString().slice(0, 10);
    // one point a week (and always the last day), from the first day there is a P/E
    const pts: { d: string; v: number }[] = [];
    bars.d.forEach((d, i) => { const v = all[i]; if (d >= from && v != null && (i % 5 === 0 || i === bars.d.length - 1)) pts.push({ d, v }); });
    return pts.length >= 4 ? { pts, usual } : null;
  }, [bars, pe]);

  const now = pe.current;
  const all: [string, number | null, string][] = [["industry", pe.industry, COLOR.industry], ["peers", pe.peers, COLOR.peers], ["its usual", data?.usual ?? null, COLOR.usual]];
  const refs = all.filter((r): r is [string, number, string] => r[1] != null && r[1] > 0);

  if (!data) return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold">P/E <span className="font-mono font-normal">{now != null ? fmtPe(now) : "—"}</span></h3>
      <p className="text-xs text-muted-foreground">{pe.note ?? "Not enough reported quarters yet to draw the P/E over time."}</p>
      {refs.length > 0 && <p className="text-xs text-muted-foreground">{refs.map(([k, v]) => `${k} ${fmtPe(v)}`).join(" · ")}</p>}
    </section>
  );

  const { pts } = data;
  const vals = [...pts.map((p) => p.v), ...refs.map((r) => r[1])];
  const lo = Math.min(...vals) * 0.92, hi = Math.max(...vals) * 1.06;
  const x = (i: number) => L + (i / (pts.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const h = hover != null ? pts[hover] : null;
  const ticks = [0, Math.floor(pts.length / 2), pts.length - 1];

  return (
    <section className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">P/E <span className="font-mono font-normal" style={{ color: COLOR.pe }}>{fmtPe(h?.v ?? now ?? pts[pts.length - 1].v)}</span>
          {h && <span className="ms-1.5 text-[11px] font-normal text-muted-foreground">{h.d}</span>}</h3>
        <span className="text-[10.5px] text-muted-foreground">last 3 years</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="P/E over the last 3 years against its industry, peers and usual level"
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setHover(Math.max(0, Math.min(pts.length - 1, Math.round(((px - L) / (W - L - R)) * (pts.length - 1))))); }}>
        {refs.map(([k, v, c]) => <g key={k}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={c} strokeWidth={1} strokeDasharray={k === "peers" ? "2 3" : "5 4"} opacity={0.8} />
          <text x={W - R + 3} y={y(v) + 3.5} fontSize={9.5} fill={c} fontFamily="ui-monospace,monospace">{fmtPe(v)}</text>
        </g>)}
        <path d={path} fill="none" stroke={COLOR.pe} strokeWidth={1.8} strokeLinejoin="round" />
        {ticks.map((i) => <text key={i} x={x(i)} y={H - 4} fontSize={9.5} textAnchor={i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"} className="fill-muted-foreground">{MONTH.format(new Date(`${pts[i].d}T00:00:00Z`))}</text>)}
        {h && <><line x1={x(hover!)} x2={x(hover!)} y1={T} y2={H - B} stroke="currentColor" className="text-muted-foreground" strokeDasharray="3 3" strokeWidth={0.8} />
          <circle cx={x(hover!)} cy={y(h.v)} r={3} fill={COLOR.pe} /></>}
      </svg>
      <p className="flex flex-wrap gap-x-3 text-[11px]">
        {refs.map(([k, v, c]) => <span key={k} style={{ color: c }} title={k === "industry" ? `Damodaran's ${pe.industryName ?? "industry"} P/E, money-making companies only (January data)` : k === "peers" ? `Median P/E of ${pe.peerGroup ?? "its peer group"} in this app` : "The median of this stock's own P/E over the last 3 years"}>{k} {fmtPe(v)}</span>)}
      </p>
      <p className="text-[11px] leading-snug text-muted-foreground">P/E = price ÷ the last 12 months' earnings per share (all shares, not just the ones that trade). It moves with the price every day and jumps when a new report changes the earnings.</p>
    </section>
  );
}
