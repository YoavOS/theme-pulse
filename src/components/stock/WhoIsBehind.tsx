import { useEffect, useMemo, useState } from "react";
import { useEquibles } from "@/lib/equibles";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Eye, Loader2, Minus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { CHART } from "@/components/lens/QuarterlyChart";
import { BIG_PART, findings, headline, money, shortDate, type Finding, type SmartStock, type Tone } from "@/lib/whoIsBehind";
import { AnalystBars, DarkLadder, FundBars, InsiderTimeline, Meter, MoveRange, OwnershipReadings, ShortArea, SplitBar } from "@/components/stock/WhoVisuals";
import { adjacentFundQuarters, fundOwnership, type FilingEvent } from "../../../supabase/functions/_shared/smartParse";

/**
 * "Who's behind it": funds, insiders, short sellers, options traders, the dark pool, analysts and the
 * last earnings call — each as a card with a sentence, a picture and its details.
 * Funds, insiders, short interest and company filings load with the panel (Equibles + Massive);
 * options, dark pool, analysts and the call brief load when asked, because Tradytics allows 50 requests a day.
 * Every part is saved for as long as it can change, so opening the stock again costs nothing.
 */
const AREA: Record<Finding["area"], string> = { funds: "Funds", insiders: "Insiders", shorts: "Short sellers", options: "Options", dark: "Dark pool", analysts: "Analysts", call: "Last earnings call", events: "Company news" };
const FIRST = ["owners", "insiders", "shorts", "events"] as const;
const LATER = ["options", "analysts", "brief"] as const;

export function ToneIcon({ t, size = 14 }: { t: Tone; size?: number }) {
  if (t === "up") return <ArrowUpRight size={size} style={{ color: CHART.positive }} aria-label="supportive" />;
  if (t === "down") return <ArrowDownRight size={size} style={{ color: CHART.negative }} aria-label="against" />;
  if (t === "watch") return <Eye size={size} className="text-amber-500" aria-label="worth watching" />;
  return <Minus size={size} className="text-muted-foreground" aria-label="neutral" />;
}

async function load(symbol: string, parts: readonly string[]): Promise<SmartStock> {
  const { data, error } = await supabase.functions.invoke("smart-money", { body: { action: "stock", symbol, parts } });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const detail = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) : null;
    throw Object.assign(new Error(detail?.error ?? error.message), { setupNeeded: !!detail?.setupNeeded });
  }
  return data as SmartStock;
}

// One copy per stock for every part of the app that shows it (the panel's top stats and its cards).
const cache = new Map<string, { at: number; data: SmartStock; full: boolean }>();
const inflight = new Map<string, Promise<SmartStock>>();
const listeners = new Map<string, Set<(d: SmartStock) => void>>();
function publish(sym: string, data: SmartStock, full: boolean) {
  const old = cache.get(sym);
  const parts = { ...data.parts };
  for (const part of Object.keys(parts) as (keyof SmartStock["parts"])[]) {
    const saved = old?.data.parts[part], incoming = parts[part];
    if (saved && (!incoming || saved.fetchedAt > incoming.fetchedAt)) Object.assign(parts,{ [part]:saved });
  }
  const combined = { ...data,parts };
  cache.set(sym,{ at:Date.now(),data:combined,full:full || !!old?.full });
  listeners.get(sym)?.forEach(f => f(combined));
  return combined;
}
function fetchShared(sym: string, parts: readonly string[]) {
  const key = `${sym}|${parts.join(",")}`;
  let p = inflight.get(key);
  if (!p) { p = load(sym, parts).then(d => publish(sym,d,parts === FIRST)).finally(() => inflight.delete(key)); inflight.set(key, p); }
  return p;
}

/** The chart needs filings even when its smart-money sidebar is closed. */
export function useChartFilings(symbol: string, enabled: boolean, refreshOwners: boolean) {
  const [filings, setFilings] = useState<FilingEvent[]>(() => cache.get(symbol)?.data.parts.events?.data ?? []);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const update = (data: SmartStock) => { if (live) setFilings(data.parts.events?.data ?? []); };
    const set = listeners.get(symbol) ?? new Set(); set.add(update); listeners.set(symbol,set);
    const timer = window.setTimeout(async () => {
      const existing = cache.get(symbol)?.data ?? await fetchShared(symbol,[]).catch(() => null);
      if (!live) return;
      if (existing) update(existing);
      const parts = [];
      const filingDate = existing?.parts.events?.fetchedAt;
      if (!filingDate || Date.now() - Date.parse(filingDate) >= 864e5) parts.push("events");
      if (refreshOwners && existing?.parts.owners && existing.parts.owners.data.v !== 3) parts.push("owners");
      if (parts.length) void fetchShared(symbol,parts).catch(() => null);
    },850);
    return () => { live = false; window.clearTimeout(timer); set.delete(update); };
  },[symbol,enabled,refreshOwners]);
  return filings;
}

/** The smart-money parts of one stock, shared by every component that asks for the same symbol. */
export function useSmartStock(symbol: string, auto = true) {
  const [data, setData] = useState<SmartStock | null>(() => cache.get(symbol)?.data ?? null);
  const [state, setState] = useState<"loading" | "ready" | "more" | "error">(cache.has(symbol) ? "ready" : "loading");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const on = (d: SmartStock) => { if (live) { setData(d); setState("ready"); } };
    const set = listeners.get(symbol) ?? new Set(); set.add(on); listeners.set(symbol, set);
    const c = cache.get(symbol);
    if (c && Date.now() - c.at < 10 * 60_000 && (c.full || !auto)) { setData(c.data); setState("ready"); }
    else {
      setData(null); setState("loading"); setError(null);
      fetchShared(symbol, auto ? FIRST : []).catch((e) => { if (live) { setState("error"); setError((e as { setupNeeded?: boolean }).setupNeeded ? "This part needs one restart of Theme Pulse (Stop, then Start) to install its tables." : "Couldn't reach the smart-money data right now."); } });
    }
    return () => { live = false; set.delete(on); };
  }, [symbol, auto]);
  const first = () => { setState("more"); fetchShared(symbol, FIRST).catch(() => setState("ready")); };
  const canFirst = !!data && (FIRST.some((p) => !data.parts[p]) || data.parts.owners?.data.v !== 3);
  const more = () => { setState("more"); fetchShared(symbol, LATER).catch(() => setState("ready")); };
  const missingLater = data ? LATER.filter((p) => !data.parts[p]) : [];
  const canMore = missingLater.length > 0 && data?.keys?.tradytics !== false;
  return { data, state, error, more, canMore, first, canFirst };
}

function MoreButton({ s }: { s: ReturnType<typeof useSmartStock> }) {
  if (s.canFirst) return (
    <div className="flex flex-wrap items-center gap-2">
      <button onClick={s.first} disabled={s.state === "more"} className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 text-[12px] text-primary hover:bg-primary/20 disabled:opacity-60">
        {s.state === "more" && <Loader2 size={12} className="animate-spin" />}Load funds, insiders and short interest
      </button>
      <span className="text-[11px] text-muted-foreground">about 4 of today's 100 Equibles requests; saved for days</span>
    </div>
  );
  if (!s.canMore) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button onClick={s.more} disabled={s.state === "more"} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-[12px] hover:text-primary disabled:opacity-60">
        {s.state === "more" && <Loader2 size={12} className="animate-spin" />}Add options, dark pool, analysts and the last earnings call
      </button>
      <span className="text-[11px] text-muted-foreground">uses 3–5 of today's 50 Tradytics requests; saved afterwards</span>
    </div>
  );
}

/** The panel's top grid in "Who's behind it" mode: the institutional numbers at a glance. */
export function WhoStats({ symbol, price, auto = true, compact = false }: { symbol: string; price: number | null; auto?: boolean; compact?: boolean }) {
  const s = useSmartStock(symbol, auto);
  const d = s.data, p = d?.parts;
  const f = useMemo(() => findings(d, price), [d, price]);
  const head = headline(f);
  const tone = (a: Finding["area"]) => f.find((x) => x.area === a)?.tone ?? "flat";
  if (s.state === "loading") return <p className="flex items-center gap-2 rounded-xl border border-border p-4 text-sm text-muted-foreground"><Loader2 size={13} className="animate-spin" />Reading fund filings, insider trades and short interest…</p>;
  if (s.state === "error") return <p className="rounded-xl border border-border p-4 text-sm text-muted-foreground">{s.error}</p>;
  const o = p?.owners?.data, ins = p?.insiders?.data, sh = p?.shorts?.data, op = p?.options?.data, an = p?.analysts?.data;
  const q = o?.quarters ?? [], last = q.at(-1), prev = q.at(-2);
  const consecutive = !!last && !!prev && adjacentFundQuarters(prev.date,last.date);
  const fundCh = consecutive && last?.funds != null && prev?.funds ? (last.funds / prev.funds - 1) * 100 : null;
  const sp = d?.sponsorship;
  const ownership = fundOwnership(o,sp?.inst_own_pct);
  const lastShort = sh?.history.at(-1);
  const topDark = op?.dark?.levels.slice().sort((a, b) => b.notional - a.notional)[0];
  const unplanned = ins ? ins.trades.filter((t) => t.side === "sell" && !t.plan && Date.parse(t.date) > Date.now() - 90 * 864e5).reduce((a, t) => a + (t.value ?? 0), 0) : 0;
  const cells: { k: string; v: string; sub?: string; t: Tone }[] = [
    { k: "Number of funds", v: last?.funds != null ? last.funds.toLocaleString("en-US") : sp?.filer_count?.toLocaleString("en-US") ?? "—", sub: fundCh != null ? `${fundCh >= 0 ? "+" : ""}${fundCh.toFixed(1)}% vs last quarter` : sp?.filer_delta != null ? `${sp.filer_delta >= 0 ? "+" : ""}${sp.filer_delta} vs last quarter` : undefined, t: "flat" },
    { k: "Reported institutional ownership", v: ownership != null ? `${ownership.toFixed(1)}%` : "Unavailable", sub: consecutive && o?.sharesChangePct != null ? `${o.sharesChangePct >= 0 ? "+" : "−"}${Math.abs(o.sharesChangePct).toFixed(1)}% reported shares vs last quarter` : undefined, t: "flat" },
    { k: "Insiders, 90 days", v: ins ? (ins.buyValue90 ? `+${money(ins.buyValue90)}` : ins.sellValue90 ? `−${money(ins.sellValue90)}` : "none") : "—", sub: ins ? (ins.buyers90 ? `${ins.buyers90} bought${ins.sellers90 ? `, ${ins.sellers90} sold` : ""}` : ins.sellValue90 ? (() => { const top = (ins.people90 ?? []).filter((x) => x.side === "sell" && x.pctOfHolding != null).sort((a, b) => b.pctOfHolding! - a.pctOfHolding!)[0]; return top ? `biggest sale ${top.pctOfHolding! < 1 ? "<1" : top.pctOfHolding!.toFixed(0)}% of a holding${top.plannedShare >= 0.5 ? " (planned)" : ""}` : unplanned ? `${money(unplanned)} not pre-planned` : "all pre-planned sales"; })() : "no open-market trades") : undefined, t: tone("insiders") },
    { k: "Short interest", v: sh?.pctFloat != null ? `${sh.pctFloat.toFixed(1)}% of float` : sp?.short_pct != null ? `${sp.short_pct.toFixed(1)}%` : "—", sub: lastShort ? `${lastShort.daysToCover?.toFixed(1) ?? "—"} days to cover${sh?.changePct != null ? ` · ${sh.changePct >= 0 ? "+" : ""}${sh.changePct.toFixed(0)}%` : ""}` : undefined, t: tone("shorts") },
    { k: "Options expect", v: op?.vol?.expectedMovePct != null ? `±${op.vol.expectedMovePct.toFixed(1)}%` : "—", sub: op?.vol ? `${op.vol.expectedMoveExpiry ? `by ${shortDate(op.vol.expectedMoveExpiry).replace(/, \d{4}$/, "")} · ` : ""}IV rank ${op.vol.ivRank != null ? Math.round(op.vol.ivRank) : "—"}` : "not loaded", t: tone("options") },
    { k: "Biggest dark-pool price", v: topDark ? topDark.price.toFixed(2) : "—", sub: topDark ? `${money(topDark.notional)}${price ? ` · ${((topDark.price / price - 1) * 100).toFixed(1)}% from price` : ""}` : "not loaded", t: "flat" },
    { k: "Analysts", v: an ? `${an.buy} · ${an.hold} · ${an.sell}` : "—", sub: an ? `positive · neutral · negative${an.targetMedian != null && price ? ` · target ${((an.targetMedian / price - 1) * 100).toFixed(0)}%` : ""}` : "not loaded", t: tone("analysts") },
    { k: "Last call tone", v: p?.brief?.data && !("none" in p.brief.data) && p.brief.data.tone != null ? `${Math.round(p.brief.data.tone)}/100` : "—", sub: p?.brief?.data && !("none" in p.brief.data) ? (p.brief.data.callDate ? shortDate(p.brief.data.callDate) : undefined) : "not loaded", t: tone("call") },
  ];
  return (
    <div className="rounded-xl border border-border bg-background/40">
      {head && <p className="border-b border-border/60 px-4 py-2 text-[13px] font-medium">{head}</p>}
      <div className={`grid grid-cols-2 gap-4 p-4 ${compact ? "" : "sm:grid-cols-4"}`}>
        {cells.map((c) => (
          <div key={c.k}>
            <p className="flex items-center gap-1 text-[11px] text-muted-foreground">{c.t !== "flat" && <ToneIcon t={c.t} size={12} />}{c.k}</p>
            <p className="font-mono text-base">{c.v}</p>
            {c.sub && <p className="text-[10.5px] text-muted-foreground">{c.sub}</p>}
          </div>
        ))}
      </div>
      {(s.canMore || s.canFirst) && <div className="border-t border-border/60 px-4 py-2"><MoreButton s={s} /></div>}
    </div>
  );
}

/** The full section: one card per kind of money, with a picture each. */
export function WhoIsBehind({ symbol, price, onDarkLevels, auto = true, compact = false }: { symbol: string; price: number | null; onDarkLevels?: (l: { price: number; label: string }[]) => void; auto?: boolean; compact?: boolean }) {
  const s = useSmartStock(symbol, auto);
  const data = s.data;
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setOpen(null), [symbol]);
  const f = useMemo(() => findings(data, price), [data, price]);
  const head = headline(f);
  const today = new Date().toISOString().slice(0, 10);

  const dark = data?.parts.options?.data?.dark?.levels;
  useEffect(() => {
    if (!onDarkLevels) return;
    const top = (dark ?? []).slice().sort((a, b) => b.notional - a.notional).slice(0, 2);
    onDarkLevels(top.map((l) => ({ price: l.price, label: `dark pool ${money(l.notional)}` })));
  }, [dark, onDarkLevels]);

  const visual = (a: Finding["area"]) => {
    const p = data?.parts;
    if (!p) return null;
    switch (a) {
      case "funds": { const o = p.owners?.data; if (!o) return null; return <div className="space-y-3"><FundBars o={o} />{o.totalBuyers != null && o.totalSellers != null && <SplitBar left={o.totalBuyers} right={o.totalSellers} leftLabel={`${o.totalBuyers.toLocaleString("en-US")} funds added`} rightLabel={`${o.totalSellers.toLocaleString("en-US")} cut or sold`} />}<OwnershipReadings owners={o} /></div>; }
      case "insiders": return p.insiders?.data ? <InsiderTimeline i={p.insiders.data} today={today} /> : null;
      case "shorts": return p.shorts?.data ? <ShortArea s={p.shorts.data} /> : null;
      case "options": { const v = p.options?.data?.vol; if (!v) return null; return <div className="space-y-3"><MoveRange v={v} price={price} />{v.ivRank != null && <Meter v={v.ivRank} label="Option prices vs their past year (IV rank)" lowText="cheap" highText="expensive" />}</div>; }
      case "dark": return p.options?.data?.dark ? <DarkLadder levels={p.options.data.dark.levels} price={price} /> : null;
      case "analysts": return p.analysts?.data ? <AnalystBars a={p.analysts.data} price={price} /> : null;
      case "call": { const b = p.brief?.data; return b && !("none" in b) && b.tone != null ? <Meter v={b.tone} label="How management sounded" lowText="cautious" highText="confident" /> : null; }
      default: return null;
    }
  };

  return (
    <section>
      <div className={`mb-2 flex items-baseline gap-2 ${compact ? "hidden" : ""}`}>
        <h3 className="text-sm font-semibold">Who's behind it</h3>
        <span className="text-[11px] text-muted-foreground">funds, insiders, short sellers and options traders</span>
      </div>
      {s.state === "loading" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={13} className="animate-spin" />Reading fund filings, insider trades and short interest…</p>}
      {s.state === "error" && <p className="text-sm text-muted-foreground">{s.error}</p>}
      {data && (
        <div className="space-y-3">
          {head && !compact && <p className="text-[13.5px] font-medium">{head}</p>}
          {f.length === 0 && !compact && <p className="text-sm text-muted-foreground">No fund, insider or short-interest data found for {symbol} yet.</p>}
          <div className={`grid gap-3 ${compact ? "" : "sm:grid-cols-2"}`}>
            {f.map((x) => (
              <div key={x.area} className={`rounded-xl border border-border bg-background/40 p-3 ${!compact && (x.area === "call" || x.area === "events") ? "sm:col-span-2" : ""}`}>
                <p className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold"><ToneIcon t={x.tone} />{AREA[x.area]}{x.asOf && <span className="ms-auto text-[10.5px] font-normal text-muted-foreground">{shortDate(x.asOf)}</span>}</p>
                <p className="mb-2 text-[12.5px] leading-snug text-muted-foreground">{x.text}</p>
                {visual(x.area)}
                {hasDetails(data, x.area) && (
                  <button onClick={() => setOpen(open === x.area ? null : x.area)} className="mt-2 inline-flex items-center gap-1 text-[11.5px] text-primary hover:underline" aria-expanded={open === x.area}>
                    {open === x.area ? "Hide details" : "Details"}<ChevronDown size={12} className={open === x.area ? "rotate-180" : ""} />
                  </button>
                )}
                {open === x.area && <div className="mt-2 border-t border-border/60 pt-2"><Details s={data} area={x.area} /></div>}
              </div>
            ))}
          </div>
          {!compact && <MoreButton s={s} />}
        </div>
      )}
    </section>
  );
}

function hasDetails(s: SmartStock, area: Finding["area"]) {
  const p = s.parts;
  switch (area) {
    case "funds": return !!p.owners?.data && (p.owners.data.buyers.length > 0 || p.owners.data.quarters.length > 1);
    case "insiders": return !!p.insiders?.data && (p.insiders.data.trades.length > 0 || p.insiders.data.proposed.length > 0);
    case "shorts": return (p.shorts?.data?.history.length ?? 0) > 1;
    case "dark": return (p.options?.data?.dark?.levels.length ?? 0) > 1;
    case "analysts": return (p.analysts?.data?.recent.length ?? 0) > 0;
    case "call": return !!p.brief?.data && !("none" in p.brief.data);
    case "events": return (p.events?.data?.length ?? 0) > 0;
    default: return false;
  }
}

const th = "pb-1 font-medium text-muted-foreground";
type Trade = SmartStock["parts"] extends { insiders?: infer P } ? P extends { data: { trades: (infer T)[] } } | null | undefined ? T : never : never;
function guide(lo: number | null, hi: number | null, unit: string | null) {
  const pctU = /percent|%/i.test(unit ?? ""), usd = !unit || /usd|\$/i.test(unit);
  const f = (v: number | null) => (v == null ? "?" : pctU ? String(v) : usd ? `$${sh(v)}` : `${sh(v)}`);
  return `${f(lo)}${hi != null && hi !== lo ? `–${f(hi)}` : ""}${pctU ? "%" : !usd && unit ? ` ${unit}` : ""}`;
}
/** One row per person, day and side (a planned sale is often filed as a dozen small prints). */
function grouped(trades: Trade[]) {
  const out: (Trade & { count: number; low: number | null; high: number | null; after: number | null })[] = [];
  for (const t of trades) {
    const g = out.find((o) => o.date === t.date && o.name === t.name && o.side === t.side && (o.form ?? "") === (t.form ?? ""));
    if (!g) { out.push({ ...t, count: 1, low: t.price, high: t.price, after: t.ownedAfter ?? null }); continue; }
    g.count++; g.value = (g.value ?? 0) + (t.value ?? 0); g.shares = (g.shares ?? 0) + (t.shares ?? 0);
    if (t.price != null) { g.low = Math.min(g.low ?? t.price, t.price); g.high = Math.max(g.high ?? t.price, t.price); }
    g.plan = g.plan && t.plan;
    // holding after the day's last trade: the smallest after a sale, the largest after a buy
    if (t.ownedAfter != null) g.after = g.after == null ? t.ownedAfter : t.side === "sell" ? Math.min(g.after, t.ownedAfter) : Math.max(g.after, t.ownedAfter);
  }
  return out.map((g) => {
    const before = g.after == null || g.shares == null ? null : g.side === "sell" ? g.after + g.shares : g.after - g.shares;
    return { ...g, posPct: before && before > 0 && g.shares != null ? (g.shares / before) * 100 : null };
  });
}
const sh = (v: number | null | undefined) => (v == null ? "—" : Math.abs(v) >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `${Math.round(v / 1e3)}K` : String(Math.round(v)));

function Details({ s, area }: { s: SmartStock; area: Finding["area"] }) {
  const p = s.parts;
  if (area === "funds" && p.owners?.data) {
    const o = p.owners.data;
    return (
      <div className="grid gap-x-4 text-[12px] sm:grid-cols-2">
        <div>
          <p className="mb-1 text-[11px] text-muted-foreground">Biggest buyers last quarter</p>
          {o.buyers.slice(0, 6).map((m, i) => <p key={i} className="truncate"><span className="font-mono" style={{ color: CHART.positive }}>{m.deltaShares != null ? `+${sh(Math.abs(m.deltaShares))} sh` : "+"}</span> {m.name}{m.isNew ? " (new)" : ""}</p>)}
        </div>
        <div>
          <p className="mb-1 text-[11px] text-muted-foreground">Biggest sellers</p>
          {o.sellers.slice(0, 6).map((m, i) => <p key={i} className="truncate"><span className="font-mono" style={{ color: CHART.negative }}>{m.deltaShares != null ? `−${sh(Math.abs(m.deltaShares))} sh` : "−"}</span> {m.name}{m.soldOut ? " (sold out)" : ""}</p>)}
        </div>
        <p className="col-span-full mt-1 text-[11px] text-muted-foreground">Change in shares held (sh). A fund's dollar value also moves with the price, so shares show what it actually did.</p>
        <OwnershipSignals symbol={s.symbol} />
      </div>
    );
  }
  if (area === "insiders" && p.insiders?.data) {
    const i = p.insiders.data;
    return (
      <div className="space-y-2 text-[12px]">
        {i.trades.length > 0 && (
          <div className="overflow-x-auto"><table className="w-full">
            <thead><tr className="text-start text-[11px]"><th className={`${th} text-start`}>Date</th><th className={`${th} text-start`}>Who</th><th className={`${th} text-end`}>Trade</th><th className={`${th} text-end`} title="The trade as a part of what this person held before it">Of holding</th><th className={`${th} text-end`}>Price</th></tr></thead>
            <tbody>{grouped(i.trades).slice(0, 8).map((t, k) => (
              <tr key={k} className="border-t border-border/40">
                <td className="whitespace-nowrap py-0.5 font-mono">{new Date(t.date + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" })}{t.count > 1 ? <span className="text-muted-foreground"> ×{t.count}</span> : null}</td>
                <td className="max-w-[7rem] truncate px-1.5" title={t.role ?? undefined}>{t.name}</td>
                <td className="whitespace-nowrap text-end font-mono" style={{ color: t.side === "buy" ? CHART.positive : CHART.negative }}>{t.side === "buy" ? "+" : "−"}{t.value != null ? money(t.value) : sh(t.shares)}{t.plan ? <span className="text-muted-foreground"> plan</span> : null}</td>
                <td className={`text-end font-mono ${t.posPct != null && t.posPct >= BIG_PART ? "font-semibold text-amber-400" : "text-muted-foreground"}`}>{t.posPct == null ? "—" : t.posPct < 1 ? "<1%" : `${t.posPct.toFixed(0)}%`}</td>
                <td className="whitespace-nowrap ps-2 text-end font-mono">{t.low == null ? "—" : t.low === t.high ? t.low.toFixed(2) : `${t.low.toFixed(t.low >= 100 ? 0 : 2)}–${t.high!.toFixed(t.low >= 100 ? 0 : 2)}`}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {i.proposed.length > 0 && <p className="text-[11.5px] text-muted-foreground">Planned sales filed (Form 144): {i.proposed.slice(0, 4).map((x) => `${x.name} ${x.value != null ? money(x.value) : sh(x.shares)} (${x.filed})`).join(" · ")}</p>}
        {(i.people90 ?? []).length > 0 && (
          <div className="rounded-md bg-muted/30 px-2.5 py-1.5">
            <p className="mb-0.5 text-[11px] text-muted-foreground">Last 90 days, per person — against what each held</p>
            {i.people90!.slice(0, 6).map((p) => (
              <p key={p.name + p.side} className="flex flex-wrap items-baseline gap-x-2">
                <span>{p.name}{p.role ? <span className="text-muted-foreground"> · {p.role}</span> : null}</span>
                <span className="font-mono" style={{ color: p.side === "buy" ? CHART.positive : CHART.negative }}>{p.side === "buy" ? "bought" : "sold"} {money(p.value)}</span>
                <span className={`font-mono ${p.pctOfHolding != null && p.pctOfHolding >= BIG_PART ? "font-semibold text-amber-400" : "text-muted-foreground"}`}>{p.pctOfHolding == null ? "" : p.side === "buy" ? `+${p.pctOfHolding.toFixed(p.pctOfHolding < 1 ? 1 : 0)}% to their shares` : `${p.pctOfHolding < 1 ? "<1" : p.pctOfHolding.toFixed(0)}% of their shares`}</span>
                {p.heldAfter != null && <span className="text-[11px] text-muted-foreground">still holds {sh(p.heldAfter)}</span>}
                {p.side === "sell" && p.plannedShare >= 0.5 && <span className="text-[11px] text-muted-foreground">planned ahead</span>}
              </p>
            ))}
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">Only buys and sells on the open market; grants, option exercises and tax sales are left out. + bought, − sold; "plan" = sold under a schedule set months ahead. "Of holding" compares the trade with the shares that person held (in that form of ownership); {BIG_PART}%+ is highlighted.</p>
      </div>
    );
  }
  if (area === "shorts" && p.shorts?.data) {
    const h = p.shorts.data.history.slice(-8);
    const max = Math.max(...h.map((x) => x.shares), 1);
    return (
      <div className="text-[12px]">
        {h.map((x) => (
          <div key={x.date} className="flex items-center gap-2">
            <span className="w-20 font-mono text-[11px]">{x.date.slice(5)}</span>
            <span className="h-2 rounded-sm bg-amber-500/60" style={{ width: `${(x.shares / max) * 100}px` }} />
            <span className="font-mono text-[11px]">{sh(x.shares)}{x.daysToCover != null ? ` · ${x.daysToCover.toFixed(1)}d` : ""}</span>
          </div>
        ))}
        <p className="mt-1 text-[11px] text-muted-foreground">Exchanges count short positions twice a month; the number is published about a week later.</p>
      </div>
    );
  }
  if (area === "dark" && p.options?.data?.dark) {
    return (
      <div className="text-[12px]">
        {p.options.data.dark.levels.slice(0, 6).map((l) => <p key={l.price} className="font-mono">{l.price.toFixed(2)} <span className="text-muted-foreground">· {money(l.notional)}{l.share != null ? ` · ${Math.round(l.share * 100)}%` : ""}</span></p>)}
        <p className="mt-1 text-[11px] text-muted-foreground">The two largest are drawn on the chart above. {p.options.data.dark.from && `${p.options.data.dark.from} to ${p.options.data.dark.to}.`}</p>
      </div>
    );
  }
  if (area === "analysts" && p.analysts?.data) {
    return <div className="text-[12px]">{p.analysts.data.recent.slice(0, 8).map((g, k) => <p key={k}><span className="font-mono">{g.date}</span> {g.firm} <span className="text-muted-foreground">{g.action}{g.grade ? ` → ${g.grade}` : ""}</span></p>)}</div>;
  }
  if (area === "call" && p.brief?.data && !("none" in p.brief.data)) {
    const b = p.brief.data;
    return (
      <div className="grid gap-3 text-[12px] sm:grid-cols-2">
        <div><p className="mb-1 text-[11px] text-muted-foreground">Strong points</p><ul className="list-disc ps-4">{b.bullish.slice(0, 5).map((x, k) => <li key={k}>{x}</li>)}</ul></div>
        <div><p className="mb-1 text-[11px] text-muted-foreground">Concerns</p><ul className="list-disc ps-4">{b.bearish.slice(0, 5).map((x, k) => <li key={k}>{x}</li>)}</ul></div>
        {b.guidance.length > 0 && <div className="sm:col-span-2"><p className="mb-1 text-[11px] text-muted-foreground">What they promised</p>{b.guidance.slice(0, 5).map((g, k) => <p key={k}>{g.metric}{g.period ? ` (${g.period})` : ""}: {guide(g.low, g.high, g.unit)}{g.change ? <span className="text-muted-foreground"> · {g.change}</span> : null}</p>)}</div>}
      </div>
    );
  }
  if (area === "events" && p.events?.data) {
    return <div className="text-[12px]">{p.events.data.slice(0, 8).map((e, k) => <p key={k} className="truncate"><span className="font-mono">{e.date}</span> {(e.detail ?? e.category).replace(/_/g, " ")}{e.url ? <> · <a href={e.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">filing</a></> : null}</p>)}</div>;
  }
  return null;
}

/** Equibles ownership signals (loaded when the funds details open; cached a week): the funds' estimated average
 *  cost, how crowded the stock is, how committed its holders are and how long they have held it. */
function OwnershipSignals({ symbol }: { symbol: string }) {
  const q = useEquibles(symbol, ["signals"]);
  const c = q.data?.data?.signals?.current, prev = q.data?.data?.signals?.previous;
  if (q.isLoading) return <p className="col-span-full mt-2 flex items-center gap-2 text-[11px] text-muted-foreground"><Loader2 size={11} className="animate-spin" />Reading fund cost and crowding…</p>;
  if (!c) return null;
  const pct = (v: number | null | undefined) => v == null ? "—" : `${(v * 100).toFixed(0)}%`;
  const cost = c.estimatedCostPerShare, px = c.quarterEndPrice;
  const lines: string[] = [];
  if (cost != null && px != null && (c.estimatedCostCoverage ?? 0) >= 0.1)
    lines.push(`Funds' estimated average cost ≈ $${cost.toFixed(2)} (from ${pct(c.estimatedCostCoverage)} of their shares, where the buy quarter is known); the stock was ${px >= cost ? `${((px / cost - 1) * 100).toFixed(0)}% above` : `${((1 - px / cost) * 100).toFixed(0)}% below`} it at the ${c.reportDate} quarter end. Far below cost, holders tend to sell rallies to break even; far above, they sit on gains.`);
  if (c.crowdingPercentile != null) lines.push(`Crowding: more crowded than ${c.crowdingPercentile.toFixed(0)}% of stocks${prev?.crowdingPercentile != null ? ` (was ${prev.crowdingPercentile.toFixed(0)}%)` : ""}. Crowded stocks can fall hard when many funds sell at once.`);
  if (c.convictionHolders != null) lines.push(`${c.convictionHolders.toLocaleString()} funds hold it as a big bet (a large share of their portfolio)${prev?.convictionHolders != null ? `, ${c.convictionHolders >= prev.convictionHolders ? "up" : "down"} from ${prev.convictionHolders.toLocaleString()}` : ""}.`);
  if (c.tenureThreeYearsOrMore != null) lines.push(`${pct(c.tenureThreeYearsOrMore)} of fund shares have been held 3+ years, ${pct(c.tenureUnderOneYear)} for under a year.`);
  if (c.topTenHolderShare != null) lines.push(`The 10 biggest funds hold ${pct(c.topTenHolderShare)} of all fund shares.`);
  return <div className="col-span-full mt-2 space-y-1 border-t border-border/50 pt-2">
    {lines.map((l, i) => <p key={i} className="text-[12px] leading-relaxed">{l}</p>)}
    <p className="text-[11px] text-muted-foreground">Source: Equibles, from 13F filings for the quarter ending {c.reportDate}.</p>
  </div>;
}
