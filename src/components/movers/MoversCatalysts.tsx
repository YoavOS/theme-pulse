import { useOpenChartList } from "@/components/rs/ChartListButton";
import { ReportTone } from "./ReportTone";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowDownUp, ChevronDown, ChevronLeft, ChevronRight, DollarSign, ExternalLink, Globe2, LayoutGrid, Loader2, Maximize2, Minimize2, MoreVertical, RefreshCw, SlidersHorizontal,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import MoversWeekend from "./MoversWeekend";
import { useMoversRsFilters } from "./useMoversRsFilters";
import { articleKey, comparableEarningsTone, matchStockDriver, stockDriverKey, type ReportSentiment } from "../../../supabase/functions/_shared/moversStockNews";
import { STAGE_FILTER_OPTIONS } from "@/lib/stageAnalysis";
import { EarningsCompanyLogo } from "@/components/earnings/EarningsCompanyLogo";
import { supabase } from "@/integrations/supabase/client";
import {
  allSessions, catalystParts, sessionRows, type Shown, DEFAULT_PREFS, DEFAULT_RS_FILTERS, filterRows, movers, moversCatalystImpact, moversDriverBrief, moversRipple, moversStockNews, moversStockNewsBrief, readPrefs, savePrefs, surprise, useMovers,
  type CatType, type Driver, type MoverRow, type MoverSession, type Prefs, type Ripple, type Source,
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
function sectionize(rows: Row[], by: Sections, live: Tab, strongFirst: boolean): { key: string; label: string; rows: Row[] }[] {
  if (by === "none") return [{ key: "all", label: "", rows }];
  const keyOf = (r: Row) => by === "group" ? groupOf(r) : by === "type" ? (r.type ?? "WRITING…") : by === "direction" ? (r.chg >= 0 ? "Gainers" : "Losers") : (r.session ?? (live === "all" ? "regular" : live));
  const m = new Map<string, Row[]>();
  for (const r of rows) m.set(keyOf(r), [...(m.get(keyOf(r)) ?? []), r]);
  const order = (k: string) => by === "type" ? (TYPE_ORDER.indexOf(k as CatType) + 1 || 99) : by === "direction" ? (k === "Gainers" ? 0 : 1) : by === "session" ? ["pre", "regular", "post"].indexOf(k) : 0;
  const label = (k: string) => by === "session" ? ({ pre: "Pre-market", regular: "Regular session", post: "After hours" } as Record<string, string>)[k] ?? k : k;
  return [...m].map(([k, v]) => ({ key: k, label: label(k), rows: v }))
    .sort((a, b) => by === "group"
      ? (avgOf(b.rows) - avgOf(a.rows)) * (strongFirst ? 1 : -1) || a.label.localeCompare(b.label)
      : order(a.key) - order(b.key) || b.rows.length - a.rows.length || Math.abs(avgOf(b.rows)) - Math.abs(avgOf(a.rows)));
}
const avgOf = (rows: MoverRow[]) => rows.reduce((a, r) => a + r.chg, 0) / (rows.length || 1);
const GRID = { dense: "grid-cols-[minmax(96px,128px)_104px_92px_108px_1fr]", full: "grid-cols-[minmax(130px,170px)_118px_112px_1fr]" };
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
    const withLive = sessionRows(d,tab,d.date === res?.today ? live : undefined)
      .map(r => ({...r,rs:r.rs != null && (r.rs < 1 || r.rs > 99) ? null : r.rs}));
    return filterRows(withLive, prefs).sort((a, b) => (sortDesc ? b.chg - a.chg : a.chg - b.chg));
  }, [res, live, tab, prefs, sortDesc]);
}
/** Small text over the move: "now · pre-market", "today", or "+35% in 2 days" when yesterday moved a lot too. */
function MoveLabel({ s, align = "end" }: { s?: Shown; align?: "end" | "start" }) {
  if (!s) return null;
  return (
    <div className={`flex items-center gap-1 whitespace-nowrap text-[9.5px] leading-none ${align === "end" ? "justify-end" : ""}`}>
      {s.live && <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-[hsl(142_62%_55%)] opacity-60" /><span className="relative inline-flex size-1.5 rounded-full bg-[hsl(142_62%_55%)]" /></span>}
      {s.multi && !s.postContext ? <span className="font-semibold text-[hsl(43_96%_60%)]" title={`${s.label}; the two sessions together: ${s.multi}`}>{s.multi}</span> : <span className="text-muted-foreground">{s.label}</span>}
    </div>
  );
}

function DayMove({ context }: { context: Shown["postContext"] }) {
  return context && <div className="whitespace-nowrap text-[10px] tabular-nums text-muted-foreground" title="Regular session · prior close to today's close">Day <b style={{color:context.regular >= 0 ? UP : DOWN}}>{pct(context.regular)}</b></div>;
}

function PriceContext({ row }: { row: Row }) {
  const context = row.shown?.postContext;
  const tone = context?.label && context.opposing ? "hsl(43 90% 65%)" : row.chg > 0 ? UP : row.chg < 0 ? DOWN : "hsl(var(--muted-foreground))";
  const label = context?.label ?? (row.chg > 0 ? "Up" : row.chg < 0 ? "Down" : "Flat");
  return <div className="text-center" title={context ? "Net compares the after-hours price with the previous trading day's close." : undefined}>
    <span className="inline-block whitespace-nowrap rounded px-1.5 py-px text-[11px]" style={{color:tone,background:`color-mix(in srgb, ${tone} 12%, transparent)`}}>{label}</span>
    {context && <div className="text-[10px] tabular-nums text-muted-foreground">Net <b style={{color:context.net >= 0 ? UP : DOWN}}>{pct(context.net)}</b></div>}
  </div>;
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
  const compact = useMoversRsFilters(useRows(tab, prefs), prefs);
  const rows = compact.rows;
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
      {st.res?.weekend ? <button onClick={onExpand} className="block w-full rounded-md border border-primary/25 bg-primary/10 px-2.5 py-2 text-start text-xs font-medium text-primary">
        Weekly recap and weekend catalysts
      </button> : <>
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
        : !top.length ? <p className="text-[12px] text-muted-foreground">{st.refreshing ? "Finding the movers…" : compact.loading ? "Loading RS Alpha filters…" : compact.error ? "Some RS Alpha filters could not load." : "No movers match this session and filters."}</p>
        : <div className="divide-y divide-border">
          {top.map((r) => (
            <button key={r.symbol} onClick={onExpand} className="grid w-full grid-cols-[48px_64px_1fr] gap-1.5 py-1.5 text-start text-[12px] hover:bg-accent/40">
              <b className="truncate">{r.symbol}</b>
              <div><MoveLabel s={r.shown} align="start" /><b className="tabular-nums" style={{ color: r.chg >= 0 ? UP : DOWN }}>{pct(r.chg, 1)}</b><DayMove context={r.shown?.postContext ?? null} /></div>
              <span className="leading-snug text-foreground/90"><Catalyst r={r} clamp /></span>
            </button>
          ))}
        </div>}
      {rows.length > top.length && <p className="text-[10.5px] text-muted-foreground">{top.length} of {rows.length} · biggest gainers and losers · Expand for all</p>}
      </>}
    </section>
  );
}

// ============================ full-screen workspace ============================
type Drawer = "market" | "groups" | "earnings" | "filters" | null;
type Pane = { kind: "stock"; symbol: string } | { kind: "driver"; title: string; date: string };

export default function MoversWorkspace({ onClose }: { onClose: () => void }) {
  const openChartList = useOpenChartList();
  useEffect(() => movers.ensure(), []);
  useEffect(() => movers.watch(), []);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const st = useMovers();
  const [prefs, setPrefs] = usePrefs();
  const [showArchive, setShowArchive] = useState(false);
  const [tab, setTab] = useState<Tab>(() => st.res?.live ?? "all");
  const [sortDesc, setSortDesc] = useState(true);
  const [drawer, setDrawer] = useState<Drawer>(null);
  const scope = useMoversRsFilters(useRows(tab, prefs, sortDesc), prefs);
  const listed = scope.rows;
  const [group, setGroup] = useState<string | null>(null);
  const [catalyst, setCatalyst] = useState<CatType | null>(null);
  const grouped = useMemo(() => group ? listed.filter(r => groupOf(r) === group) : listed, [listed, group]);
  const rows = useMemo(() => catalyst ? grouped.filter(r => r.type === catalyst) : grouped, [grouped, catalyst]);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  // the PRE / POST tag only helps when the list mixes sessions
  const mixedSessions = new Set(rows.map((r) => r.session ?? tab)).size > 1;
  const [pane, setPane] = useState<Pane | null>(null);
  const selected = pane?.kind === "stock"
    ? rows.find(r => r.symbol === pane.symbol) ?? (!catalyst && st.res?.day ? sessionRows(st.res.day,"all",st.res.day.date === st.res.today ? st.live : undefined).find(r => r.symbol === pane.symbol) : null)
    : null;
  const pickCatalyst = (type: CatType | null) => {
    const next = catalyst === type ? null : type;
    setCatalyst(next);
    setClosed(new Set());
    setPane(current => current?.kind === "stock" && next && !grouped.some(row => row.symbol === current.symbol && row.type === next)
      ? null : current);
  };
  useEffect(() => { if (!pane && rows[0]) setPane({ kind: "stock", symbol: rows[0].symbol }); }, [pane, rows]);

  const day = st.res?.day, days = st.res?.days ?? [];
  const idx = day ? days.indexOf(day.date) : -1;
  const prevDay = idx > 0 ? days[idx - 1] : idx === -1 && days.length ? days.at(-1) : undefined;
  const nextDay = idx >= 0 && idx < days.length - 1 ? days[idx + 1] : undefined;
  const isToday = !!day && !st.res?.weekend && day.date === st.res?.today;
  const filters = 1 + (prefs.minMove !== DEFAULT_PREFS.minMove ? 1 : 0) + (prefs.dir !== "both" ? 1 : 0) +
    Number(prefs.withCatalyst) + Number(prefs.myList) + Number(catalyst !== null) +
    (Object.keys(DEFAULT_RS_FILTERS) as (keyof typeof DEFAULT_RS_FILTERS)[]).filter(key => prefs[key] !== DEFAULT_RS_FILTERS[key]).length;
  const drivers = st.res?.drivers?.items ?? [];
  const driverDate = st.res?.drivers?.date ?? day?.date ?? "";
  const selectedDriver = pane?.kind === "driver" && pane.date === driverDate
    ? drivers.find(driver => driver.title === pane.title) : undefined;
  const pickDriver = (i: number) => {
    if (drivers[i]) setPane({ kind: "driver", title: drivers[i].title, date: driverDate });
  };

  const weekend = st.res?.weekend;
  useEffect(() => setShowArchive(false), [weekend?.end]);
  const openArchive = (date?: string, story?: string) => {
    setShowArchive(true);
    if (date) {
      setPane(story ? { kind: "driver", title: story, date } : null);
      void movers.open(date);
    }
  };
  if (weekend && !showArchive) return <MoversWeekend window={weekend} onArchive={openArchive} onClose={onClose} />;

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
        {drawer === "market" && <MarketDrawer drivers={drivers} onPick={pickDriver} />}
        {drawer === "groups" && <GroupsDrawer rows={listed} strongFirst={prefs.groupStrongFirst} active={group} onPick={(g) => setGroup(group === g ? null : g)} />}
        {drawer === "earnings" && <EarningsDrawer rows={rows} onPick={(s) => setPane({ kind: "stock", symbol: s })} />}
        {drawer === "filters" && <div className="space-y-3 p-3 text-[12.5px]"><h3 className="font-semibold">Filters</h3><Options prefs={prefs} setPrefs={setPrefs} /></div>}
      </aside>}

      {/* middle: the table */}
      <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-[hsl(222_24%_8%)] shadow-[0_20px_60px_-20px_rgba(0,0,0,0.6)]">
        <header className="flex flex-wrap items-center gap-x-5 gap-y-2 bg-[hsl(222_18%_17%)] px-4 py-2.5">
          <div className="flex items-center gap-2.5"><ArrowDownUp size={15} className="text-muted-foreground" aria-hidden="true" /><h2 className="text-[15.5px] font-medium tracking-tight text-foreground/90">Top Movers &amp; Catalysts</h2></div>
          {weekend && <button type="button" onClick={() => setShowArchive(false)} className="rounded-md border border-primary/35 bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary">Weekend recap</button>}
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
              <select aria-label="Sections" value={prefs.sections} onChange={(e) => setPrefs({ sections: e.target.value as Sections })} className="h-6 rounded border border-white/10 bg-background px-1 text-[11.5px] text-foreground">
                <option value="none">None</option><option value="group">Group</option><option value="type">Catalyst type</option><option value="direction">Gainers / losers</option><option value="session">Session</option>
              </select></label>
            {prefs.sections === "group" && <button type="button" title="Reverse group order by average move"
              aria-label={`Group order: ${prefs.groupStrongFirst ? "Strongest first" : "Weakest first"}`}
              onClick={() => setPrefs({ groupStrongFirst: !prefs.groupStrongFirst })}
              className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11.5px] hover:bg-accent">
              <ArrowDownUp size={12} /> {prefs.groupStrongFirst ? "Strongest first" : "Weakest first"}
            </button>}
            <div className="flex overflow-hidden rounded-md border border-white/10 text-[11.5px] font-semibold" role="group" aria-label="Row size">
              {([[true, "Compact"], [false, "Full"]] as const).map(([v, l]) => <button key={l} onClick={() => setPrefs({ dense: v })} aria-pressed={prefs.dense === v}
                className={`px-2 py-0.5 ${prefs.dense === v ? "bg-white/10 text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{l}</button>)}
            </div>
            <Popover>
              <PopoverTrigger className="flex items-center gap-1.5 rounded px-1.5 py-1 font-semibold text-foreground/85 hover:bg-white/5">
                <SlidersHorizontal size={14} aria-hidden="true" /> Options <span style={{ color: BLUE }}>· {filters} filter{filters === 1 ? "" : "s"}</span> <ChevronDown size={14} className="text-muted-foreground" />
              </PopoverTrigger>
              <PopoverContent align="end" className="max-h-[min(78vh,var(--radix-popover-content-available-height))] w-[min(340px,calc(100vw-24px))] overflow-y-auto text-[12.5px]"><Options prefs={prefs} setPrefs={setPrefs} /></PopoverContent>
            </Popover>
            <button onClick={() => movers.refresh(prefs.minCap)} disabled={st.refreshing || !isToday} title={isToday ? "Refresh now" : "Only today can be refreshed"} aria-label="Refresh"
              className="grid size-[22px] place-items-center rounded-[5px] bg-[hsl(222_82%_62%)] text-white hover:brightness-110 disabled:opacity-60">
              {st.refreshing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={11} />}
            </button>
            <Popover>
              <PopoverTrigger aria-label="More" className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground"><MoreVertical size={15} /></PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-1 text-[12.5px]">
                <button type="button" disabled={!rows.length} className="w-full rounded px-2 py-1.5 text-start hover:bg-accent"
                  onClick={() => { openChartList("Top Movers & Catalysts",[{name:"",symbols:rows.map(row => row.symbol)}]); onClose(); }}>View in Chart View</button>
                <button className="w-full rounded px-2 py-1.5 text-start hover:bg-accent" onClick={() => void navigator.clipboard?.writeText(rows.map((r) => r.symbol).join(","))}>Copy symbols</button>
                {!weekend && <button className="w-full rounded px-2 py-1.5 text-start hover:bg-accent" onClick={() => movers.drivers()}>Refresh market drivers</button>}
                <button className="w-full rounded px-2 py-1.5 text-start hover:bg-accent" onClick={onClose}>Back to the dashboard</button>
              </PopoverContent>
            </Popover>
          </div>
        </header>

        <DriversStrip drivers={drivers} loading={st.driversLoading} onPick={pickDriver} />
        <SummaryStrip rows={grouped} catalyst={catalyst} onPick={pickCatalyst} />

        <div className={`grid ${prefs.dense ? GRID.dense : GRID.full} items-center gap-x-3 border-b border-white/[0.06] px-4 py-2 text-[12.5px] font-semibold text-muted-foreground`}>
          <span>Symbol</span>
          <button onClick={() => setSortDesc((d) => !d)} className="flex items-center justify-end gap-1.5 hover:text-foreground" aria-label={`Sort by % change, ${sortDesc ? "largest first" : "smallest first"}`}>
            % Chg <span className="flex flex-col text-[8px] leading-[8px]"><span style={!sortDesc ? { color: BLUE } : undefined}>▲</span><span style={sortDesc ? { color: BLUE } : undefined}>▼</span></span>{prefs.dense ? "" : " · RVOL"}
          </button>
          {prefs.dense && <span className="text-end">10d · RVOL</span>}
          <span className="text-center" title="Session direction and return since the prior close. Report sentiment is in News.">Price context</span>
          <span className="flex items-center justify-between gap-3"><span className="uppercase tracking-wide">Catalyst</span>
            <span className="truncate font-semibold">{st.writing ? "Writing catalysts… · " : ""}{isToday && st.liveAt ? <span title={`Moves refreshed every 5 seconds; last at ${new Date(st.liveAt).toLocaleTimeString()}`}><span className="text-[hsl(142_62%_55%)]">●</span> moves live · </span> : null}{day?.updatedAt ? `list updated ${etTime(day.updatedAt)}` : ""}</span></span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {st.loading && !st.res ? <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground"><Loader2 size={14} className="animate-spin" /> Loading…</p>
            : st.err ? <p className="px-4 py-6 text-sm text-destructive">{st.err}</p>
            : scope.loading && !rows.length ? <p role="status" className="px-4 py-6 text-sm text-muted-foreground">Loading RS Alpha filters…</p>
            : scope.error && !rows.length ? <p role="status" className="px-4 py-6 text-sm text-muted-foreground">Some RS Alpha filters could not load. Clear those filters in Options to see the list.</p>
            : !rows.length ? <p className="px-4 py-6 text-sm text-muted-foreground">{st.refreshing ? "Finding the movers, their earnings and news…" : day?.updatedAt ? (catalyst ? `No ${catalyst.toLowerCase()} matches in this session. Clear the catalyst or change the other filters.` : "No stock matches the options for this session.") : isToday ? "Nothing saved for today yet — press the blue refresh button (works 4:00 AM–8:00 PM ET on trading days)." : "Nothing was saved for this day."}</p>
            : <>
              {sectionize(prefs.dense && prefs.sections !== "type" && catalyst !== "NO NEWS" ? rows.filter((r) => r.type !== "NO NEWS") : rows, prefs.sections, tab, prefs.groupStrongFirst).map((sec) => (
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
              {prefs.dense && prefs.sections !== "type" && catalyst !== "NO NEWS" && <NoNewsRow rows={rows.filter((r) => r.type === "NO NEWS")} sel={pane?.kind === "stock" ? pane.symbol : null} onPick={(s) => setPane({ kind: "stock", symbol: s })} />}
            </>}
          {st.note && <p className="px-4 py-2 text-[11.5px] text-muted-foreground">{st.note}</p>}
        </div>
      </section>

      {/* right pane */}
      <aside className="flex w-[460px] shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card/70">
        {selectedDriver ? <DriverPane d={selectedDriver} date={driverDate} rows={allRows(st.res?.day)} onPick={(s) => setPane({ kind: "stock", symbol: s })} />
          : selected ? <StockPane r={selected} date={day?.date ?? ""} drivers={drivers} />
          : <p className="p-4 text-sm text-muted-foreground">Pick a row to see its ripple, news and numbers.</p>}
      </aside>
    </div>
  );
}
const allRows = (d?: { sessions: Record<MoverSession, MoverRow[]> } | null) => d ? allSessions(d as never) : [];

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
        <div className="text-end"><MoveLabel s={r.shown} /><span className="text-[13.5px] font-semibold tabular-nums" style={{ color: up ? UP : DOWN }}>{pct(r.chg)}</span><DayMove context={r.shown?.postContext ?? null} /></div>
        <span className="flex items-center justify-end gap-1.5"><Spark v={r.spark} up={up} />{r.rvol != null && r.rvol >= 0.1 && <span className="w-7 text-end text-[10.5px] text-muted-foreground" title="Volume vs. its 20-day average">{r.rvol.toFixed(1)}x</span>}</span>
        <PriceContext row={r} />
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
        <DayMove context={r.shown?.postContext ?? null} />
        <div className="mt-0.5 flex items-center justify-end gap-1.5"><Spark v={r.spark} up={up} />{r.rvol != null && r.rvol >= 0.1 && <span className="text-[11px] text-muted-foreground" title="Volume vs. its 20-day average">{r.rvol.toFixed(1)}x</span>}</div>
      </div>
      <PriceContext row={r} />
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
            {r.shown?.postContext?.opposing && <span className="text-muted-foreground"> · Net {pct(r.shown.postContext.net,1)}</span>}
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

function SummaryStrip({ rows, catalyst, onPick }: { rows: Row[]; catalyst: CatType | null; onPick: (type: CatType | null) => void }) {
  const up = rows.filter(r => r.chg > 0).length;
  const down = rows.filter(r => r.chg < 0).length;
  const counts = new Map<CatType, number>();
  for (const row of rows) if (row.type) counts.set(row.type, (counts.get(row.type) ?? 0) + 1);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (!total && !catalyst && !rows.length) return null;
  const choices = [...counts].sort((a,b) => b[1] - a[1] || TYPE_ORDER.indexOf(a[0]) - TYPE_ORDER.indexOf(b[0]));
  if (catalyst && !counts.has(catalyst)) choices.push([catalyst, 0]);
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-white/[0.06] px-4 py-2 text-[12px]">
    <span className="shrink-0"><b style={{ color: UP }}>{up}</b> <span className="text-muted-foreground">up</span> · <b style={{ color: DOWN }}>{down}</b> <span className="text-muted-foreground">down</span></span>
    {total > 0 && <div className="flex min-w-[64px] flex-1 rounded" role="group" aria-label="Catalyst distribution">
      {TYPE_ORDER.filter(type => counts.has(type)).map(type => <button key={type} type="button"
        className="group relative flex h-6 min-w-1 items-center first:[&>span]:rounded-l last:[&>span]:rounded-r focus-visible:z-10"
        style={{ flexGrow: counts.get(type), flexBasis: 0 }} onClick={() => onPick(type)} aria-pressed={catalyst === type}
        aria-label={`Filter ${type.toLowerCase()} from chart`} title={`${type.toLowerCase()} · ${counts.get(type)}`}>
        <span className={`h-2 w-full group-hover:h-3 ${catalyst && catalyst !== type ? "opacity-35" : ""}`} style={{ background: TYPE_COLOR[type] }} />
      </button>)}
    </div>}
    {choices.length > 0 && <div className="flex max-w-full flex-wrap items-center gap-1" role="group" aria-label="Filter by catalyst">
      <button type="button" aria-pressed={catalyst === null} onClick={() => onPick(null)}
        className={`rounded border px-1.5 py-0.5 text-[11px] ${catalyst === null ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}>
        All catalysts
      </button>
      {choices.map(([type, number]) => <button key={type} type="button" aria-pressed={catalyst === type}
        onClick={() => onPick(type)}
        className={`rounded border px-1.5 py-0.5 text-[11px] ${catalyst === type ? "border-primary/40 bg-primary/10 text-foreground" : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"}`}>
        <span aria-hidden="true" style={{ color: TYPE_COLOR[type] }}>■</span> {type.toLowerCase()} <span className="tabular-nums">{number}</span>
      </button>)}
    </div>}
  </div>;
}

function Options({ prefs, setPrefs }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void }) {
  return (
    <div className="space-y-3">
      <Opt label="Company size">{CAPS.map(([v, l]) => <Chip key={v} on={prefs.minCap === v} onClick={() => setPrefs({ minCap: v })}>{l}</Chip>)}</Opt>
      <Opt label="Smallest move">{[3, 5, 10].map((v) => <Chip key={v} on={prefs.minMove === v} onClick={() => setPrefs({ minMove: v })}>±{v}%</Chip>)}</Opt>
      <Opt label="Direction">{(["both", "up", "down"] as const).map((v) => <Chip key={v} on={prefs.dir === v} onClick={() => setPrefs({ dir: v })}>{v === "both" ? "Both" : v === "up" ? "Up" : "Down"}</Chip>)}</Opt>
      <label className="flex items-center gap-2"><input type="checkbox" checked={prefs.withCatalyst} onChange={(e) => setPrefs({ withCatalyst: e.target.checked })} /> Only stocks with a real catalyst</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={prefs.myList} onChange={(e) => setPrefs({ myList: e.target.checked })} /> Only stocks in my RS list</label>
      <fieldset className="space-y-2 border-t border-border pt-2">
        <legend className="sr-only">RS Alpha filters</legend>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold">RS Alpha filters</h3>
          <button type="button" onClick={() => setPrefs(DEFAULT_RS_FILTERS)} className="text-[11px] text-primary hover:underline">Clear RS filters</button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <FilterNumber label="Min RS rating" value={prefs.minRating} max={99} onChange={minRating => setPrefs({ minRating })} />
          <FilterNumber label="Min ADR (%)" value={prefs.minAdr} max={100} step={0.1} onChange={minAdr => setPrefs({ minAdr })} />
          <FilterNumber label="Min avg. $ volume ($M)" value={prefs.minDollarVolumeMillions} max={100000} step={1} onChange={minDollarVolumeMillions => setPrefs({ minDollarVolumeMillions })} />
          <FilterNumber label="Within % of 52-week high" value={prefs.withinHighPct} max={100} step={0.5} onChange={withinHighPct => setPrefs({ withinHighPct })} />
        </div>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={prefs.acceleratingRs} onChange={e => setPrefs({ acceleratingRs: e.target.checked })} /> Accelerating RS · 1M above 3M</label>
        <label className="grid gap-1 text-xs">Weinstein stage
          <select aria-label="Weinstein stage" className="min-w-0 rounded-md border border-border bg-background px-2 py-1" value={prefs.stage} onChange={e => setPrefs({ stage: e.target.value as Prefs["stage"] })}>
            {STAGE_FILTER_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <FilterNumber label="Min stage confidence (%)" value={prefs.minStageConfidence} max={100} onChange={minStageConfidence => setPrefs({ minStageConfidence })} />
        <p className="text-[11px] leading-snug text-muted-foreground">Uses the latest saved RS Alpha data, including in the archive. RS rating is overall, ranked within the full RS universe. An active threshold requires a known value.</p>
      </fieldset>
      <p className="text-[11px] leading-snug text-muted-foreground">Movers and their moves: live Yahoo quotes for your RS universe (plus Tradytics' biggest movers); the moves update every 5 seconds while the list is open. News: Finnhub. Reasons: free AI from that news; stocks it can't explain are searched on the web. The list refreshes when you open it if it's over 30 minutes old, or with the blue button (at most every 10 minutes). Company size also applies to the next refresh.</p>
    </div>
  );
}
function FilterNumber({ label, value, max, step = 1, onChange }: {
  label: string; value: number; max: number; step?: number; onChange: (value: number) => void;
}) {
  return <label className="grid gap-1 text-[11px]">
    <span>{label}</span>
    <input type="number" min={0} max={max} step={step} value={value || ""} placeholder="Off"
      onChange={event => {
        const next = event.target.valueAsNumber;
        onChange(Number.isFinite(next) ? Math.max(0, Math.min(max, next)) : 0);
      }}
      className="w-full min-w-0 rounded-md border border-border bg-background px-2 py-1.5 font-mono focus:outline-primary" />
  </label>;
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
function GroupsDrawer({ rows, strongFirst, active, onPick }: { rows: Row[]; strongFirst: boolean; active: string | null; onPick: (g: string) => void }) {
  const g = new Map<string, number[]>();
  for (const r of rows) { const k = groupOf(r); g.set(k, [...(g.get(k) ?? []), r.chg]); }
  const list = [...g].map(([k, v]) => ({ k, n: v.length, avg: v.reduce((a, b) => a + b, 0) / v.length })).sort((a, b) => (b.avg - a.avg) * (strongFirst ? 1 : -1) || a.k.localeCompare(b.k));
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

function StockPane({ r, date, drivers }: { r: Row; date: string; drivers: Driver[] }) {
  const [tab, setTab] = useState<"ripple" | "news" | "numbers">("ripple");
  const up = r.chg >= 0;
  const context = r.shown?.postContext;
  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-3">
        <span className="[&>span]:size-9 [&>span]:rounded-lg"><EarningsCompanyLogo symbol={r.symbol} /></span>
        <div className="min-w-0"><div className="flex items-center gap-2 text-[15px] font-semibold">{r.symbol} <span style={{ color: up ? UP : DOWN }}>{pct(r.chg)}</span> <TypeChip t={r.type} /></div>
          <div className="truncate text-[11.5px] text-muted-foreground">{[r.name, r.industry, r.earnings ? `reported ${r.earnings.date}${r.earnings.time ? ` ${r.earnings.time}` : ""}` : null].filter(Boolean).join(" · ")}</div></div>
      </div>
      {r.session === "post" && <div className="space-y-1 border-b border-border px-3.5 py-2 text-xs">
        {context ? <>
          <div className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums text-muted-foreground">
            <span>Regular <b style={{color:context.regular >= 0 ? UP : DOWN}}>{pct(context.regular)}</b></span>
            <span>After hours <b style={{color:context.post >= 0 ? UP : DOWN}}>{pct(context.post)}</b></span>
            <span>Vs prior close <b style={{color:context.net >= 0 ? UP : DOWN}}>{pct(context.net)}</b></span>
          </div>
          {context.label && <p>{context.label}{context.offsetPct != null && context.offsetPct < 100 && ` · ${Math.round(context.offsetPct)}% of the regular-session ${context.regular < 0 ? "loss recovered" : "gain given back"}`}</p>}
        </> : <p className="text-muted-foreground">Regular-session move unavailable for this quote.</p>}
      </div>}
      <div className="border-b border-border px-3.5 pt-2"><PaneTabs<"ripple" | "news" | "numbers"> tabs={[["ripple", "Ripple"], ["news", "News"], ["numbers", "Numbers"]]} on={tab} set={setTab} /></div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "ripple" && <RippleView r={r} />}
        {tab === "news" && <StockNewsView key={`${date}:${r.symbol}:${r.session ?? "day"}`} r={r} date={date} drivers={drivers} />}
        {tab === "numbers" && <NumbersView r={r} />}
      </div>
    </>
  );
}

function NewsLink({ source, sentiment, checking, showTone = false }: {
  source: Source; sentiment?: ReportSentiment; checking?: boolean; showTone?: boolean;
}) {
  const href = /^https?:\/\//i.test(source.url ?? "") ? source.url ?? undefined : undefined;
  const content = <>
    <div className="text-[12.5px] leading-snug">{source.title} {href && <ExternalLink size={10} className="inline opacity-60" />}</div>
    <div className="mt-0.5 text-[11px] text-muted-foreground">{[source.time ? (source.time.length === 10 ? dayLabel(source.time) : etTime(source.time)) : null, source.source].filter(Boolean).join(" · ")}</div>
    {showTone && <div className="mt-1.5"><ReportTone sentiment={sentiment} checking={checking} /></div>}
  </>;
  const style = "block border-b border-border px-3.5 py-2.5";
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className={style + " hover:bg-accent/40"}>{content}</a>
    : <div className={style}>{content}</div>;
}

function StockNewsView({ r, date, drivers }: { r: Row; date: string; drivers: Driver[] }) {
  const [analyzing, setAnalyzing] = useState<string | null>(null);
  const feed = useQuery({
    queryKey: ["movers-stock-news", date, r.symbol],
    queryFn: () => moversStockNews(date,r.symbol), enabled: !!date, staleTime: 30 * 60_000,
    refetchOnWindowFocus: false, retry: false,
  });
  const analysis = useQuery({
    queryKey: ["movers-stock-news-brief", date, r.symbol, r.session, r.type, r.catalyst],
    queryFn: () => moversStockNewsBrief(date,r.symbol,r.session),
    enabled: !!date && feed.isFetched, staleTime: 30 * 60_000, refetchOnWindowFocus: false, retry: false,
  });
  const brief = analysis.data;
  const checking = (!!date && !feed.isFetched) || analysis.isFetching;
  const companyArticles = feed.data?.companyArticles ?? r.sources;
  const earningsTone = r.earnings ? comparableEarningsTone(r.earnings) : null;
  const matches = new Map(drivers.flatMap(driver => {
    const match = matchStockDriver(driver,r);
    return match ? [[driver.title, { title: driver.title, summary: driver.summary, match }] as const] : [];
  }));
  for (const driver of feed.data?.drivers ?? []) matches.set(driver.title,driver);
  const sectorArticles = (feed.data?.articles ?? []).filter(source => !companyArticles.some(existing => articleKey(existing) === articleKey(source) || existing.title === source.title));
  const certainty = brief?.confidence ?? (r.catalyst && r.type !== "NO NEWS" ? "possible" : "unclear");
  const lead = brief?.what ?? r.catalyst?.replace(/\{[+-]([^{}]+)\}/g,"$1") ?? "No specific catalyst found for this move.";
  const status = { reported: "Reported event", possible: "Possible catalyst", unclear: "Cause unclear" }[certainty];
  return <>
    <section aria-label="Catalyst explanation" className="border-b border-border p-3.5">
      <div className="rounded-lg border border-primary/25 bg-primary/5 p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <h4 className="text-sm font-semibold">What moved {r.symbol}?</h4>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">{status}</span>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed">{lead}</p>
        {brief?.why && <p className="mt-2 text-xs leading-relaxed"><b>Why it matters </b>{brief.why}</p>}
        {(brief?.bull || brief?.bear) && <div className="mt-2 space-y-1.5 border-t border-border pt-2 text-xs leading-relaxed">
          {brief.bull && <p><b className="text-emerald-400">Bull case </b>{brief.bull}</p>}
          {brief.bear && <p><b className="text-rose-400">Bear case </b>{brief.bear}</p>}
          {brief.watch && <p><b>What to watch </b>{brief.watch}</p>}
        </div>}
        {!!brief?.sources.length && <details className="mt-2 border-t border-border pt-2 text-xs">
          <summary className="cursor-pointer font-semibold text-primary">Catalyst sources ({brief.sources.length})</summary>
          {brief.sources.map((source,i) => <NewsLink key={i} source={source} />)}
        </details>}
        {checking && !brief && <p className="mt-2 text-xs text-muted-foreground" role="status">Checking the catalyst and report sentiment…</p>}
        {!checking && (analysis.isError || !brief?.bull) && <p className="mt-2 text-xs text-muted-foreground">
          A detailed comparison is unavailable. <button type="button" className="text-primary hover:underline" onClick={() => void analysis.refetch()}>Try again</button>
        </p>}
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">Sentiment describes what each report implies for {r.symbol}.</p>
    </section>
    {r.earnings && earningsTone && <section aria-label="Earnings report sentiment" className="space-y-1.5 border-b border-border px-3.5 py-2.5">
      <h4 className="text-[13px] font-semibold">Earnings vs. estimates <span className="text-[11px] font-normal text-muted-foreground">{dayLabel(r.earnings.date)}</span></h4>
      <ReportTone sentiment={earningsTone} />
    </section>}
    {matches.size > 0 && <section aria-label="Market and sector drivers">
      <h4 className="px-3.5 pt-3 text-[13px] font-semibold">Market and sector drivers</h4>
      {[...matches.values()].map(driver => <article key={driver.title} className="border-b border-border px-3.5 pb-3 pt-2 text-[12.5px]">
        <p className="text-[10.5px] font-medium text-muted-foreground">{driver.match === "named" ? "Stock named in driver" : "Sector context"}</p>
        <h5 className="font-semibold">{driver.title}</h5>
        <p className="mt-1 leading-relaxed text-foreground/80">{driver.summary}</p>
        <div className="mt-1.5"><ReportTone sentiment={brief?.tones[stockDriverKey(driver.title)]} checking={checking} /></div>
        <button className="mt-2 rounded-md border border-primary/35 bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary hover:bg-primary/20"
          type="button" aria-expanded={analyzing === driver.title} onClick={() => setAnalyzing(analyzing === driver.title ? null : driver.title)}>
          {analyzing === driver.title ? "Hide bull & bear cases" : "Compare bull & bear cases"}
        </button>
        {analyzing === driver.title && <ImpactBreakdown key={driver.title} date={date} symbol={r.symbol} title={driver.title} />}
      </article>)}
    </section>}
    <section aria-label="Company headlines">
      <h4 className="px-3.5 pt-3 text-[13px] font-semibold">Company headlines</h4>
      {companyArticles.length ? companyArticles.map((source,i) => <NewsLink key={i} source={source} showTone sentiment={brief?.tones[articleKey(source)]} checking={checking} />)
        : <p className="px-3.5 py-2 text-xs text-muted-foreground">No company headlines saved for this session.</p>}
    </section>
    <section aria-label="Industry headlines">
      <h4 className="px-3.5 pt-3 text-[13px] font-semibold">Industry headlines</h4>
      {feed.isFetching && !feed.data ? <p role="status" className="px-3.5 py-2 text-xs text-muted-foreground">Looking for headlines near this session…</p>
        : sectorArticles.length ? sectorArticles.map((source,i) => <NewsLink key={i} source={source} showTone sentiment={brief?.tones[articleKey(source)]} checking={checking} />)
        : <p className="px-3.5 py-2 text-xs text-muted-foreground">{feed.isError ? "Industry news could not load." : "No matching industry articles found for this date."}</p>}
    </section>
  </>;
}

function ImpactBreakdown({ date, symbol, title }: { date: string; symbol: string; title: string }) {
  const query = useQuery({
    queryKey: ["movers-stock-catalyst-impact", date, symbol, title],
    queryFn: () => moversCatalystImpact(date,symbol,title), staleTime: 20 * 60_000,
    refetchOnWindowFocus: false, retry: false,
  });
  if (query.isPending) return <p role="status" className="mt-2 text-xs text-muted-foreground">Reading the story and checking the company’s exposure…</p>;
  const impact = query.data;
  if (!impact) return <p className="mt-2 text-xs text-muted-foreground">A sourced comparison is unavailable. <button type="button" onClick={() => void query.refetch()} className="text-primary hover:underline">Try again</button></p>;
  const labels = { direct: "Direct exposure", indirect: "Indirect exposure", unclear: "Exposure unclear" };
  return <section aria-label="Bull and bear comparison" className="mt-2.5 space-y-2 rounded-lg border border-border bg-background/40 p-2.5">
    <div><h6 className="text-xs font-semibold">{labels[impact.exposure]}</h6><p className="mt-1 text-xs leading-relaxed text-foreground/90">{impact.connection}</p></div>
    <div><h6 className="text-xs font-semibold text-emerald-400">What it changes for the bull case</h6><p className="mt-1 text-xs leading-relaxed">{impact.bull}</p></div>
    <div><h6 className="text-xs font-semibold text-rose-400">What it changes for the bear case</h6><p className="mt-1 text-xs leading-relaxed">{impact.bear}</p></div>
    <div><h6 className="text-xs font-semibold">What to watch</h6><p className="mt-1 text-xs leading-relaxed">{impact.watch}</p></div>
    <details className="border-t border-border pt-2 text-xs"><summary className="cursor-pointer font-semibold text-primary">Sources ({impact.sources.length})</summary>
      {impact.sources.map((source,i) => <NewsLink key={i} source={source} />)}
    </details>
  </section>;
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
function DriverPane({ d, date, rows, onPick }: { d: Driver; date: string; rows: MoverRow[]; onPick: (s: string) => void }) {
  const hit = rows.filter((r) => d.tickers.includes(r.symbol));
  const { data: brief, isFetching, refetch } = useQuery({
    queryKey: ["movers-driver-brief", date, d.title],
    queryFn: () => moversDriverBrief(date, d.title),
    enabled: !!date,
    staleTime: query => query.state.data ? 60 * 60_000 : 3 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const sections = [
    ["What happened", brief?.whatHappened ?? d.summary],
    ["Why it matters for the trade", brief?.whyItMatters],
    ["What to watch next", brief?.watch],
  ];
  const sources = (brief?.sources ?? d.sources).filter(source => /^https?:\/\//i.test(source.url ?? ""));
  return (
    <div className="overflow-y-auto p-3.5">
      <span className="text-[10.5px] font-semibold uppercase text-muted-foreground">Market driver</span>
      <h3 className="mt-0.5 flex items-center gap-2 text-[15px] font-semibold"><span className="size-2.5 rounded-full" style={{ background: d.tone === "positive" ? UP : d.tone === "negative" ? DOWN : "hsl(43 96% 56%)" }} />{d.title}</h3>
      <div className="mt-3 space-y-2.5">
        {sections.map(([heading, paragraph]) => paragraph && <section key={heading} className="rounded-lg border border-border/80 bg-background/35 px-3 py-2.5">
          <h4 className="text-[12px] font-semibold text-foreground">{heading}</h4>
          <p className="mt-1 text-[13px] leading-relaxed text-foreground/90">{paragraph}</p>
        </section>)}
      </div>
      {!brief && <div className="mt-2.5 flex items-center gap-2 text-[12px] text-muted-foreground" role="status">
        {isFetching ? <><Loader2 size={13} className="shrink-0 animate-spin" /> Looking for reporting on this story…</>
          : <>A sourced brief is unavailable. <button type="button" className="text-primary hover:underline" onClick={() => void refetch()}>Try again</button></>}
      </div>}
      {d.affects.length > 0 && <p className="mt-2 text-[12px]"><span className="text-muted-foreground">Affects: </span>{d.affects.join(", ")}</p>}
      {d.tickers.length > 0 && <div className="mt-3"><h4 className="mb-1 text-[12.5px] font-semibold">Stocks named</h4>
        <div className="flex flex-wrap gap-1.5">{d.tickers.map((t) => { const m = hit.find((r) => r.symbol === t); return (
          <button key={t} onClick={() => m && onPick(t)} disabled={!m} className="rounded-md border border-border px-2 py-0.5 text-[12px] disabled:cursor-default">
            <b>{t}</b>{m && <b className="ms-1.5" style={{ color: m.chg >= 0 ? UP : DOWN }}>{pct(m.chg, 1)}</b>}
          </button>); })}</div></div>}
      {sources.length > 0 && <div className="mt-3 border-t border-border pt-2.5">
        <h4 className="mb-1 text-[12.5px] font-semibold">{brief ? "Sources for this story" : "Market roundup sources"}</h4>
        {sources.map((s, i) => <a key={i} href={s.url ?? undefined} target="_blank" rel="noopener noreferrer"
          className="flex items-start gap-1.5 py-1 text-[12px] leading-snug text-primary hover:underline">
          <ExternalLink size={11} className="mt-0.5 shrink-0" /><span>{s.title}{s.source && <span className="ms-1 text-muted-foreground">· {s.source}</span>}</span>
        </a>)}
      </div>}
    </div>
  );
}
