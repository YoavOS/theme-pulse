import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Maximize2 } from "lucide-react";
import { QuarterlyTrends } from "@/components/lens/QuarterlyChart";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useFundamentalsLens } from "@/hooks/useFundamentalsLens";
import { quarterConsensusOptions } from "@/lib/quarterConsensus";
import { peFromLens } from "@/lib/peHistory";
import type { Bars } from "@/lib/portfolio/engine";
import { PeChart } from "./PeChart";

export default function ChartEarnings({ symbol, bars = null }: { symbol: string; bars?: Bars | null }) {
  const [expanded,setExpanded] = useState(false);
  const lens = useFundamentalsLens(symbol);
  const consensus = useQuery({ ...quarterConsensusOptions(symbol),enabled:!!lens.data && (lens.data.reportingCurrency ?? "USD") === "USD" });
  const charts = lens.data ? <QuarterlyTrends periods={lens.data.statements ?? []} currency={lens.data.reportingCurrency}
    compact stacked={!expanded} suppliedReports={consensus.data} /> : lens.error
    ? <p className="text-xs text-muted-foreground">Quarterly history unavailable. <button type="button" onClick={() => void lens.refresh()} className="text-primary hover:underline">Try again</button></p>
    : <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 size={13} className="animate-spin" />Loading quarterly history…</p>;
  const pe = lens.data ? peFromLens(lens.data) : null;
  return <>
    {pe && <PeChart pe={pe} bars={bars} />}
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">Quarterly results</h3>
      <button type="button" onClick={() => setExpanded(true)} className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent">
        <Maximize2 size={12} /> Expand charts
      </button>
    </div>
    {lens.data && consensus.isError && <p className="text-xs text-muted-foreground">Analyst estimates couldn’t load. <button type="button" onClick={() => void consensus.refetch()} className="text-primary hover:underline">Retry</button></p>}
    {!expanded && charts}
    {expanded && <Dialog open onOpenChange={setExpanded}><DialogContent className="max-h-[90vh] max-w-6xl overflow-y-auto">
      <DialogHeader><DialogTitle>{symbol} quarterly results</DialogTitle></DialogHeader>{charts}
    </DialogContent></Dialog>}
  </>;
}
