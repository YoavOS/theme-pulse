import { CURRENT_PRICE_LINE_OPACITY } from "@/lib/chart";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Briefcase, ExternalLink, GraduationCap, Loader2, Trophy } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { hasReportedEarnings, nextEarnings, type Bars, type Context, type EarnRow, type Quote } from "@/lib/portfolio/engine";
import { getStockBars } from "@/lib/stockBars";
import { priceSource } from "@/lib/portfolio/engine";
import { CHART } from "@/components/lens/QuarterlyChart";
import { StockChart, type Range } from "./StockChart";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export function ChartHost({ symbol, onClose }: { symbol: string; onClose: () => void }) {
  const [bars, setBars] = useState<Bars | null>(null);
  const [ctx, setCtx] = useState<Context | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [earn, setEarn] = useState<EarnRow[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "downloading" | "ready" | "none">("idle");
  const [range, setRange] = useState<Range>(() => { try { return (localStorage.getItem("chart-range") as Range) || "6M"; } catch { return "6M"; } });
  useEffect(() => { try { localStorage.setItem("chart-range", range); } catch { /* ignore */ } }, [range]);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    void db.rpc("portfolio_context", { syms: [symbol] }).abortSignal(signal).then(({ data }) => {
      if (!signal.aborted) setCtx(data?.[0] ?? null);
    }).catch(() => undefined);
    void getStockBars(symbol).then(async cached => {
      if (signal.aborted) return;
      if (cached?.c.length) { setBars(cached); setState("ready"); }
      else setState("downloading");
      const result = await getStockBars(symbol, true);
      if (!signal.aborted) { setBars(result); setState(result ? "ready" : "none"); }
    });
    void supabase.functions.invoke("portfolio-live", { body: { symbols: [symbol], parts: ["quotes", "earnings"] }, signal }).then(({ data }) => {
      if (signal.aborted) return;
      setQuote(data?.quotes?.[symbol] ?? null);
      setEarn(data?.earnings?.[symbol]?.rows ?? []);
    }).catch(() => undefined);
    return () => request.abort();
  }, [symbol]);

  const last = bars?.c[bars.c.length - 1] ?? null, prev = bars && bars.c.length > 1 ? bars.c[bars.c.length - 2] : null;
  const price = quote?.price ?? last, base = quote?.price != null ? quote.prevClose : prev;
  const chg = price != null && base ? (price / base - 1) * 100 : null;
  const plan = nextEarnings(earn);
  const today = new Date().toISOString().slice(0, 10);
  const markers = earn.filter((e) => e.date <= today && hasReportedEarnings(e)).map((e) => ({ date: e.date, kind: "earnings" as const, title: `Earnings ${e.date}` }));
  const levels = quote?.price != null && bars && bars.d[bars.d.length - 1] < today ? [{ price: quote.price, label: "quote " + quote.price.toFixed(2), color: "hsl(var(--foreground))", dash: "2 3", lineOpacity: CURRENT_PRICE_LINE_OPACITY }] : [];

  return (
    <Dialog open={!!symbol} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[94vh] w-[96vw] max-w-[1180px] overflow-y-auto p-5">
        {symbol && (
          <>
            <DialogHeader className="space-y-1 text-start">
              <p className="text-xs font-semibold uppercase tracking-widest text-primary">{[ctx?.industry ?? ctx?.sector, ctx?.themes?.slice(0, 2).join(", ")].filter(Boolean).join(" · ") || "Daily chart"}</p>
              <DialogTitle className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-2xl">
                <span className="font-mono">{symbol}</span>
                <span className="text-base font-normal text-muted-foreground">{ctx?.company ?? quote?.name ?? ""}</span>
                {price != null && <span className="font-mono text-xl">{price.toFixed(2)}{chg != null && <span className="ms-2 text-base" style={{ color: chg >= 0 ? CHART.positive : CHART.negative }}>{chg >= 0 ? "+" : ""}{chg.toFixed(2)}%</span>}</span>}
              </DialogTitle>
              <DialogDescription asChild>
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                  {ctx?.rs_rating != null && <span className="rounded-md bg-muted px-2 py-0.5">RS <b className="font-mono">{ctx.rs_rating}</b></span>}
                  {ctx?.stage != null && <span className="rounded-md bg-muted px-2 py-0.5">Stage <b className="font-mono">{ctx.substage ?? ctx.stage}</b>{ctx.weeks_in_stage != null ? ` · ${ctx.weeks_in_stage}w` : ""}</span>}
                  {price != null && <span>{priceSource(quote, bars)}</span>}
                  {plan && <span className={`rounded-md px-2 py-0.5 ${plan.sessionsLeft <= 5 ? "bg-amber-400/15 text-amber-200" : "bg-muted"}`}>Earnings {plan.date} {plan.bell === "before" ? "before the open" : plan.bell === "after" ? "after the close" : ""} · {plan.sessionsLeft} session{plan.sessionsLeft === 1 ? "" : "s"} left</span>}
                  <span className="ms-auto flex gap-2">
                    <a href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(symbol)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:text-primary"><ExternalLink size={12} />TradingView</a>
                    <Link to={`/lens?symbol=${symbol}`} onClick={() => onClose()} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:text-primary"><GraduationCap size={12} />Fundamentals</Link>
                    <Link to={`/minervini?symbol=${symbol}`} onClick={() => onClose()} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:text-primary"><Trophy size={12} />Minervini</Link>
                    <Link to={`/portfolio?add=${symbol}`} onClick={() => onClose()} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:text-primary"><Briefcase size={12} />Add to portfolio</Link>
                  </span>
                </div>
              </DialogDescription>
            </DialogHeader>
            <div className="mt-3">
              {state === "ready" && bars ? <StockChart bars={bars} eventSubject={{symbol,company:ctx?.company ?? quote?.name}} markers={markers} levels={levels} range={range} onRange={setRange} height={420}
                note={bars.c.length < 200 ? `Only ${bars.c.length} days of history — the 200 SMA needs 200.` : null} />
                : state === "none" ? <p className="py-16 text-center text-sm text-muted-foreground">No daily prices found for {symbol}.</p>
                : <p className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 size={15} className="animate-spin" />{state === "downloading" ? "Downloading 5 years of daily prices (first time only)…" : "Loading…"}</p>}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

