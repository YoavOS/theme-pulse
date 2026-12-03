import { CHART } from "@/components/lens/QuarterlyChart";
import type { Analysts, DarkLevel, Insiders, OptionsView, Owners, Shorts } from "../../../supabase/functions/_shared/smartParse";
import { money, shortDate } from "@/lib/whoIsBehind";

/**
 * Small pictures for "Who's behind it": fund count by quarter, buyers vs sellers, who owns the shares,
 * insider trades on a timeline, short interest over time, the options' expected range, dark-pool
 * price levels and the analysts' targets. Plain SVG, sized by their box, both themes.
 */
const POS = CHART.positive, NEG = CHART.negative;
const MUTED = "hsl(var(--muted-foreground))", GRID = "hsl(var(--border))", FG = "hsl(var(--foreground))";
const AMBER = "hsl(38 90% 56%)", VIO = "hsl(265 70% 65%)";
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const compact = (v: number) => Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);

/** Funds holding the stock each quarter: bars on a zoomed scale, with the change over each bar. */
export function FundBars({ o }: { o: Owners }) {
  const q = o.quarters.filter((x) => x.funds != null).slice(-8);
  if (q.length < 2) return null;
  // the share of the company funds held (when shares outstanding are known), else the number of funds
  const byPct = q.every((x) => x.pctOut != null);
  const val = (x: (typeof q)[number]) => (byPct ? x.pctOut! : x.funds!);
  const W = 300, H = 110, top = 16, bot = 18;
  const vals = q.map(val);
  const lo = Math.min(...vals) * 0.96, hi = Math.max(...vals);
  const bw = (W - 8) / q.length;
  const h = (v: number) => 8 + ((v - lo) / Math.max(1e-9, hi - lo)) * (H - top - bot - 8);
  return (
    <div>
      <p className="mb-0.5 text-[10.5px] text-muted-foreground">{byPct ? "Share of the company funds held, by quarter (bars zoomed in on the change)" : "Number of funds holding it, by quarter"}</p>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Fund ownership by quarter">
        {q.map((x, i) => {
          const v = val(x), pv = i ? val(q[i - 1]) : null, ch = pv != null ? (byPct ? v - pv : (v / pv - 1) * 100) : null;
          const bh = h(v), bx = 4 + i * bw + bw * 0.18, last = i === q.length - 1;
          const label = byPct ? `${v.toFixed(1)}%` : compact(v);
          return (
            <g key={x.date}>
              <title>{`${x.date}: ${x.funds?.toLocaleString("en-US")} funds${x.shares != null ? `, ${compact(x.shares)} shares` : ""}${x.pctOut != null ? ` (${x.pctOut.toFixed(1)}% of the company)` : ""}`}</title>
              <rect x={bx} y={H - bot - bh} width={bw * 0.64} height={bh} rx={2} fill={last ? "hsl(var(--primary))" : "hsl(var(--primary) / 0.45)"} />
              <text x={bx + bw * 0.32} y={H - bot - bh - 4} fontSize={9} textAnchor="middle" fill={ch == null || last ? FG : ch >= 0 ? POS : NEG} className="font-mono">{ch == null || last ? label : `${ch >= 0 ? "+" : ""}${ch.toFixed(1)}${byPct ? "pt" : "%"}`}</text>
              <text x={bx + bw * 0.32} y={H - 5} fontSize={8.5} textAnchor="middle" fill={MUTED}>{`Q${Math.ceil(Number(x.date.slice(5, 7)) / 3)} ${x.date.slice(2, 4)}`}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Buyers vs sellers last quarter as one split bar. */
export function SplitBar({ left, right, leftLabel, rightLabel }: { left: number; right: number; leftLabel: string; rightLabel: string }) {
  const t = left + right || 1;
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full">
        <span style={{ width: `${(left / t) * 100}%`, background: POS }} />
        <span style={{ width: `${(right / t) * 100}%`, background: NEG }} />
      </div>
      <div className="mt-1 flex justify-between text-[11px]"><span style={{ color: POS }}>{leftLabel}</span><span style={{ color: NEG }}>{rightLabel}</span></div>
    </div>
  );
}

/** Who owns the shares: funds, insiders, everyone else. */
export function OwnershipRing({ inst, insider }: { inst: number | null; insider: number | null }) {
  if (inst == null) return null;
  const a = Math.min(100, Math.max(0, inst)), b = Math.min(100 - a, Math.max(0, insider ?? 0));
  const R = 26, C = 2 * Math.PI * R;
  const seg = (from: number, len: number, color: string) => <circle r={R} cx={34} cy={34} fill="none" stroke={color} strokeWidth={9} strokeDasharray={`${(len / 100) * C} ${C}`} strokeDashoffset={-(from / 100) * C} transform="rotate(-90 34 34)" />;
  return (
    <div className="flex items-center gap-3">
      <svg viewBox="0 0 68 68" className="h-[68px] w-[68px] shrink-0" role="img" aria-label="Who owns the shares">
        <circle r={R} cx={34} cy={34} fill="none" stroke={GRID} strokeWidth={9} />
        {seg(0, a, "hsl(var(--primary))")}{b > 0 && seg(a, b, AMBER)}
        <text x={34} y={38} fontSize={13} textAnchor="middle" fill={FG} className="font-mono">{Math.round(a)}%</text>
      </svg>
      <div className="space-y-0.5 text-[11.5px]">
        <p><span className="me-1.5 inline-block h-2 w-2 rounded-full bg-primary" />Funds {Math.round(a)}%</p>
        {insider != null && <p><span className="me-1.5 inline-block h-2 w-2 rounded-full" style={{ background: AMBER }} />Insiders {insider.toFixed(1)}%</p>}
        <p className="text-muted-foreground"><span className="me-1.5 inline-block h-2 w-2 rounded-full bg-border" />Everyone else {Math.max(0, 100 - a - b).toFixed(0)}%</p>
      </div>
    </div>
  );
}

/** Insider trades over the last 12 months: buys above the line, sells below, size = dollars, hollow = planned sale. */
export function InsiderTimeline({ i, today }: { i: Insiders; today: string }) {
  const W = 300, H = 96, mid = 48, end = Date.parse(today), start = end - 365 * 864e5;
  const byDay = new Map<string, { side: "buy" | "sell"; value: number; plan: boolean; n: number; maxPct: number | null }>();
  for (const t of i.trades) {
    const k = `${t.date}|${t.side}`, g = byDay.get(k) ?? { side: t.side, value: 0, plan: true, n: 0, maxPct: null as number | null };
    g.value += t.value ?? 0; g.plan = g.plan && t.plan; g.n++;
    if (t.posPct != null) g.maxPct = Math.max(g.maxPct ?? 0, t.posPct);
    byDay.set(k, g);
  }
  const pts = [...byDay.entries()].map(([k, g]) => ({ d: k.split("|")[0], ...g })).filter((p) => Date.parse(p.d) >= start);
  if (!pts.length && !i.proposed.length) return null;
  const maxV = Math.max(1, ...pts.map((p) => p.value));
  const x = (d: string) => 6 + ((Date.parse(d) - start) / (end - start)) * (W - 12);
  const months = Array.from({ length: 4 }, (_, k) => new Date(start + (k + 1) * 91 * 864e5));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Insider buys and sells over the last year">
      <line x1={4} x2={W - 4} y1={mid} y2={mid} stroke={GRID} />
      {months.map((m) => <text key={m.toISOString()} x={x(m.toISOString().slice(0, 10))} y={H - 2} fontSize={8.5} textAnchor="middle" fill={MUTED}>{m.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}</text>)}
      <text x={4} y={10} fontSize={8.5} fill={POS}>bought ▲</text><text x={4} y={H - 12} fontSize={8.5} fill={NEG}>sold ▼</text>
      {i.proposed.filter((p) => Date.parse(p.filed) >= start).map((p, k) => <line key={`p${k}`} x1={x(p.filed)} x2={x(p.filed)} y1={mid + 2} y2={mid + 30} stroke={NEG} strokeDasharray="2 2" opacity={0.6}><title>{`Planned sale filed ${p.filed}: ${p.name}${p.value ? ` ${money(p.value)}` : ""}`}</title></line>)}
      {pts.map((p, k) => {
        const r = 3 + Math.sqrt(p.value / maxV) * 9, col = p.side === "buy" ? POS : NEG, cy = p.side === "buy" ? mid - 6 - r : mid + 6 + r;
        return <circle key={k} cx={x(p.d)} cy={cy} r={r} fill={p.plan ? "none" : col} fillOpacity={0.55} stroke={col} strokeWidth={1.2}><title>{`${p.d}: ${p.side === "buy" ? "bought" : "sold"} ${money(p.value)}${p.n > 1 ? ` in ${p.n} trades` : ""}${p.maxPct != null ? ` — ${p.maxPct < 1 ? "under 1" : p.maxPct.toFixed(0)}% of a holding` : ""}${p.plan ? " (planned ahead)" : ""}`}</title></circle>;
      })}
    </svg>
  );
}

/** Short interest over time (area) with days to cover on the last point. */
export function ShortArea({ s }: { s: Shorts }) {
  const h = s.history.slice(-12);
  if (h.length < 2) return null;
  const W = 300, H = 90, top = 14, bot = 16;
  const max = Math.max(...h.map((p) => p.shares)) * 1.05, min = 0;
  const x = (k: number) => 6 + (k / (h.length - 1)) * (W - 50);
  const y = (v: number) => top + (1 - (v - min) / (max - min)) * (H - top - bot);
  const line = h.map((p, k) => `${k ? "L" : "M"}${x(k).toFixed(1)},${y(p.shares).toFixed(1)}`).join("");
  const last = h.at(-1)!;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Short interest over time">
      <path d={`${line}L${x(h.length - 1)},${H - bot}L${x(0)},${H - bot}Z`} fill={AMBER} opacity={0.15} />
      <path d={line} fill="none" stroke={AMBER} strokeWidth={1.6} />
      {h.map((p, k) => <circle key={p.date} cx={x(k)} cy={y(p.shares)} r={2} fill={AMBER}><title>{`${p.date}: ${n0(p.shares)} shares short${p.daysToCover != null ? `, ${p.daysToCover.toFixed(1)} days to cover` : ""}`}</title></circle>)}
      <text x={x(h.length - 1) + 5} y={y(last.shares) + 3} fontSize={9.5} fill={FG} className="font-mono">{compact(last.shares)}</text>
      <text x={x(0)} y={H - 3} fontSize={8.5} fill={MUTED}>{h[0].date.slice(5)}</text>
      <text x={x(h.length - 1)} y={H - 3} fontSize={8.5} textAnchor="end" fill={MUTED}>{last.date.slice(5)}</text>
    </svg>
  );
}

/** A 0–100 meter (IV rank, call tone). */
export function Meter({ v, label, lowText, highText }: { v: number; label: string; lowText: string; highText: string }) {
  return (
    <div>
      <div className="flex justify-between text-[10.5px] text-muted-foreground"><span>{label}</span><span className="font-mono text-foreground">{Math.round(v)}</span></div>
      <div className="relative mt-1 h-2 rounded-full" style={{ background: `linear-gradient(90deg, hsl(var(--primary) / 0.35), ${AMBER})` }}>
        <span className="absolute -top-1 h-4 w-1 rounded bg-foreground" style={{ left: `calc(${Math.min(100, Math.max(0, v))}% - 2px)` }} />
      </div>
      <div className="mt-0.5 flex justify-between text-[10px] text-muted-foreground"><span>{lowText}</span><span>{highText}</span></div>
    </div>
  );
}

/** The price range options expect by expiry, around today's price. */
export function MoveRange({ v, price }: { v: OptionsView; price: number | null }) {
  if (v.expectedMovePct == null) return null;
  const m = v.expectedMovePct, span = Math.max(m * 1.6, 5);
  const pos = (p: number) => `${50 + (p / span) * 50}%`;
  return (
    <div>
      <div className="relative h-7">
        <span className="absolute inset-x-0 top-3 h-px bg-border" />
        <span className="absolute top-1.5 h-4 rounded" style={{ left: pos(-m), right: `calc(100% - ${pos(m)})`, background: "hsl(var(--primary) / 0.22)", border: "1px solid hsl(var(--primary) / 0.5)" }} />
        {v.earningsMovePct != null && <span className="absolute top-0.5 h-6 rounded border border-dashed" style={{ left: pos(-v.earningsMovePct), right: `calc(100% - ${pos(v.earningsMovePct)})`, borderColor: AMBER }} title={`±${v.earningsMovePct.toFixed(1)}% around the report`} />}
        <span className="absolute top-0 h-7 w-0.5 bg-foreground" style={{ left: "calc(50% - 1px)" }} />
      </div>
      <div className="flex justify-between font-mono text-[10.5px] text-muted-foreground">
        <span>{price ? (price * (1 - m / 100)).toFixed(2) : `−${m.toFixed(1)}%`}</span>
        <span className="text-foreground">±{m.toFixed(1)}%{v.expectedMoveExpiry ? ` by ${shortDate(v.expectedMoveExpiry).replace(/, \d{4}$/, "")}` : ""}</span>
        <span>{price ? (price * (1 + m / 100)).toFixed(2) : `+${m.toFixed(1)}%`}</span>
      </div>
    </div>
  );
}

/** Dark-pool price levels as a ladder around the current price. */
export function DarkLadder({ levels, price }: { levels: DarkLevel[]; price: number | null }) {
  const top = levels.slice().sort((a, b) => b.notional - a.notional).slice(0, 6).sort((a, b) => b.price - a.price);
  if (!top.length) return null;
  const max = Math.max(...top.map((l) => l.notional));
  let priceShown = price == null;
  return (
    <div className="space-y-0.5">
      {top.map((l) => {
        const row = (
          <div key={l.price} className="grid grid-cols-[56px_1fr_52px] items-center gap-2 text-[11px]">
            <span className="text-end font-mono">{l.price.toFixed(2)}</span>
            <span className="h-2 rounded-sm" style={{ width: `${Math.max(4, (l.notional / max) * 100)}%`, background: VIO, opacity: 0.75 }} />
            <span className="font-mono text-muted-foreground">{money(l.notional)}</span>
          </div>
        );
        if (!priceShown && price! > l.price) {
          priceShown = true;
          return [<div key="now" className="flex items-center gap-2 text-[10.5px]"><span className="w-[56px] text-end font-mono font-semibold">{price!.toFixed(2)}</span><span className="h-px flex-1 border-t border-dashed border-foreground/60" /><span className="text-muted-foreground">now</span></div>, row];
        }
        return row;
      })}
      {!priceShown && <div className="flex items-center gap-2 text-[10.5px]"><span className="w-[56px] text-end font-mono font-semibold">{price!.toFixed(2)}</span><span className="h-px flex-1 border-t border-dashed border-foreground/60" /><span className="text-muted-foreground">now</span></div>}
    </div>
  );
}

/** Analysts: one stacked bar of views and the target range with today's price. */
export function AnalystBars({ a, price }: { a: Analysts; price: number | null }) {
  const t = a.buy + a.hold + a.sell || 1;
  const lo = a.targetLow, hi = a.targetHigh, med = a.targetMedian;
  const rng = lo != null && hi != null && hi > lo ? { lo: Math.min(lo, price ?? lo) * 0.97, hi: Math.max(hi, price ?? hi) * 1.03 } : null;
  const at = (v: number) => `${((v - rng!.lo) / (rng!.hi - rng!.lo)) * 100}%`;
  return (
    <div className="space-y-2.5">
      <div>
        <div className="flex h-2.5 overflow-hidden rounded-full">
          <span style={{ width: `${(a.buy / t) * 100}%`, background: POS }} /><span style={{ width: `${(a.hold / t) * 100}%`, background: MUTED, opacity: 0.6 }} /><span style={{ width: `${(a.sell / t) * 100}%`, background: NEG }} />
        </div>
        <div className="mt-1 flex justify-between text-[11px]"><span style={{ color: POS }}>{a.buy} positive</span><span className="text-muted-foreground">{a.hold} neutral</span><span style={{ color: NEG }}>{a.sell} negative</span></div>
      </div>
      {rng && (
        <div>
          <div className="relative h-5">
            <span className="absolute top-2 h-1 rounded-full bg-muted" style={{ left: at(lo!), right: `calc(100% - ${at(hi!)})` }} />
            {med != null && <span className="absolute top-0.5 h-4 w-0.5 rounded bg-primary" style={{ left: at(med) }} title={`middle target ${med}`} />}
            {price != null && <span className="absolute top-0 h-5 w-0.5 bg-foreground" style={{ left: at(price) }} title={`price ${price}`} />}
          </div>
          <div className="flex justify-between font-mono text-[10.5px] text-muted-foreground"><span>low {lo}</span><span className="text-primary">target {med ?? "—"}</span><span>high {hi}</span></div>
        </div>
      )}
    </div>
  );
}
