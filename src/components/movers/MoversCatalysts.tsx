import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowDownUp, ChevronDown, ChevronLeft, ChevronRight, DollarSign, ExternalLink, Globe2, LayoutGrid, Loader2, Maximize2, Minimize2, MoreVertical, RefreshCw, SlidersHorizontal,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { EarningsCompanyLogo } from "@/components/earnings/EarningsCompanyLogo";
import { supabase } from "@/integrations/supabase/client";
import {
  allSessions, catalystParts, shownMove, type Shown, DEFAULT_PREFS, filterRows, movers, moversRipple, readPrefs, savePrefs, surprise, useMovers,
  type CatType, type Driver, type MoverRow, type MoverSession, type Prefs, type Ripple,
} from "@/lib/moversCatalysts";

/**
 * Top Movers & Catalysts. A compact list lives in the Brief side panel (MoversCompact); ⤢ opens the
 * full-screen workspace (MoversWorkspace): the movers table in the middle, the market-wide drivers above it,
 * and for the selected stock its Ripple (related stocks with evidence), News and Numbers on the right.
 */
type Tab = "all" | MoverSession;
type Row = MoverRow & { session?: MoverSession; shown?: Shown };
const TABS: [Tab, string][] = [["all", "All"], ["pre", "Pre"], ["regular", "Regular"], ["post", "Post"]];
const UP = "hsl(142 62% 55%)", DOWN = "hsl(0 78% 63%)", BLUE = "hsl(222 82% 68%)";
const TYPE_COLOR: Record<CatType, string> = {
  EARNINGS: "hsl(43 96% 56%)", GUIDANCE: "hsl(43 96% 56%)", ANALYST: "hsl(172 66% 60%)", DEAL: "hsl(270 90% 80%)", INDEX: "hsl(222 90% 76%)",
  FDA: "hsl(330 80% 72%)", OFFERING: "hsl(15 85% 65%)", PRODUCT: "hsl(190 80% 62%)", SECTOR: "hsl(270 60% 72%)", MACRO: "hsl(200 70% 66%)", "NO NEWS": "hsl(220 10% 62%)",
};
const CAPS: [number, string][] = [[3e8, "$300M+"], [1e9, "$1B+"], [2e9, "$2B+"], [1e10, "$10B+"]];
const SESSION_TAG: Record<MoverSession, string> = { pre: "PRE", regular: "", post: "POST" };
// compact: one line per stock (symbol · % · chart+volume · sentiment · catalyst); comfortable: the full rows
const groupOf = (r: MoverRow) => r.industry ?? r.sector ?? "Other";
type Sections = Prefs["sections"];
const TYPE_ORDER: CatType[] = ["EARNINGS", "GUIDANCE", "DEAL", "ANALYST", "INDEX", "FDA", "PRODUCT", "OFFERING", "SECTOR", "MACRO", "NO NEWS"];
/** Split the rows into sections (like the TradingView-style lists): by group, catalyst type, direction or session. */
function sectionize(rows: Row[], by: Sections, live: Tab): { key: string; label: string; rows: Row[] }[] {
  if (by === "none") return [{ key: "all", label: "", rows }];
  const keyOf = (r: Row) => by === "group" ? groupOf(r) : by === "type" ? (r.type ?? "WRITING…") : by === "direction" ? (r.chg >= 0 ? "Gainers" : "Losers") : (r.session ?? (live === "all" ? "regular" : live));
  const m = new Map<string, Row[]>();
  for (const r of rows) m.set(keyOf(r), [...(m.get(keyOf(r)) ?? []), r]);
  const order = (k: string) => by === "type" ? (TYPE_ORDER.indexOf(k as CatType) + 1 || 99) : by === "direction" ? (k === "Gainers" ? 0 : 1) : by === "session" ? ["pre", "regular", "post"].indexOf(k) : 0;
  const label = (k: string) => by === "session" ? ({ pre: "Pre-market", regular: "Regular session", post: "After hours" } as Record<string, string>)[k] ?? k : k;
  return [...m].map(([k, v]) => ({ key: k, label: label(k), rows: v }))
    .sort((a, b) => order(a.key) - order(b.key) || b.rows.length - a.rows.length || Math.abs(avgOf(b.rows)) - Math.abs(avgOf(a.rows)));
}
const avgOf = (rows: MoverRow[]) => rows.reduce((a, r) => a + r.chg, 0) / (rows.length || 1);
const GRID = { dense: "grid-cols-[minmax(96px,128px)_104px_92px_74px_1fr]", full: "grid-cols-[minmax(130px,170px)_118px_92px_1fr]" };
const dayLabel = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const etTime = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET";
const pct = (v: number | null | undefined, d = 2) => v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`;
const money = (v: number | null | undefined) => v == null ? "—" : Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${v.toFixed(2)}`;

function usePrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  const [p, setP] = useState<Prefs>(readPrefs);
  return [p, (x) => setP((o) => { const n = { ...o, ...x }; savePrefs(n); return n; })];
}
function useRows(tab: Tab, prefs: Prefs, sortDesc = true) {
  const { res, live } = useMovers();
  return useMemo(() => {
    const d = res?.day;
    if (!d) return [] as Row[];
    const today = d.date === res?.today;
    const base: Row[] = tab === "all" ? allSessions(d) : (d.sessions[tab] ?? []).map((r) => ({ ...r, session: tab }));
    // the move as it is now (live prices every few seconds), then the filters and the sort
    const withLive = base.map((r) => {
      const shown = shownMove(r, r.session ?? "regular", today ? live[r.symbol] : undefined);
      // RS is the 1–99 rating; lists saved before it was a rating show none until the next refresh
      return { ...r, chg: shown.chg, sentiment: shown.chg >= 0 ? "Bullish" as const : "Bearish" as const, shown, rs: r.rs != null && (r.rs < 1 || r.rs > 99) ? null : r.rs };
    });
    return filterRows(withLive, prefs).sort((a, b) => (sortDesc ? b.chg - a.chg : a.chg - b.chg));
  }, [res, live, tab, prefs, sortDesc]);
}
/** Small text over the move: "now · pre-market", "today", or "+35% in 2 days" when yesterday moved a lot too. */
function MoveLabel({ s, align = "end" }: { s?: Shown; align?: "end" | "start" }) {
  if (!s) return null;
  return (
    <div className={`flex items-center gap-1 whitespace-nowrap text-[9.5px] leading-none ${align === "end" ? "justify-end" : ""}`}>
      {s.live && <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-[hsl(142_62%_55%)] opacity-60" /><span className="relative inline-flex size-1.5 rounded-full bg-[hsl(142_62%_55%)]" /></span>}
      {s.multi ? <span className="font-semibold text-[hsl(43_96%_60%)]" title={`${s.label}; the two sessions together: ${s.multi}`}>{s.multi}</span> : <span className="text-muted-foreground">{s.label}</span>}
    </div>
  );
}

function TypeChip({ t }: { t?: CatType | null }) {
  if (!t) return null;
  const c = TYPE_COLOR[t];
  return <span className="me-1.5 inline-block rounded px-1.5 py-px align-[1px] text-[10px] font-bold tracking-wide" style={{ color: c, background: `color-mix(in srgb, ${c} 14%, transparent)` }}>{t}</span>;
}
function Catalyst({ r, clamp }: { r: MoverRow; clamp?: boolean }) {
  const { writing } = useMovers();
  return (
    <span className={clamp ? "line-clamp-2" : undefined}>
      <TypeChip t={r.type} />
      {r.catalyst ? catalystParts(r.catalyst).map((p, i) => p.tone ? <span key={i} style={{ color: p.tone === "pos" ? UP : DOWN }}>{p.text}</span> : <span key={i}>{p.text}</span>)
        : <span className="text-muted-foreground">{writing ? (r.search ? "Searching the web for the reason…" : "Writing the catalyst…") : r.sources[0]?.title ?? "No catalyst yet."}</span>}
    </span>
  );
}
function Spark({ v, up }: { v?: number[]; up: boolean }) {
  if (!v || v.length < 3) return null;
  const lo = Math.min(...v), hi = Math.max(...v), w = 62, h = 20;
  const pts = v.map((x, i) => `${(i / (v.length - 1)) * w},${h - 2 - ((x - lo) / (hi - lo || 1)) * (h - 4)}`).join(" ");
  return <svg width={w} height={h} aria-hidden="true" className="inline-block align-middle"><polyline points={pts} fill="none" stroke={up ? UP : DOWN} strokeWidth="1.6" /></svg>;
}

// ============================ compact (Brief side panel) ============================
export function MoversCompact({ onExpand }: { onExpand: () => void }) {
  useEffect(() => movers.ensure(), []);
  useEffect(() => movers.watch(), []);
  const st = useMovers();
  const [prefs] = usePrefs();
  const [tab, setTab] = useState<MoverSession>(() => st.res?.live ?? "pre");
  useEffect(() => { if (st.res?.live) setTab(st.res.live); }, [st.res?.live]);
  const rows = useRows(tab, prefs);
  const top = rows.length > 8 ? [...rows.slice(0, 5), ...rows.slice(-3)] : rows;
  const driver = st.res?.drivers?.items[0];
  return (
    <section className="space-y-1.5" aria-label="Top movers and catalysts">
      <div className="flex items-center gap-2">
        <ArrowDownUp size={13} className="text-muted-foreground" aria-hidden="true" />
        <h3 className="text-[13px] font-semibold">Top movers &amp; catalysts</h3>
        {st.res?.day.updatedAt && <span className="text-[10.5px] text-muted-foreground">{etTime(st.res.day.updatedAt).replace(/^[A-Za-z]+ \d+, /, "")}</span>}
        {(st.refreshing || st.writing) && <Loader2 size={12} className="animate-spin text-muted-foreground" />}
        <button onClick={onExpand} className="ms-auto inline-flex items-center gap-1 rounded-md bg-[hsl(222_82%_60%)] px-2 py-0.5 text-[11.5px] font-semibold text-white hover:brightness-110">
          <Maximize2 size={11} /> Expand
        </button>
      </div>
      {driver && <button onClick={onExpand} className="block w-full truncate rounded-md border border-border bg-background/40 px-2 py-1 text-start text-[11.5px]" title={driver.summary}>
        <span className="me-1 inline-block size-2 rounded-full align-middle" style={{ background: driver.tone === "positive" ? UP : driver.tone === "negative" ? DOWN : "hsl(43 96% 56%)" }} />
        <span className="text-muted-foreground">Market: </span>{driver.title}
      </button>}
      <div className="flex gap-1 text-[11px]">
        {(["pre", "regular", "post"] as MoverSession[]).map((s) => (
          <button key={s} onClick={() => setTab(s)} className={`border-b-2 px-1.5 pb-0.5 font-semibold ${tab === s ? "border-[hsl(222_82%_64%)] text-[hsl(222_82%_68%)]" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {s === "pre" ? "Pre" : s === "regular" ? "Regular" : "Post"} <span className="font-normal opacity-70">{st.res?.day.sessions[s]?.length || ""}</span>
          </button>
        ))}
      </div>
      {st.loading && !st.res ? <p className="text-[12px] text-muted-foreground">Loading…</p>
        : !top.length ? <p className="text-[12px] text-muted-foreground">{st.refreshing ? "Finding the movers…" : "No movers in this session yet."}</p>
        : <div className="divide-y divide-border">
          {top.map((r) => (
            <button key={r.symbol} onClick={onExpand} className="grid w-full grid-cols-[48px_64px_1fr] gap-1.5 py-1.5 text-start text-[12px] hover:bg-accent/40">
              <b className="truncate">{r.symbol}</b>
              <span><MoveLabel s={r.shown} align="start" /><b className="tabular-nums" style={{ color: r.chg >= 0 ? UP : DOWN }}>{pct(r.chg, 1)}</b></span>
              <span className="leading-snug text-foreground/90"><Catalyst r={r} clamp /></span>
            </button>
          ))}
        </div>}
      {rows.length > top.length && <p className="text-[10.5px] text-muted-foreground">{top.length} of {rows.length} · biggest gainers and losers · Expand for all</p>}
    </section>
  );
}

// ============================ full-screen workspace ============================
type Drawer = "market" | "groups" | "earnings" | "filters" | null;
type Pane = { kind: "stock"; symbol: string } | { kind: "driver"; i: number };

export default function MoversWorkspace({ onClose }: { onClose: () => void }) {
  useEffect(() => movers.ensure(), []);
  useEffect(() => movers.watch(), []);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const st = useMovers();
  const [prefs, setPrefs] = usePrefs();
  const [tab, setTab] = useState<Tab>(() => st.res?.live ?? "all");
  const [sortDesc, setSortDesc] = useState(true);
  const [drawer, setDrawer] = useState<Drawer>(null);
  const listed = useRows(tab, prefs, sortDesc);
  const [group, setGroup] = useState<string | null>(null);
  const rows = useMemo(() => group ? listed.filter((r) => groupOf(r) === group) : listed, [listed, group]);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  // the PRE / POST tag only helps when the list mixes sessions
  const mixedSessions = new Set(rows.map((r) => r.session ?? tab)).size > 1;
  const [pane, setPane] = useState<Pane | null>(null);
  const selected = pane?.kind === "stock" ? rows.find((r) => r.symbol === pane.symbol) ?? allSessionsRow(st.res?.day, pane.symbol) : null;
  useEffect(() => { if (!pane && rows[0]) setPane({ kind: "stock", symbol: rows[0].symbol }); }, [pane, rows]);

  const day = st.res?.day, days = st.res?.days ?? [];
  const idx = day ? days.indexOf(day.date) : -1;
  const prevDay = idx > 0 ? days[idx - 1] : idx === -1 && days.length ? days.at(-1) : undefined;
  const nextDay = idx >= 0 && idx < days.length - 1 ? days[idx + 1] : undefined;
  const isToday = !!day && day.date === st.res?.today;
  const filters = 1 + (prefs.minMove !== DEFAULT_PREFS.minMove ? 1 : 0) + (prefs.dir !== "both" ? 1 : 0) + (prefs.withCatalyst ? 1 : 0) + (prefs.myList ? 1 : 0);
  const drivers = st.res?.drivers?.items ?? [];

  return (
    <div className="fixed inset-0 z-50 flex gap-3 bg-background p-3 [background-image:radial-gradient(1100px_520px_at_8%_-8%,hsl(217_70%_30%/0.3),transparent_62%)]" role="dialog" aria-label="Top movers and catalysts">
      {/* rail */}
      <nav className="flex w-14 shrink-0 flex-col items-center gap-2 rounded-xl border border-border bg-card/70 py-3" aria-label="Panels">
        {([["market", Globe2, "Market drivers & futures"], ["groups", LayoutGrid, "Movers by group"], ["earnings", DollarSign, "Earnings gappers"], ["filters", SlidersHorizontal, "Filters"]] as const).map(([k, Icon, label]) => (
          <button key={k} onClick={() => setDrawer(drawer === k ? null : k)} title={label} aria-label={label} aria-pressed={drawer === k}
            className={`grid size-10 place-items-center rounded-lg ${drawer === k ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground"} ${k === "earnings" ? "text-[hsl(43_96%_56%)]" : ""}`}>
            <Icon size={18} />
          </button>
        ))}
        <button onClick={onClose} title="Back to the dashboard (Esc)" aria-label="Back to the dashboard" className="mt-auto grid size-10 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"><Minimize2 size={18} /></button>
      </nav>
      {drawer && <aside className="w-[290px] shrink-0 overflow-y-auto rounded-xl border border-border bg-card/70">
        {drawer === "market" && <MarketDrawer drivers={drivers} onPick={(i) => setPane({ kind: "driver", i })} />}
        {drawer === "groups" && <GroupsDrawer rows={listed} active={group} onPick={(g) => setGroup(group === g ? null : g)} />}
        {drawer === "earnings" && <EarningsDrawer rows={rows} onPick={(s) => setPane({ kind: "stock", symbol: s })} />}
        {drawer === "filters" && <div className="space-y-3 p-3 text-[12.5px]"><h3 className="font-semibold">Filters</h3><Options prefs={prefs} setPrefs={setPrefs} /></div>}
      </aside>}

      {/* middle: the table */}
      <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-[hsl(222_24%_8%)] shadow-[0_20px_60px_-20px_rgba(0,0,0,0.6)]">
        <header className="flex flex-wrap items-center gap-x-5 gap-y-2 bg-[hsl(222_18%_17%)] px-4 py-2.5">
          <div className="flex items-center gap-2.5"><ArrowDownUp size={15} className="text-muted-foreground" aria-hidden="true" /><h2 className="text-[15.5px] font-medium tracking-tight text-foreground/90">Top Movers &amp; Catalysts</h2></div>
          <nav className="flex items-center gap-1" role="tablist" aria-label="Session">
            {TABS.map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={`border-b-2 px-2.5 pb-1 pt-1.5 text-[13px] font-semibold transition-colors ${tab === k ? "border-[hsl(222_82%_64%)] text-[hsl(222_82%_68%)]" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{label}</button>
            ))}
          </nav>
          {group && <button onClick={() => setGroup(null)} className="flex max-w-[260px] items-center gap-1.5 rounded-md border border-[hsl(222_82%_64%)]/60 bg-[hsl(222_82%_64%)]/15 px-2 py-0.5 text-[12px] font-semibold text-[hsl(222_82%_75%)]" title="Show all groups">
            <span className="truncate">{group}</span> <span aria-hidden="true">✕</span></button>}
          <div className="ms-auto flex items-center gap-3 text-[13px]">
            <div className="flex items-center gap-1.5">
              <button aria-label="Previous day" disabled={!prevDay || st.loading} onClick={() => prevDay && movers.open(prevDay)} className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground disabled:opacity-30"><ChevronLeft size={15} /></button>
              <span className="min-w-[92px] text-center font-semibold tabular-nums text-foreground/80">{day ? dayLabel(day.date) : "—"}</span>
              <button aria-label="Next day" disabled={!nextDay || st.loading} onClick={() => nextDay && movers.open(nextDay)} className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground disabled:opacity-30"><ChevronRight size={15} /></button>
            </div>
            <label className="flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-foreground">Sections
              <select value={prefs.sections} onChange={(e) => setPrefs({ sections: e.target.value as Sections })} className="h-6 rounded border border-white/10 bg-background px-1 text-[11.5px] text-foreground">
                <option value="none">None</option><option value="group">Group</option><option value="type">Catalyst type</option><option value="direction">Gainers / losers</option><option value="session">Session</option>
              </select></label>
            <div className="flex overflow-hidden rounded-md border border-white/10 text-[11.5px] font-semibold" role="group" aria-label="Row size">
              {([[true, "Compact"], [false, "Full"]] as const).map(([v, l]) => <button key={l} onClick={() => setPrefs({ dense: v })} aria-pressed={prefs.dense === v}
                className={`px-2 py-0.5 ${prefs.dense === v ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{l}</button>)}
            </div>
            <Popover>
              <PopoverTrigger className="flex items-center gap-1.5 rounded px-1.5 py-1 font-semibold text-foreground/85 hover:bg-white/5">
                <SlidersHorizontal size={14} aria-hidden="true" /> Options <span style={{ color: BLUE }}>· {filters} filter{filters === 1 ? "" : "s"}</span> <ChevronDown size={14} className="text-muted-foreground" />
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 text-[12.5px]"><Options prefs={prefs} setPrefs={setPrefs} /></PopoverContent>
            </Popover>
            <button onClick={() => movers.refresh(prefs.minCap)} disabled={st.refreshing || !isToday} title={isToday ? "Refresh now" : "Only today can be refreshed"} aria-label="Refresh"
              className="grid size-[22px] place-items-center rounded-[5px] bg-[hsl(222_82%_62%)] text-white hover:brightness-110 disabled:opacity-60">
              {st.refreshing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={11} />}
            </button>
            <Popover>
              <PopoverTrigger aria-label="More" className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground"><MoreVertical size={15} /></PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-1 text-[12.5px]">
                <button className="w-full rounded px-2 py-1.5 text-start hover:bg-accent" onClick={() => void navigator.clipboard?.writeText(rows.map((r) => r.symbol).join(","))}>Copy symbols</button>
                <button className="w-full rounded px-2 py-1.5 text-start hover:bg-accent" onClick={() => movers.drivers()}>Refresh market drivers</button>
                <button className="w-full rounded px-2 py-1.5 text-start hover:bg-accent" onClick={onClose}>Back to the dashboard</button>
              </PopoverContent>
            </Popover>
          </div>
        </header>

        <DriversStrip drivers={drivers} loading={st.driversLoading} onPick={(i) => setPane({ kind: "driver", i })} />
        <SummaryStrip rows={rows} />

        <div className={`grid ${prefs.dense ? GRID.dense : GRID.full} items-center gap-x-3 border-b border-white/[0.06] px-4 py-2 text-[12.5px] font-semibold text-muted-foreground`}>
          <span>Symbol</span>
          <button onClick={() => setSortDesc((d) => !d)} className="flex items-center justify-end gap-1.5 hover:text-foreground" aria-label={`Sort by % change, ${sortDesc ? "largest first" : "smallest first"}`}>
            % Chg <span className="flex flex-col text-[8px] leading-[8px]"><span style={!sortDesc ? { color: BLUE } : undefined}>▲</span><span style={sortDesc ? { color: BLUE } : undefined}>▼</span></span>{prefs.dense ? "" : " · RVOL"}
          </button>
          {prefs.dense && <span className="text-end">10d · RVOL</span>}
          <span className="text-center">Sentiment</span>
          <span className="flex items-center justify-between gap-3"><span className="uppercase tracking-wide">Catalyst</span>
            <span className="truncate font-semibold">{st.writing ? "Writing catalysts… · " : ""}{isToday && st.liveAt ? <span title={`Moves refreshed every 5 seconds; last at ${new Date(st.liveAt).toLocaleTimeString()}`}><span className="text-[hsl(142_62%_55%)]">●</span> moves live · </span> : null}{day?.updatedAt ? `list updated ${etTime(day.updatedAt)}` : ""}</span></span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {st.loading && !st.res ? <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground"><Loader2 size={14} className="animate-spin" /> Loading…</p>
            : st.err ? <p className="px-4 py-6 text-sm text-destructive">{st.err}</p>
            : !rows.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{st.refreshing ? "Finding the movers, their earnings and news…" : day?.updatedAt ? "No stock matches the options for this session." : isToday ? "Nothing saved for today yet — press the blue refresh button (works 4:00 AM–8:00 PM ET on trading days)." : "Nothing was saved for this day."}</p>
            : <>
              {sectionize(prefs.dense && prefs.sections !== "type" ? rows.filter((r) => r.type !== "NO NEWS") : rows, prefs.sections, tab).map((sec) => (
                <div key={sec.key}>
                  {sec.label && <button onClick={() => setClosed((c) => { const n = new Set(c); n.has(sec.key) ? n.delete(sec.key) : n.add(sec.key); return n; })} aria-expanded={!closed.has(sec.key)}
                    className="sticky top-0 z-[1] flex w-full items-center gap-2 border-b border-white/[0.06] bg-[hsl(222_22%_11%)]/95 px-4 py-1.5 text-start text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground backdrop-blur hover:text-foreground">
                    <ChevronDown size={12} className={closed.has(sec.key) ? "-rotate-90" : ""} />
                    {prefs.sections === "type" ? <TypeChip t={sec.key as CatType} /> : <span className="truncate">{sec.label}</span>}
                    <span className="font-normal normal-case tracking-normal">{sec.rows.length}</span>
                    <span className="ms-auto font-semibold normal-case tracking-normal tabular-nums" style={{ color: avgOf(sec.rows) >= 0 ? UP : DOWN }}>avg {pct(avgOf(sec.rows), 1)}</span>
                  </button>}
                  {!closed.has(sec.key) && sec.rows.map((r) => (mixedSessions || prefs.sections === "session" ? r : { ...r, session: undefined })).map((r) => <TableRow key={r.symbol + (r.session ?? "")} r={prefs.sections === "session" ? { ...r, session: undefined } : r} dense={prefs.dense} sel={pane?.kind === "stock" && pane.symbol === r.symbol} onPick={() => setPane({ kind: "stock", symbol: r.symbol })} />)}
                </div>
              ))}
              {prefs.dense && prefs.sections !== "type" && <NoNewsRow rows={rows.filter((r) => r.type === "NO NEWS")} sel={pane?.kind === "stock" ? pane.symbol : null} onPick={(s) => setPane({ kind: "stock", symbol: s })} />}
            </>}
          {st.note && <p className="px-4 py-2 text-[11.5px] text-muted-foreground">{st.note}</p>}
        </div>
      </section>

      {/* right pane */}
      <aside className="flex w-[460px] shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card/70">
        {pane?.kind === "driver" && drivers[pane.i] ? <DriverPane d={drivers[pane.i]} rows={allRows(st.res?.day)} onPick={(s) => setPane({ kind: "stock", symbol: s })} />
          : selected ? <StockPane r={selected} drivers={drivers} />
          : <p className="p-4 text-sm text-muted-foreground">Pick a row to see its ripple, news and numbers.</p>}
      </aside>
    </div>
  );
}
const allRows = (d?: { sessions: Record<MoverSession, MoverRow[]> } | null) => d ? allSessions(d as never) : [];
const allSessionsRow = (d: Parameters<typeof allRows>[0], s: string) => allRows(d).find((r) => r.symbol === s) ?? null;

function TableRow({ r, sel, dense, onPick }: { r: Row; sel: boolean; dense: boolean; onPick: () => void }) {
  const up = r.chg >= 0;
  const selCls = sel ? "bg-[linear-gradient(90deg,hsl(222_82%_64%/0.16),hsl(222_82%_64%/0.03))] shadow-[inset_3px_0_0_hsl(222_82%_64%)]" : "hover:bg-white/[0.025]";
  const pick = { role: "button", tabIndex: 0, onClick: onPick, onKeyDown: (e: React.KeyboardEvent) => (e.key === "Enter" || e.key === " ") && onPick(), "aria-pressed": sel } as const;
  if (dense) {
    // one line; the selected row opens to its full text (the right pane has everything else)
    const tip = [r.catalyst?.replace(/\{[+-]([^{}]*)\}/g, "$1"), [r.industry, r.rs != null ? `RS ${Math.round(r.rs)}` : null, r.stage ? `Stage ${r.stage}` : null, r.inRs ? "in your RS list" : null].filter(Boolean).join(" · ")].filter(Boolean).join("\n");
    return (
      <div {...pick} title={sel ? undefined : tip} className={`grid cursor-pointer ${GRID.dense} items-center gap-x-3 border-b border-white/[0.05] px-4 py-[7px] ${selCls}`}>
        <div className="flex min-w-0 items-center gap-2">
          <span className="[&>span]:size-6 [&>span]:rounded-md [&>span]:border-white/10 [&>span]:text-[8px]"><EarningsCompanyLogo symbol={r.symbol} /></span>
          <span className="truncate text-[13.5px] font-semibold">{r.symbol}</span>
          {r.session && SESSION_TAG[r.session] && <span className="rounded bg-white/5 px-1 text-[9px] font-semibold text-muted-foreground">{SESSION_TAG[r.session]}</span>}
          {r.inRs && <span className="size-1.5 shrink-0 rounded-full bg-[hsl(222_82%_64%)]" title="In your RS list" />}
        </div>
        <span className="text-end"><MoveLabel s={r.shown} /><span className="text-[13.5px] font-semibold tabular-nums" style={{ color: up ? UP : DOWN }}>{pct(r.chg)}</span></span>
        <span className="flex items-center justify-end gap-1.5"><Spark v={r.spark} up={up} />{r.rvol != null && r.rvol >= 0.1 && <span className="w-7 text-end text-[10.5px] text-muted-foreground" title="Volume vs. its 20-day average">{r.rvol.toFixed(1)}x</span>}</span>
        <span className="flex justify-center"><span className="rounded px-2 py-px text-[11.5px]" style={{ color: up ? UP : DOWN, background: `color-mix(in srgb, ${up ? UP : DOWN} 12%, transparent)` }}>{r.sentiment}</span></span>
        <div className={`min-w-0 text-[13px] leading-[1.45] text-foreground/90 ${sel ? "" : "truncate"}`}><Catalyst r={r} /></div>
      </div>
    );
  }
  return (
    <div {...pick}
      className={`grid cursor-pointer ${GRID.full} items-start gap-x-4 border-b border-white/[0.06] px-4 py-3 ${selCls}`}>
      <div className="min-w-0 pt-0.5">
        <div className="flex items-center gap-3">
          <span className="[&>span]:size-8 [&>span]:rounded-lg [&>span]:border-white/10"><EarningsCompanyLogo symbol={r.symbol} /></span>
          <span className="text-[15px] font-semibold tracking-wide">{r.symbol}</span>
          {r.session && SESSION_TAG[r.session] && <span className="rounded bg-white/5 px-1.5 py-0.5 text-[9.5px] font-semibold text-muted-foreground">{SESSION_TAG[r.session]}</span>}
        </div>
        {(r.rs != null || r.stage != null) && <div className="ms-11 mt-1 text-[10.5px] text-muted-foreground">{r.rs != null ? `RS ${Math.round(r.rs)}` : ""}{r.rs != null && r.stage != null ? " · " : ""}{r.stage ? `Stage ${r.stage}` : ""}</div>}
      </div>
      <div className="text-end">
        <MoveLabel s={r.shown} /><div className="text-[15px] font-semibold tabular-nums" style={{ color: up ? UP : DOWN }}>{pct(r.chg)}</div>
        <div className="mt-0.5 flex items-center justify-end gap-1.5"><Spark v={r.spark} up={up} />{r.rvol != null && r.rvol >= 0.1 && <span className="text-[11px] text-muted-foreground" title="Volume vs. its 20-day average">{r.rvol.toFixed(1)}x</span>}</div>
      </div>
      <span className="flex justify-center pt-0.5"><span className="rounded-md px-3 py-1 text-[12.5px]" style={{ color: up ? UP : DOWN, background: `color-mix(in srgb, ${up ? UP : DOWN} 12%, transparent)` }}>{r.sentiment}</span></span>
      <div className="text-[14px] leading-[1.55] text-foreground/90">
        <Catalyst r={r} />
        <div className="mt-1 text-[11.5px] text-muted-foreground">{[r.industry, r.inRs ? "in your RS list ✓" : null].filter(Boolean).join(" · ")}{r.type && r.type !== "NO NEWS" || r.earnings ? <span style={sel ? { color: BLUE, fontWeight: 600 } : undefined}> · Ripple ›</span> : null}</div>
      </div>
    </div>
  );
}

/** Movers without a company-specific reason, folded into one line of chips (open to list them). */
function NoNewsRow({ rows, sel, onPick }: { rows: Row[]; sel: string | null; onPick: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <div className="border-b border-white/[0.05] px-4 py-2">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 text-start text-[12px] text-muted-foreground hover:text-foreground" aria-expanded={open}>
        <ChevronDown size={13} className={open ? "" : "-rotate-90"} /><TypeChip t="NO NEWS" />
        <span>{rows.length} moved without a company-specific catalyst</span>
      </button>
      <div className="mt-1.5 flex flex-wrap gap-1.5 ps-5">
        {rows.map((r) => (
          <button key={r.symbol} onClick={() => onPick(r.symbol)} className={`rounded-md border px-2 py-0.5 text-[12px] ${sel === r.symbol ? "border-[hsl(222_82%_64%)]" : "border-white/10 hover:border-white/25"}`} title={r.catalyst ?? undefined}>
            <b>{r.symbol}</b> <b className="tabular-nums" style={{ color: r.chg >= 0 ? UP : DOWN }}>{pct(r.chg, 1)}</b>
          </button>
        ))}
      </div>
      {open && <p className="mt-1.5 ps-5 text-[11.5px] leading-snug text-muted-foreground">Their news and a web search found no company-specific reason; many moved with their group or the market drivers above. Click one for its ripple and headlines.</p>}
    </div>
  );
}

function DriversStrip({ drivers, loading, onPick }: { drivers: Driver[]; loading: boolean; onPick: (i: number) => void }) {
  const [fut, setFut] = useState<{ ES: number | null; NQ: number | null; vix: number | null } | null>(null);
  useEffect(() => { void supabase.functions.invoke("market-pulse", { body: {} }).then(({ data }) => data?.ok && setFut({ ES: data.futures?.ES ?? null, NQ: data.futures?.NQ ?? null, vix: data.vix?.level ?? null })).catch(() => {}); }, []);
  return (
    <div className="flex items-stretch gap-2 overflow-x-auto border-b border-white/[0.06] px-4 py-2.5" aria-label="Market drivers">
      <div className="flex shrink-0 flex-col justify-center gap-0.5 pe-2 text-[11.5px]">
        <span className="font-semibold text-muted-foreground">Market</span>
        {fut && <span className="whitespace-nowrap tabular-nums">S&amp;P fut <b style={{ color: (fut.ES ?? 0) >= 0 ? UP : DOWN }}>{pct(fut.ES)}</b> · NQ <b style={{ color: (fut.NQ ?? 0) >= 0 ? UP : DOWN }}>{pct(fut.NQ)}</b>{fut.vix != null ? ` · VIX ${fut.vix}` : ""}</span>}
      </div>
      {!drivers.length && <span className="self-center text-[12px] text-muted-foreground">{loading ? "Reading today's market-wide news…" : "No market-wide drivers saved yet."}</span>}
      {drivers.map((d, i) => (
        <button key={i} onClick={() => onPick(i)} title={d.summary}
          className="w-[280px] shrink-0 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1.5 text-start hover:border-primary/50">
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold"><span className="size-2 shrink-0 rounded-full" style={{ background: d.tone === "positive" ? UP : d.tone === "negative" ? DOWN : "hsl(43 96% 56%)" }} /><span className="truncate">{d.title}</span></div>
          <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{[...d.affects, ...d.tickers].slice(0, 5).join(" · ")}</div>
        </button>
      ))}
    </div>
  );
}

function SummaryStrip({ rows }: { rows: Row[] }) {
  if (!rows.length) return null;
  const up = rows.filter((r) => r.chg > 0).length, down = rows.length - up;
  const counts = new Map<CatType, number>();
  for (const r of rows) if (r.type) counts.set(r.type, (counts.get(r.type) ?? 0) + 1);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return (
    <div className="flex items-center gap-4 border-b border-white/[0.06] px-4 py-2 text-[12px]">
      <span className="shrink-0"><b style={{ color: UP }}>{up}</b> <span className="text-muted-foreground">up</span> · <b style={{ color: DOWN }}>{down}</b> <span className="text-muted-foreground">down</span></span>
      {total > 0 && <>
        <span className="flex h-2 min-w-[80px] flex-1 overflow-hidden rounded">{[...counts].map(([t, n]) => <i key={t} style={{ width: `${(n / total) * 100}%`, background: TYPE_COLOR[t] }} />)}</span>
        <span className="shrink-0 truncate text-muted-foreground">{[...counts].sort((a, b) => b[1] - a[1]).map(([t, n]) => <span key={t} className="me-2"><span style={{ color: TYPE_COLOR[t] }}>■</span> {t.toLowerCase()} {n}</span>)}</span>
      </>}
    </div>
  );
}

function Options({ prefs, setPrefs }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void }) {
  return (
    <div className="space-y-3">
      <Opt label="Company size">{CAPS.map(([v, l]) => <Chip key={v} on={prefs.minCap === v} onClick={() => setPrefs({ minCap: v })}>{l}</Chip>)}</Opt>
      <Opt label="Smallest move">{[3, 5, 10].map((v) => <Chip key={v} on={prefs.minMove === v} onClick={() => setPrefs({ minMove: v })}>±{v}%</Chip>)}</Opt>
      <Opt label="Direction">{(["both", "up", "down"] as const).map((v) => <Chip key={v} on={prefs.dir === v} onClick={() => setPrefs({ dir: v })}>{v === "both" ? "Both" : v === "up" ? "Up" : "Down"}</Chip>)}</Opt>
      <label className="flex items-center gap-2"><input type="checkbox" checked={prefs.withCatalyst} onChange={(e) => setPrefs({ withCatalyst: e.target.checked })} /> Only stocks with a real catalyst</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={prefs.myList} onChange={(e) => setPrefs({ myList: e.target.checked })} /> Only stocks in my RS list</label>
      <p className="text-[11px] leading-snug text-muted-foreground">Movers and their moves: live Yahoo quotes for your RS universe (plus Tradytics' biggest movers); the moves update every 5 seconds while the list is open. News: Finnhub. Reasons: free AI from that news; stocks it can't explain are searched on the web. The list refreshes when you open it if it's over 30 minutes old, or with the blue button (at most every 10 minutes). Company size also applies to the next refresh.</p>
    </div>
  );
}
function Opt({ label, children }: { label: string; children: ReactNode }) {
  return <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p><div className="flex flex-wrap gap-1">{children}</div></div>;
}
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button onClick={onClick} aria-pressed={on} className={`rounded-md border px-2 py-0.5 ${on ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}>{children}</button>;
}

// ---------------- drawers ----------------
function MarketDrawer({ drivers, onPick }: { drivers: Driver[]; onPick: (i: number) => void }) {
  const { driversLoading } = useMovers();
  return (
    <div className="p-3">
      <div className="mb-2 flex items-center gap-2"><h3 className="text-[13px] font-semibold">What's driving the market</h3>{driversLoading && <Loader2 size={12} className="animate-spin" />}
        <button onClick={() => movers.drivers()} className="ms-auto text-muted-foreground hover:text-foreground" aria-label="Refresh market drivers"><RefreshCw size={12} /></button></div>
      <p className="mb-2 text-[11px] leading-snug text-muted-foreground">News that moves the whole market or a big part of it — including private companies like OpenAI, rates, policy and economic data. From today's headlines and a web search.</p>
      {drivers.map((d, i) => (
        <button key={i} onClick={() => onPick(i)} className="mb-2 block w-full rounded-lg border border-border bg-background/40 p-2.5 text-start hover:border-primary/50">
          <div className="flex items-center gap-1.5 text-[12.5px] font-semibold"><span className="size-2 shrink-0 rounded-full" style={{ background: d.tone === "positive" ? UP : d.tone === "negative" ? DOWN : "hsl(43 96% 56%)" }} />{d.title}</div>
          <p className="mt-1 text-[11.5px] leading-snug text-foreground/80">{d.summary}</p>
          {(d.affects.length > 0 || d.tickers.length > 0) && <p className="mt-1 text-[10.5px] text-muted-foreground">{[...d.affects, ...d.tickers].join(" · ")}</p>}
        </button>
      ))}
    </div>
  );
}
function GroupsDrawer({ rows, active, onPick }: { rows: Row[]; active: string | null; onPick: (g: string) => void }) {
  const g = new Map<string, number[]>();
  for (const r of rows) { const k = groupOf(r); g.set(k, [...(g.get(k) ?? []), r.chg]); }
  const list = [...g].map(([k, v]) => ({ k, n: v.length, avg: v.reduce((a, b) => a + b, 0) / v.length })).sort((a, b) => b.n - a.n || Math.abs(b.avg) - Math.abs(a.avg));
  const mx = Math.max(1, ...list.map((x) => Math.abs(x.avg)));
  return (
    <div className="p-3">
      <h3 className="text-[13px] font-semibold">Movers by group</h3>
      <p className="mb-2 text-[11px] text-muted-foreground">Click a group to show only its stocks; click again for all.</p>
      {list.map((x) => (
        <button key={x.k} onClick={() => onPick(x.k)} aria-pressed={active === x.k}
          className={`grid w-full grid-cols-[1fr_70px_48px] items-center gap-2 rounded px-1.5 py-1 text-start text-[12px] ${active === x.k ? "bg-[hsl(222_82%_64%)]/15 ring-1 ring-[hsl(222_82%_64%)]/60" : "hover:bg-white/5"}`}>
          <span className="truncate" title={x.k}>{x.k} <span className="text-muted-foreground">{x.n}</span></span>
          <span className="h-1.5 overflow-hidden rounded bg-muted"><i className="block h-full" style={{ width: `${(Math.abs(x.avg) / mx) * 100}%`, background: x.avg >= 0 ? UP : DOWN }} /></span>
          <b className="text-end tabular-nums" style={{ color: x.avg >= 0 ? UP : DOWN }}>{pct(x.avg, 1)}</b>
        </button>
      ))}
    </div>
  );
}
function EarningsDrawer({ rows, onPick }: { rows: Row[]; onPick: (s: string) => void }) {
  const list = rows.filter((r) => r.earnings);
  return (
    <div className="p-3">
      <h3 className="mb-2 text-[13px] font-semibold">Earnings gappers</h3>
      {!list.length && <p className="text-[12px] text-muted-foreground">No mover reported earnings since yesterday's close.</p>}
      {list.map((r) => {
        const e = r.earnings!, eps = surprise(e.epsA, e.epsE), rev = surprise(e.revA, e.revE);
        return (
          <button key={r.symbol} onClick={() => onPick(r.symbol)} className="block w-full border-b border-border py-1.5 text-start text-[12px] hover:bg-accent/40">
            <b>{r.symbol}</b> <b style={{ color: r.chg >= 0 ? UP : DOWN }}>{pct(r.chg, 1)}</b>
            <span className="block text-muted-foreground">EPS {eps == null ? "—" : `${eps >= 0 ? "beat" : "miss"} ${Math.abs(eps).toFixed(0)}%`} · revenue {rev == null ? "—" : `${rev >= 0 ? "beat" : "miss"} ${Math.abs(rev).toFixed(1)}%`}</span>
          </button>
        );
      })}
    </div>
  );
}

// ---------------- right pane ----------------
function PaneTabs<T extends string>({ tabs, on, set }: { tabs: [T, string][]; on: T; set: (t: T) => void }) {
  return <div className="flex gap-1">{tabs.map(([k, l]) => <button key={k} onClick={() => set(k)} className={`border-b-2 px-2 pb-1 text-[12.5px] font-semibold ${on === k ? "border-[hsl(222_82%_64%)] text-[hsl(222_82%_68%)]" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{l}</button>)}</div>;
}
const rippleCache = new Map<string, Ripple>();

function StockPane({ r, drivers }: { r: MoverRow; drivers: Driver[] }) {
  const [tab, setTab] = useState<"ripple" | "news" | "numbers">("ripple");
  const up = r.chg >= 0;
  const related = drivers.filter((d) => d.tickers.includes(r.symbol));
  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-3">
        <span className="[&>span]:size-9 [&>span]:rounded-lg"><EarningsCompanyLogo symbol={r.symbol} /></span>
        <div className="min-w-0"><div className="flex items-center gap-2 text-[15px] font-semibold">{r.symbol} <span style={{ color: up ? UP : DOWN }}>{pct(r.chg)}</span> <TypeChip t={r.type} /></div>
          <div className="truncate text-[11.5px] text-muted-foreground">{[r.name, r.industry, r.earnings ? `reported ${r.earnings.date}${r.earnings.time ? ` ${r.earnings.time}` : ""}` : null].filter(Boolean).join(" · ")}</div></div>
      </div>
      <div className="border-b border-border px-3.5 pt-2"><PaneTabs<"ripple" | "news" | "numbers"> tabs={[["ripple", "Ripple"], ["news", `News ${r.sources.length || ""}`], ["numbers", "Numbers"]]} on={tab} set={setTab} /></div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "ripple" && <RippleView r={r} />}
        {tab === "news" && <div>
          {related.map((d, i) => <div key={i} className="border-b border-border px-3.5 py-2.5 text-[12.5px]"><span className="text-[10.5px] font-semibold uppercase text-muted-foreground">Market driver</span><div className="font-semibold">{d.title}</div><div className="text-foreground/80">{d.summary}</div></div>)}
          {!r.sources.length && !related.length && <p className="p-3.5 text-[12.5px] text-muted-foreground">No headlines saved for this stock.</p>}
          {r.sources.map((s, i) => (
            <a key={i} href={s.url ?? undefined} target="_blank" rel="noopener noreferrer" className="block border-b border-border px-3.5 py-2.5 hover:bg-accent/40">
              <div className="text-[12.5px] leading-snug">{s.title} {s.url && <ExternalLink size={10} className="inline opacity-60" />}</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">{[s.time ? etTime(s.time) : null, s.source].filter(Boolean).join(" · ")}</div>
            </a>
          ))}
        </div>}
        {tab === "numbers" && <NumbersView r={r} />}
      </div>
    </>
  );
}

function Kpis({ r }: { r: MoverRow }) {
  const e = r.earnings;
  if (!e) return null;
  const eps = surprise(e.epsA, e.epsE), rev = surprise(e.revA, e.revE);
  const Box = ({ l, v }: { l: string; v: number | null }) => <div className="rounded-lg border border-border bg-background/40 px-2.5 py-2"><div className="text-[11px] text-muted-foreground">{l}</div><div className="text-[19px] font-bold tabular-nums" style={{ color: v == null ? undefined : v >= 0 ? UP : DOWN }}>{v == null ? "—" : pct(v, 1)}</div></div>;
  return <div className="grid grid-cols-2 gap-2 border-b border-border p-3.5"><Box l="EPS vs estimate" v={eps} /><Box l="Revenue vs estimate" v={rev} /></div>;
}

function RippleView({ r }: { r: MoverRow }) {
  const [rip, setRip] = useState<Ripple | null>(rippleCache.get(r.symbol) ?? null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const c = rippleCache.get(r.symbol);
    setRip(c ?? null); setErr(null);
    if (c) return;
    setLoading(true);
    moversRipple(r.symbol).then((x) => { rippleCache.set(r.symbol, x.ripple); if (alive) setRip(x.ripple); })
      .catch((e) => alive && setErr(e instanceof Error ? e.message : String(e))).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [r.symbol]);
  const linked = rip?.peers.filter((p) => p.reports > 0) ?? [];
  const sameWay = linked.length ? linked.reduce((a, p) => a + p.sameWay / p.reports, 0) / linked.length : null;
  const peerAvg = linked.filter((p) => p.avgSameWay != null).map((p) => p.avgSameWay!) ;
  const mainDay = rip?.path.main[0] ?? null, peerDay = peerAvg.length ? peerAvg.reduce((a, b) => a + b, 0) / peerAvg.length : null;
  return (
    <div>
      <Kpis r={r} />
      <div className="px-3.5 pt-3"><h4 className="text-[13px] font-semibold">Who else may be affected</h4>
        <p className="text-[11px] text-muted-foreground">why linked · moving now · how they moved on {r.symbol}'s past {rip?.reports || 8} reports</p></div>
      {loading && <p className="flex items-center gap-2 px-3.5 py-3 text-[12px] text-muted-foreground"><Loader2 size={12} className="animate-spin" /> Finding related stocks and their history…</p>}
      {err && <p className="px-3.5 py-3 text-[12px] text-destructive">{err}</p>}
      {rip && !rip.peers.length && <p className="px-3.5 py-3 text-[12px] text-muted-foreground">No related stocks found in your groups, its industry or its peer list.</p>}
      <div className="px-3.5">
        {rip?.peers.map((p) => (
          <div key={p.symbol} className="grid grid-cols-[54px_1fr_56px] items-center gap-2 border-t border-border py-2">
            <b className="text-[13px]" title={p.name ?? undefined}>{p.symbol}</b>
            <div className="min-w-0">
              <div className="flex flex-wrap gap-1">{p.links.map((l) => <span key={l} className="rounded-full border border-[hsl(220_20%_30%)] px-1.5 text-[10px] text-[hsl(220_20%_75%)]">{l}</span>)}</div>
              <div className="mt-1 flex items-center gap-1.5">
                <span className="flex gap-0.5">{p.dots.map((d, i) => <i key={i} className="size-[7px] rounded-full" style={{ background: d === "+" ? UP : DOWN }} />)}</span>
                <span className="text-[10.5px] text-muted-foreground">{p.reports ? `${p.sameWay}/${p.reports} same way · avg ${pct(p.avgSameWay, 1)}` : "no shared price history"}</span>
              </div>
            </div>
            <b className="text-end text-[13px] tabular-nums" style={{ color: p.now == null ? undefined : p.now >= 0 ? UP : DOWN }} title="Move now">{pct(p.now, 1)}</b>
          </div>
        ))}
      </div>
      {rip && rip.path.n > 0 && <div className="border-t border-border px-3.5 py-3">
        <h4 className="text-[13px] font-semibold">What happened next <span className="font-normal text-muted-foreground">(past {rip.path.n} reports, in {r.symbol}'s direction)</span></h4>
        <PathChart main={rip.path.main} peers={rip.path.peers} symbol={r.symbol} />
        {sameWay != null && <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">
          Related stocks moved the same way about {Math.round(sameWay * 100)}% of the time{mainDay != null && peerDay != null ? `, about ${pct(peerDay, 1)} on the day vs ${pct(mainDay, 1)} for ${r.symbol}` : ""}.{rip.path.peers.length > 5 && rip.path.peers[0] != null ? (rip.path.peers[10] ?? rip.path.peers.at(-1)!) < rip.path.peers[0] ? " Their move tended to fade over the next two weeks." : " Their move tended to hold or grow over the next two weeks." : ""} Evidence from past reports, not a prediction.</p>}
      </div>}
    </div>
  );
}
function PathChart({ main, peers, symbol }: { main: number[]; peers: number[]; symbol: string }) {
  // the related stocks' average path (the reporting stock usually moves far more, so it's given as a number)
  const v = peers.length > 1 ? peers : main, all = [...v, 0], lo = Math.min(...all), hi = Math.max(...all);
  const W = 420, H = 112, x = (i: number) => 30 + (i / 10) * (W - 44), y = (n: number) => 26 + (1 - (n - lo) / (hi - lo || 1)) * (H - 48);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-1 w-full" role="img" aria-label={`Average path of related stocks after ${symbol}'s reports`}>
      <text x={30} y={11} fontSize={10.5} fill={BLUE}>— related stocks (average): {pct(v[0], 1)} on the day → {pct(v.at(-1), 1)} by day 10</text>
      {main.length > 1 && <text x={30} y={22} fontSize={10.5} fill={UP}>{symbol} itself: {pct(main[0], 1)} on the day → {pct(main.at(-1), 1)} by day 10</text>}
      <line x1={30} x2={W - 14} y1={y(0)} y2={y(0)} stroke="hsl(var(--border))" /><text x={0} y={y(0) + 3} fontSize={9} fill="hsl(var(--muted-foreground))">0%</text>
      <polyline points={v.map((p, i) => `${x(i)},${y(p)}`).join(" ")} fill="none" stroke={BLUE} strokeWidth={2.2} />
      {v.map((p, i) => (i === 0 || i === 3 || i === 10) && <circle key={i} cx={x(i)} cy={y(p)} r={2.6} fill={BLUE} />)}
      {[0, 3, 10].map((d) => <text key={d} x={x(d)} y={H - 3} fontSize={9} textAnchor={d === 10 ? "end" : d === 0 ? "start" : "middle"} fill="hsl(var(--muted-foreground))">{d === 0 ? "reaction day" : `day ${d}`}</text>)}
    </svg>
  );
}
function NumbersView({ r }: { r: MoverRow }) {
  const e = r.earnings;
  const Line = ({ k, v }: { k: string; v: ReactNode }) => <div className="flex justify-between border-b border-border py-1.5 text-[12.5px]"><span className="text-muted-foreground">{k}</span><span className="tabular-nums">{v}</span></div>;
  return (
    <div className="p-3.5">
      {e ? <>
        <h4 className="mb-1 text-[13px] font-semibold">Latest report · {e.date}{e.time ? ` ${e.time}` : ""}</h4>
        <Line k="EPS (actual / estimate)" v={<>{e.epsA ?? "—"} / {e.epsE ?? "—"} <b style={{ color: (surprise(e.epsA, e.epsE) ?? 0) >= 0 ? UP : DOWN }}>{pct(surprise(e.epsA, e.epsE), 1)}</b></>} />
        <Line k="Revenue (actual / estimate)" v={<>{money(e.revA)} / {money(e.revE)} <b style={{ color: (surprise(e.revA, e.revE) ?? 0) >= 0 ? UP : DOWN }}>{pct(surprise(e.revA, e.revE), 1)}</b></>} />
        <p className="mb-3 mt-1 text-[11px] text-muted-foreground">Usually the adjusted EPS analysts estimate. Guidance, when given, is in the catalyst text.</p>
      </> : <p className="mb-3 text-[12px] text-muted-foreground">No earnings report since yesterday's close.</p>}
      <h4 className="mb-1 text-[13px] font-semibold">The stock</h4>
      <Line k="Price" v={r.price != null ? `$${r.price.toFixed(2)}` : "—"} />
      <Line k="Market cap" v={money(r.marketCap)} />
      <Line k="Volume vs 20-day average" v={r.rvol != null ? `${r.rvol.toFixed(1)}x` : "—"} />
      <Line k="RS (your app)" v={r.rs != null ? Math.round(r.rs) : "—"} />
      <Line k="Stage" v={r.stage ?? "—"} />
      <Line k="In your RS list" v={r.inRs ? "Yes" : "No"} />
    </div>
  );
}
function DriverPane({ d, rows, onPick }: { d: Driver; rows: MoverRow[]; onPick: (s: string) => void }) {
  const hit = rows.filter((r) => d.tickers.includes(r.symbol));
  return (
    <div className="overflow-y-auto p-3.5">
      <span className="text-[10.5px] font-semibold uppercase text-muted-foreground">Market driver</span>
      <h3 className="mt-0.5 flex items-center gap-2 text-[15px] font-semibold"><span className="size-2.5 rounded-full" style={{ background: d.tone === "positive" ? UP : d.tone === "negative" ? DOWN : "hsl(43 96% 56%)" }} />{d.title}</h3>
      <p className="mt-2 text-[13px] leading-relaxed">{d.summary}</p>
      {d.affects.length > 0 && <p className="mt-2 text-[12px]"><span className="text-muted-foreground">Affects: </span>{d.affects.join(", ")}</p>}
      {d.tickers.length > 0 && <div className="mt-3"><h4 className="mb-1 text-[12.5px] font-semibold">Stocks named</h4>
        <div className="flex flex-wrap gap-1.5">{d.tickers.map((t) => { const m = hit.find((r) => r.symbol === t); return (
          <button key={t} onClick={() => m && onPick(t)} disabled={!m} className="rounded-md border border-border px-2 py-0.5 text-[12px] disabled:cursor-default">
            <b>{t}</b>{m && <b className="ms-1.5" style={{ color: m.chg >= 0 ? UP : DOWN }}>{pct(m.chg, 1)}</b>}
          </button>); })}</div></div>}
      {d.sources.length > 0 && <div className="mt-3"><h4 className="mb-1 text-[12.5px] font-semibold">Sources</h4>
        {d.sources.map((s, i) => <a key={i} href={s.url ?? undefined} target="_blank" rel="noopener noreferrer" className="block truncate py-0.5 text-[12px] text-primary hover:underline">{s.title}</a>)}</div>}
    </div>
  );
}
