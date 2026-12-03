import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Landmark } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useSponsorship } from "@/hooks/useSponsorship";
import { openStockSheet } from "@/lib/chart";
import { loadRs } from "@/lib/smartRs";
import { backedLeaders, signalsBySymbol, type RsInfo, type SmartLists } from "@/lib/smartMoney";

/** Dashboard: a short "smart money today" — RS leaders with money behind them, hottest themes, where options money went. */
export function SmartMoneyToday() {
  const [l, setL] = useState<SmartLists | null>(null);
  const [rs, setRs] = useState<Map<string, RsInfo>>(new Map());
  const sponsors = useSponsorship(true);
  useEffect(() => {
    void supabase.functions.invoke("smart-money", { body: { action: "lists" } }).then(({ data }) => setL((data?.lists ?? null) as SmartLists | null)).catch(() => {});
    void loadRs().then(setRs);
  }, []);
  const backed = useMemo(() => (l && rs.size ? backedLeaders(signalsBySymbol(l, sponsors), rs, 85, 2) : []), [l, rs, sponsors]);
  if (!l || !Object.keys(l).length) return null;
  const themes = [...(l.themes?.data.rows ?? [])].filter((t) => t.change != null).sort((a, b) => (b.change ?? 0) - (a.change ?? 0));
  const flows = (l["flow-sectors"]?.data.rows ?? []).filter((r) => r.sector).sort((a, b) => b.net - a.net);
  const money = (v: number) => `${v < 0 ? "−" : "+"}$${(Math.abs(v) / 1e6).toFixed(0)}M`;
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-baseline gap-2">
        <Landmark size={15} className="text-[hsl(152,60%,52%)]" />
        <h2 className="text-sm font-semibold">Smart money today</h2>
        <span className="text-[11.5px] text-muted-foreground">funds, insiders and options traders, crossed with RS</span>
        <Link to="/smart-money" className="ms-auto text-[12px] text-primary hover:underline">Open Smart Money →</Link>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <p className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">RS 85+ leaders with 2+ kinds of money</p>
          {backed.length === 0 ? <p className="text-[12px] text-muted-foreground">None today.</p> : backed.slice(0, 6).map((b) => (
            <button key={b.symbol} onClick={() => openStockSheet({ symbol: b.symbol, source: "Smart money today" })} className="block w-full truncate text-start text-[12.5px] hover:text-primary">
              <span className="font-mono font-semibold">{b.symbol}</span> <span className="text-muted-foreground">· {[...new Set(b.signals.filter((s) => s.tone === "up").map((s) => s.kind))].join(", ")}</span>
            </button>
          ))}
        </div>
        <div>
          <p className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">Strongest themes, last session</p>
          {themes.slice(0, 6).map((t) => <p key={t.name} className="flex justify-between gap-2 text-[12.5px]"><span className="truncate">{t.name}</span><span className="font-mono text-[hsl(152,60%,52%)]">{(t.change ?? 0) >= 0 ? "+" : ""}{t.change?.toFixed(1)}%</span></p>)}
          {!themes.length && <p className="text-[12px] text-muted-foreground">Not fetched yet.</p>}
        </div>
        <div>
          <p className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">Options money by sector</p>
          {flows.length ? [...flows.slice(0, 3), ...flows.slice(-2)].map((r) => <p key={r.sector} className="flex justify-between gap-2 text-[12.5px]"><span className="truncate">{r.sector}</span><span className={`font-mono ${r.net >= 0 ? "text-[hsl(152,60%,52%)]" : "text-[hsl(352,75%,64%)]"}`}>{money(r.net)}</span></p>) : <p className="text-[12px] text-muted-foreground">Not fetched yet.</p>}
        </div>
      </div>
    </section>
  );
}
