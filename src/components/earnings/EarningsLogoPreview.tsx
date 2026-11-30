import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { EarningsCompanyLogo } from "./EarningsCompanyLogo";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { QuarterlyTrends } from "@/components/lens/QuarterlyChart";
import { useFundamentalsLens } from "@/hooks/useFundamentalsLens";
import { quarterConsensusOptions, type QuarterReport } from "@/lib/quarterConsensus";

type PreviewRow = QuarterReport & { symbol:string; company:string | null };

function ReportHistory({row}: {row:PreviewRow}) {
  const lens = useFundamentalsLens(row.symbol);
  const consensus = useQuery(quarterConsensusOptions(row.symbol, row.date));
  const release = consensus.data?.find(event => event.date === row.date);
  const completed = release?.consensus?.eps.actual != null || release?.consensus?.revenue.actual != null;
  const refreshed = useRef(false);
  const periods = lens.data?.statements ?? [];
  useEffect(() => {
    const latest = lens.data?.statements.find(period => period.kind === "quarter");
    if (!refreshed.current && lens.data && completed && release &&
        (release.verified?.end ? !latest || release.verified.end > latest.end : !latest?.filed || latest.filed < row.date)) {
      refreshed.current = true;
      void lens.refresh();
    }
  }, [completed, release, lens.data, lens.refresh, row.date]);
  return <>
    {lens.loading && !lens.data && <p role="status" className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
      <Loader2 size={14} className="animate-spin" /> Loading filed quarters…
    </p>}
    {lens.error && !lens.data && <p role="status" className="mb-3 text-xs text-muted-foreground">Filed quarters could not load.</p>}
    <QuarterlyTrends currency={lens.data?.reportingCurrency} periods={periods} compact report={row} suppliedReports={consensus.data} />
  </>;
}

export function EarningsLogoPreview({row}: {row:PreviewRow}) {
  const [open,setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const pinned = useRef(false);
  const clear = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  function enter() {
    clear();
    if (!open) timer.current = setTimeout(() => setOpen(true), 300);
  }
  function leave() {
    clear();
    if (!pinned.current) timer.current = setTimeout(() => setOpen(false), 240);
  }
  return <Popover open={open} modal={false} onOpenChange={value => {
    clear(); pinned.current = value; setOpen(value);
  }}>
    <PopoverTrigger asChild>
      <button type="button" aria-label={row.symbol + " quarterly results preview"}
        className="shrink-0 rounded outline-offset-2 focus-visible:outline focus-visible:outline-primary"
        onPointerEnter={event => { if (event.pointerType === "mouse") enter(); }}
        onPointerLeave={leave} onClick={event => event.stopPropagation()}>
        <EarningsCompanyLogo symbol={row.symbol} />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" side="bottom" sideOffset={7} collisionPadding={10}
      className="z-[70] max-h-[80vh] w-[min(960px,calc(100vw-20px))] overflow-y-auto rounded-xl border-border bg-popover p-3 shadow-2xl"
      onPointerEnter={clear} onPointerLeave={leave} onOpenAutoFocus={event => event.preventDefault()}
      onClick={event => event.stopPropagation()}>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-base font-semibold">{row.symbol}</span>
        <span className="text-sm text-foreground/80">{row.company}</span>
        <time className="text-xs text-muted-foreground" dateTime={row.date}>{row.date}</time>
        <button type="button" className="ml-auto rounded border border-border px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => { clear(); pinned.current=false; setOpen(false); }}>Close</button>
      </div>
      {open && <ReportHistory key={row.symbol + ":" + row.date} row={row}/>}
    </PopoverContent>
  </Popover>;
}
