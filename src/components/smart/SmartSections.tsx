import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { fundAgreement, ipoLab, squeezeWatch, type RsInfo, type SmartLists } from "@/lib/smartMoney";

/**
 * The Smart Money tab's other pages: Fund tracker, Squeeze watch, IPO lab and Today's movers.
 * All from lists saved by the smart-money function, crossed with the RS list.
 */
type SymFn = (p: { s: string }) => JSX.Element;
const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`);
const tone = (v: number | null | undefined) => (v == null || v === 0 ? "" : v > 0 ? "text-[hsl(152,60%,52%)]" : "text-[hsl(352,75%,64%)]");
const money = (v: number) => { const a = Math.abs(v); return (v < 0 ? "−" : "") + (a >= 1e9 ? `$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `$${(a / 1e6).toFixed(0)}M` : `$${Math.round(a / 1e3)}K`); };
const day = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit", timeZone: "UTC" }) : "—");
const none = (what: string) => <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">{what} isn't fetched yet — press <b>Refresh</b> at the top (or run Fill missing data).</p>;
const Lesson = ({ children }: { children: React.ReactNode }) => <p className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-[12.5px] leading-relaxed">{children}</p>;
const MinRs = ({ v, set }: { v: number; set: (n: number) => void }) => (
  <div className="flex items-center gap-1.5 text-[11.5px]"><span className="text-muted-foreground">Min RS</span>
    <div className="flex rounded-md border border-border p-0.5">{[0, 60, 70, 80, 90].map((x) => <button key={x} onClick={() => set(x)} aria-pressed={v === x} className={`rounded px-2 py-0.5 ${v === x ? "bg-primary/15 font-semibold text-primary" : "text-muted-foreground"}`}>{x || "any"}</button>)}</div></div>
);

/** Well-known funds (Tradytics follows their 13F filings): how they've done, what they hold and buy, and where they agree. */
export function FundTracker({ l, rs, Sym }: { l: SmartLists; rs: Map<string, RsInfo>; Sym: SymFn }) {
  const funds = l["funds-famous"]?.data.rows ?? [];
  const agree = useMemo(() => fundAgreement(funds, rs), [funds, rs]);
  if (!funds.length) return none("The fund list");
  const best = [...funds].sort((a, b) => (b.cagr ?? -9) - (a.cagr ?? -9));
  return (
    <div className="space-y-4">
      <Lesson>Big funds report what they own every quarter (13F filings, up to 45 days late). It's not a signal to copy — by the time you see it the price may have moved — but a strong stock that the best-run funds are <b>adding to</b> has buyers with deep pockets behind it. The RS rating next to each ticker shows whether the market agrees.</Lesson>
      {agree.length > 0 && (
        <section className="rounded-xl border border-border bg-card p-4">
          <h3 className="text-sm font-semibold">Where these funds agree</h3>
          <p className="mb-2 text-[11.5px] text-muted-foreground">Held or bought by two or more of them (or bought by one and already an RS 80+ leader)</p>
          <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            {agree.slice(0, 20).map((a) => (
              <li key={a.symbol} className="flex items-baseline gap-2 text-[12.5px]"><Sym s={a.symbol} /><span className="truncate text-muted-foreground">{[a.funds.length ? `held by ${a.funds.join(", ")}` : "", a.buying.length ? `bought by ${a.buying.join(", ")}` : ""].filter(Boolean).join(" · ")}</span></li>
            ))}
          </ul>
        </section>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {best.map((f) => {
          const edge = f.cagr != null && f.cagrSpy != null ? (f.cagr - f.cagrSpy) * 100 : null;
          return (
            <section key={f.slug} className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-baseline gap-x-2"><h3 className="text-sm font-semibold">{f.name}</h3><span className="text-[11.5px] text-muted-foreground">{f.manager} · {f.value != null ? money(f.value) : "—"} in {f.positions ?? "—"} stocks · quarter to {day(f.quarter)}</span></div>
              <div className="mt-2 grid grid-cols-4 gap-2 text-[11px]">
                <div><p className="text-muted-foreground">Yearly return</p><p className="font-mono text-[13px]">{pct(f.cagr != null ? f.cagr * 100 : null)}</p></div>
                <div><p className="text-muted-foreground">vs S&P 500</p><p className={`font-mono text-[13px] ${tone(edge)}`}>{edge != null ? `${edge >= 0 ? "+" : "−"}${Math.abs(edge).toFixed(1)} pts` : "—"}</p></div>
                <div><p className="text-muted-foreground">Last year</p><p className={`font-mono text-[13px] ${tone(f.r1y)}`}>{pct(f.r1y != null ? f.r1y * 100 : null)}</p></div>
                <div><p className="text-muted-foreground">Worst drop</p><p className="font-mono text-[13px]">{pct(f.maxDd != null ? f.maxDd * 100 : null, 0)}</p></div>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">Biggest holdings</p>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px]">{f.top.slice(0, 8).map((h) => <span key={h.symbol}><Sym s={h.symbol} /> <span className="font-mono text-muted-foreground">{h.weight != null ? `${(h.weight * 100).toFixed(0)}%` : ""}</span></span>)}</div>
              {(f.buys.length > 0 || f.sells.length > 0) && <div className="mt-2 grid grid-cols-2 gap-2 text-[12px]">
                <div><p className="text-[11px] text-muted-foreground">Bought last quarter</p>{f.buys.slice(0, 5).map((b) => <p key={b.symbol}><Sym s={b.symbol} /> <span className="text-[11px] text-[hsl(152,60%,52%)]">{b.change === "new" ? "new position" : b.sharesChange != null ? (Math.abs(b.sharesChange) < 0.01 ? "added slightly" : `+${(b.sharesChange * 100).toFixed(0)}% shares`) : b.change}</span></p>)}</div>
                <div><p className="text-[11px] text-muted-foreground">Sold</p>{f.sells.slice(0, 5).map((b) => <p key={b.symbol}><Sym s={b.symbol} /> <span className="text-[11px] text-[hsl(352,75%,64%)]">{b.change === "sold" ? "sold out" : b.sharesChange != null ? (Math.abs(b.sharesChange) < 0.01 ? "trimmed slightly" : `${(b.sharesChange * 100).toFixed(0)}% shares`) : b.change}</span></p>)}</div>
              </div>}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Heavily shorted stocks that are already strong, with how short interest moved over the last counts. */
export function SqueezeWatch({ l, rs, Sym }: { l: SmartLists; rs: Map<string, RsInfo>; Sym: SymFn }) {
  const [minRs, setMinRs] = useState(70);
  const rows = useMemo(() => squeezeWatch(l.squeeze?.data.rows ?? [], rs, minRs), [l, rs, minRs]);
  const [hist, setHist] = useState<Map<string, { d: string; s: number }[]>>(new Map());
  useEffect(() => {
    const syms = rows.slice(0, 60).map((r) => r.symbol);
    if (!syms.length) return;
    void (supabase as any).from("short_interest").select("symbol, settlement_date, short_interest").in("symbol", syms).order("settlement_date", { ascending: true }).limit(2000)
      .then(({ data }: { data: { symbol: string; settlement_date: string; short_interest: number }[] | null }) => {
        const m = new Map<string, { d: string; s: number }[]>();
        for (const r of data ?? []) { const a = m.get(r.symbol) ?? []; a.push({ d: r.settlement_date, s: Number(r.short_interest) }); m.set(r.symbol, a); }
        setHist(m);
      });
  }, [rows]);
  if (!l.squeeze) return none("The squeeze list");
  return (
    <div className="space-y-4">
      <Lesson>A short squeeze happens when a heavily shorted stock keeps rising: short sellers must buy shares back to limit their losses, and that buying pushes the price further. Shorting alone isn't bullish — often the shorts are right. What matters is the <b>combination</b>: lots of shorts, many days of volume to cover, and a stock that is already strong (high RS). Short counts are published twice a month, about a week late.</Lesson>
      <div className="flex flex-wrap items-center gap-3"><MinRs v={minRs} set={setMinRs} /><span className="text-[11.5px] text-muted-foreground">{rows.length} stocks · short counts settled {day(l.squeeze.data.date)}</span></div>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">No heavily shorted stock has RS {minRs}+ right now.</p> : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[720px] text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wide text-muted-foreground"><tr className="text-end"><th className="px-3 py-2 text-start font-medium">Stock</th><th className="font-medium">Squeeze score</th><th className="font-medium">Short % of shares</th><th className="font-medium">Days to cover</th><th className="font-medium">Stock 1M</th><th className="px-3 text-start font-medium">Short interest, last counts</th></tr></thead>
            <tbody>{rows.slice(0, 60).map((r) => {
              const h = (hist.get(r.symbol) ?? []).slice(-8), mx = Math.max(1, ...h.map((x) => x.s));
              return (
                <tr key={r.symbol} className="border-t border-border/50 text-end">
                  <td className="px-3 py-1.5 text-start"><Sym s={r.symbol} /><p className="max-w-[260px] truncate text-[11px] text-muted-foreground">{r.why}</p></td>
                  <td className="font-mono">{r.score?.toFixed(0) ?? "—"}</td>
                  <td className="font-mono">{r.shortPct != null ? `${r.shortPct.toFixed(1)}%` : "—"}</td>
                  <td className="font-mono">{r.daysToCover?.toFixed(1) ?? "—"}</td>
                  <td className={`font-mono ${tone(r.rs?.r1m)}`}>{pct(r.rs?.r1m)}</td>
                  <td className="px-3 text-start">{h.length > 1 ? <span className="inline-flex h-6 items-end gap-0.5" title={h.map((x) => `${x.d}: ${x.s.toLocaleString("en-US")}`).join("\n")}>{h.map((x) => <span key={x.d} className="w-2 rounded-sm bg-amber-500/70" style={{ height: `${Math.max(8, (x.s / mx) * 100)}%` }} />)}</span> : <span className="text-[11px] text-muted-foreground">one count saved so far</span>}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Recent IPOs: how they've done since the IPO price, RS, and when the lock-up ends. */
export function IpoLab({ l, rs, Sym }: { l: SmartLists; rs: Map<string, RsInfo>; Sym: SymFn }) {
  const [onlyRs, setOnlyRs] = useState(true);
  const [sort, setSort] = useState<"listed" | "vs" | "rs" | "lockup">("vs");
  const today = new Date().toISOString().slice(0, 10);
  const all = useMemo(() => ipoLab(l.ipos?.data.rows ?? [], rs, today), [l, rs, today]);
  const rows = useMemo(() => {
    const r = all.filter((x) => !onlyRs || x.rs);
    const k = { listed: (a: typeof r[0], b: typeof r[0]) => b.listed.localeCompare(a.listed), vs: (a: typeof r[0], b: typeof r[0]) => (b.vsIpo ?? -999) - (a.vsIpo ?? -999), rs: (a: typeof r[0], b: typeof r[0]) => (b.rs?.rating ?? -1) - (a.rs?.rating ?? -1), lockup: (a: typeof r[0], b: typeof r[0]) => (a.lockupIn < 0 ? 999 : a.lockupIn) - (b.lockupIn < 0 ? 999 : b.lockupIn) }[sort];
    return [...r].sort(k);
  }, [all, onlyRs, sort]);
  if (!l.ipos) return none("The IPO list");
  const soon = all.filter((x) => x.lockupIn >= 0 && x.lockupIn <= 30 && x.rs);
  return (
    <div className="space-y-4">
      <Lesson>Many of the biggest winners were young companies: in their first year or two after the IPO they often build a first base and break out with no old buyers waiting to sell. Two things to watch: how the stock is doing against its <b>IPO price</b> (holding well above it shows demand), and the <b>lock-up end</b> — usually about 180 days after listing, when early owners may sell and add supply.</Lesson>
      {soon.length > 0 && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12.5px]">Lock-ups ending in the next 30 days: {soon.map((x) => <span key={x.symbol} className="me-3 inline-block"><Sym s={x.symbol} /> <span className="text-[11px] text-muted-foreground">{day(x.lockup)} ({x.lockupIn}d)</span></span>)}</p>}
      <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={onlyRs} onChange={(e) => setOnlyRs(e.target.checked)} />Only stocks in the RS list</label>
        <span className="text-muted-foreground">Sort</span>
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="h-7 rounded border border-border bg-background px-1">
          <option value="vs">vs IPO price</option><option value="rs">RS rating</option><option value="listed">newest first</option><option value="lockup">lock-up soonest</option>
        </select>
        <span className="text-muted-foreground">{rows.length} of {all.length} IPOs from the last 14 months</span>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[720px] text-[12.5px]">
          <thead className="text-[10.5px] uppercase tracking-wide text-muted-foreground"><tr className="text-end"><th className="px-3 py-2 text-start font-medium">Stock</th><th className="font-medium">Listed</th><th className="font-medium">IPO price</th><th className="font-medium">vs IPO price</th><th className="font-medium">Raised</th><th className="px-3 font-medium">Lock-up ends</th></tr></thead>
          <tbody>{rows.slice(0, 150).map((r) => (
            <tr key={r.symbol} className="border-t border-border/50 text-end">
              <td className="px-3 py-1.5 text-start"><Sym s={r.symbol} /><p className="max-w-[260px] truncate text-[11px] text-muted-foreground">{r.name}</p></td>
              <td className="font-mono">{day(r.listed)} <span className="text-[10.5px] text-muted-foreground">{r.days}d</span></td>
              <td className="font-mono">{r.price != null ? r.price.toFixed(2) : "—"}</td>
              <td className={`font-mono ${tone(r.vsIpo)}`}>{pct(r.vsIpo, 0)}</td>
              <td className="font-mono text-muted-foreground">{r.size != null ? money(r.size) : "—"}</td>
              <td className={`px-3 font-mono ${r.lockupIn >= 0 && r.lockupIn <= 30 ? "text-amber-400" : r.lockupIn < 0 ? "text-muted-foreground" : ""}`}>{day(r.lockup)} <span className="text-[10.5px]">{r.lockupIn >= 0 ? `in ${r.lockupIn}d` : "passed"}</span></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

/** Why stocks moved today, in a few sentences each (Tradytics), with RS strong ones first. */
export function Movers({ l, rs, Sym }: { l: SmartLists; rs: Map<string, RsInfo>; Sym: SymFn }) {
  const [onlyRs, setOnlyRs] = useState(false);
  const rows = useMemo(() => (l.movers?.data.rows ?? []).filter((m) => !onlyRs || (rs.get(m.symbol)?.rating ?? 0) >= 70)
    .sort((a, b) => (rs.get(b.symbol)?.rating ?? 0) - (rs.get(a.symbol)?.rating ?? 0)), [l, rs, onlyRs]);
  if (!l.movers) return none("Today's movers");
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-[11.5px]"><label className="flex items-center gap-1.5"><input type="checkbox" checked={onlyRs} onChange={(e) => setOnlyRs(e.target.checked)} />Only RS 70+ stocks</label><span className="text-muted-foreground">{day(l.movers.asOf)} · written by Tradytics from price, volume and headlines</span></div>
      <ul className="grid gap-3 lg:grid-cols-2">
        {rows.map((m) => (
          <li key={m.symbol} className="rounded-xl border border-border bg-card p-3">
            <p className="flex items-baseline gap-2"><Sym s={m.symbol} /><span className="truncate text-[11.5px] text-muted-foreground">{m.name}</span></p>
            <p className="mt-1 text-[13px] font-medium">{m.title}</p>
            <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{m.summary}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
