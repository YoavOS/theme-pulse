import type { EpsPair, compareEps } from "../../../supabase/functions/_shared/earningsFacts";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, ScanLine } from "lucide-react";
import { scanEarningsWithCoverage } from "@/lib/earningsCoverage";
import EarningsAnalysisPanel from "@/components/earnings/EarningsAnalysisPanel";
import { EarningsGapDriver } from "@/components/earnings/EarningsGapDriver";
import { openingGapContext, type EarningsAnalysisContext } from "@/lib/earningsAnalysis";
import { TvExportButton } from "./TvExportButton";
import { ChartButton } from "@/components/chart/ChartButton";
import { openStockSheet } from "@/lib/chart";
import type { AiLang } from "@/lib/ai";

interface Gap {
  symbol: string; company: string | null; industry: string | null; industrySource?: string | null; reportDate: string; reactionDate: string; reportTime: "BMO" | "AMC";
  gapPct: number; reactionClosePct: number | null; relativeVolume: number | null;
  epsGrowthYoY: number | null; revenueGrowthYoY: number | null; growthSource?: string | null; epsGrowthSource?: string | null; revenueGrowthSource?: string | null; priceSource?: string | null;
  epsComparison?: EpsPair & ReturnType<typeof compareEps>;
  volumeSource?: string;
  revenueGrowthBasis?: "reported"|"adjusted";
  revenueGrowthRounded?: boolean;
  epsSurprisePct: number | null; revenueSurprisePct: number | null;
  epsSource?: string; revenueSource?: string;
  epsActual: number | null; epsEstimate: number | null; revenueActual: number | null; revenueEstimate: number | null;
}

interface ScanResult {
  from: string; to: string; rows: Gap[];
  diagnostics?: { reports?: number; unconfirmedTiming?: number; calendarOnly?: number; pendingReaction?: number; duringMarket?: number; nonTradingReport?: number; missingMarketSessions?: number; coverageRetryMs?: number | null; symbolsScanned?: number; noBars?: number; missingReactionBars?: number;
    dateConflicts?: {symbol:string;calendarDate:string;releaseDate:string}[]; yahooVolumeUsed?: number; yahooPairsUsed?: number;
    providerFailures?: number; omittedSymbols?: number; partial?: boolean; massiveBars?: number; massiveSessions?: number; massiveStatus?: string | null };
}

const powerGrowth = (r: Gap) => (r.epsGrowthYoY ?? -Infinity) >= 25 &&
  (r.revenueGrowthYoY ?? -Infinity) >= 10 && (r.relativeVolume ?? 0) >= 1.5;
const cannotEvaluate = (r: Gap) => !powerGrowth(r) &&
  !(r.epsComparison && ["turned-loss","loss-narrowed","loss-widened","loss-unchanged"].includes(r.epsComparison.state)) &&
  (r.epsGrowthYoY == null || r.revenueGrowthYoY == null || r.relativeVolume == null) &&
  !((r.epsGrowthYoY != null && r.epsGrowthYoY < 25) ||
    (r.revenueGrowthYoY != null && r.revenueGrowthYoY < 10) ||
    (r.relativeVolume != null && r.relativeVolume < 1.5));
const pct = (n: number | null | undefined) => n == null ? "—" : (n > 0 ? "+" : "") + n.toFixed(1) + "%";

export default function EarningsGappersLab({ lang }: { lang: AiLang }) {
  const t = (en: string, he: string) => lang === "he" ? he : en;
  const [analysis, setAnalysis] = useState<EarningsAnalysisContext | null>(null);
  const [days, setDays] = useState(14);
  const [gap, setGap] = useState(5);
  const [fillMissingPrices, setFillMissingPrices] = useState(true);
  const [powerOnly, setPowerOnly] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function scan() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setResult(null); setError(null); setLoading(true);
    try {
      await scanEarningsWithCoverage<ScanResult>({
        localOnly: true, lookbackDays: days, minGapPct: gap, minMarketCap: 0, enableAi: false, fillMissingPrices,
      }, controller.signal, setResult, () => setBackfilling(true));
    } catch {
      if (!controller.signal.aborted) setError(t("The scan could not finish. Try again in a moment.", "הסריקה לא הושלמה. אפשר לנסות שוב בעוד רגע."));
    } finally {
      if (!controller.signal.aborted) { setLoading(false); setBackfilling(false); }
    }
  }

  const matches = result?.rows.filter(powerGrowth) ?? [];
  const incomplete = result?.rows.filter(cannotEvaluate).length ?? 0;
  const epsStates = {
    "zero-base": t("Prior EPS was zero", "הרווח הקודם למניה היה אפס"),
    "turned-profitable": t("Turned profitable", "מעבר לרווח"),
    "turned-loss": t("Swung to a loss", "מעבר להפסד"),
    "loss-narrowed": t("Loss narrowed", "ההפסד הצטמצם"),
    "loss-widened": t("Loss widened", "ההפסד גדל"),
    "loss-unchanged": t("Loss unchanged", "ההפסד לא השתנה"),
    comparable: "",
  };
  const visible = powerOnly ? matches : result?.rows ?? [];
  const d = result?.diagnostics;
  return <section className="space-y-4">
    <header className="rounded-xl border border-border bg-card/50 p-5">
      <h2 className="text-xl font-semibold">{t("PEG / Earnings Gappers", "פערי פתיחה בעקבות דוחות")}</h2>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("Find stocks that opened higher after a report. The scan starts with daily prices stored on this PC.", "מניות שנפתחו בעלייה אחרי פרסום דוח. המדידה מבוססת על מחירים יומיים שכבר שמורים במחשב.")}</p>
      <div className="mt-4 flex flex-wrap items-end gap-3 text-sm">
        <label>{t("Lookback", "תקופה")}<select disabled={loading} className="mt-1 block rounded-md border border-border bg-background px-2.5 py-2" value={days}
          onChange={e => { setDays(Number(e.target.value)); setResult(null); setError(null); }}>
          {[7,14,30,60].map(n => <option key={n} value={n}>{n} {t("days", "ימים")}</option>)}
        </select></label>
        <label>{t("Minimum opening gap", "פער פתיחה מזערי")}<select disabled={loading} className="mt-1 block rounded-md border border-border bg-background px-2.5 py-2" value={gap}
          onChange={e => { setGap(Number(e.target.value)); setResult(null); setError(null); }}>
          {[3,5,10,15,20].map(n => <option key={n} value={n}>+{n}%</option>)}
        </select></label>
        <button type="button" disabled={loading} onClick={scan} className="inline-flex items-center gap-2 rounded-md bg-primary px-2.5 py-2 font-medium text-primary-foreground disabled:opacity-60">
          {loading ? <Loader2 size={15} className="animate-spin" /> : <ScanLine size={15} />} {loading ? t("Scanning…", "סורק…") : t("Scan earnings gaps", "סריקת פערי פתיחה")}
        </button>
        {backfilling && <button type="button" onClick={() => {
          active.current?.abort(); setLoading(false); setBackfilling(false);
        }} className="rounded-md border border-border px-2.5 py-2">{t("Stop updating", "עצירת עדכון")}</button>}
      </div>
      {backfilling && <p role="status" className="mt-3 text-xs text-muted-foreground">{t("Results are available. Checking additional earnings figures and price history.", "התוצאות זמינות. מתבצעת בדיקה של נתוני דוחות ומחירים נוספים.")}</p>}
      <label className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
        <input type="checkbox" checked={fillMissingPrices} disabled={loading} onChange={e => setFillMissingPrices(e.target.checked)} className="accent-primary" />
        {t("Fill missing prices with Massive and Yahoo Finance", "השלמת מחירים באמצעות Massive ו־Yahoo Finance")}
      </label>
    </header>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {result && <section className="overflow-hidden rounded-xl border border-border bg-card/40">
      <div className="space-y-2 border-b border-border p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label={t("Result filter", "סינון תוצאות")} className="flex flex-wrap gap-1">
            <button type="button" aria-pressed={!powerOnly} className={powerOnly ? "rounded px-2 py-1 text-muted-foreground" : "rounded bg-primary/15 px-2 py-1 text-primary"} onClick={() => setPowerOnly(false)}>{t("All gappers", "כל הפערים")} · {result.rows.length}</button>
            <button type="button" aria-pressed={powerOnly} className={powerOnly ? "rounded bg-primary/15 px-2 py-1 text-primary" : "rounded px-2 py-1 text-muted-foreground"} onClick={() => setPowerOnly(true)}>{t("Power Earnings Growth", "צמיחת רווח חזקה")} · {matches.length}</button>
          </div>
          <div className="flex items-center gap-3">
            <bdi className="text-xs text-muted-foreground">{result.from} – {result.to}</bdi>
            <TvExportButton he={lang==="he"} fileName={powerOnly?"power-earnings-growth":"earnings-gappers"}
              options={[{label:powerOnly?t("Power Earnings Growth","צמיחת רווח חזקה"):t("All gappers","כל הפערים"),sections:[{name:powerOnly?"Power Earnings Growth":"Earnings Gappers",symbols:[...new Set(visible.map(row=>row.symbol))]}]}]} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t("Power Earnings Growth requires EPS up at least 25% YoY, revenue up 10% YoY, and reaction-day volume at least 1.5× the prior 20-session average. Missing comparisons stay blank.", "הסינון דורש עלייה שנתית של 25% לפחות ברווח למניה ושל 10% בהכנסות, ומחזור ביום התגובה של לפחות פי 1.5 מממוצע 20 ימי המסחר הקודמים. נתונים חסרים נשארים ריקים.")}</p>
        <p className="text-xs text-muted-foreground">{t("Reports with before-open or after-close timing. Growth uses matched fiscal quarters from earnings providers or SEC filings. Closing return compares the reaction-day close with the close before the gap.", "דוחות Finnhub עם שעת פרסום לפני הפתיחה או אחרי הסגירה. תשואת הסגירה נמדדת מול הסגירה שלפני פער הפתיחה.")}</p>
        {incomplete > 0 && <p className="text-xs text-muted-foreground">{incomplete} {t("gappers still need data to evaluate all PEG thresholds.", "מניות ממתינות לנתונים להערכת כל תנאי הסינון.")}</p>}
        {!!d?.dateConflicts?.length && <p role="status" className="text-xs text-amber-400"
          title={d.dateConflicts.map(row => row.symbol + " " + row.calendarDate + " → " + row.releaseDate).join(", ")}>
          {t("Report dates conflict. These tickers are withheld until the reaction session can be verified.", "תאריכי דיווח סותרים. המניות הבאות יוצגו לאחר אימות יום התגובה.")}{" "}
          {d.dateConflicts.map(row => row.symbol).join(", ")}
        </p>}
        {!!d?.unconfirmedTiming && <p className="text-xs text-muted-foreground">{d.unconfirmedTiming} {t("reports awaiting publication-time verification", "דוחות ממתינים לאימות שעת פרסום")}</p>}
        {!!d?.calendarOnly && <p className="text-xs text-muted-foreground">{d.calendarOnly} {t("calendar entries with neither reported figures nor a known session", "רשומות ללא נתוני דוח וללא שעת פרסום ידועה")}</p>}
        {!!d?.pendingReaction && <p className="text-xs text-muted-foreground">{d.pendingReaction} {t("reports awaiting their next market open", "דוחות ממתינים לפתיחת המסחר הבאה")}</p>}
        {!!((d?.duringMarket ?? 0) + (d?.nonTradingReport ?? 0)) && <p className="text-xs text-muted-foreground">
          {d?.duringMarket ?? 0} {t("during regular trading", "בזמן המסחר")} · {d?.nonTradingReport ?? 0} {t("dated outside trading days", "מתוארכים לימים ללא מסחר")}
        </p>}
        {!!(d?.yahooPairsUsed || d?.yahooVolumeUsed) && <p className="text-xs text-muted-foreground">
          Yahoo Finance · {d.yahooPairsUsed ?? 0} {t("price histories", "סדרות מחירים")} · {d.yahooVolumeUsed ?? 0} {t("additional volume comparisons", "השוואות מחזור נוספות")}
        </p>}
        {d?.massiveStatus && <p className="text-xs text-muted-foreground">
          Massive · {d.massiveStatus === "not configured" ? t("API key required", "נדרש מפתח API")
            : d.massiveSessions === undefined ? t("No missing price histories", "אין היסטוריית מחירים חסרה")
            : <>{d.massiveSessions} {t("trading days loaded", "ימי מסחר נטענו")} · {d.massiveBars ?? 0} {t("symbols supplemented", "מניות הושלמו")}
              {d.massiveStatus === "partial coverage" && <> · {t("Partial history", "היסטוריה חלקית")}</>}</>}
        </p>}
        {((d?.noBars ?? 0) > 0 || (d?.missingReactionBars ?? 0) > 0 || (d?.providerFailures ?? 0) > 0 || (d?.omittedSymbols ?? 0) > 0 || d?.partial) &&
          <p role="status" className="text-xs text-amber-400">{t("Partial coverage", "כיסוי חלקי")} · {t("Symbols without enough candles", "מניות ללא מספיק נרות")}: {d?.noBars ?? 0} · {t("Reports missing the opening-gap price pair", "דוחות ללא נר תגובה")}: {d?.missingReactionBars ?? 0} · {t("Market sessions still needed", "ימי מסחר חסרים")}: {d?.missingMarketSessions ?? 0} · {t("Provider failures", "שגיאות ספק")}: {d?.providerFailures ?? 0}{d?.omittedSymbols ? " · " + t("Queued for this scan", "ממתינות בסריקה") + ": " + d.omittedSymbols : ""}</p>}
      </div>
      {!visible.length ? <p className="p-5 text-sm text-muted-foreground">{powerOnly ? t("No returned gaps meet all three growth and volume thresholds.", "לא נמצא פער שעומד בכל שלושת התנאים.") : t("No matching opening gaps were found in the available data.", "לא נמצאו פערי פתיחה מתאימים בנתונים הזמינים.")}</p> :
        <div className="max-h-[72vh] overflow-auto"><table className="w-full min-w-[960px] text-sm">
          <thead className="sticky top-0 z-10 bg-card text-xs text-muted-foreground"><tr>
            {[t("Ticker", "סימול"), t("Report", "דוח"), t("Reaction", "תגובה"), t("Open gap", "פער פתיחה"),
              t("Closing return", "תשואת סגירה"), t("Rel. volume", "מחזור יחסי"), t("EPS YoY", "רווח למניה שנתי"),
              t("Revenue YoY", "הכנסות שנתי"), t("Surprise · EPS / sales", "הפתעה · רווח / הכנסות"), t("Possible driver", "גורם אפשרי")].map(label => <th key={label} scope="col" className="px-2.5 py-2 text-start font-medium">{label}</th>)}
          </tr></thead>
          <tbody>{visible.map((row, index) => { const ctx = openingGapContext({
            ...row, calendarFigures: {epsActual: row.epsActual, epsEstimate: row.epsEstimate, revenueActual: row.revenueActual, revenueEstimate: row.revenueEstimate},
          }); return <tr key={row.symbol + ":" + row.reportDate} className="border-t border-border/60 hover:bg-muted/30">
            <td className="min-w-32 px-2.5 py-2">
              <div className="flex items-center gap-1"><button type="button" className="font-mono text-base font-semibold hover:text-primary"
                onClick={() => openStockSheet({ symbol: row.symbol, source: "Earnings Gappers", facts: [{ label: "Opening gap", value: pct(row.gapPct), tone: row.gapPct }, { label: "Reaction date", value: row.reactionDate }] })}>{row.symbol}</button>
                <ChartButton symbol={row.symbol} /></div>
              <div className="max-w-44 text-[11px] leading-tight text-muted-foreground" title={[row.company,row.industrySource].filter(Boolean).join(" · ") || undefined}>
                {row.industry || t("Industry unavailable","ענף לא זמין")}
              </div>
              <Link to={"/lens?symbol=" + encodeURIComponent(row.symbol)} className="text-[11px] text-muted-foreground hover:text-primary">{t("Fundamentals", "יסודות")}</Link>
            </td>
            <td className="px-2.5 py-2 text-xs"><bdi>{row.reportDate} · {row.reportTime}</bdi></td>
            <td className="px-2.5 py-2 text-xs"><bdi>{row.reactionDate}</bdi></td>
            <td title={row.priceSource ?? undefined} className="px-2.5 py-2 font-mono text-primary"><bdi>{pct(row.gapPct)}</bdi></td>
            <td className="px-2.5 py-2 font-mono"><bdi>{pct(row.reactionClosePct)}</bdi></td>
            <td className="px-2.5 py-2 font-mono" title={row.volumeSource}>
              <bdi>{row.relativeVolume == null ? "—" : row.relativeVolume.toFixed(2) + "×"}</bdi>
            </td>
            <td className="min-w-28 px-2.5 py-2" title={row.epsGrowthSource ?? row.growthSource ?? undefined}>
              {row.epsComparison ? <>
                <bdi className="font-mono">{row.epsComparison.state === "comparable" ? pct(row.epsGrowthYoY) : epsStates[row.epsComparison.state]}</bdi>
                <div className="text-[10px] text-muted-foreground">
                  <bdi>{row.epsComparison.prior.toFixed(2)} → {row.epsComparison.current.toFixed(2)} {row.epsComparison.currency}/{row.epsComparison.unit}</bdi>
                  <div>{row.epsComparison.basis}</div>
                </div>
              </> : row.epsGrowthYoY != null ? <bdi className="font-mono">{pct(row.epsGrowthYoY)}</bdi>
                : <span className="text-xs text-muted-foreground">{t("Awaiting comparison","ממתין להשוואה")}</span>}
            </td>
            <td className="px-2.5 py-2 font-mono" title={row.revenueGrowthSource ?? row.growthSource ?? undefined}>
              <bdi>{row.revenueGrowthYoY != null && row.revenueGrowthRounded ? "~" : ""}{pct(row.revenueGrowthYoY)}</bdi>
              {row.revenueGrowthBasis === "adjusted" && <div className="text-[10px] text-muted-foreground">{t("adjusted","מתואם")}</div>}
            </td>
            <td className="px-2.5 py-2 font-mono text-xs">
              <div title={row.epsSource}><bdi>{pct(row.epsSurprisePct)}</bdi> <span className="text-muted-foreground">EPS</span></div>
              <div title={row.revenueSource}><bdi>{pct(row.revenueSurprisePct)}</bdi> <span className="text-muted-foreground">{t("Sales","הכנסות")}</span></div>
            </td>
            <td className="w-[40%] min-w-[20rem] px-2.5 py-2 align-middle">
              <EarningsGapDriver ctx={ctx} eager={index < 3} lang={lang} onDetails={() => setAnalysis(ctx)} />
            </td>
          </tr>; })}</tbody>
        </table></div>}
    </section>}
    <EarningsAnalysisPanel ctx={analysis} onClose={() => setAnalysis(null)} />
  </section>;
}
