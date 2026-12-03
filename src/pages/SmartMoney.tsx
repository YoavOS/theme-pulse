import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, Eye, Landmark, Loader2, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useSponsorship } from "@/hooks/useSponsorship";
import { openStockSheet } from "@/lib/chart";
import { FundTracker, IpoLab, Movers, SqueezeWatch } from "@/components/smart/SmartSections";
import { loadRs } from "@/lib/smartRs";
import { backedLeaders, marketLines, sectorBars, signalsBySymbol, type RsInfo, type Signal, type SmartLists } from "@/lib/smartMoney";

/**
 * Smart Money — where big money is going, and which strong stocks it is going into.
 * Everything comes from lists saved by the smart-money function (Fill missing data refreshes them):
 * 13F fund filings and insider clusters (Equibles), options flow, unusual options, dark pool, dealer
 * gamma, breadth and themes (Tradytics), short volume (Massive), crossed with the RS list.
 */
const money = (v: number) => { const a = Math.abs(v); return (v < 0 ? "−" : "") + (a >= 1e9 ? `$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `$${(a / 1e6).toFixed(0)}M` : `$${Math.round(a / 1e3)}K`); };
const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null || v === 0 ? "" : v > 0 ? "text-[hsl(152,60%,52%)]" : "text-[hsl(352,75%,64%)]");
const day = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "—");
const KIND: Record<Signal["kind"], string> = { funds: "Funds", insiders: "Insiders", options: "Options", squeeze: "Shorts", darkpool: "Dark pool" };

function ToneIcon({ t }: { t: "up" | "down" | "watch" | "flat" }) {
  if (t === "up") return <ArrowUpRight size={13} className="shrink-0 text-[hsl(152,60%,52%)]" />;
  if (t === "down") return <ArrowDownRight size={13} className="shrink-0 text-[hsl(352,75%,64%)]" />;
  if (t === "watch") return <Eye size={13} className="shrink-0 text-amber-500" />;
  return <span className="w-[13px] shrink-0 text-center text-muted-foreground">–</span>;
}


type Tab = "funds" | "insiders" | "options" | "darkpool" | "squeeze";
type Page = "overview" | "funds" | "squeeze" | "ipo" | "movers";
const PAGES: [Page, string][] = [["overview", "Overview"], ["funds", "Fund tracker"], ["squeeze", "Squeeze watch"], ["ipo", "IPO lab"], ["movers", "Today's movers"]];

export default function SmartMoney() {
  const [lists, setLists] = useState<SmartLists | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "setup" | "error">("loading");
  const [rs, setRs] = useState<Map<string, RsInfo>>(new Map());
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [minRs, setMinRs] = useState<number>(() => { try { return Number(localStorage.getItem("smart-min-rs")) || 80; } catch { return 80; } });
  const [two, setTwo] = useState(false);
  const [tab, setTab] = useState<Tab>("funds");
  const [page, setPageS] = useState<Page>(() => { try { const v = new URLSearchParams(window.location.search).get("view") ?? localStorage.getItem("smart-page"); return (PAGES.some(([k]) => k === v) ? v : "overview") as Page; } catch { return "overview"; } });
  const setPage = (v: Page) => { setPageS(v); try { localStorage.setItem("smart-page", v); } catch { /* ignore */ } };
  const sponsors = useSponsorship(true);

  const load = async () => {
    const { data, error } = await supabase.functions.invoke("smart-money", { body: { action: "lists" } });
    if (error) {
      const ctx = (error as { context?: Response }).context;
      const d = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) : null;
      setState(d?.setupNeeded ? "setup" : "error"); return;
    }
    setLists((data?.lists ?? {}) as SmartLists); setState("ready");
  };
  useEffect(() => { void load(); void loadRs().then(setRs); }, []);
  useEffect(() => { try { localStorage.setItem("smart-min-rs", String(minRs)); } catch { /* ignore */ } }, [minRs]);

  const refresh = async () => {
    setRefreshing("Refreshing the lists that are due…");
    const { data } = await supabase.functions.invoke("smart-money", { body: { action: "refresh-lists" } }).catch(() => ({ data: null }));
    setRefreshing(data ? `${data.done?.length ?? 0} updated${data.failed?.length ? `, ${data.failed.length} not answered (daily allowance)` : ""}${data.left ? `, ${data.left} left — press again` : ""}` : "Couldn't refresh");
    await load();
    window.setTimeout(() => setRefreshing(null), 6000);
  };

  const sig = useMemo(() => (lists ? signalsBySymbol(lists, sponsors) : new Map<string, Signal[]>()), [lists, sponsors]);
  const backed = useMemo(() => backedLeaders(sig, rs, minRs, two ? 2 : 1), [sig, rs, minRs, two]);
  const market = useMemo(() => (lists ? marketLines(lists) : []), [lists]);
  const fundSectors = useMemo(() => sectorBars((lists?.["funds-sector-flows"]?.data.rows ?? []).map((r) => ({ name: r.sector, net: r.net }))), [lists]);
  const optSectors = useMemo(() => sectorBars((lists?.["flow-sectors"]?.data.rows ?? []).filter((r) => r.sector).map((r) => ({ name: r.sector!, net: r.net })).sort((a, b) => b.net - a.net)), [lists]);
  const themes = lists?.themes?.data.rows ?? [];
  const empty = lists && Object.keys(lists).length === 0;
  const open = (sym: string, source = "Smart Money") => openStockSheet({ symbol: sym, source, facts: rs.get(sym)?.rating != null ? [{ label: "RS rating", value: String(rs.get(sym)!.rating) }] : undefined });
  const Sym = ({ s }: { s: string }) => (
    <button onClick={() => open(s)} className="font-mono font-semibold hover:text-primary">{s}{rs.get(s)?.rating != null && <span className="ms-1 rounded bg-muted px-1 text-[10px] font-normal text-muted-foreground" title="RS rating">{rs.get(s)!.rating}</span>}</button>
  );

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border px-4 py-3">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3">
          <Link to="/" className="rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"><ArrowLeft size={14} /></Link>
          <Landmark size={16} className="text-primary" />
          <h1 className="text-sm font-semibold tracking-wide">Smart Money</h1>
          <span className="text-[11.5px] text-muted-foreground">funds, insiders, options traders and the dark pool — crossed with your RS list</span>
          <div className="ms-auto flex items-center gap-2">
            {refreshing && <span className="text-[11px] text-muted-foreground">{refreshing}</span>}
            <button onClick={refresh} disabled={!!refreshing && refreshing.startsWith("Refreshing")} className="flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-xs text-primary hover:bg-primary/20 disabled:opacity-60"
              title="Fetches only the lists that are due (13F weekly, the rest once per session), within the daily allowances">
              {refreshing?.startsWith("Refreshing") ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Refresh
            </button>
          </div>
        </div>
        <nav className="mx-auto mt-2 flex max-w-7xl gap-1 overflow-x-auto" aria-label="Smart Money pages">
          {PAGES.map(([k, l]) => <button key={k} onClick={() => setPage(k)} aria-current={page === k ? "page" : undefined} className={`whitespace-nowrap rounded-md px-3 py-1.5 text-[12.5px] ${page === k ? "bg-primary/15 font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>{l}</button>)}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-4">
        {state === "loading" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={14} className="animate-spin" />Loading…</p>}
        {state === "setup" && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">This page needs one restart of Theme Pulse (Stop, then Start) to install its tables.</p>}
        {state === "error" && <p className="text-sm text-muted-foreground">Couldn't reach the smart-money data right now.</p>}
        {empty && <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">No lists saved yet. Press <b>Refresh</b> (or run Fill missing data) to fetch them — about 16 requests across Equibles, Tradytics and Massive.</p>}

        {lists && !empty && page === "funds" && <FundTracker l={lists} rs={rs} Sym={Sym} />}
        {lists && !empty && page === "squeeze" && <SqueezeWatch l={lists} rs={rs} Sym={Sym} />}
        {lists && !empty && page === "ipo" && <IpoLab l={lists} rs={rs} Sym={Sym} />}
        {lists && !empty && page === "movers" && <Movers l={lists} rs={rs} Sym={Sym} />}
        {page === "overview" && <>

        {market.length > 0 && (
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {market.map((m) => (
              <div key={m.key} className="rounded-xl border border-border bg-card p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"><ToneIcon t={m.tone} />{m.title}<span className="ms-auto font-normal normal-case tracking-normal">{day(m.asOf)}</span></p>
                <p className="mt-1.5 text-[12.5px] leading-snug">{m.text}</p>
              </div>
            ))}
          </section>
        )}

        {lists && !empty && (
          <section className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
              <h2 className="text-sm font-semibold">Strong stocks with big money behind them</h2>
              <span className="text-[11.5px] text-muted-foreground">RS list stocks that show up in the fund, insider and options lists</span>
              <div className="ms-auto flex items-center gap-2 text-[11.5px]">
                <span className="text-muted-foreground">Min RS</span>
                <div className="flex rounded-md border border-border p-0.5">
                  {[70, 80, 90].map((v) => <button key={v} onClick={() => setMinRs(v)} aria-pressed={minRs === v} className={`rounded px-2 py-0.5 ${minRs === v ? "bg-primary/15 font-semibold text-primary" : "text-muted-foreground"}`}>{v}</button>)}
                </div>
                <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={two} onChange={(e) => setTwo(e.target.checked)} />2+ kinds of money</label>
              </div>
            </div>
            {rs.size === 0 ? <p className="p-4 text-sm text-muted-foreground">Loading the RS list…</p>
              : backed.length === 0 ? <p className="p-4 text-sm text-muted-foreground">No RS {minRs}+ stock shows up in today's lists{two ? " with two kinds of money" : ""}.</p>
              : (
                <ul className="divide-y divide-border/60">
                  {backed.slice(0, 40).map((b) => (
                    <li key={b.symbol} className="grid gap-x-4 gap-y-1 px-4 py-2 sm:grid-cols-[200px_1fr]">
                      <div className="min-w-0">
                        <Sym s={b.symbol} />
                        <p className="truncate text-[11px] text-muted-foreground">{b.rs.company}{b.rs.industry ? ` · ${b.rs.industry}` : ""}</p>
                      </div>
                      <ul className="space-y-0.5">
                        {b.signals.map((s, i) => <li key={i} className="flex items-start gap-1.5 text-[12.5px]"><ToneIcon t={s.tone} /><span className="w-16 shrink-0 text-[11.5px] text-muted-foreground">{KIND[s.kind]}</span><span>{s.text}</span></li>)}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
          </section>
        )}

        {(fundSectors.length > 0 || optSectors.length > 0) && (
          <section className="grid gap-4 lg:grid-cols-2">
            {[{ title: "Funds by sector, last quarter", sub: `13F filings to ${day(lists?.["funds-sector-flows"]?.data.reportDate)} — bought minus sold`, rows: fundSectors },
              { title: "Options flow by sector, last session", sub: `${day(lists?.["flow-sectors"]?.data.date)} — bullish minus bearish premium`, rows: optSectors }].map((c) => (
              <div key={c.title} className="rounded-xl border border-border bg-card p-4">
                <h3 className="text-sm font-semibold">{c.title}</h3>
                <p className="mb-2 text-[11px] text-muted-foreground">{c.sub}</p>
                {c.rows.length === 0 ? <p className="text-xs text-muted-foreground">Not fetched yet.</p> : c.rows.map((r) => (
                  <div key={r.name} className="grid grid-cols-[150px_1fr_70px] items-center gap-2 py-0.5 text-[12px]">
                    <span className="truncate">{r.name}</span>
                    <span className="relative h-2.5">
                      <span className="absolute inset-y-0 left-1/2 w-px bg-border" />
                      <span className={`absolute inset-y-0 rounded-sm ${r.net >= 0 ? "left-1/2 bg-[hsl(152,60%,48%)]/70" : "right-1/2 bg-[hsl(352,75%,62%)]/70"}`} style={{ width: `${r.w * 50}%` }} />
                    </span>
                    <span className={`text-end font-mono ${tone(r.net)}`}>{money(r.net)}</span>
                  </div>
                ))}
              </div>
            ))}
          </section>
        )}

        {themes.length > 0 && (
          <section className="rounded-xl border border-border bg-card p-4">
            <h3 className="text-sm font-semibold">Themes, last session</h3>
            <p className="mb-2 text-[11px] text-muted-foreground">Tradytics' theme baskets · {day(lists?.themes?.asOf)} · sorted by 1-month return</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-[12px]">
                <thead className="text-[10.5px] uppercase tracking-wide text-muted-foreground"><tr className="text-end"><th className="pb-1 text-start font-medium">Theme</th><th className="font-medium">Day</th><th className="font-medium">1W</th><th className="font-medium">1M</th><th className="font-medium">3M</th><th className="font-medium">Up / down</th><th className="ps-3 text-start font-medium">Stocks (RS)</th></tr></thead>
                <tbody>{[...themes].sort((a, b) => (b.m1 ?? -999) - (a.m1 ?? -999)).map((t) => (
                  <tr key={t.name} className="border-t border-border/50 text-end">
                    <td className="py-1 text-start font-medium">{t.name}</td>
                    <td className={`font-mono ${tone(t.change)}`}>{pct(t.change)}</td><td className={`font-mono ${tone(t.w1)}`}>{pct(t.w1)}</td>
                    <td className={`font-mono ${tone(t.m1)}`}>{pct(t.m1)}</td><td className={`font-mono ${tone(t.m3)}`}>{pct(t.m3)}</td>
                    <td className="font-mono text-muted-foreground">{t.up ?? "—"} / {t.down ?? "—"}</td>
                    <td className="ps-3 text-start">{t.basket.slice(0, 8).map((s) => <span key={s} className="me-2 inline-block"><Sym s={s.toUpperCase()} /></span>)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        )}

        {lists && !empty && (
          <section className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap gap-1 border-b border-border px-3 pt-2">
              {([["funds", "Funds (13F)"], ["insiders", "Insider clusters"], ["options", "Options flow"], ["darkpool", "Dark pool"], ["squeeze", "Most shorted"]] as [Tab, string][]).map(([k, l]) => (
                <button key={k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3 py-2 text-[12.5px] ${tab === k ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{l}</button>
              ))}
            </div>
            <div className="p-4"><Lists tab={tab} l={lists} Sym={Sym} /></div>
          </section>
        )}
        </>}
      </main>
    </div>
  );
}

function Lists({ tab, l, Sym }: { tab: Tab; l: SmartLists; Sym: (p: { s: string }) => JSX.Element }) {
  const th = "pb-1 font-medium text-muted-foreground";
  const none = <p className="text-xs text-muted-foreground">Not fetched yet.</p>;
  if (tab === "funds") {
    const cols = [
      { t: "Most new fund holders", s: l["funds-most-new-holders"], v: (r: { deltaFilers: number | null; filers: number | null }) => `+${r.deltaFilers ?? 0} → ${r.filers ?? "—"}` },
      { t: "Biggest new positions", s: l["funds-new-positions"], v: (r: { filers: number | null }) => `${r.filers ?? "—"} funds` },
      { t: "Most shares bought", s: l["funds-top-buys"], v: (r: { deltaShares: number | null }) => (r.deltaShares != null ? `+${Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(r.deltaShares)} sh` : "—") },
    ];
    return (
      <div className="grid gap-4 md:grid-cols-3">
        {cols.map((c) => (
          <div key={c.t}>
            <p className="mb-1 text-[12px] font-semibold">{c.t} <span className="font-normal text-muted-foreground">· quarter to {day(c.s?.data.reportDate)}</span></p>
            {!c.s ? none : c.s.data.rows.slice(0, 25).map((r) => <p key={r.symbol} className="flex justify-between gap-2 text-[12px]"><Sym s={r.symbol} /><span className="font-mono text-muted-foreground">{c.v(r)}</span></p>)}
          </div>
        ))}
      </div>
    );
  }
  if (tab === "insiders") {
    const d = l["insider-clusters"]?.data;
    if (!d) return none;
    return (
      <table className="w-full text-[12px]">
        <thead><tr className="text-end"><th className={`${th} text-start`}>Stock</th><th className={th}>Buyers</th><th className={th}>Sellers</th><th className={th}>Net bought</th><th className={th}>Score</th></tr></thead>
        <tbody>{d.rows.filter((r) => r.cluster).slice(0, 40).map((r) => <tr key={r.symbol} className="border-t border-border/40 text-end"><td className="py-0.5 text-start"><Sym s={r.symbol} /></td><td className="font-mono">{r.buyers ?? "—"}</td><td className="font-mono">{r.sellers ?? "—"}</td><td className="font-mono">{r.netBuy != null ? money(r.netBuy) : "—"}</td><td className="font-mono">{r.score?.toFixed(0) ?? "—"}</td></tr>)}</tbody>
      </table>
    );
  }
  if (tab === "options") {
    const bull = l["flow-bullish"]?.data.rows.filter((r) => r.symbol) ?? [], bear = l["flow-bearish"]?.data.rows.filter((r) => r.symbol) ?? [];
    const un = l["options-unusual"]?.data.rows ?? [];
    const flowCol = (title: string, rows: typeof bull) => (
      <div><p className="mb-1 text-[12px] font-semibold">{title}</p>{rows.length ? rows.slice(0, 20).map((r) => <p key={r.symbol!} className="flex justify-between gap-2 text-[12px]"><Sym s={r.symbol!} /><span className={`font-mono ${tone(r.net)}`}>{money(r.net)}{r.vsAverage ? <span className="text-muted-foreground"> · {r.vsAverage.toFixed(1)}×</span> : null}</span></p>) : none}</div>
    );
    return (
      <div className="grid gap-4 md:grid-cols-3">
        {flowCol(`Most bullish flow · ${day(l["flow-bullish"]?.data.date)}`, bull)}
        {flowCol("Most bearish flow", bear)}
        <div><p className="mb-1 text-[12px] font-semibold">Unusual contracts</p>{un.length ? un.filter((r) => !["SPX", "SPY", "QQQ", "IWM", "NDX", "VIX"].includes(r.symbol)).slice(0, 20).map((r, i) => <p key={i} className="flex justify-between gap-2 text-[12px]"><Sym s={r.symbol} /><span className="font-mono text-muted-foreground"><span className={r.type === "call" ? "text-[hsl(152,60%,52%)]" : "text-[hsl(352,75%,64%)]"}>{r.type}</span> {r.strike} {r.expiry?.slice(5)} · {money(r.premium)}</span></p>) : none}</div>
      </div>
    );
  }
  if (tab === "darkpool") {
    const d = l["darkpool-daily"]?.data;
    if (!d) return none;
    return (
      <div className="columns-1 gap-6 sm:columns-2 lg:columns-3">
        <p className="mb-1 text-[11px] text-muted-foreground">Most off-exchange money traded, {day(d.date)}. Big funds use the dark pool to buy or sell size without moving the price.</p>
        {d.rows.slice(0, 60).map((r) => <p key={r.symbol} className="flex justify-between gap-2 text-[12px]"><Sym s={r.symbol} /><span className="font-mono text-muted-foreground">{money(r.dark)}</span></p>)}
      </div>
    );
  }
  const d = l.squeeze?.data;
  if (!d) return none;
  return (
    <table className="w-full text-[12px]">
      <thead><tr className="text-end"><th className={`${th} text-start`}>Stock</th><th className={th}>Squeeze score</th><th className={th}>Short % of shares</th><th className={th}>Days to cover</th><th className={th}>Short change</th></tr></thead>
      <tbody>{d.rows.slice(0, 40).map((r) => { const sp = r.shortPct != null ? (r.shortPct <= 1 ? r.shortPct * 100 : r.shortPct) : null; const ch = r.siChangePct != null ? (Math.abs(r.siChangePct) <= 1 ? r.siChangePct * 100 : r.siChangePct) : null; return <tr key={r.symbol} className="border-t border-border/40 text-end"><td className="py-0.5 text-start"><Sym s={r.symbol} /></td><td className="font-mono">{r.score?.toFixed(0) ?? "—"}</td><td className="font-mono">{sp != null ? `${sp.toFixed(1)}%` : "—"}</td><td className="font-mono">{r.daysToCover?.toFixed(1) ?? "—"}</td><td className={`font-mono ${tone(ch)}`}>{pct(ch, 0)}</td></tr>; })}</tbody>
    </table>
  );
}
