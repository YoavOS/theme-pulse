import { useMemo, useState } from "react";
import { useSmartStock } from "@/components/stock/WhoIsBehind";
import { CHART } from "@/components/lens/QuarterlyChart";
import { buildTimeline, type EventKind } from "@/lib/stockTimeline";
import type { Bars, PastReport } from "@/lib/portfolio/engine";

/**
 * "Timeline": a year of the stock's story in one list — earnings, insiders, funds, analysts, company
 * announcements and short-interest swings — with how the stock has done since each one.
 * Uses what the panel already loaded (no extra requests).
 */
const KINDS: [EventKind, string][] = [["earnings", "Earnings"], ["insider", "Insiders"], ["funds", "Funds"], ["analyst", "Analysts"], ["filing", "Announcements"], ["shorts", "Short interest"]];
const DOT: Record<string, string> = { up: CHART.positive, down: CHART.negative, flat: "hsl(var(--muted-foreground))" };

export function StockTimeline({ symbol, reports, bars }: { symbol: string; reports: PastReport[]; bars: Bars | null }) {
  const s = useSmartStock(symbol);
  const [off, setOff] = useState<Set<EventKind>>(new Set());
  const [n, setN] = useState(12);
  const today = new Date().toISOString().slice(0, 10);
  const all = useMemo(() => buildTimeline(s.data, reports, bars, today), [s.data, reports, bars, today]);
  const ev = all.filter((e) => !off.has(e.kind));
  if (!all.length) return null;
  const counts = new Map<EventKind, number>(); for (const e of all) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">Timeline</h3>
        <span className="text-[11px] text-muted-foreground">the last 12 months, newest first — "since" is how the stock has done from that day to now</span>
      </div>
      <div className="mb-2 flex flex-wrap gap-1">
        {KINDS.filter(([k]) => counts.get(k)).map(([k, l]) => (
          <button key={k} onClick={() => setOff((o) => { const x = new Set(o); if (x.has(k)) x.delete(k); else x.add(k); return x; })} aria-pressed={!off.has(k)}
            className={`rounded-full border px-2 py-0.5 text-[11px] ${off.has(k) ? "border-border text-muted-foreground line-through opacity-60" : "border-primary/40 bg-primary/10 text-primary"}`}>{l} {counts.get(k)}</button>
        ))}
      </div>
      <ol className="relative ms-2 border-s border-border">
        {ev.slice(0, n).map((e, i) => (
          <li key={i} className="relative ps-4 pb-2.5">
            <span className="absolute -start-[5px] top-1.5 h-2.5 w-2.5 rounded-full" style={{ background: DOT[e.tone] }} />
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-mono text-[11px] text-muted-foreground">{e.date}</span>
              <span className="text-[12.5px]">{e.url ? <a href={e.url} target="_blank" rel="noreferrer" className="hover:text-primary hover:underline">{e.title}</a> : e.title}</span>
              {e.since != null && <span className="ms-auto font-mono text-[11px]" style={{ color: e.since >= 0 ? CHART.positive : CHART.negative }}>since {e.since >= 0 ? "+" : "−"}{Math.abs(e.since).toFixed(1)}%</span>}
            </div>
            {e.detail && <p className="text-[11.5px] text-muted-foreground">{e.detail}</p>}
          </li>
        ))}
      </ol>
      {ev.length > n && <button onClick={() => setN(n + 20)} className="text-[12px] text-muted-foreground hover:underline">Show more ({ev.length - n})</button>}
    </section>
  );
}
