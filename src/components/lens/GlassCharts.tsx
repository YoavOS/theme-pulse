import { useState } from "react";
import type { FactChart, Pt } from "@/lib/lens/glassSeries";
import { STAGE_ORDER, STAGE_SHORT } from "@/lib/lens/types";

const FULL = "hsl(199 85% 62%)", EMPTY = "hsl(30 90% 60%)", INK = "hsl(var(--muted-foreground))";
const W = 520, H = 170, L = 8, R = 8, T = 16, B = 22;

const money = (n: number) => { const a = Math.abs(n), [d, u] = a >= 1e12 ? [1e12, "T"] : a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : [1e3, "K"]; return `${n < 0 ? "−" : ""}$${(a / d).toFixed(a / d >= 100 ? 0 : 1).replace(/\.0$/, "")}${u}`; };
const shares = (n: number) => `${(n / (n >= 1e9 ? 1e9 : 1e6)).toFixed(2)}${n >= 1e9 ? "B" : "M"}`;
const fmt = (v: number, unit: string) => unit === "money" ? money(v) : unit === "shares" ? shares(v) : unit === "x" ? `${v.toFixed(2)}×` : `${v.toFixed(1)}%`;

function Hover({ x, text }: { x: number; text: string }) {
  return <g pointerEvents="none"><line x1={x} x2={x} y1={T - 4} y2={H - B} stroke={INK} strokeOpacity=".35" strokeDasharray="2 3" />
    <text x={Math.min(Math.max(x, 60), W - 60)} y={T - 4} textAnchor="middle" fontSize="10.5" fill="hsl(var(--foreground))">{text}</text></g>;
}
const XLabels = ({ pts, x }: { pts: Pt[]; x: (i: number) => number }) => <>{pts.map((p, i) => (pts.length <= 8 || (pts.length - 1 - i) % 2 === 0) && // every other label, counted back from the newest
  <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="9.5" fill={INK}>{p.label}</text>)}</>;

function Bars({ c }: { c: Extract<FactChart, { kind: "bars" }> }) {
  const [hov, setHov] = useState<number | null>(null);
  const vals = c.points.map((p) => p.value ?? 0), lines = c.points.map((p) => p.line).filter((v): v is number => v != null);
  const hi = Math.max(0, ...vals), lo = Math.min(0, ...vals), span = hi - lo || 1;
  const step = (W - L - R) / c.points.length, x = (i: number) => L + step * (i + 0.5);
  const y = (v: number) => T + ((hi - v) / span) * (H - T - B);
  const lhi = Math.max(1, ...lines), llo = Math.min(0, ...lines), ly = (v: number) => T + ((lhi - v) / (lhi - llo || 1)) * (H - T - B);
  const path = c.points.map((p, i) => p.line != null ? `${x(i)},${ly(p.line)}` : null).filter(Boolean).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseLeave={() => setHov(null)}>
      <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke={INK} strokeOpacity=".4" />
      {c.points.map((p, i) => p.value != null && <rect key={i} x={x(i) - step * 0.32} width={step * 0.64} y={Math.min(y(p.value), y(0))} height={Math.max(1, Math.abs(y(p.value) - y(0)))} rx="2"
        fill={p.value < 0 ? "hsl(340 75% 60%)" : "hsl(217 80% 62%)"} opacity={hov == null || hov === i ? 0.9 : 0.45} />)}
      {path && <polyline points={path} fill="none" stroke={EMPTY} strokeWidth="2" />}
      {c.points.map((p, i) => p.line != null && <circle key={i} cx={x(i)} cy={ly(p.line)} r={hov === i ? 4 : 2.5} fill={EMPTY} />)}
      {c.points.map((_, i) => <rect key={`h${i}`} x={x(i) - step / 2} width={step} y={0} height={H} fill="transparent" onMouseEnter={() => setHov(i)} />)}
      {hov != null && <Hover x={x(hov)} text={`${c.points[hov].label}: ${c.points[hov].value != null ? fmt(c.points[hov].value!, c.unit) : "—"}${c.points[hov].line != null ? ` · ${c.points[hov].line! >= 0 ? "+" : ""}${c.points[hov].line!.toFixed(1)}%` : ""}`} />}
      <XLabels pts={c.points} x={x} />
    </svg>
  );
}

function Line({ c }: { c: Extract<FactChart, { kind: "line" }> }) {
  const [hov, setHov] = useState<number | null>(null);
  const vals = c.points.map((p) => p.value).filter((v): v is number => v != null);
  const all = c.ref ? [...vals, c.ref.value] : vals;
  let hi = Math.max(...all), lo = Math.min(...all);
  if (c.unit !== "shares") { hi = Math.max(hi, 0); lo = Math.min(lo, 0); }
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.08; hi += pad; lo -= c.unit === "shares" ? pad : 0;
  const step = (W - L - R) / Math.max(1, c.points.length - 1), x = (i: number) => L + 12 + step * i * ((W - L - R - 24) / (W - L - R));
  const y = (v: number) => T + ((hi - v) / (hi - lo || 1)) * (H - T - B);
  const seg = c.points.map((p, i) => (p.value != null ? `${x(i)},${y(p.value)}` : null)).filter(Boolean) as string[];
  const ry = c.ref ? y(c.ref.value) : null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" onMouseLeave={() => setHov(null)}>
      {lo < 0 && hi > 0 && c.unit !== "shares" && <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke={INK} strokeOpacity=".3" />}
      {c.shadeVsRef && ry != null && c.points.map((p, i) => {
        if (i === 0 || p.value == null || c.points[i - 1].value == null) return null;
        const a = c.points[i - 1].value!, b = p.value!, above = (a + b) / 2 >= c.ref!.value;
        return <polygon key={i} points={`${x(i - 1)},${y(a)} ${x(i)},${y(b)} ${x(i)},${ry} ${x(i - 1)},${ry}`} fill={above ? FULL : EMPTY} opacity=".22" />;
      })}
      {ry != null && <><line x1={L} x2={W - R} y1={ry} y2={ry} stroke={INK} strokeDasharray="4 3" /><text x={W - R} y={ry - 4} textAnchor="end" fontSize="9.5" fill={INK}>{c.ref!.label}</text></>}
      <polyline points={seg.join(" ")} fill="none" stroke={FULL} strokeWidth="2.2" strokeLinejoin="round" />
      {c.points.map((p, i) => p.value != null && <circle key={i} cx={x(i)} cy={y(p.value)} r={hov === i ? 4 : 2.5} fill={c.ref && c.shadeVsRef ? (p.value >= c.ref.value ? FULL : EMPTY) : FULL} />)}
      {c.points.map((_, i) => <rect key={`h${i}`} x={x(i) - step / 2} width={step} y={0} height={H} fill="transparent" onMouseEnter={() => setHov(i)} />)}
      {hov != null && <Hover x={x(hov)} text={`${c.points[hov].label}: ${c.points[hov].value != null ? fmt(c.points[hov].value!, c.unit) : "—"}`} />}
      <XLabels pts={c.points} x={x} />
    </svg>
  );
}

function Gauge({ c }: { c: Extract<FactChart, { kind: "gauge" }> }) {
  const x = (v: number) => L + (Math.min(v, c.max) / c.max) * (W - L - R);
  return (
    <svg viewBox={`0 0 ${W} 70`} className="w-full max-h-24">
      <rect x={L} y="24" width={x(c.marks[0].value) - L} height="14" fill={c.goodLow ? FULL : EMPTY} opacity=".25" rx="3" />
      <rect x={x(c.marks[c.marks.length - 1].value)} y="24" width={W - R - x(c.marks[c.marks.length - 1].value)} height="14" fill={c.goodLow ? EMPTY : FULL} opacity=".25" rx="3" />
      <rect x={L} y="24" width={W - L - R} height="14" fill="none" stroke={INK} strokeOpacity=".4" rx="3" />
      {c.marks.map((m) => <g key={m.value}><line x1={x(m.value)} x2={x(m.value)} y1="20" y2="42" stroke={INK} strokeDasharray="3 2" /><text x={x(m.value)} y="56" textAnchor="middle" fontSize="10" fill={INK}>{m.label}</text></g>)}
      <circle cx={x(c.value)} cy="31" r="7" fill="hsl(var(--foreground))" />
      <text x={Math.min(Math.max(x(c.value), 30), W - 30)} y="14" textAnchor="middle" fontSize="12" fontWeight="600" fill="hsl(var(--foreground))">{c.display}</text>
    </svg>
  );
}

function Compare({ c }: { c: Extract<FactChart, { kind: "compare" }> }) {
  const max = Math.max(1, ...c.bars.map((b) => Math.abs(b.value)));
  return (
    <div className="space-y-2 py-1">
      {c.bars.map((b) => (
        <div key={b.label} className="grid grid-cols-[8.5rem_minmax(0,1fr)_3.5rem] items-center gap-2 text-xs">
          <span className={b.role === "bet" ? "font-semibold" : "text-muted-foreground"}>{b.label}</span>
          <div className="h-3.5 rounded bg-muted/40"><div className="h-full rounded" style={{ width: `${Math.max(2, (Math.max(0, b.value) / max) * 100)}%`, background: b.role === "bet" ? EMPTY : FULL, opacity: b.role === "bet" ? 0.85 : 0.65 }} /></div>
          <span className="text-end font-mono">{b.display}</span>
        </div>
      ))}
    </div>
  );
}

function Stages({ c }: { c: Extract<FactChart, { kind: "stages" }> }) {
  const at = STAGE_ORDER.indexOf(c.current);
  return (
    <div className="flex items-end gap-1 py-2" aria-label={STAGE_SHORT[c.current]}>
      {STAGE_ORDER.map((s, i) => {
        const h = [30, 52, 74, 86, 78, 50][i];
        return <div key={s} className="flex flex-1 flex-col items-center gap-1">
          <div className="w-full rounded-t" style={{ height: h, background: i === at ? FULL : "hsl(var(--muted))", opacity: i === at ? 0.9 : 0.6 }} />
          <span className={`text-center text-[9.5px] leading-tight ${i === at ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{STAGE_SHORT[s]}</span>
        </div>;
      })}
    </div>
  );
}

/** One small, hoverable chart for a glass fact, with a one-line caption and a key. */
export function FactChartView({ c, he }: { c: FactChart; he: boolean }) {
  return (
    <figure className="rounded-lg border border-border/70 bg-background/40 p-2.5">
      {c.kind === "bars" ? <Bars c={c} /> : c.kind === "line" ? <Line c={c} /> : c.kind === "gauge" ? <Gauge c={c} /> : c.kind === "compare" ? <Compare c={c} /> : <Stages c={c} />}
      <figcaption className="mt-1 space-y-0.5 text-[11px] leading-snug text-muted-foreground">
        {c.kind === "bars" && <span className="flex flex-wrap gap-x-3"><span><span className="me-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: "hsl(217 80% 62%)" }} />{c.barLabel}</span>{c.lineLabel && <span><span className="me-1 inline-block h-0.5 w-3 align-middle" style={{ background: EMPTY }} />{c.lineLabel}</span>}</span>}
        <span className="block">{c.caption}{c.kind !== "stages" && c.kind !== "compare" && c.kind !== "gauge" ? (he ? " · מעבירים את העכבר לערכים" : " · hover for values") : ""}</span>
      </figcaption>
    </figure>
  );
}
