import { CheckCircle2, Loader2, MinusCircle, XCircle } from "lucide-react";
import { Card } from "@/components/ui/card";
import { useSmartStock } from "@/components/stock/WhoIsBehind";
import { demandSupply, type Check } from "@/lib/demandSupply";

/**
 * Minervini checker tab "Demand & supply": the I (institutional sponsorship) and S (supply) of CAN SLIM,
 * from fund filings, free float, short interest and the share count in the annual reports.
 */
const ICON = { pass: <CheckCircle2 className="text-gain-medium" size={16} />, fail: <XCircle className="text-loss-medium" size={16} />, neutral: <MinusCircle className="text-muted-foreground" size={16} /> };

export function DemandSupplyCard({ symbol, yearShares }: { symbol: string; yearShares: (number | null)[] }) {
  const s = useSmartStock(symbol);
  const checks = demandSupply(s.data, yearShares);
  const group = (g: Check["group"], title: string, sub: string) => {
    const c = checks.filter((x) => x.group === g);
    return (
      <div>
        <h4 className="text-[13px] font-semibold">{title}</h4>
        <p className="mb-2 text-[11.5px] text-muted-foreground">{sub}</p>
        {c.length === 0 ? <p className="text-[12px] text-muted-foreground">No data for this part yet.</p> : (
          <ul className="space-y-2">{c.map((x) => (
            <li key={x.key} className="flex gap-2"><span className="mt-0.5">{ICON[x.status]}</span>
              <div className="min-w-0"><p className="flex flex-wrap items-baseline gap-x-2 text-[13px]"><span>{x.label}</span><span className="font-mono text-[12.5px]">{x.value}</span></p><p className="text-[11.5px] text-muted-foreground">{x.why}</p></div></li>
          ))}</ul>
        )}
      </div>
    );
  };
  const passed = checks.filter((c) => c.status === "pass").length, judged = checks.filter((c) => c.status !== "neutral").length;
  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="font-display text-[15px] font-semibold tracking-tight">Demand &amp; supply — the I and S of CAN SLIM</h3>
        {judged > 0 && <span className="text-[12px] text-muted-foreground">{passed} of {judged} checks pass</span>}
      </div>
      {s.state === "loading" ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={13} className="animate-spin" />Reading fund filings, float and short interest…</p>
        : s.state === "error" ? <p className="text-sm text-muted-foreground">{s.error}</p>
        : <div className="grid gap-6 md:grid-cols-2">
            {group("I", "I — Institutional sponsorship", "Are big investors buying it? Their buying is what moves leaders.")}
            {group("S", "S — Supply of shares", "How many shares are there to buy, and is that number shrinking?")}
          </div>}
      <p className="text-[11px] text-muted-foreground">Funds: 13F filings (Equibles), up to 45 days after the quarter. Float and short interest: Massive / FINRA. Share count: the annual reports. More detail in the stock panel's "Who's behind it".</p>
    </Card>
  );
}
