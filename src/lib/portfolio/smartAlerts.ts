import type { Alert } from "@/lib/portfolio/engine";
import type { SmartStock } from "@/lib/whoIsBehind";

/**
 * Portfolio alerts from "who's behind it": insiders selling (not pre-planned) or buying, a jump in
 * short interest, funds leaving, and a fresh company announcement. Pure; tested.
 */
const money = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}K`);
const ago = (today: string, n: number) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 864e5).toISOString().slice(0, 10);

export function smartAlerts(symbol: string, s: SmartStock | null, today: string): Alert[] {
  if (!s) return [];
  const out: Alert[] = [];
  const p = s.parts;
  const m30 = ago(today, 30), d7 = ago(today, 7);
  const trades = (p.insiders?.data.trades ?? []).filter((t) => t.date >= m30);
  const unplanned = trades.filter((t) => t.side === "sell" && !t.plan).reduce((a, t) => a + (t.value ?? 0), 0);
  const bought = trades.filter((t) => t.side === "buy");
  // judge a sale by the part of the seller's holding it was, when we know it
  const people = (p.insiders?.data.people90 ?? []).filter((x) => x.side === "sell" && x.last >= m30 && x.plannedShare < 0.5);
  const big = people.filter((x) => x.pctOfHolding != null && x.pctOfHolding >= 10 && x.value >= 250e3).sort((a, b) => b.pctOfHolding! - a.pctOfHolding!)[0];
  if (big) out.push({ symbol, kind: "smart", level: "medium", text: `${big.name}${big.role ? ` (${big.role})` : ""} sold about ${Math.round(big.pctOfHolding!)}% of their shares (${money(big.value)}), not through a pre-planned sale` });
  else if (!people.some((x) => x.pctOfHolding != null) && unplanned >= 5e6) out.push({ symbol, kind: "smart", level: "medium", text: `Insiders sold ${money(unplanned)} in the last 30 days, not through pre-planned sales` });
  if (bought.length) out.push({ symbol, kind: "smart", level: "good", text: `${new Set(bought.map((t) => t.name)).size} insider${new Set(bought.map((t) => t.name)).size === 1 ? "" : "s"} bought ${money(bought.reduce((a, t) => a + (t.value ?? 0), 0))} on the open market in the last 30 days` });
  const h = p.shorts?.data.history ?? [];
  if (h.length >= 2 && h.at(-1)!.date >= ago(today, 25)) {
    const ch = (h.at(-1)!.shares / h.at(-2)!.shares - 1) * 100;
    if (ch >= 25 && (p.shorts?.data.pctFloat ?? 5) >= 3) out.push({ symbol, kind: "smart", level: "medium", text: `Short interest jumped ${ch.toFixed(0)}% at the last count (${p.shorts?.data.pctFloat?.toFixed(1) ?? "—"}% of the float)` });
  }
  const q = p.owners?.data.quarters ?? [], shCh = p.owners?.data.sharesChangePct;
  if (shCh != null) {
    if (shCh <= -5) out.push({ symbol, kind: "smart", level: "low", text: `Funds held ${Math.abs(shCh).toFixed(0)}% fewer of its shares at the end of last quarter` });
  } else if (q.length >= 2 && q.at(-1)!.funds != null && q.at(-2)!.funds) {
    const ch = (q.at(-1)!.funds! / q.at(-2)!.funds! - 1) * 100;
    if (ch <= -5) out.push({ symbol, kind: "smart", level: "low", text: `${Math.abs(ch).toFixed(0)}% fewer funds held it at the end of last quarter` });
  }
  const ev = (p.events?.data ?? []).filter((e) => e.date >= d7 && !/financial_statements|exhibits|other/i.test(e.category));
  if (ev.length) out.push({ symbol, kind: "smart", level: "low", text: `Company announcement this week: ${(ev[0].detail ?? ev[0].category).replace(/_/g, " ")}` });
  return out;
}
