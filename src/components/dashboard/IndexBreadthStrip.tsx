import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { moveBox } from "@/lib/moveTint";
import { openStockSheet } from "@/lib/chart";
import { EarningsCompanyLogo } from "@/components/earnings/EarningsCompanyLogo";

/**
 * Slim market-context strip for the bottom of the dashboard: how many S&P 500
 * and Nasdaq 100 members rose vs fell over the dashboard's selected timeframe.
 * Data comes from the `index-drivers` edge function (full constituent lists).
 */

export type Tf = "today" | "1w" | "1m" | "3m";
const TF_OF: Record<string, Tf> = { Today: "today", "1W": "1w", "1M": "1m", "3M": "3m" };
const TF_LONG: Record<Tf, string> = { today: "today", "1w": "over the last week", "1m": "over the last month", "3m": "over the last 3 months" };
const INDEXES = [
  { key: "SPY", label: "S&P 500" },
  { key: "QQQ", label: "Nasdaq 100" },
] as const;

export interface Member { symbol: string; name: string | null; pct: number | null }
export interface Breadth { indexPct: number | null; up: number; down: number; known: number; total?: number; session?: string; at: number; members?: Member[] }

const CACHE_KEY = "index_breadth_v3";
const ttlFor = (tf: Tf) => (tf === "today" ? 5 * 60_000 : 60 * 60_000);

function readCache(): Record<string, Breadth> {
  try { return JSON.parse(sessionStorage.getItem(CACHE_KEY) || "{}"); } catch { return {}; }
}
function writeCache(k: string, v: Breadth) {
  try { const all = readCache(); all[k] = v; sessionStorage.setItem(CACHE_KEY, JSON.stringify(all)); } catch { /* ignore */ }
}

// One request per index+timeframe at a time: the strip and the Brief panel both ask for
// "today" on load, and each request makes the backend check ~600 stocks.
const inflight = new Map<string, Promise<Breadth | null>>();
function load(index: string, tf: Tf): Promise<Breadth | null> {
  const k = `${index}:${tf}`;
  const running = inflight.get(k);
  if (running) return running;
  const p = loadOnce(index, tf).finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

async function loadOnce(index: string, tf: Tf): Promise<Breadth | null> {
  const base = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/index-drivers`;
  const res = await fetch(`${base}?index=${index}&timeframe=${tf}`, {
    headers: { Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY}` },
  });
  if (!res.ok) return null;
  const j = await res.json();
  const b = j?.breadth;
  if (!b) return null;
  return {
    indexPct: typeof j.indexPct === "number" ? j.indexPct : null,
    up: Number(b.advancers) || 0,
    down: Number(b.decliners) || 0,
    known: Number(b.known ?? (Number(b.advancers) || 0) + (Number(b.decliners) || 0)),
    total: typeof b.total === "number" ? b.total : undefined,
    session: typeof b.session === "string" ? b.session : undefined,
    members: Array.isArray(b.members) ? b.members.flatMap((m: unknown) => Array.isArray(m) && typeof m[0] === "string"
      ? [{ symbol: m[0], name: typeof m[1] === "string" ? m[1] : null, pct: typeof m[2] === "number" ? m[2] : null }] : []) : undefined,
    at: Date.now(),
  };
}

/** Shared loader (cached per index + timeframe) — also used by the dashboard Brief panel. */
export function useIndexBreadth(tf: Tf | undefined) {
  const [data, setData] = useState<Record<string, Breadth | null>>({});
  const [loading, setLoading] = useState(false);

  const run = useCallback(async (force: boolean) => {
    if (!tf) return;
    const cache = readCache();
    const fresh: Record<string, Breadth | null> = {};
    const todo: string[] = [];
    for (const { key } of INDEXES) {
      const c = cache[`${key}:${tf}`];
      if (!force && c && Date.now() - c.at < ttlFor(tf)) fresh[key] = c;
      else todo.push(key);
    }
    setData(fresh);
    if (!todo.length) return;
    setLoading(true);
    try {
      const got = await Promise.all(todo.map((k) => load(k, tf).catch(() => null)));
      setData((prev) => {
        const next = { ...prev };
        todo.forEach((k, i) => { next[k] = got[i]; if (got[i]) writeCache(`${k}:${tf}`, got[i]!); });
        return next;
      });
    } finally { setLoading(false); }
  }, [tf]);

  useEffect(() => { void run(false); }, [run]);
  return { spy: data.SPY, qqq: data.QQQ, data, loading, refresh: () => run(true) };
}

/** Is the US market closed right now (after 16:00 ET, before 09:30 ET, or a weekend)? */
function marketClosedNow(): boolean {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? "";
  const mins = Number(get("hour")) * 60 + Number(get("minute"));
  return get("weekday") === "Sat" || get("weekday") === "Sun" || mins >= 16 * 60 || mins < 9 * 60 + 30;
}
const timeOf = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export default function IndexBreadthStrip({ timeframe }: { timeframe: string }) {
  const tf = TF_OF[timeframe];
  const { data, loading, refresh } = useIndexBreadth(tf);
  // Clicking refresh after the close returns the same (final) numbers, so say when we last checked.
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const at = Math.max(checkedAt ?? 0, ...Object.values(data).map(b => b?.at ?? 0));
  // clicking "Gainers" or "Losers" opens the list of those members under the bars
  const [open, setOpen] = useState<{ key: string; side: "up" | "down" } | null>(null);
  const toggle = (key: string, side: "up" | "down") => setOpen(o => (o?.key === key && o.side === side ? null : { key, side }));

  if (!tf) return null;
  const session = data.SPY?.session ?? data.QQQ?.session;
  const closedNote = tf === "today" && marketClosedNow() && session ? "session " + session : null;

  return (
    <section className="mt-6 rounded-lg border border-border bg-card px-4 py-3" aria-label="Index breadth">
      <div className="mb-2.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className="font-display text-[13px] font-semibold tracking-tight">Index breadth</h2>
        <span className="text-[11px] text-muted-foreground">Members that rose vs fell {TF_LONG[tf]}</span>
        <span className="ml-auto text-[10.5px] text-muted-foreground">
          {loading ? "Updating…" : at > 0 ? `Updated ${timeOf(at)}${closedNote ? ` · ${closedNote}` : ""}` : ""}
        </span>
        <button
          onClick={() => { void refresh().then(() => setCheckedAt(Date.now())); }}
          disabled={loading}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
          title="Refresh"
          aria-label="Refresh index breadth"
        >
          {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
        </button>
      </div>
      <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2 [&>*]:min-w-0">
        {INDEXES.map(({ key, label }) => <IndexBar key={key} label={label} b={data[key]} loading={loading && data[key] === undefined}
          open={open?.key === key ? open.side : null} onOpen={side => toggle(key, side)} />)}
      </div>
      {open && data[open.key] && <MemberList label={INDEXES.find(i => i.key === open.key)!.label} side={open.side} b={data[open.key]!} tf={tf} onClose={() => setOpen(null)} />}
    </section>
  );
}

function IndexBar({ label, b, loading, open, onOpen }: { label: string; b: Breadth | null | undefined; loading: boolean; open: "up" | "down" | null; onOpen: (side: "up" | "down") => void }) {
  const total = b ? b.up + b.down : 0;
  const upShare = total ? b!.up / total : 0.5;
  const pct = b?.indexPct;
  return (
    <div className="rounded-lg border border-border/60 px-3 py-2" style={moveBox(pct, 2)}>
      <div className="mb-1 flex items-baseline gap-2 text-[12px]">
        <span className="font-semibold">{label}</span>
        {typeof pct === "number" && (
          <span className={`font-mono text-[11.5px] ${pct > 0 ? "text-gain-medium" : pct < 0 ? "text-loss-medium" : "text-muted-foreground"}`}>
            {pct > 0 ? "+" : ""}{pct.toFixed(2)}%
          </span>
        )}
        {b && b.total != null && b.known < b.total && <span className="ml-auto text-[11px] text-muted-foreground">{b.known}/{b.total} covered</span>}
        {b && total > 0 && <span className="text-[11px] text-muted-foreground">{Math.round(upShare * 100)}% rising</span>}
      </div>
      {b && total > 0 ? (
        <>
          <div className="flex justify-between font-mono text-[11.5px] tabular-nums">
            <button type="button" onClick={() => onOpen("up")} aria-expanded={open === "up"} title="Show the gainers"
              className={`rounded px-1 -mx-1 text-gain-medium hover:bg-gain-medium/10 ${open === "up" ? "bg-gain-medium/15 underline underline-offset-2" : ""}`}>Gainers {b.up} {open === "up" ? "▴" : "▾"}</button>
            <button type="button" onClick={() => onOpen("down")} aria-expanded={open === "down"} title="Show the losers"
              className={`rounded px-1 -mx-1 text-loss-medium hover:bg-loss-medium/10 ${open === "down" ? "bg-loss-medium/15 underline underline-offset-2" : ""}`}>{open === "down" ? "▴" : "▾"} Losers {b.down}</button>
          </div>
          <div className="mt-1 flex h-1.5 gap-1" role="img" aria-label={`${b.up} gainers, ${b.down} losers`}>
            <span className="rounded-full bg-gain-medium" style={{ width: `${upShare * 100}%` }} />
            <span className="flex-1 rounded-full bg-loss-medium" />
          </div>
        </>
      ) : (
        <div className="flex h-[26px] items-center text-[11px] text-muted-foreground">
          {loading || b === undefined ? "Loading…" : "Not available right now"}
        </div>
      )}
    </div>
  );
}

/** The members behind "Gainers N" / "Losers N": logo, ticker, name and move, biggest first. Click a row for the stock panel. */
function MemberList({ label, side, b, tf, onClose }: { label: string; side: "up" | "down"; b: Breadth; tf: Tf; onClose: () => void }) {
  const rows = (b.members ?? []).filter(m => m.pct != null && (side === "up" ? m.pct > 0 : m.pct < 0))
    .sort((x, y) => (side === "up" ? y.pct! - x.pct! : x.pct! - y.pct!));
  return (
    <div className="mt-3 rounded-lg border border-border/60 bg-background/30" aria-label={`${label} ${side === "up" ? "gainers" : "losers"}`}>
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-1.5 text-[12px]">
        <b>{label} · {side === "up" ? "gainers" : "losers"} {TF_LONG[tf]}</b>
        <span className="text-[11px] text-muted-foreground">{rows.length} stocks</span>
        <button type="button" onClick={onClose} className="ml-auto rounded px-1.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground">Close</button>
      </div>
      {!b.members ? <p className="px-3 py-2 text-[11.5px] text-muted-foreground">The list loads with the next refresh.</p>
        : <div className="grid max-h-[320px] grid-cols-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
          {rows.map(m => (
            <button key={m.symbol} type="button" onClick={() => openStockSheet({ symbol: m.symbol, source: `${label} ${side === "up" ? "gainers" : "losers"}` })}
              className="flex items-center gap-2 border-b border-border/40 px-3 py-1.5 text-start hover:bg-white/[0.03]">
              <EarningsCompanyLogo symbol={m.symbol} />
              <span className="w-14 shrink-0 font-mono text-[12px] font-semibold">{m.symbol}</span>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">{m.name ?? ""}</span>
              <span className={`shrink-0 font-mono text-[12px] tabular-nums ${m.pct! > 0 ? "text-gain-medium" : "text-loss-medium"}`}>{m.pct! > 0 ? "+" : ""}{m.pct!.toFixed(2)}%</span>
            </button>
          ))}
        </div>}
    </div>
  );
}
