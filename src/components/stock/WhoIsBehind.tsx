import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Eye, Loader2, Minus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { CHART } from "@/components/lens/QuarterlyChart";
import { findings, headline, money, shortDate, type Finding, type SmartStock, type Tone } from "@/lib/whoIsBehind";

/**
 * "Who's behind it" in the stock panel: funds, insiders, short sellers, options traders, the dark pool,
 * analysts and the last earnings call, each as a sentence with its numbers and a details view.
 * Funds, insiders, short interest and company filings load with the panel (Equibles + Massive);
 * options, dark pool, analysts and the call brief load when asked, because Tradytics allows 50 requests a day.
 * Every part is saved for as long as it can change, so opening the stock again costs nothing.
 */
const AREA: Record<Finding["area"], string> = { funds: "Funds", insiders: "Insiders", shorts: "Short sellers", options: "Options", dark: "Dark pool", analysts: "Analysts", call: "Last call", events: "Company news" };
const LATER = ["options", "analysts", "brief"] as const;

function ToneIcon({ t }: { t: Tone }) {
  if (t === "up") return <ArrowUpRight size={14} style={{ color: CHART.positive }} aria-label="supportive" />;
  if (t === "down") return <ArrowDownRight size={14} style={{ color: CHART.negative }} aria-label="against" />;
  if (t === "watch") return <Eye size={14} className="text-amber-500" aria-label="worth watching" />;
  return <Minus size={14} className="text-muted-foreground" aria-label="neutral" />;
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

export function WhoIsBehind({ symbol, price, onDarkLevels }: { symbol: string; price: number | null; onDarkLevels?: (l: { price: number; label: string }[]) => void }) {
  const [data, setData] = useState<SmartStock | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "more" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setData(null); setState("loading"); setError(null); setOpen(null);
    load(symbol, ["owners", "insiders", "shorts", "events"]).then((d) => { if (live) { setData(d); setState("ready"); } })
      .catch((e) => { if (live) { setState("error"); setError((e as { setupNeeded?: boolean }).setupNeeded ? "This part needs one restart of Theme Pulse (Stop, then Start) to install its tables." : "Couldn't reach the smart-money data right now."); } });
    return () => { live = false; };
  }, [symbol]);

  const more = () => {
    setState("more");
    load(symbol, LATER).then((d) => { setData(d); setState("ready"); }).catch(() => setState("ready"));
  };

  const f = useMemo(() => findings(data, price), [data, price]);
  const head = headline(f);
  const missingLater = data ? LATER.filter((p) => !data.parts[p]) : [];
  const tdOff = data?.keys && data.keys.tradytics === false;

  const dark = data?.parts.options?.data?.dark?.levels;
  useEffect(() => {
    if (!onDarkLevels) return;
    const top = (dark ?? []).slice().sort((a, b) => b.notional - a.notional).slice(0, 2);
    onDarkLevels(top.map((l) => ({ price: l.price, label: `dark pool ${money(l.notional)}` })));
  }, [dark, onDarkLevels]);

  return (
    <section>
      <div className="mb-2 flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">Who's behind it</h3>
        <span className="text-[11px] text-muted-foreground">funds, insiders, short sellers and options traders</span>
      </div>
      {state === "loading" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={13} className="animate-spin" />Reading fund filings, insider trades and short interest…</p>}
      {state === "error" && <p className="text-sm text-muted-foreground">{error}</p>}
      {data && (
        <div className="rounded-xl border border-border bg-background/40">
          {head && <p className="border-b border-border/60 px-4 py-2.5 text-[13.5px] font-medium">{head}</p>}
          {f.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">No fund, insider or short-interest data found for {symbol} yet.</p>}
          <ul className="divide-y divide-border/50">
            {f.map((x) => (
              <li key={x.area} className="px-4 py-2">
                <button onClick={() => setOpen(open === x.area ? null : x.area)} className="flex w-full flex-wrap items-start gap-x-2 gap-y-0.5 text-start sm:flex-nowrap" aria-expanded={open === x.area}>
                  <span className="mt-0.5"><ToneIcon t={x.tone} /></span>
                  <span className="flex-1 text-[12px] font-medium text-muted-foreground sm:w-[92px] sm:flex-none sm:shrink-0">{AREA[x.area]}</span>
                  <span className="order-last w-full text-[13px] leading-snug sm:order-none sm:w-auto sm:flex-1">{x.text}</span>
                  {hasDetails(data, x.area) && <ChevronDown size={14} className={`mt-0.5 shrink-0 text-muted-foreground transition-transform ${open === x.area ? "rotate-180" : ""}`} />}
                </button>
                {open === x.area && <div className="mt-2 sm:ms-[118px]"><Details s={data} area={x.area} /></div>}
              </li>
            ))}
          </ul>
          {missingLater.length > 0 && !tdOff && (
            <div className="border-t border-border/60 px-4 py-2">
              <button onClick={more} disabled={state === "more"} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-[12px] hover:text-primary disabled:opacity-60">
                {state === "more" && <Loader2 size={12} className="animate-spin" />}Add options, dark pool, analysts and the last earnings call
              </button>
              <span className="ms-2 text-[11px] text-muted-foreground">uses 3–5 of today's 50 Tradytics requests; saved afterwards</span>
            </div>
          )}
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
  const out: (Trade & { count: number; low: number | null; high: number | null })[] = [];
  for (const t of trades) {
    const g = out.find((o) => o.date === t.date && o.name === t.name && o.side === t.side);
    if (!g) { out.push({ ...t, count: 1, low: t.price, high: t.price }); continue; }
    g.count++; g.value = (g.value ?? 0) + (t.value ?? 0); g.shares = (g.shares ?? 0) + (t.shares ?? 0);
    if (t.price != null) { g.low = Math.min(g.low ?? t.price, t.price); g.high = Math.max(g.high ?? t.price, t.price); }
    g.plan = g.plan && t.plan;
  }
  return out;
}
const sh = (v: number | null | undefined) => (v == null ? "—" : Math.abs(v) >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `${Math.round(v / 1e3)}K` : String(Math.round(v)));

function Details({ s, area }: { s: SmartStock; area: Finding["area"] }) {
  const p = s.parts;
  if (area === "funds" && p.owners?.data) {
    const o = p.owners.data;
    const counts = o.quarters.map((q) => q.funds ?? 0);
    const lo = Math.min(...counts) * 0.97, hi = Math.max(...counts, lo + 1);
    const w = (v: number | null) => 12 + (((v ?? lo) - lo) / (hi - lo)) * 88;
    return (
      <div className="grid gap-3 text-[12px] sm:grid-cols-2">
        <div>
          <p className="mb-1 text-[11px] text-muted-foreground">Funds holding it, by quarter (bars zoomed in on the change)</p>
          {o.quarters.map((q) => (
            <div key={q.date} className="flex items-center gap-2">
              <span className="w-20 font-mono text-[11px]">{shortDate(q.date).replace(/, \d{4}$/, "")} {q.date.slice(2, 4)}</span>
              <span className="h-2 rounded-sm bg-primary/60" style={{ width: `${w(q.funds)}px` }} />
              <span className="font-mono text-[11px]">{q.funds?.toLocaleString() ?? "—"}</span>
            </div>
          ))}
        </div>
        <div>
          <p className="mb-1 text-[11px] text-muted-foreground">Biggest moves last quarter</p>
          {[...o.buyers.slice(0, 4).map((m) => ({ ...m, side: "+" })), ...o.sellers.slice(0, 3).map((m) => ({ ...m, side: "−" }))].map((m, i) => (
            <p key={i} className="truncate"><span className="font-mono" style={{ color: m.side === "+" ? CHART.positive : CHART.negative }}>{m.deltaValue != null ? `${m.side}${money(Math.abs(m.deltaValue))}` : m.side}</span> {m.name}{m.isNew ? " (new)" : m.soldOut ? " (sold out)" : ""}</p>
          ))}
        </div>
      </div>
    );
  }
  if (area === "insiders" && p.insiders?.data) {
    const i = p.insiders.data;
    return (
      <div className="space-y-2 text-[12px]">
        {i.trades.length > 0 && (
          <table className="w-full">
            <thead><tr className="text-start text-[11px]"><th className={`${th} text-start`}>Date</th><th className={`${th} text-start`}>Who</th><th className={`${th} text-end`}>Trade</th><th className={`${th} text-end`}>Price</th></tr></thead>
            <tbody>{grouped(i.trades).slice(0, 8).map((t, k) => (
              <tr key={k} className="border-t border-border/40">
                <td className="py-0.5 font-mono">{t.date}{t.count > 1 ? <span className="text-muted-foreground"> ×{t.count}</span> : null}</td>
                <td className="truncate">{t.name}{t.role ? <span className="text-muted-foreground"> · {t.role}</span> : null}</td>
                <td className="text-end font-mono" style={{ color: t.side === "buy" ? CHART.positive : CHART.negative }}>{t.side === "buy" ? "bought" : "sold"} {t.value != null ? money(t.value) : sh(t.shares)}{t.plan ? <span className="text-muted-foreground"> plan</span> : null}</td>
                <td className="text-end font-mono">{t.low == null ? "—" : t.low === t.high ? t.low.toFixed(2) : `${t.low.toFixed(2)}–${t.high!.toFixed(2)}`}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {i.proposed.length > 0 && <p className="text-[11.5px] text-muted-foreground">Planned sales filed (Form 144): {i.proposed.slice(0, 4).map((x) => `${x.name} ${x.value != null ? money(x.value) : sh(x.shares)} (${x.filed})`).join(" · ")}</p>}
        <p className="text-[11px] text-muted-foreground">Only buys and sells on the open market; grants, option exercises and tax sales are left out. "plan" = sold under a schedule set months ahead.</p>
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
