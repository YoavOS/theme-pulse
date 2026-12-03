import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDownRight, ArrowUpRight, Landmark, Minus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { SectionHead } from "@/components/Explainer";
import { marketLines, type SmartLists } from "@/lib/smartMoney";

/** Market Flag: what big money is doing in the whole market (dealer positioning, breadth, options mood, short selling, insider buying). */
export function SmartMoneyMarket() {
  const [l, setL] = useState<SmartLists | null>(null);
  useEffect(() => { void supabase.functions.invoke("smart-money", { body: { action: "lists" } }).then(({ data }) => setL((data?.lists ?? null) as SmartLists | null)).catch(() => {}); }, []);
  if (!l) return null;
  const lines = marketLines(l);
  const clusters = (l["insider-clusters"]?.data.rows ?? []).filter((r) => r.cluster).length;
  const qqq = l["gamma-qqq"]?.data;
  if (!lines.length && !clusters) return null;
  const icon = (t: string) => (t === "up" ? <ArrowUpRight size={13} className="text-[hsl(152,60%,52%)]" /> : t === "down" ? <ArrowDownRight size={13} className="text-[hsl(352,75%,64%)]" /> : <Minus size={13} className="text-muted-foreground" />);
  return (
    <section>
      <SectionHead className="px-1" icon={<Landmark size={15} className="text-[hsl(152,60%,52%)]" />} title="Smart money" sub="What option dealers, short sellers and insiders are doing across the market. For information — not part of the risk score." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {lines.map((m) => (
          <div key={m.key} className="rounded-xl border border-border bg-card p-3">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{icon(m.tone)}{m.title}</p>
            <p className="mt-1.5 text-[12.5px] leading-snug">{m.text}</p>
            {m.key === "gamma" && qqq?.spot != null && qqq.flip != null && <p className="mt-1 text-[11.5px] text-muted-foreground">QQQ {qqq.spot.toFixed(0)} is {qqq.spot >= qqq.flip ? "above" : "below"} its flip level {qqq.flip.toFixed(0)}.</p>}
          </div>
        ))}
        {clusters > 0 && (
          <div className="rounded-xl border border-border bg-card p-3">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{icon(clusters >= 10 ? "up" : "flat")}Insider group buying</p>
            <p className="mt-1.5 text-[12.5px] leading-snug">{clusters} companies where several insiders bought shares on the open market recently. Many at once tends to show up near market lows, when insiders see value.</p>
          </div>
        )}
      </div>
      <p className="mt-2 px-1 text-[12px]"><Link to="/smart-money" className="text-primary hover:underline">Open Smart Money →</Link> <span className="text-muted-foreground">for the stocks behind these numbers.</span></p>
    </section>
  );
}
