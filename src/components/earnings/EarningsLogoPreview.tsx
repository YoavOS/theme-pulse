import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { EarningsCompanyLogo } from "./EarningsCompanyLogo";
import { FinancialPreview, useFinancialPreview } from "@/components/lens/FinancialPreview";
import { QuarterlyTrends } from "@/components/lens/QuarterlyChart";
import { useFundamentalsLens } from "@/hooks/useFundamentalsLens";
import { quarterConsensusOptions, type QuarterReport } from "@/lib/quarterConsensus";

type PreviewRow = QuarterReport & { symbol:string; company:string | null };

function ReportHistory({row}: {row:PreviewRow}) {
  const lens = useFundamentalsLens(row.symbol);
  const native = lens.data?.reportingCurrency != null && lens.data.reportingCurrency !== "USD";
  const consensus = useQuery({...quarterConsensusOptions(row.symbol, row.date), enabled:!native});
  const release = consensus.data?.find(event => event.date === row.date) ?? row;
  const completed = release?.consensus?.eps.actual != null || release?.consensus?.revenue.actual != null;
  const refreshed = useRef(false);
  const periods = lens.data?.statements ?? [];
  useEffect(() => {
    const latest = lens.data?.statements.find(period => period.kind === "quarter");
    if (!native && !refreshed.current && lens.data && completed && release &&
        (release.verified?.end ? !latest || release.verified.end > latest.end : !latest?.filed || latest.filed < row.date)) {
      refreshed.current = true;
      void lens.refresh();
    }
  }, [completed, release, lens.data, lens.refresh, row.date, native]);
  return <>
    {!lens.data && !lens.error && <p role="status" className="my-3 flex items-center gap-2 text-xs text-muted-foreground">
      <Loader2 size={14} className="animate-spin" /> Loading quarterly history and estimates…
    </p>}
    {lens.error && !lens.data && <p role="status" className="mb-3 text-xs text-muted-foreground">Filed history is unavailable. Any calendar estimates appear below.</p>}
    <QuarterlyTrends currency={lens.data?.reportingCurrency} periods={periods} compact report={row} suppliedReports={consensus.data} />
  </>;
}

const PreviewContext = createContext<ReturnType<typeof useFinancialPreview<string>> | null>(null);
const reportKey = (row: PreviewRow) => row.symbol + ":" + row.date;

export function CalendarFinancialPreviews({ rows, children }: { rows: PreviewRow[]; children: ReactNode }) {
  const preview = useFinancialPreview<string>();
  const reports = useMemo(() => new Map(rows.map(row => [reportKey(row), row])), [rows]);
  const { active, dismiss } = preview;
  const row = active && reports.get(active.key);
  useEffect(() => {
    if (active && (!row || !active.anchor.isConnected)) dismiss();
  }, [active, row, dismiss]);
  const bounds = active?.anchor.getBoundingClientRect();
  const side = bounds && bounds.top > window.innerHeight - bounds.bottom ? "top" : "bottom";
  return <PreviewContext.Provider value={preview}>
    {children}
    {row && <FinancialPreview preview={preview} side={side}
      label={row.symbol + " quarterly results"} closeLabel="Close quarterly results"
      className="w-[min(920px,calc(100vw-24px))] h-[610px] !animate-none"
      heading={<div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-mono text-base font-semibold">{row.symbol}</span>
        <span className="text-sm text-foreground/80">{row.company}</span>
        <time className="text-xs text-muted-foreground" dateTime={row.date}>{row.date}</time>
      </div>}>
      <ReportHistory key={reportKey(row)} row={row} />
    </FinancialPreview>}
  </PreviewContext.Provider>;
}

export function EarningsLogoPreview({ row }: { row: PreviewRow }) {
  const preview = useContext(PreviewContext)!;
  const key = reportKey(row);
  return <button type="button" aria-label={row.symbol + " quarterly results preview"}
    className="inline-flex min-h-9 max-w-full shrink-0 items-center gap-1.5 rounded-md px-1.5 text-start text-[13px] font-bold text-foreground hover:bg-primary/10 focus-visible:outline focus-visible:outline-primary [&>*]:pointer-events-none"
    {...preview.trigger<HTMLButtonElement>(key)}
    onClick={event => {
      event.stopPropagation();
      preview.pin(key, event.currentTarget, event.detail === 0);
    }}>
    <EarningsCompanyLogo symbol={row.symbol} />
    <span className="max-w-[70px] truncate">{row.symbol}</span>
  </button>;
}
