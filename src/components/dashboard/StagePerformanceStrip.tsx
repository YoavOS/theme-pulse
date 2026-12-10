import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { openStockSheet } from "@/lib/chart";
import { STAGE_COLORS, STAGE_NAMES } from "@/lib/stageAnalysis";
import { PERFORMANCE_STAGES, type PerformanceStage, type StagePerformance } from "../../../supabase/functions/_shared/stagePerformance";

let saved: StagePerformance | null = null;
let request: Promise<StagePerformance> | null = null;

function loadPerformance() {
  if (request) return request;
  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/index-drivers?view=stage-performance`;
  request = fetch(url, { headers: { Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY}` } })
    .then(async response => {
      if (!response.ok) throw new Error("Stage performance unavailable");
      saved = await response.json() as StagePerformance;
      return saved;
    }).finally(() => { request = null; });
  return request;
}

const percent = (value: number) => {
  const rounded = Number(value.toFixed(2));
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(2)}%`;
};
const tone = (value: number | null) => value && Math.abs(value) >= 0.005
  ? value > 0 ? "text-gain-medium" : "text-loss-medium"
  : "text-muted-foreground";
const quoteTime = (ms: number) => new Date(ms).toLocaleTimeString("en-US", {
  hour: "numeric", minute: "2-digit", timeZone: "America/New_York",
});

export default function StagePerformanceStrip() {
  const section = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);
  const [data, setData] = useState(saved);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [activeStage, setActiveStage] = useState<PerformanceStage | null>(null);
  const shouldLoad = inView || activeStage !== null;
  const group = data?.groups.find(group => group.stage === activeStage);

  useEffect(() => {
    if (!section.current) return;
    if (!window.IntersectionObserver) { setInView(true); return; }
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { rootMargin: "250px" });
    observer.observe(section.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!shouldLoad) return;
    let cancelled = false;
    function update() {
      if (document.visibilityState === "hidden") return;
      setLoading(true);
      void loadPerformance().then(result => {
        if (cancelled) return;
        setData(result);
        setError(false);
      }).catch(() => {
        if (!cancelled) setError(true);
      }).finally(() => {
        if (!cancelled) setLoading(false);
      });
    }
    update();
    const timer = window.setInterval(update, 120_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [shouldLoad, refresh]);

  return (
    <section ref={section} className="mt-6 rounded-lg border border-border bg-card px-4 py-3" aria-label="Stage performance today">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="font-display text-[13px] font-semibold tracking-tight">Stage performance today</h2>
          <p className="text-xs text-muted-foreground">
            {data ? `${data.session} · ${data.live ? "Regular session in progress" : "Regular session close"}` : "Regular session"}
          </p>
        </div>
        <button type="button" onClick={() => setRefresh(value => value + 1)} disabled={loading}
          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
          aria-label="Refresh stage performance" title="Refresh stage performance">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {PERFORMANCE_STAGES.map(stage => {
          const result = data?.groups.find(group => group.stage === stage);
          const upPct = result?.priced ? Math.round(result.up / result.priced * 100) : null;
          const downPct = result?.priced ? result.down / result.priced * 100 : 0;
          return (
            <button key={stage} type="button" onClick={() => setActiveStage(stage)}
              disabled={!result?.stocks.length}
              className="min-w-0 rounded-md border border-border bg-background/40 p-3 text-left transition-colors hover:border-primary/50 hover:bg-muted/30 disabled:cursor-default disabled:hover:border-border disabled:hover:bg-background/40">
              <span className="flex items-center gap-2 text-xs font-medium" style={{ color: STAGE_COLORS[stage] }}>
                {STAGE_NAMES[stage]}{Boolean(result?.stocks.length) && <ArrowUpRight className="ml-auto h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />}
              </span>
              <span className={`mt-1.5 block font-mono text-lg font-semibold tabular-nums ${tone(result?.median ?? null)}`}>
                {result?.median == null ? "—" : percent(result.median)}
              </span>
              <span className="mt-2 flex h-1 overflow-hidden rounded bg-muted" aria-hidden>
                <span className="bg-gain-medium" style={{ width: `${result?.priced ? result.up / result.priced * 100 : 0}%` }} />
                <span className="ml-auto bg-loss-medium" style={{ width: `${downPct}%` }} />
              </span>
              <span className="mt-1.5 flex flex-wrap justify-between gap-x-2 text-[11px] text-muted-foreground">
                <span>{upPct === null ? "Up —" : `${upPct}% up`}</span>
                <span>{result ? `${result.priced} of ${result.stocks.length} priced` : "— priced"}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground" aria-live="polite">
        {error && (data ? "Refresh unavailable. Showing the last result. " : "Stage performance is temporarily unavailable. ")}
        {data
          ? `Median stock return vs. the prior close · Stages for week ending ${data.stageWeek} · ${data.transitions} in transition · ${data.unclassified} unclassified${data.live ? ` · Updated ${quoteTime(data.updatedAt)} ET` : ""}`
          : !error && (loading ? "Loading returns and price coverage…" : "Median stock return vs. the prior close")}
      </p>

      <Sheet open={activeStage !== null} onOpenChange={open => { if (!open) setActiveStage(null); }}>
        <SheetContent className="flex w-full flex-col p-4 sm:max-w-md">
          <SheetHeader className="pr-8">
            <SheetTitle>{group ? STAGE_NAMES[group.stage] : "Stage performance"}</SheetTitle>
            <SheetDescription>{data && group ? `${data.session} · Regular session · ${group.priced} of ${group.stocks.length} stocks priced` : "Regular session stock returns"}</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-background text-muted-foreground">
                <tr><th className="px-2 py-2 font-medium">Stock</th><th className="px-2 py-2 text-right font-medium">Day return</th></tr>
              </thead>
              <tbody>
                {group?.stocks.map(stock => (
                  <tr key={stock.symbol} className="border-t border-border/60 hover:bg-muted/40">
                    <td className="px-2 py-2">
                      <button type="button" className="block max-w-full text-left hover:text-primary" onClick={() => {
                        setActiveStage(null);
                        openStockSheet({ symbol: stock.symbol, source: "Stage performance", facts: [
                          { label: "Regular session", value: stock.change === null ? "No price" : percent(stock.change), tone: stock.change },
                        ] });
                      }}>
                        <strong>{stock.symbol}</strong>
                        {stock.name && <span className="ml-2 text-muted-foreground">{stock.name}</span>}
                      </button>
                    </td>
                    <td className={`whitespace-nowrap px-2 py-2 text-right font-mono ${tone(stock.change)}`}>
                      {stock.change === null ? "No price" : percent(stock.change)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SheetContent>
      </Sheet>
    </section>
  );
}
