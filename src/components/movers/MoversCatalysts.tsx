import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownUp, ChevronDown, ChevronLeft, ChevronRight, Loader2, MoreVertical, RefreshCw, SlidersHorizontal } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { EarningsCompanyLogo } from "@/components/earnings/EarningsCompanyLogo";
import { allSessions, catalystParts, moversGet, moversRefresh, type MoverRow, type MoverSession, type MoversReply } from "@/lib/moversCatalysts";

/**
 * Top Movers & Catalysts — the day's biggest moving stocks per session (pre-market, regular, after hours)
 * with the reason for each move. Opened from the Brief side panel; replaces the dashboard view.
 */
type Tab = "all" | MoverSession;
const TABS: [Tab, string][] = [["all", "All"], ["pre", "Pre"], ["regular", "Regular"], ["post", "Post"]];
const UP = "hsl(142 62% 55%)", DOWN = "hsl(0 78% 63%)";
const CAPS: [number, string][] = [[3e8, "$300M+"], [1e9, "$1B+"], [2e9, "$2B+"], [1e10, "$10B+"]];
const MOVES = [3, 5, 10];
const PREFS = "tp.movers.prefs";
type Prefs = { minCap: number; minMove: number; dir: "both" | "up" | "down"; withCatalyst: boolean };
const DEFAULTS: Prefs = { minCap: 1e9, minMove: 3, dir: "both", withCatalyst: false };
const readPrefs = (): Prefs => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS) ?? "{}") }; } catch { return DEFAULTS; } };
const dayLabel = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const etTime = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET";
const SESSION_TAG: Record<MoverSession, string> = { pre: "PRE", regular: "", post: "POST" };

export default function MoversCatalysts({ onBack }: { onBack?: () => void }) {
  const [tab, setTab] = useState<Tab>("all");
  const [res, setRes] = useState<MoversReply | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [sortDesc, setSortDesc] = useState(true);
  const [prefs, setPrefsState] = useState<Prefs>(readPrefs);
  const setPrefs = (p: Partial<Prefs>) => setPrefsState((x) => { const n = { ...x, ...p }; try { localStorage.setItem(PREFS, JSON.stringify(n)); } catch { /* private mode */ } return n; });

  const refresh = useCallback(async () => {
    setRefreshing(true); setErr(null);
    try { const r = await moversRefresh(prefs.minCap); if (r.error) throw new Error(r.error); setRes(r); setNote(r.note ?? null); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setRefreshing(false); }
  }, [prefs.minCap]);

  const open = useCallback(async (date?: string) => {
    setLoading(true); setErr(null); setNote(null);
    try {
      const r = await moversGet(date); if (r.error) throw new Error(r.error);
      setRes(r);
      // open on today: follow the live session; refresh when the saved list is older than 30 minutes
      if (!date) {
        if (r.live) setTab(r.live);
        const age = r.day.updatedAt ? Date.now() - Date.parse(r.day.updatedAt) : Infinity;
        if (r.live && r.day.date === r.today && age > 30 * 60_000) void refresh();
      }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { void open(); }, [open]);

  const day = res?.day;
  const rows = useMemo(() => {
    if (!day) return [];
    const base: (MoverRow & { session?: MoverSession })[] = tab === "all" ? allSessions(day) : (day.sessions[tab] ?? []);
    return base
      .filter((r) => Math.abs(r.chg) >= prefs.minMove)
      .filter((r) => r.marketCap == null || r.marketCap >= prefs.minCap)
      .filter((r) => prefs.dir === "both" || (prefs.dir === "up" ? r.chg > 0 : r.chg < 0))
      .filter((r) => !prefs.withCatalyst || !!r.catalyst)
      .sort((a, b) => (sortDesc ? b.chg - a.chg : a.chg - b.chg));
  }, [day, tab, prefs, sortDesc]);
  // company size is always on, so at least one filter
  const filters = 1 + (prefs.minMove !== DEFAULTS.minMove ? 1 : 0) + (prefs.dir !== "both" ? 1 : 0) + (prefs.withCatalyst ? 1 : 0);
  const days = res?.days ?? [];
  const idx = day ? days.indexOf(day.date) : -1;
  const prevDay = idx > 0 ? days[idx - 1] : idx === -1 && days.length ? days.at(-1) : undefined;
  const nextDay = idx >= 0 && idx < days.length - 1 ? days[idx + 1] : undefined;
  const isToday = !!day && day.date === res?.today;

  return (
    <section className="overflow-hidden rounded-2xl border border-white/[0.06] bg-[hsl(222_24%_8%)] shadow-[0_20px_60px_-20px_rgba(0,0,0,0.6)]" aria-label="Top movers and catalysts">
      {/* header */}
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 bg-[hsl(222_18%_17%)] px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <ArrowDownUp size={15} className="text-muted-foreground" aria-hidden="true" />
          <h2 className="text-[15.5px] font-medium tracking-tight text-foreground/90">Top Movers &amp; Catalysts</h2>
        </div>
        <nav className="flex items-center gap-1" role="tablist" aria-label="Session">
          {TABS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`border-b-2 px-2.5 pb-1 pt-1.5 text-[13px] font-semibold transition-colors ${tab === k ? "border-[hsl(222_82%_64%)] text-[hsl(222_82%_68%)]" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
              {label}
            </button>
          ))}
        </nav>
        <div className="ms-auto flex items-center gap-3 text-[13px]">
          <div className="flex items-center gap-1.5">
            <button aria-label="Previous day" disabled={!prevDay || loading} onClick={() => prevDay && open(prevDay)} className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground disabled:opacity-30"><ChevronLeft size={15} /></button>
            <span className="min-w-[92px] text-center font-semibold tabular-nums text-foreground/80">{day ? dayLabel(day.date) : "—"}</span>
            <button aria-label="Next day" disabled={!nextDay || loading} onClick={() => nextDay && open(nextDay)} className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground disabled:opacity-30"><ChevronRight size={15} /></button>
          </div>
          <Popover>
            <PopoverTrigger className="flex items-center gap-1.5 rounded px-1.5 py-1 font-semibold text-foreground/85 hover:bg-white/5">
              <SlidersHorizontal size={14} aria-hidden="true" /> Options <span className="text-[hsl(222_82%_68%)]">· {filters} filter{filters === 1 ? "" : "s"}</span> <ChevronDown size={14} className="text-muted-foreground" />
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-3 text-[12.5px]">
              <Opt label="Company size">{CAPS.map(([v, l]) => <Chip key={v} on={prefs.minCap === v} onClick={() => setPrefs({ minCap: v })}>{l}</Chip>)}</Opt>
              <Opt label="Smallest move">{MOVES.map((v) => <Chip key={v} on={prefs.minMove === v} onClick={() => setPrefs({ minMove: v })}>±{v}%</Chip>)}</Opt>
              <Opt label="Direction">{(["both", "up", "down"] as const).map((v) => <Chip key={v} on={prefs.dir === v} onClick={() => setPrefs({ dir: v })}>{v === "both" ? "Both" : v === "up" ? "Up" : "Down"}</Chip>)}</Opt>
              <label className="flex items-center gap-2"><input type="checkbox" checked={prefs.withCatalyst} onChange={(e) => setPrefs({ withCatalyst: e.target.checked })} /> Only stocks with a catalyst</label>
              <p className="text-[11px] leading-snug text-muted-foreground">Prices and news come from Tradytics (50 requests a day; one refresh uses 5), so the list refreshes when you open it and on demand, at most every 10 minutes. Company size applies to the next refresh too.</p>
            </PopoverContent>
          </Popover>
          <button onClick={refresh} disabled={refreshing || !isToday} title={isToday ? "Refresh now" : "Only today can be refreshed"} aria-label="Refresh"
            className="grid size-[22px] place-items-center rounded-[5px] bg-[hsl(222_82%_62%)] text-white hover:brightness-110 disabled:opacity-60">
            {refreshing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={11} />}
          </button>
          <Popover>
            <PopoverTrigger aria-label="More" className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground"><MoreVertical size={15} /></PopoverTrigger>
            <PopoverContent align="end" className="w-52 p-1 text-[12.5px]">
              <button className="w-full rounded px-2 py-1.5 text-start hover:bg-accent" onClick={() => { void navigator.clipboard?.writeText(rows.map((r) => r.symbol).join(",")); }}>Copy symbols</button>
              {onBack && <button className="w-full rounded px-2 py-1.5 text-start hover:bg-accent" onClick={onBack}>Back to the dashboard view</button>}
            </PopoverContent>
          </Popover>
        </div>
      </header>

      {/* column titles */}
      <div className="grid grid-cols-[minmax(150px,230px)_100px_120px_1fr] items-center gap-x-4 border-b border-white/[0.06] px-4 py-3 text-[13px] font-semibold text-muted-foreground">
        <span>Symbol</span>
        <button onClick={() => setSortDesc((d) => !d)} className="flex items-center justify-end gap-1.5 hover:text-foreground" aria-label={`Sort by % change, ${sortDesc ? "largest first" : "smallest first"}`}>
          % Chg <span className="flex flex-col text-[8px] leading-[8px]"><span className={!sortDesc ? "text-[hsl(222_82%_68%)]" : ""}>▲</span><span className={sortDesc ? "text-[hsl(222_82%_68%)]" : ""}>▼</span></span>
        </button>
        <span className="text-center">Sentiment</span>
        <span className="flex items-center justify-between gap-3"><span className="uppercase tracking-wide">Catalyst</span>
          <span className="truncate text-[12.5px] font-semibold">{day?.updatedAt ? `Last updated at ${etTime(day.updatedAt)}` : ""}</span></span>
      </div>

      {/* rows */}
      <div className="min-h-[420px]">
        {loading ? <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground"><Loader2 size={14} className="animate-spin" /> Loading…</p>
          : err ? <p className="px-4 py-6 text-sm text-destructive">{err}</p>
          : !rows.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{refreshing ? "Finding today's movers and writing their catalysts…"
              : day?.updatedAt ? "No stock matches the options for this session." : isToday ? "Nothing saved for today yet — press the blue refresh button (works 4:00 AM–8:00 PM ET on trading days)." : "Nothing was saved for this day."}</p>
          : rows.map((r) => <Row key={r.symbol + (r.session ?? "")} r={r} />)}
        {note && !loading && <p className="px-4 py-2 text-[11.5px] text-muted-foreground">{note}</p>}
      </div>
    </section>
  );
}

function Row({ r }: { r: MoverRow & { session?: MoverSession } }) {
  const up = r.chg >= 0;
  const tip = r.sources.length ? "Sources:\n" + r.sources.map((s) => `• ${s.title}${s.source ? ` (${s.source})` : ""}`).join("\n") : undefined;
  return (
    <div className="grid grid-cols-[minmax(150px,230px)_100px_120px_1fr] items-start gap-x-4 border-b border-white/[0.06] px-4 py-3.5">
      <div className="flex items-center gap-4 pt-0.5">
        <span className="[&>span]:size-8 [&>span]:rounded-lg [&>span]:border-white/10"><EarningsCompanyLogo symbol={r.symbol} /></span>
        <span className="text-[15px] font-semibold tracking-wide text-foreground">{r.symbol}</span>
        {r.session && SESSION_TAG[r.session] && <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{SESSION_TAG[r.session]}</span>}
      </div>
      <span className="pt-1 text-end text-[15px] font-semibold tabular-nums" style={{ color: up ? UP : DOWN }}>{up ? "+" : ""}{r.chg.toFixed(2)}%</span>
      <span className="flex justify-center pt-0.5">
        <span className="rounded-md px-3.5 py-1 text-[13px]" style={{ color: up ? UP : DOWN, background: `color-mix(in srgb, ${up ? UP : DOWN} 12%, transparent)` }}>{r.sentiment}</span>
      </span>
      <p className="text-[14.5px] leading-[1.6] text-foreground/90" title={tip}>
        {r.catalyst ? catalystParts(r.catalyst).map((p, i) => p.tone ? <span key={i} style={{ color: p.tone === "pos" ? UP : DOWN }}>{p.text}</span> : <span key={i}>{p.text}</span>)
          : <span className="text-muted-foreground">{r.sources[0]?.title ?? "No catalyst written yet."}</span>}
      </p>
    </div>
  );
}

function Opt({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p><div className="flex flex-wrap gap-1">{children}</div></div>;
}
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} aria-pressed={on} className={`rounded-md border px-2 py-0.5 ${on ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}>{children}</button>;
}
