
import { useEffect, useRef, useState } from "react";
import { Copy, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useQuery } from "@tanstack/react-query";
import { earningsEvidenceOptions, fetchEarningsAnalysis, type EarningsAnalysis, type EarningsAnalysisContext } from "@/lib/earningsAnalysis";

const headings = { performance: "Company-reported quarter drivers", outlook: "Management outlook", product: "Business announcement", results: "Reported results vs. estimates", news: "Contemporaneous reporting" };
const showDate = (date?: string) => date ? new Date(date.length === 10 ? date + "T12:00:00Z" : date).toLocaleString("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", ...(date.length > 10 ? { hour: "numeric", minute: "2-digit", timeZoneName: "short" } as const : {}),
}) : "";
const pct = (x?: number | null) => x == null ? "—" : (x > 0 ? "+" : "") + x.toFixed(1) + "%";

const amount = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 3 });
const showAmount = (value: number | null) => value == null ? "—" : amount.format(value);
const showEps = (value: number | null) => value == null ? "—" : value.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 3 });

export default function EarningsAnalysisPanel({ ctx, onClose, autoExplain = false }: { ctx: EarningsAnalysisContext | null; onClose: () => void; autoExplain?: boolean }) {
  return <Dialog open={!!ctx} onOpenChange={open => { if (!open) onClose(); }}>
    {ctx && <AnalysisContent key={ctx.symbol + ":" + ctx.reportDate} ctx={ctx} autoExplain={autoExplain} />}
  </Dialog>;
}

function AnalysisContent({ ctx, autoExplain }: { ctx: EarningsAnalysisContext; autoExplain:boolean }) {
  const sources = useQuery(earningsEvidenceOptions(ctx));
  const [aiData, setAiData] = useState<EarningsAnalysis | null>(null);
  const [askingAi, setAskingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const autoStarted = useRef(false);
  const data = aiData ?? sources.data;
  const reported = data?.reported ?? ctx.verified;
  const dateConflict = !ctx.expectedQuarter && reported?.reportDate != null && reported.reportDate !== ctx.reportDate;
  const error = aiError ?? (sources.isError ? "The source request could not be completed. Try again." : null);

  async function explain() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setAskingAi(true);
    setAiError(null);
    try {
      const response = await fetchEarningsAnalysis(ctx, true, controller.signal);
      if (controller.signal.aborted) return;
      setAiData(response);
      if (response.mode !== "ai" && (ctx.moveKind !== "surprise" || response.evidence.some(item => item.type === "performance"))) setAiError("AI was unavailable. The source evidence is shown below.");
    } catch {
      if (!controller.signal.aborted) setAiError("AI could not complete the request. The source evidence is shown below.");
    } finally {
      if (!controller.signal.aborted) setAskingAi(false);
    }
  }
  useEffect(() => {
    if (!autoExplain || autoStarted.current || !sources.data?.evidence.some(item => item.type === "performance")) return;
    autoStarted.current = true;
    void explain();
  }, [autoExplain, sources.data]);
  useEffect(() => () => request.current?.abort(), []);

  return <DialogContent className="max-h-[90vh] w-[95vw] max-w-2xl overflow-y-auto p-5">
    <DialogHeader className="pr-7 text-start">
      <DialogTitle><span className="font-mono text-primary">{ctx.symbol}</span> · {ctx.moveKind === "surprise" ? (ctx.surpriseMetric === "eps" ? "EPS vs. consensus" : "Revenue vs. consensus") : "Earnings reaction"}</DialogTitle>
      <DialogDescription>{ctx.company && ctx.company + " · "}{ctx.expectedQuarter ? "Fiscal quarter ended " + ctx.expectedQuarter + (reported?.reportDate ? " · released " + reported.reportDate : "") : ctx.reportDate}{data?.reaction && " · reaction session " + data.reaction}</DialogDescription>
    </DialogHeader>
    {ctx.moveKind === "surprise" ? <dl className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/20 p-3 text-xs">
      <div><dt className="text-muted-foreground">Estimate</dt><dd className="mt-1 font-mono text-sm">{ctx.surpriseMetric === "eps" ? showEps(ctx.calendarFigures?.epsEstimate) : showAmount(ctx.calendarFigures?.revenueEstimate)}</dd></div>
      <div><dt className="text-muted-foreground">Reported</dt><dd className="mt-1 font-mono text-sm">{ctx.surpriseMetric === "eps" ? showEps(ctx.calendarFigures?.epsActual) : showAmount(ctx.calendarFigures?.revenueActual)}</dd></div>
      <div><dt className="text-muted-foreground">Surprise</dt><dd className="mt-1 font-mono text-sm">{pct(ctx.surpriseMetric === "eps" ? ctx.epsSurprisePct : ctx.revenueSurprisePct)}</dd></div>
    </dl> : <dl className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/20 p-3 text-xs">
      <div><dt className="text-muted-foreground">{ctx.moveKind === "opening" ? "Opening gap" : "Quote move"}</dt><dd className="mt-1 font-mono text-sm">{pct(ctx.gapPct)}</dd></div>
      <div><dt className="text-muted-foreground">EPS surprise</dt><dd className="mt-1 font-mono text-sm">{pct(dateConflict ? null : ctx.epsSurprisePct)}</dd></div>
      <div><dt className="text-muted-foreground">Revenue surprise</dt><dd className="mt-1 font-mono text-sm">{pct(dateConflict ? null : ctx.revenueSurprisePct)}</dd></div>
    </dl>}
    {reported && <section className="rounded-lg border border-primary/20 bg-primary/5 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Verified quarterly results</h3>
        <a className="text-xs text-primary hover:underline" href={reported.url} target="_blank" rel="noreferrer">SEC-filed earnings release</a>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Quarter ended {reported.end}{reported.reportDate && " · released " + reported.reportDate}</p>
      {dateConflict && <p className="mt-2 text-xs text-amber-400">The calendar lists {ctx.reportDate}. The company release is dated {reported.reportDate}, so calendar surprises are hidden for this entry.</p>}
      <dl className="mt-2 grid grid-cols-2 gap-2">
        {(reported.revenue != null || reported.revenueComparison) && <div>
          <dt className="text-xs text-muted-foreground">{reported.revenueComparison?.basis === "adjusted" ? "Adjusted revenue" : "Reported revenue"}</dt>
          <dd className="font-mono text-sm">{reported.revenueComparison
            ? new Intl.NumberFormat("en-US", {notation:"compact",maximumFractionDigits:2}).format(reported.revenueComparison.current) + " " + reported.revenueComparison.currency
            : showAmount(reported.revenue)}</dd>
          {reported.revenueComparison?.source && <div className="text-xs text-muted-foreground">Comparison · {reported.revenueComparison.source}</div>}
        </div>}
        {reported.epsPairs?.map(pair => <div key={pair.basis + pair.unit}>
          <dt className="text-xs text-muted-foreground">{pair.basis} EPS · year ago → latest</dt>
          <dd className="font-mono text-sm"><bdi>{pair.prior.toFixed(2)} → {pair.current.toFixed(2)} {pair.currency}/{pair.unit}</bdi></dd>
          {pair.source && <div className="text-xs text-muted-foreground">{pair.source}</div>}
        </div>)}
        {!reported.epsPairs?.length && reported.dilutedEPS != null && <div>
          <dt className="text-xs text-muted-foreground">Reported diluted EPS</dt>
          <dd className="font-mono text-sm">{showEps(reported.dilutedEPS)}</dd>
        </div>}
      </dl>
    </section>}
    {ctx.calendarFigures && Object.values(ctx.calendarFigures).some(value => value != null) && <details className="rounded-md border border-border px-3 py-2 text-xs text-muted-foreground">
      <summary className="cursor-pointer font-medium text-foreground">Calendar provider figures</summary>
      <dl className="mt-2 grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-1">
        <div /><div>Actual</div><div>Estimate</div>
        <dt>EPS</dt><dd>{showEps(ctx.calendarFigures.epsActual)}</dd><dd>{showEps(ctx.calendarFigures.epsEstimate)}</dd>
        <dt>Revenue</dt><dd>{showAmount(ctx.calendarFigures.revenueActual)}</dd><dd>{showAmount(ctx.calendarFigures.revenueEstimate)}</dd>
      </dl>
      <p className="mt-2">These figures can use an adjusted basis. SEC figures are shown separately.</p>
    </details>}
    {(!!data?.issuerLinks?.length || data?.webcast) && <section className="rounded-md border border-border px-3 py-2">
      <h3 className="text-xs font-semibold">Company materials</h3>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {data.issuerLinks?.map(link => <a key={link.url} href={link.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">{link.label}</a>)}
        {data.webcast && <a href={data.webcast.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
          Earnings call via Benzinga{data.webcast.time && " · " + data.webcast.time.slice(0, 5) + " ET"}
        </a>}
      </div>
    </section>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={askingAi || (ctx.moveKind === "surprise" ? !data?.evidence.some(item => item.type === "performance") : !data?.evidence.length)} onClick={() => void explain()}
        className="inline-flex items-center gap-2 rounded-md border border-primary/40 bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary disabled:opacity-50">
        {askingAi ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Explain with AI
      </button>
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(ctx.symbol); toast.success(ctx.symbol + " copied for TradingView"); }
        catch { toast.error("Could not copy the ticker."); }
      }} className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm"><Copy size={14} /> Copy ticker</button>
      {sources.isError && !data && <button className="rounded-md border border-border px-3 py-1.5 text-sm" onClick={() => void sources.refetch()}>Retry sources</button>}
    </div>
    {sources.isFetching && !data && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={14} className="animate-spin" /> Checking filings and dated coverage…</p>}
    {error && <p role="status" className="text-sm text-muted-foreground">{error}</p>}
    {data && <section className="space-y-3 rounded-lg border border-primary/25 bg-primary/5 p-4">
      <div>
        <h3 className="text-sm font-semibold">{data.mode === "ai" ? "Possible drivers · AI assessment" : "Possible drivers · Source review"}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{ctx.moveKind === "surprise" ? "The report can identify business factors. It may leave their contribution to the difference from consensus unclear." : "These sources can suggest what contributed to the move. The exact cause remains uncertain."}</p>
      </div>
      {data.upcoming && <p className="text-sm">This report is upcoming. Evidence can be reviewed once the company reports.</p>}
      {!data.upcoming && !data.drivers.length && <p className="text-sm">The available evidence does not support a specific driver.</p>}
      {data.drivers.map(driver => {
        const source = data.evidence.find(item => item.id === driver.id);
        if (!source) return null;
        return <article key={driver.id} className="rounded-md border border-border bg-card/60 p-3">
          <h4 className="text-sm font-semibold">{headings[source.type]}</h4>
          <p className="mt-1 text-sm">{driver.explanation}</p>
          <p className="mt-2 border-l-2 border-primary/30 pl-2 text-xs leading-relaxed text-muted-foreground">{source.text}</p>
          <p className="mt-2 text-xs">{source.url ? <a className="text-primary underline" href={source.url} target="_blank" rel="noreferrer">{source.label}</a> : source.label}{source.published && " · " + showDate(source.published)}</p>
        </article>;
      })}
      {data.filing && <p className="text-xs text-muted-foreground">
        <a href={data.filing.url} target="_blank" rel="noreferrer" className="text-primary underline">{data.filing.label}</a>
        {" · "}{showDate(data.filing.published)}{!data.filing.knownBefore && " · Timing not verified before the reaction window"}
      </p>}
      {data.evidence.some(item => !data.drivers.some(d => d.id === item.id)) && <details className="text-xs">
        <summary className="cursor-pointer font-medium">Other evidence</summary>
        <ul className="mt-2 space-y-2 text-muted-foreground">{data.evidence.filter(item => !data.drivers.some(d => d.id === item.id)).map(item => <li key={item.id}>
          {item.url ? <a href={item.url} target="_blank" rel="noreferrer" className="text-primary underline">{item.label}</a> : item.label}
          {item.published && " · " + showDate(item.published)}<p>{item.text}</p>
        </li>)}</ul>
      </details>}
    </section>}
  </DialogContent>;
}

