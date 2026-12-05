import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, BarChart3, Briefcase, ChevronDown, ExternalLink, GraduationCap, Loader2, PanelLeft, PanelRight, Search, Settings2, Star, Table2, Trophy, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { RsStock } from "@/hooks/useRsAlpha";
import { useStockStages } from "@/hooks/useStockStages";
import { useSuperperformance } from "@/hooks/useSuperperformance";
import { useSponsorship } from "@/hooks/useSponsorship";
import { useInsiderBuys } from "@/hooks/useInsiderBuys";
import { fundView } from "@/lib/sponsorship";
import { getStockBars } from "@/lib/stockBars";
import { openChart } from "@/lib/chart";
import { ProChart, type ProLevel, type ProMarker } from "@/components/chart/ProChart";
import { useFundamentalsLens } from "@/hooks/useFundamentalsLens";
import { fmtPe, peFromLens } from "@/lib/peHistory";
import { WhoIsBehind, WhoStats } from "@/components/stock/WhoIsBehind";
import { CHART } from "@/components/lens/QuarterlyChart";
import { backedLeaders, signalsBySymbol, type SmartLists } from "@/lib/smartMoney";
import { bellText, hasReportedEarnings, nextEarnings, pastReports, technicals, type Bars, type EarnRow, type NewsItem, type Quote } from "@/lib/portfolio/engine";
import { DEFAULTS, SOURCES, activeChips, applySettings, cleared, ratingsFor, type ListSettings, type Period, type SourceKey, type ViewRow, type ViewStock } from "@/lib/chartViewLists";

/**
 * RS Alpha "Chart view": a list on one side, the chart and what we know about the stock beside it.
 * ↑/↓ move through the list (Shift+↓ next industry), Enter opens the full chart, T opens TradingView.
 * The list comes from a source (RS Alpha, Leaders shortlist, Industry leaders, 52-week highs, smart-money
 * lists, portfolio) with its own settings; a combination can be saved as a setup.
 * While moving through a list nothing paid is fetched: fund/insider/short data shows what is saved,
 * with a button to load more for the stock on screen.
 */
const store = { get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? { ...d, ...(JSON.parse(v) as T) } : d; } catch { return d; } }, raw<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } }, set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } } };
const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null || v === 0 ? undefined : v > 0 ? CHART.positive : CHART.negative);
const PERIODS: Period[] = ["overall", "1d", "1w", "1m", "3m", "6m"];
const rsOf = (s: RsStock, p: Period) => (p === "1d" ? s.rs1d : p === "1w" ? s.rs1w : p === "1m" ? s.rs1m : p === "3m" ? s.rs3m : p === "6m" ? s.rs6m : s.rsOverall);
interface Setup { name: string; source: SourceKey; settings: ListSettings }

export default function ChartView({ stocks, nhDays, onExit }: { stocks: RsStock[]; nhDays: Map<string, number | null>; onExit: () => void }) {
  const [side, setSide] = useState<"left" | "right">(() => store.raw("cv-side", "left"));
  useEffect(() => store.set("cv-side", side), [side]);
  const [source, setSource] = useState<SourceKey>(() => store.raw("cv-source", "rs"));
  useEffect(() => store.set("cv-source", source), [source]);
  const [settings, setSettings] = useState<ListSettings>(() => store.get(`cv-set-${source}`, DEFAULTS[source]));
  useEffect(() => setSettings(store.get(`cv-set-${source}`, DEFAULTS[source])), [source]);
  const set = <K extends keyof ListSettings>(k: K, v: ListSettings[K]) => setSettings((s) => { const n = { ...s, [k]: v }; store.set(`cv-set-${source}`, n); return n; });
  const [setups, setSetups] = useState<Setup[]>(() => store.raw("cv-setups", []));
  const [picker, setPicker] = useState(false);
  const [q, setQ] = useState("");

  // ---- data for the lists ----
  const { bySymbol: stages } = useStockStages(true);
  const { rows: sp } = useSuperperformance(true);
  const sponsors = useSponsorship(true);
  const insiders = useInsiderBuys(true);
  const [positions, setPositions] = useState<string[]>([]);
  const [smart, setSmart] = useState<SmartLists | null>(null);
  useEffect(() => {
    if (source === "portfolio" && !positions.length) void (supabase as any).from("trade_positions").select("symbol, status").then(({ data }: { data: { symbol: string; status: string }[] | null }) => setPositions([...new Set((data ?? []).filter((p) => p.status === "open").map((p) => p.symbol.toUpperCase()))]));
    if (source === "smart" && !smart) void supabase.functions.invoke("smart-money", { body: { action: "lists" } }).then(({ data }) => setSmart((data?.lists ?? {}) as SmartLists));
  }, [source, positions.length, smart]);

  const nextBy = useMemo(() => new Map(sp.map((r) => [r.symbol.toUpperCase(), r.next_report ?? null])), [sp]);
  const views = useMemo(() => {
    const m = new Map<string, ViewStock>();
    for (const s of stocks) {
      const sym = s.symbol.toUpperCase(), st = stages.get(sym), f = st?.features;
      m.set(sym, {
        symbol: sym, company: s.companyName, industry: s.sector, price: s.price, dollarVol: s.avgDollarVolume, change1d: s.return1d,
        rs: Object.fromEntries(PERIODS.map((p) => [p, rsOf(s, p)])), rsNh20: !!s.rsNh20d, rsNh6m: !!s.rsNh6m,
        nhDays: nhDays.get(s.symbol) ?? null, stage: st?.stage ?? null, fromHigh: typeof f?.pctFrom52wHigh === "number" ? f.pctFrom52wHigh : null,
        ema21Pct: typeof f?.dly?.ema21Pct === "number" ? f.dly.ema21Pct : null, nextReport: nextBy.get(sym) ?? null, fundsAdding: fundView(sponsors.get(sym))?.trend === "adding",
      });
    }
    return m;
  }, [stocks, stages, nhDays, nextBy, sponsors]);
  const allViews = useMemo(() => [...views.values()], [views]);
  const rating = useMemo(() => ratingsFor(allViews, settings.period), [allViews, settings.period]);

  const saved = (k: string) => store.raw<{ at: string; symbols: string[] } | null>(k, null);
  const baseList = useMemo((): { symbols: string[]; note?: string } => {
    const all = allViews.map((v) => v.symbol);
    switch (source) {
      case "rs": case "highs": return { symbols: all };
      case "leaders": { const x = saved("chartview-list-leaders"); return x ? { symbols: x.symbols, note: `Built ${new Date(x.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} — open the Leaders shortlist to rebuild it` } : { symbols: [], note: "Open the Leaders shortlist once; the chart view then walks through the list it builds." }; }
      case "industry": { const x = saved("chartview-list-industry"); return x ? { symbols: x.symbols, note: `Built ${new Date(x.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} — open Industry leaders to rebuild it` } : { symbols: [], note: "Open Industry leaders once; the chart view then walks through each industry's leader." }; }
      case "funds": return { symbols: [...sponsors.entries()].map(([s, r]) => ({ s, f: fundView(r) })).filter((x) => x.f?.trend === "adding" || x.f?.trend === "new").sort((a, b) => (b.f!.pct ?? 999) - (a.f!.pct ?? 999)).map((x) => x.s), note: sponsors.size ? undefined : "No fund numbers yet — Fill missing data fetches them." };
      case "insiders": return { symbols: [...insiders.entries()].filter(([, i]) => i.buyers > 0).sort((a, b) => Number(b[1].cluster) - Number(a[1].cluster) || b[1].value - a[1].value).map(([s]) => s) };
      case "smart": return smart ? { symbols: backedLeaders(signalsBySymbol(smart, sponsors), new Map(allViews.map((v) => [v.symbol, { rating: rating.get(v.symbol) ?? null, company: v.company, industry: v.industry }])), 0).map((b) => b.symbol) } : { symbols: [], note: "Loading the smart-money lists…" };
      case "portfolio": return { symbols: positions };
    }
  }, [source, allViews, sponsors, insiders, smart, positions, rating]);
  const rows = useMemo(() => {
    const r = applySettings(baseList.symbols, views, settings, rating, new Date().toISOString().slice(0, 10));
    const needle = q.trim().toUpperCase();
    return needle ? r.filter((x) => x.symbol.startsWith(needle) || (x.company ?? "").toUpperCase().includes(needle)) : r;
  }, [baseList, views, settings, rating, q]);

  // ---- position in the list ----
  const [sym, setSym] = useState<string | null>(() => store.raw("cv-sym", null));
  const idx = Math.max(0, rows.findIndex((r) => r.symbol === sym));
  const cur = rows[idx] ?? null;
  useEffect(() => { if (cur && cur.symbol !== sym) setSym(cur.symbol); }, [cur, sym]);
  useEffect(() => { if (sym) store.set("cv-sym", sym); }, [sym]);
  const [seen, setSeen] = useState<Set<string>>(() => { const x = store.raw<{ d: string; s: string[] }>("cv-seen", { d: "", s: [] }); return new Set(x.d === new Date().toISOString().slice(0, 10) ? x.s : []); });
  useEffect(() => { if (!sym) return; setSeen((s) => { if (s.has(sym)) return s; const n = new Set(s); n.add(sym); store.set("cv-seen", { d: new Date().toISOString().slice(0, 10), s: [...n] }); return n; }); }, [sym]);
  const go = useCallback((d: number, section = false) => {
    if (!rows.length) return;
    let i = idx;
    if (section) { const g = rows[idx]?.industry; i = d > 0 ? rows.findIndex((r, k) => k > idx && r.industry !== g) : (() => { let k = idx - 1; const pg = rows[k]?.industry; while (k > 0 && rows[k - 1].industry === pg) k--; return k; })(); if (i < 0) i = d > 0 ? rows.length - 1 : 0; }
    else i = Math.max(0, Math.min(rows.length - 1, idx + d));
    setSym(rows[i].symbol);
  }, [rows, idx]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input,textarea,select,[role=dialog]") || picker) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); go(e.key === "ArrowDown" ? 1 : -1, e.shiftKey); }
      else if (e.key === "Enter" && cur) openChart(cur.symbol);
      else if ((e.key === "t" || e.key === "T") && cur) window.open(`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(cur.symbol)}`, "_blank", "noopener");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, cur, picker]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.querySelector(`[data-sym="${cur?.symbol}"]`)?.scrollIntoView({ block: "nearest" }); }, [cur?.symbol]);

  const chips = activeChips(settings, DEFAULTS[source]);
  const srcLabel = SOURCES.find((s) => s.key === source)!.label;
  const list = (
    <aside className={`flex w-[300px] shrink-0 flex-col border-border bg-background ${side === "left" ? "border-e" : "border-s"}`}>
      <div className="space-y-2 border-b border-border p-2.5">
        <button onClick={() => setPicker(true)} className="flex w-full items-center gap-2 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 text-start text-[13px]">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">List</span><b className="truncate">{srcLabel}</b>{settings.period !== "overall" && <span className="text-[11px] text-muted-foreground">· {settings.period.toUpperCase()}</span>}<ChevronDown size={13} className="text-muted-foreground" /><Settings2 size={13} className="ms-auto text-muted-foreground" />
        </button>
        {chips.length > 0 && <div className="flex flex-wrap gap-1">{chips.map((c) => <button key={c.key} onClick={() => set(c.key, cleared(c.key))} className="rounded-full bg-muted px-2 py-0.5 text-[11px] hover:bg-muted/70" title="Remove">{c.label} ×</button>)}</div>}
        <label className="flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-[12px]"><Search size={12} className="text-muted-foreground" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${rows.length} stocks…`} className="w-full bg-transparent outline-none" /></label>
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span>Sort</span>
          <select value={settings.sort} onChange={(e) => set("sort", e.target.value as ListSettings["sort"])} className="h-6 rounded border border-border bg-background px-1 text-[11px] text-foreground">
            <option value="list">list order</option><option value="rating">RS rating</option><option value="change">today's change</option><option value="symbol">A–Z</option>
          </select>
          <span>Sections</span>
          <select value={settings.sections} onChange={(e) => set("sections", e.target.value as ListSettings["sections"])} className="h-6 rounded border border-border bg-background px-1 text-[11px] text-foreground">
            <option value="industry">industry</option><option value="none">none</option>
          </select>
        </div>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
        {baseList.note && <p className="px-3 py-2 text-[11px] text-muted-foreground">{baseList.note}</p>}
        {rows.length === 0 && !baseList.note && <p className="px-3 py-4 text-[12px] text-muted-foreground">No stock passes these settings. Remove a chip above or open the list settings.</p>}
        {rows.map((r, i) => (
          <div key={r.symbol}>
            {settings.sections === "industry" && (i === 0 || rows[i - 1].industry !== r.industry) && <p className="sticky top-0 z-[1] flex justify-between bg-background/95 px-3 pb-0.5 pt-2 text-[10px] uppercase tracking-wider text-muted-foreground"><span className="truncate">{r.industry ?? "Other"}</span></p>}
            <button data-sym={r.symbol} onClick={() => setSym(r.symbol)}
              className={`grid w-full grid-cols-[64px_1fr_30px_52px] items-center gap-1.5 border-s-2 px-3 py-1 text-start ${r.symbol === cur?.symbol ? "border-primary bg-primary/10" : "border-transparent hover:bg-muted/40"}`}>
              <span className={`font-mono text-[12.5px] font-semibold ${seen.has(r.symbol) && r.symbol !== cur?.symbol ? "text-muted-foreground" : ""}`}>{r.symbol}</span>
              <span className="truncate text-[11px] text-muted-foreground">{r.company}</span>
              <span className="rounded bg-muted text-center font-mono text-[11px]">{r.rating ?? "—"}</span>
              <span className="text-end font-mono text-[11.5px]" style={{ color: tone(r.change1d) }}>{pct(r.change1d)}</span>
            </button>
          </div>
        ))}
      </div>
      <p className="flex justify-between border-t border-border px-3 py-1.5 text-[10.5px] text-muted-foreground"><span>{rows.length ? `${idx + 1} of ${rows.length}` : "—"} · {seen.size} viewed today</span><span>↑ ↓ · ⇧↓ next section</span></p>
    </aside>
  );

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-background">
      <header className="flex items-center gap-3 border-b border-border px-3 py-2">
        <h1 className="font-['Syne',sans-serif] text-lg font-bold tracking-tight">RS Alpha</h1>
        <div className="inline-flex rounded-md border border-border p-0.5 text-[12px]">
          <button onClick={onExit} className="flex items-center gap-1 rounded px-2.5 py-1 text-muted-foreground hover:text-foreground"><Table2 size={13} />Table</button>
          <span className="flex items-center gap-1 rounded bg-primary/15 px-2.5 py-1 font-semibold text-primary"><BarChart3 size={13} />Chart view</span>
        </div>
        <div className="inline-flex rounded-md border border-border p-0.5 text-[12px]">
          <button onClick={() => setSide("left")} aria-pressed={side === "left"} className={`flex items-center gap-1 rounded px-2 py-1 ${side === "left" ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}><PanelLeft size={13} />List left</button>
          <button onClick={() => setSide("right")} aria-pressed={side === "right"} className={`flex items-center gap-1 rounded px-2 py-1 ${side === "right" ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}>List right<PanelRight size={13} /></button>
        </div>
        <span className="ms-auto hidden text-[11px] text-muted-foreground lg:inline">↑ ↓ move · ⇧↓ next section · Enter full chart · T TradingView · Esc drops a drawing tool</span>
        <button onClick={onExit} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Back to the table"><X size={16} /></button>
      </header>
      <div className={`flex min-h-0 flex-1 ${side === "right" ? "flex-row-reverse" : ""}`}>
        {list}
        {cur ? <StockPane key={cur.symbol} row={cur} prev={rows[idx - 1]?.symbol ?? null} next={rows[idx + 1]?.symbol ?? null} onGo={go} />
          : <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Pick a list on the {side}.</div>}
      </div>
      {picker && <ListPicker source={source} settings={settings} setups={setups} count={(s, st) => applySettings(s === source ? baseList.symbols : s === "rs" || s === "highs" ? allViews.map((v) => v.symbol) : baseList.symbols, views, st, s === source ? rating : ratingsFor(allViews, st.period), new Date().toISOString().slice(0, 10)).length}
        onClose={() => setPicker(false)}
        onApply={(s, st) => { setSource(s); store.set(`cv-set-${s}`, st); setSettings(st); setPicker(false); }}
        onSaveSetup={(name, s, st) => { const n = [...setups.filter((x) => x.name !== name), { name, source: s, settings: st }]; setSetups(n); store.set("cv-setups", n); }}
        onDeleteSetup={(name) => { const n = setups.filter((x) => x.name !== name); setSetups(n); store.set("cv-setups", n); }} />}
    </div>
  );
}

/** The list picker: lists on the left, the chosen list's settings on the right. */
function ListPicker({ source, settings, setups, count, onClose, onApply, onSaveSetup, onDeleteSetup }: {
  source: SourceKey; settings: ListSettings; setups: Setup[]; count: (s: SourceKey, st: ListSettings) => number;
  onClose: () => void; onApply: (s: SourceKey, st: ListSettings) => void; onSaveSetup: (name: string, s: SourceKey, st: ListSettings) => void; onDeleteSetup: (name: string) => void;
}) {
  const [src, setSrc] = useState<SourceKey>(source);
  const [st, setSt] = useState<ListSettings>(settings);
  const pick = (s: SourceKey) => { setSrc(s); setSt(s === source ? settings : store.get(`cv-set-${s}`, DEFAULTS[s])); };
  const up = <K extends keyof ListSettings>(k: K, v: ListSettings[K]) => setSt((p) => ({ ...p, [k]: v }));
  const [name, setName] = useState("");
  const n = src === source ? count(src, st) : null;
  const seg = <T extends string>(k: keyof ListSettings, opts: [T, string][]) => (
    <div className="inline-flex overflow-hidden rounded-md border border-border">{opts.map(([v, l]) => <button key={v} onClick={() => up(k, v as never)} className={`px-2 py-0.5 text-[11.5px] ${st[k] === v ? "bg-primary/15 font-semibold text-primary" : "text-muted-foreground hover:text-foreground"}`}>{l}</button>)}</div>
  );
  const num = (k: keyof ListSettings, label: string, unit: string, step: number, max: number) => (
    <label className="block"><span className="mb-1 flex justify-between text-[11px] text-muted-foreground"><span>{label}</span><b className="font-mono text-foreground">{Number(st[k]) ? `${st[k]}${unit}` : "off"}</b></span>
      <input type="range" min={0} max={max} step={step} value={Number(st[k])} onChange={(e) => up(k, Number(e.target.value) as never)} className="w-full accent-[hsl(var(--primary))]" /></label>
  );
  const groups = [...new Set(SOURCES.map((s) => s.group))];
  return (
    <div className="fixed inset-0 z-50 bg-black/40" onClick={onClose} role="dialog" aria-label="Choose a list">
      <div className="absolute left-3 top-14 grid w-[min(720px,calc(100vw-24px))] grid-cols-[220px_1fr] overflow-hidden rounded-xl border border-border bg-card shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="max-h-[78vh] overflow-y-auto border-e border-border p-2">
          {groups.map((g) => <div key={g}><p className="px-2 pb-1 pt-2 text-[10px] uppercase tracking-wider text-muted-foreground">{g}</p>
            {SOURCES.filter((s) => s.group === g).map((s) => <button key={s.key} onClick={() => pick(s.key)} title={s.help} className={`block w-full rounded-md px-2 py-1.5 text-start text-[12.5px] ${src === s.key ? "bg-primary/15 text-primary" : "hover:bg-muted"}`}>{s.label}</button>)}</div>)}
          {setups.length > 0 && <><p className="px-2 pb-1 pt-3 text-[10px] uppercase tracking-wider text-muted-foreground">Saved setups</p>
            {setups.map((s) => <div key={s.name} className="group flex items-center"><button onClick={() => onApply(s.source, s.settings)} className="flex-1 rounded-md px-2 py-1.5 text-start text-[12.5px] hover:bg-muted"><Star size={11} className="me-1 inline text-amber-400" />{s.name}</button><button onClick={() => onDeleteSetup(s.name)} className="px-1 text-muted-foreground opacity-0 group-hover:opacity-100" aria-label={`Delete ${s.name}`}><X size={12} /></button></div>)}</>}
        </div>
        <div className="max-h-[78vh] space-y-3 overflow-y-auto p-4">
          <p className="text-[12px] text-muted-foreground">{SOURCES.find((s) => s.key === src)!.help}</p>
          <div><p className="mb-1 text-[11px] text-muted-foreground">RS period (for the rating)</p>{seg("period", [["overall", "Overall"], ["1d", "1D"], ["1w", "1W"], ["1m", "1M"], ["3m", "3M"], ["6m", "6M"]])}</div>
          {num("minRs", "Minimum RS rating", "+", 5, 95)}
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <div><p className="mb-1 text-[11px] text-muted-foreground">RS line new high before price</p>{seg("rsNh", [["off", "Off"], ["20d", "20D"], ["6m", "6M"], ["any", "Any"]])}</div>
            <div><p className="mb-1 text-[11px] text-muted-foreground">New 52-week high within</p>{seg("nh52", [["off", "Off"], ["1w", "1W"], ["1m", "1M"], ["3m", "3M"]])}</div>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-3">
            {num("minPrice", "Min price", "$", 5, 100)}
            {num("minDollarVolM", "Min avg $ volume", "M", 5, 200)}
            {num("maxFromHigh", "Max below the 52-week high", "%", 5, 50)}
            {num("near21", "Within ±% of the 21-day EMA", "%", 1, 15)}
            {num("hideReportingDays", "Hide stocks reporting within", " days", 1, 14)}
          </div>
          <div className="flex flex-wrap gap-4 text-[12.5px]">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={st.stage2} onChange={(e) => up("stage2", e.target.checked)} />Stage 2 only</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={st.fundsAdding} onChange={(e) => up("fundsAdding", e.target.checked)} />Funds adding (13F)</label>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <span className="text-[12px] text-muted-foreground">{n != null ? `${n} stocks match` : ""}</span>
            <button onClick={() => setSt(DEFAULTS[src])} className="text-[12px] text-muted-foreground hover:text-foreground">Reset</button>
            <span className="flex-1" />
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Setup name" className="h-7 w-32 rounded-md border border-border bg-background px-2 text-[12px]" />
            <button disabled={!name.trim()} onClick={() => { onSaveSetup(name.trim(), src, st); setName(""); }} className="h-7 rounded-md border border-border px-2.5 text-[12px] disabled:opacity-40"><Star size={11} className="me-1 inline" />Save as setup</button>
            <button onClick={() => onApply(src, st)} className="h-7 rounded-md bg-primary px-3 text-[12px] font-semibold text-primary-foreground">Show list</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The middle and right side: header, key numbers, the chart, and the story tabs. */
function StockPane({ row, prev, next, onGo }: { row: ViewRow; prev: string | null; next: string | null; onGo: (d: number) => void }) {
  const symbol = row.symbol;
  const [bars, setBars] = useState<Bars | null>(null);
  const [spy, setSpy] = useState<Bars | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "none">("loading");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [earn, setEarn] = useState<EarnRow[]>([]);
  const [news, setNews] = useState<NewsItem[] | null>(null);
  const [tab, setTab] = useState<"story" | "earnings" | "news">(() => store.raw("cv-tab", "story"));
  // the company's reports (for P/E), asked for only once the list rests on a stock for a moment
  const [lensSym, setLensSym] = useState<string | null>(null);
  useEffect(() => { const h = window.setTimeout(() => setLensSym(row.symbol), 900); return () => window.clearTimeout(h); }, [row.symbol]);
  const { data: lens, error: lensErr } = useFundamentalsLens(lensSym);
  const pe = useMemo(() => (lens?.symbol === row.symbol ? peFromLens(lens) : null), [lens, row.symbol]);
  useEffect(() => store.set("cv-tab", tab), [tab]);
  const [dark, setDark] = useState<ProLevel[]>([]);
  const onDark = useCallback((l: { price: number; label: string }[]) => setDark(l.map((x) => ({ ...x, color: "hsl(265 70% 65%)" }))), []);

  useEffect(() => {
    let live = true;
    void getStockBars("SPY").then((b) => { if (live) setSpy(b); });
    void getStockBars(symbol).then(async (b) => {
      if (!live) return;
      if (b?.c.length) { setBars(b); setState("ready"); }
      // a short pause before downloading or asking for live data, so holding ↓ doesn't fire requests for every stock passed
      await new Promise((r) => setTimeout(r, 450));
      if (!live) return;
      const full = await getStockBars(symbol, true);
      if (live) { setBars(full); setState(full ? "ready" : "none"); }
    });
    const t = window.setTimeout(() => {
      void supabase.functions.invoke("portfolio-live", { body: { symbols: [symbol] } }).then(({ data }) => {
        if (!live) return;
        const n = data?.news?.[symbol];
        setQuote(data?.quotes?.[symbol] ?? null);
        setEarn(Array.isArray(data?.earnings?.[symbol]?.rows) ? data.earnings[symbol].rows : []);
        setNews(Array.isArray(n) ? n : Array.isArray(n?.items) ? n.items : []);
      }).catch(() => { if (live) setNews([]); });
    }, 600);
    // keep today's candle moving: the price every 20 seconds while the market is open (quotes only)
    const poll = window.setInterval(() => {
      if (document.hidden) return;
      const ny = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" })), mins = ny.getHours() * 60 + ny.getMinutes();
      if (ny.getDay() === 0 || ny.getDay() === 6 || mins < 570 || mins > 965) return;
      void supabase.functions.invoke("portfolio-live", { body: { symbols: [symbol], parts: ["quotes"], force: true } }).then(({ data }) => {
        const q = data?.quotes?.[symbol]; if (live && q?.price != null) setQuote((o) => ({ ...(o ?? {}), ...q }));
      }).catch(() => {});
    }, 20_000);
    return () => { live = false; window.clearTimeout(t); window.clearInterval(poll); };
  }, [symbol]);

  // the saved daily bars end at the last close: add or update today's candle from the live quote
  const liveBars = useMemo(() => withLiveCandle(bars, quote), [bars, quote]);
  const last = bars?.c.at(-1) ?? null;
  const price = quote?.price ?? last, base = quote?.price != null ? quote.prevClose : bars && bars.c.length > 1 ? bars.c[bars.c.length - 2] : null;
  const chg = price != null && base ? (price / base - 1) * 100 : null;
  const t = technicals(bars, spy, price);
  const plan = nextEarnings(earn);
  const reports = pastReports(earn, bars);
  const today = new Date().toISOString().slice(0, 10);
  const markers: ProMarker[] = earn.filter((e) => e.date <= today && hasReportedEarnings(e)).map((e) => ({ date: e.date, label: "E", title: `Earnings ${e.date}` }));
  const link = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[12px] hover:text-primary";

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col px-3 pt-2">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
          <div className="min-w-0">
            <p className="truncate text-[11px] font-semibold uppercase tracking-widest text-primary">{row.industry ?? "—"}</p>
            <p className="flex items-baseline gap-2"><span className="font-mono text-2xl font-bold">{symbol}</span><span className="truncate text-sm text-muted-foreground">{row.company}</span></p>
          </div>
          <p className="pb-1 font-mono"><span className="text-lg">{price != null ? price.toFixed(2) : "—"}</span> <span style={{ color: tone(chg) }}>{pct(chg, 2)}</span></p>
          <div className="ms-auto flex flex-wrap gap-1.5 pb-1">
            <a href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(symbol)}`} target="_blank" rel="noreferrer" className={link}><ExternalLink size={12} />TradingView</a>
            <Link to={`/lens?symbol=${symbol}`} className={link}><GraduationCap size={12} />Fundamentals</Link>
            <Link to={`/minervini?symbol=${symbol}`} className={link}><Trophy size={12} />Minervini</Link>
            <Link to={`/portfolio?add=${symbol}`} className={`${link} border-primary/40 bg-primary/10 text-primary`}><Briefcase size={12} />Portfolio</Link>
          </div>
        </div>
        <div className="mt-1.5 grid grid-cols-4 overflow-hidden rounded-lg border border-border bg-card text-[11px] sm:grid-cols-7">
          {[
            ["RS rating", String(row.rating ?? "—"), t?.rs?.newHigh ? "RS line at a new high" : t?.rs ? `RS line ${pct(t.rs.fromHigh)} from high` : ""],
            ["Stage", row.stage != null ? String(row.stage) : "—", ""],
            ["vs 21-day EMA", pct(t?.vsEma21), t?.ema21 != null ? t.ema21.toFixed(2) : ""],
            ["From 52-week high", pct(t?.fromHigh), t?.high52 != null ? `high ${t.high52.toFixed(2)}` : ""],
            ["ATR", t?.atrPct != null ? `${t.atrPct.toFixed(1)}%` : "—", ""],
            ["P/E", pe ? (pe.current != null ? fmtPe(pe.current) : (pe.points.at(-1)?.eps ?? 1) <= 0 ? "loss" : "—") : lensErr ? "—" : "…", pe?.current != null && pe.industry != null ? `industry ${fmtPe(pe.industry)}${pe.peers != null ? ` · peers ${fmtPe(pe.peers)}` : ""}` : pe?.peers != null ? `peers ${fmtPe(pe.peers)}` : ""],
            ["Next report", plan ? new Date(`${plan.date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : row.nextReport ? row.nextReport.slice(5) : "—", plan ? bellText(plan.bell) : ""],
          ].map(([k, v, sub]) => <div key={k} className="border-e border-border px-2.5 py-1.5 last:border-e-0"><p className="text-muted-foreground">{k}</p><p className="font-mono text-[14px]">{v}</p>{sub && <p className="truncate text-[10px] text-muted-foreground">{sub}</p>}</div>)}
        </div>
        <div className="mt-2 flex min-h-0 flex-1 flex-col rounded-lg border border-border bg-card p-1.5">
          {state === "ready" && bars ? <ProChart symbol={symbol} daily={liveBars ?? bars} spy={spy} markers={markers} levels={dark} pe={pe} className="h-full" />
            : <p className="m-auto flex items-center gap-2 text-sm text-muted-foreground">{state === "none" ? `No daily prices for ${symbol}.` : <><Loader2 size={14} className="animate-spin" />Loading prices…</>}</p>}
        </div>
        <div className="flex items-center gap-3 py-1.5 text-[12px] text-muted-foreground">
          <button onClick={() => onGo(-1)} disabled={!prev} className="flex items-center gap-1 disabled:opacity-30"><ArrowUp size={13} />previous: <b className="font-mono text-foreground">{prev ?? "—"}</b></button>
          <span className="flex-1" />
          <button onClick={() => onGo(1)} disabled={!next} className="flex items-center gap-1 disabled:opacity-30">next: <b className="font-mono text-foreground">{next ?? "—"}</b><ArrowDown size={13} /></button>
        </div>
      </div>
      <aside className="hidden w-[380px] shrink-0 flex-col border-s border-border xl:flex">
        <div className="flex border-b border-border px-2">
          {([["story", "Who's behind it"], ["earnings", "Earnings"], ["news", "News"]] as const).map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-2.5 py-2 text-[12.5px] ${tab === k ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{l}</button>)}
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {tab === "story" && <><WhoStats symbol={symbol} price={price} auto={false} compact /><WhoIsBehind symbol={symbol} price={price} onDarkLevels={onDark} auto={false} compact /></>}
          {tab === "earnings" && (
            <div className="space-y-2 text-[12.5px]">
              {plan ? <p>Next report <b>{plan.date}</b>, {bellText(plan.bell)} — {plan.sessionsLeft <= 0 ? "already in the price" : `${plan.sessionsLeft} session${plan.sessionsLeft === 1 ? "" : "s"} away`}.</p> : <p className="text-muted-foreground">{news === null ? "Loading…" : "No upcoming report date yet."}</p>}
              {reports.length > 0 && <table className="w-full text-[12px]"><thead className="text-[10.5px] text-muted-foreground"><tr className="text-end"><th className="text-start font-medium">Report</th><th className="font-medium">EPS vs est.</th><th className="font-medium">Sales</th><th className="font-medium">Gap</th><th className="font-medium">Day</th></tr></thead>
                <tbody>{reports.map((r) => <tr key={r.date} className="border-t border-border/50 text-end"><td className="py-1 text-start font-mono">{r.date.slice(2)}</td><td className="font-mono" style={{ color: tone(r.epsSurprisePct) }}>{pct(r.epsSurprisePct, 0)}</td><td className="font-mono" style={{ color: tone(r.revSurprisePct) }}>{pct(r.revSurprisePct)}</td><td className="font-mono" style={{ color: tone(r.gapPct) }}>{pct(r.gapPct)}</td><td className="font-mono" style={{ color: tone(r.dayPct) }}>{pct(r.dayPct)}</td></tr>)}</tbody></table>}
            </div>
          )}
          {tab === "news" && (news === null ? <p className="text-sm text-muted-foreground">Loading…</p> : news.length === 0 ? <p className="text-sm text-muted-foreground">No news in the last 10 days.</p>
            : <ul className="divide-y divide-border/60">{news.slice(0, 12).map((n, i) => <li key={i} className="py-1.5"><a href={n.url} target="_blank" rel="noreferrer" className="text-[12.5px] hover:text-primary">{n.headline}</a><p className="text-[10.5px] text-muted-foreground">{n.source}</p></li>)}</ul>)}
        </div>
      </aside>
    </div>
  );
}

/** Today's candle from a live quote (Yahoo: time, open, high, low, price, volume) on top of the saved daily bars. */
export function withLiveCandle(b: Bars | null, q: { time?: number | null; open?: number | null; price?: number | null; dayHigh?: number | null; dayLow?: number | null; volume?: number | null } | null): Bars | null {
  if (!b || !b.d.length || !q?.price || !q.time) return b;
  const d = new Date(q.time * 1000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const lastD = b.d[b.d.length - 1];
  if (d < lastD) return b;
  const o = q.open ?? (d === lastD ? b.o[b.o.length - 1] : b.c[b.c.length - 1]);
  const h = Math.max(q.dayHigh ?? q.price, q.price, o), l = Math.min(q.dayLow ?? q.price, q.price, o), v = q.volume ?? 0;
  if (d === lastD) {
    const n = b.d.length - 1;
    return { d: b.d, o: b.o.map((x, i) => (i === n ? o : x)), h: b.h.map((x, i) => (i === n ? h : x)), l: b.l.map((x, i) => (i === n ? l : x)), c: b.c.map((x, i) => (i === n ? q.price! : x)), v: b.v.map((x, i) => (i === n ? Math.max(x, v) : x)) };
  }
  return { d: [...b.d, d], o: [...b.o, o], h: [...b.h, h], l: [...b.l, l], c: [...b.c, q.price], v: [...b.v, v] };
}
