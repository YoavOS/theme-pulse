import { Sparkles } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import EarningsAnalysisPanel from "@/components/earnings/EarningsAnalysisPanel";
import type { EarningsAnalysisContext } from "@/lib/earningsAnalysis";
import { chartQuarters, listedQuarterEstimate, quarterBaseline, quarterConsensusOptions, quarterReportTime, quarterSurprise, type QuarterReport } from "@/lib/quarterConsensus";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { StatementPeriod } from '../../../supabase/functions/_shared/financialStatements';
import { comparisonQuarter, growthAcceleration, isNumber, lossChange, quarterGrowth, signCrossover } from '@/lib/lens/quarterly';
import { useLensLang } from '@/lib/lens/i18n';
import { profitBridgeText } from '@/lib/lens/profitBridge';
import { AutoTerms, Term } from './Term';
import { ResultsChat } from './ResultsChat';

function QuarterTooltip({ x, y, rtl, children }: { x: number; y: number; rtl: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tooltip = ref.current;
    if (!tooltip) return;
    const position = () => {
      const { width, height } = tooltip.getBoundingClientRect();
      const viewport = document.documentElement;
      const gap = 8;
      const left = Math.max(gap, Math.min(x - width / 2, viewport.clientWidth - width - gap));
      const below = y + 12 + height <= viewport.clientHeight - gap;
      const top = Math.max(gap, Math.min(below ? y + 12 : y - height - 12, viewport.clientHeight - height - gap));
      tooltip.style.left = left + 'px';
      tooltip.style.top = top + 'px';
    };
    position();
    const resize = new ResizeObserver(position);
    resize.observe(tooltip);
    window.addEventListener('resize', position);
    return () => { resize.disconnect(); window.removeEventListener('resize', position); };
  }, [x, y]);
  return createPortal(<div ref={ref} role="tooltip" dir={rtl ? 'rtl' : 'ltr'}
    className="pointer-events-none fixed z-[80] w-max min-w-[150px] rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11.5px] leading-snug text-popover-foreground shadow-lg"
    style={{ maxWidth: 'min(340px, calc(100vw - 16px))' }}>{children}</div>, document.body);
}

export const CHART = { positive: 'hsl(var(--up))', negative: 'hsl(var(--down))', growth: 'hsl(var(--warn))', neutral: '#94a3b8' };
const ESTIMATE_COLOR = 'hsl(var(--foreground))';
const GUIDANCE_COLOR = 'hsl(191 65% 57%)';
const BASELINE_COLOR = '#b58cf3';
const count = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const signed = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1);
const pct = (v: number | null) => v === null ? '—' : signed(v) + '%';

const EXTRAS_KEY = 'tp.quarterlyChart.extras';
function readExtras(): { line: boolean; boxes: boolean } {
  try { const v = JSON.parse(localStorage.getItem(EXTRAS_KEY) ?? 'null'); if (v && typeof v === 'object') return { line: !!v.line, boxes: !!v.boxes }; } catch { /* unavailable */ }
  return { line: false, boxes: false };
}
/** growth in % from b to a; only from a positive base */
const growthPct = (a: number | null | undefined, b: number | null | undefined) => a != null && b != null && b > 0 ? (a / b - 1) * 100 : null;
/** short % for the labels above the bars: whole numbers, one decimal under 1% */
const shortPct = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + (Math.abs(v) >= 1000 ? count.format(Math.abs(v)) : Math.abs(v) < 1 && v !== 0 ? Math.abs(v).toFixed(1) : Math.abs(v).toFixed(0)) + '%';

export function QuarterlyChart({ periods, field, label, currency = 'USD', reports = [], activeReport, compact = false, onExplain, onExplainable, valueFor, showEstimates = true, initialPeriodId }: {
  reports?: QuarterReport[];
  activeReport?: QuarterReport;
  compact?: boolean;
  onExplain?: (ctx: Omit<EarningsAnalysisContext, "symbol">) => void;
  /** the report the single AI button can analyse in depth: the selected quarter, else the latest that can be */
  onExplainable?: (field: string, ctx: Omit<EarningsAnalysisContext, "symbol"> | null) => void;
  periods: StatementPeriod[];
  currency?: string;
  field?: keyof StatementPeriod;
  valueFor?: (period: StatementPeriod) => number | null;
  showEstimates?: boolean;
  initialPeriodId?: string;
  label: string;
}) {
  const he = useLensLang() === 'he';
  const t = (en: string, hebrew: string) => he ? hebrew : en;
  const [lag, setLag] = useState<1 | 4>(1);
  const [selected, setSelected] = useState<string | null>(initialPeriodId ?? null);
  const [hovered, setHover] = useState<{ index: number; x: number; y: number } | null>(null);
  const hover = hovered?.index ?? null;
  const hovering = hovered !== null;
  useEffect(() => {
    if (!hovering) return;
    const dismiss = () => setHover(null);
    window.addEventListener('scroll', dismiss, true);
    return () => window.removeEventListener('scroll', dismiss, true);
  }, [hovering]);
  const [extras, setExtras] = useState<{ line: boolean; boxes: boolean }>(readExtras);
  // one choice for every chart on the page: the others follow through a page event
  const toggleExtra = (k: 'line' | 'boxes') => { const n = { ...extras, [k]: !extras[k] }; try { localStorage.setItem(EXTRAS_KEY, JSON.stringify(n)); } catch { /* private mode */ } window.dispatchEvent(new CustomEvent(EXTRAS_KEY, { detail: n })); };
  useEffect(() => { const on = (e: Event) => setExtras((e as CustomEvent).detail); window.addEventListener(EXTRAS_KEY, on); return () => window.removeEventListener(EXTRAS_KEY, on); }, []);
  const panel = extras.line && !compact;
  const all = periods.filter(row => row.kind === 'quarter').sort((a, b) => a.end.localeCompare(b.end));
  const history = chartQuarters(periods, reports, activeReport);
  const limit = compact ? 6 : 8;
  const latestStart = Math.max(0, history.length - limit);
  const initialIndex = history.findIndex(row => row.id === initialPeriodId);
  const offset = initialIndex < 0 ? latestStart : Math.min(latestStart, Math.max(0, initialIndex - limit + 2));
  const read = (row: StatementPeriod | null) => {
    const value = row ? valueFor ? valueFor(row) : field ? row[field] : null : null;
    return isNumber(value) ? value : null;
  };
  const profitField = field === 'net' || field === 'operating' || field === 'gross' || field === 'dilutedEPS';
  const lossColor = 'hsl(195, 80%, 64%)';
  const estimateField = showEstimates ? field : undefined;
  const reportById = new Map(history.map(q => [q.id, q.report]));
  const rows = history.slice(offset, offset + limit).map(quarter => {
    const index = all.findIndex(row => row.id === quarter.id);
    const prior = index >= 0 ? comparisonQuarter(all, index, lag) : null;
    const filedValue = read(quarter.period), priorValue = read(prior);
    const surprise = estimateField ? quarterSurprise(estimateField, quarter.report) : null;
    const listed = estimateField && surprise?.estimate == null ? listedQuarterEstimate(estimateField, quarter) : null;
    // The filing baseline (median of the 4 quarters before) is a yardstick for a REPORTED quarter, not a forecast:
    // a quarter not yet reported gets a dashed bar only from an analyst estimate or company guidance.
    const reported = isNumber(read(quarter.period)) || quarter.report?.consensus?.revenue.actual != null || quarter.report?.consensus?.eps.actual != null;
    const baseline = estimateField && surprise?.estimate == null && !listed && reported ? quarterBaseline(estimateField, quarter, all) : null;
    const forecast = surprise?.estimate ?? listed?.estimate ?? baseline?.estimate ?? null;
    const value = compact ? surprise?.actual ?? filedValue : filedValue ?? surprise?.actual ?? null;
    // Estimates (and beat/miss) are for the provider's figure. For EPS that is usually the company's ADJUSTED
    // number, which can be far from the filed (GAAP) amount the bar shows — then the two are drawn separately.
    const adjusted = !compact && surprise?.actual != null && filedValue != null && value === filedValue
      && Math.abs(surprise.actual - filedValue) > Math.max(Math.abs(filedValue) * 0.03, field === 'dilutedEPS' ? 0.01 : 0) ? surprise.actual : null;
    // Growth vs what was expected. Estimates are for the provider's figure (often ADJUSTED EPS), so when that
    // differs from the filed amount both growth rates use the provider's figures: like with like.
    const priorActual = estimateField && prior ? quarterSurprise(estimateField, reportById.get(prior.id))?.actual ?? null : null;
    const expectValue = surprise?.estimate ?? listed?.estimate ?? null;
    const expectKind: 'analyst' | 'guidance' | null = expectValue == null ? null : listed?.guidance ? 'guidance' : 'analyst';
    const growth = adjusted != null ? growthPct(adjusted, priorActual) : growthPct(value, priorValue);
    const expectBase = adjusted != null ? priorActual : value == null ? priorActual ?? priorValue : priorValue;
    const expected = growthPct(expectValue, expectBase);
    const matchedBasis = field !== 'dilutedEPS' || expectKind !== 'analyst' || (surprise?.actual != null && surprise.estimate != null);
    const gap = matchedBasis && growth != null && expected != null ? growth - expected : null;
    const tone: 'faster' | 'slower' | 'same' | null = gap == null ? null : Math.abs(gap) < 0.5 ? 'same' : gap > 0 ? 'faster' : 'slower';
    return {
      adjusted, growth, expected:matchedBasis ? expected : null, expectKind, gap, tone,
      id: quarter.id, sourceUrl: quarter.period?.sourceUrl, end: quarter.end ?? quarter.report?.date ?? '', fiscal: quarter.end != null,
      value, filedValue, priorEnd: prior?.end, priorValue, surprise, listed, baseline, forecast, index,
      crossover: signCrossover(filedValue, priorValue),
      rate: index < 0 ? null : quarterGrowth(all, index, read, lag),
      lossRate: profitField ? lossChange(filedValue, priorValue) : null,
    };
  });
  const selectedIndex = rows.findIndex(row => row.id === selected);
  // without a choice, stand on the last quarter that has reported results, not the upcoming estimate
  const lastReported = rows.reduce((last, row, i) => row.value != null && row.surprise?.status !== 'pending' ? i : last, -1);
  const chosen = selectedIndex >= 0 ? selectedIndex : lastReported >= 0 ? lastReported : rows.length - 1;
  const detail = rows[chosen];
  const showingLoss = isNumber(detail?.lossRate);
  const acceleration = detail && detail.index >= 0 ? growthAcceleration(all, detail.index, read, lag, showingLoss ? lossChange : undefined) : null;
  const shares = field === 'shares';
  const money = new Intl.NumberFormat('en-US', {style:'currency',currency,notation:'compact',maximumFractionDigits:1});
  const formatAmount = (value: number | null) => field === 'dilutedEPS' && value !== null
    ? value.toLocaleString('en-US', {style:'currency', currency, minimumFractionDigits:2, maximumFractionDigits:3}) : value === null ? '—' : (shares ? count : money).format(value);
  const formatConsensus = (value: number | null) => field === 'revenue' && value !== null
    ? new Intl.NumberFormat('en-US',{style:'currency',currency,notation:'compact',maximumFractionDigits:3}).format(value)
    : formatAmount(value);
  const hasConsensus = rows.some(row => row.surprise?.estimate != null || row.listed && !row.listed.guidance);
  const hasGuidance = rows.some(row => row.listed?.guidance);
  const hasBaseline = rows.some(row => row.baseline !== null);
  const hasForecast = hasConsensus || hasGuidance || hasBaseline;
  const baselineLabel = t('Filing baseline', 'בסיס לפי דוחות');
  const baselineHint = t('The median of the 4 quarters before this one: a yardstick to compare the result with, not a forecast.', 'החציון של 4 הרבעונים שלפני הרבעון הזה: קנה מידה להשוואת התוצאה, לא תחזית.');
  const guidanceLabel = t('Company guidance', 'תחזית החברה');
  const forecastLabel = (row: typeof rows[number]) => row.baseline ? baselineLabel
    : row.listed?.guidance ? guidanceLabel : t('Analyst estimate', 'צפי אנליסטים');
  const forecastText = (row: typeof rows[number]) => {
    const guidance = row.listed?.guidance;
    return guidance && guidance.low !== guidance.high
      ? formatConsensus(guidance.low) + ' – ' + formatConsensus(guidance.high) : formatConsensus(row.forecast);
  };
  const baselineOutcome = (row: typeof rows[number]) => {
    if (!row.baseline || row.filedValue == null) return null;
    const threshold = field === 'dilutedEPS' ? 0.005 : Math.max(Math.abs(row.baseline.estimate) * 0.0005, 1);
    const difference = row.filedValue - row.baseline.estimate;
    return Math.abs(difference) <= threshold ? t('Near baseline', 'קרוב לתחזית')
      : difference > 0 ? t('Above baseline', 'מעל התחזית') : t('Below baseline', 'מתחת לתחזית');
  };
  const counts = {beat:0, miss:0, inline:0};
  for (const quarter of history) {
    const outcome = estimateField ? quarterSurprise(estimateField, quarter.report)?.status : undefined;
    if (outcome === 'beat' || outcome === 'miss' || outcome === 'inline') counts[outcome]++;
  }
  const matched = counts.beat + counts.miss + counts.inline;
  const leading = matched >= 3 ? (['beat','miss','inline'] as const).find(status => counts[status] > matched / 2) : undefined;
  const outcomeLabel = {beat:t('Beat','מעל הצפי'), miss:t('Miss','מתחת לצפי'), inline:t('In line','בהתאם לצפי'), pending:t('Estimate only','תחזית בלבד'), reported:t('Reported · no matched estimate','דווח ללא צפי תואם')};
  const outcomeColor = {beat:'hsl(158 65% 49%)', miss:CHART.negative, inline:'hsl(211 82% 69%)', pending:CHART.neutral, reported:CHART.positive};
  const tick = (row: typeof rows[number]) => row.fiscal ? row.end.slice(2,7) : row.end.slice(5);
  const periodLabel = (row: typeof rows[number]) => row.fiscal ? row.end : t('Report day ', 'יום הדיווח ') + row.end;
  const canExplain = (row: typeof rows[number]) => {
    const result = row.surprise;
    if (!result || result.status === 'pending' || result.status === 'reported') return false;
    const filing = result.report.filingAnchor;
    return !result.report.fiscalOnly || !!(filing && row.fiscal && Math.abs(Date.parse(filing)-Date.parse(row.end)) < 110 * 86400_000);
  };
  const explainCtx = (row: typeof rows[number]): Omit<EarningsAnalysisContext, "symbol"> | null => {
    const s = row.surprise;
    if (!s || !canExplain(row)) return null;
    return {
      reportDate:s.report.filingAnchor ?? s.report.date, reportTime:quarterReportTime(s.report), moveKind:"surprise", surpriseMetric:s.metric,
      expectedQuarter:s.report.fiscalOnly ? row.end : undefined,
      epsSurprisePct:s.metric === 'eps' ? s.percent : null,
      revenueSurprisePct:s.metric === 'revenue' ? s.percent : null,
      calendarFigures:{epsActual:s.metric === 'eps' ? s.actual : null, epsEstimate:s.metric === 'eps' ? s.estimate : null,
        revenueActual:s.metric === 'revenue' ? s.actual : null, revenueEstimate:s.metric === 'revenue' ? s.estimate : null},
    };
  };
  const explainRow = detail && canExplain(detail) ? detail : [...rows].reverse().find(canExplain);
  const explainKey = explainRow ? explainRow.id + '|' + explainRow.surprise?.report.date : '';
  useEffect(() => {
    if (onExplainable && field) onExplainable(String(field), explainRow ? explainCtx(explainRow) : null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [explainKey]);
  const baseLabel = lag === 1 ? t('Previous quarter', 'הרבעון הקודם') : t('Same quarter last year', 'אותו רבעון אשתקד');
  const mode = lag === 1 ? 'QoQ' : 'YoY';
  const modeTerm = <Term id={lag === 1 ? 'qoq' : 'yoy'}>{mode}</Term>;
  const hasCrossovers = rows.some(row => row.crossover !== null);
  const hasLoss = rows.some(row => row.lossRate !== null);
  const hasGrowth = rows.some(row => row.rate !== null);
  const lossLabel = (v: number) => v > 0 ? t('Loss narrowed', 'ההפסד הצטמצם')
    : v < 0 ? t('Loss widened', 'ההפסד גדל') : t('Loss unchanged', 'ההפסד לא השתנה');
  const lossDetail = (v: number) => v === 0 ? lossLabel(v) : lossLabel(v) + ' ' + Math.abs(v).toFixed(1) + '%';
  const upLabel = profitField ? t('Loss → profit', 'מהפסד לרווח') : t('Negative → positive', 'משלילי לחיובי');
  const downLabel = profitField ? t('Profit → loss', 'מרווח להפסד') : t('Positive → negative', 'מחיובי לשלילי');
  const crossoverLabel = (direction: 'up' | 'down') => direction === 'up' ? upLabel : downLabel;
  const crossoverColor = (direction: 'up' | 'down') => direction === 'up' ? CHART.positive : CHART.negative;

  const amounts = rows.flatMap(row => [row.value, row.value == null ? row.forecast : null, lag === 4 ? row.priorValue : null]).filter(isNumber);
  const lo = Math.min(0, ...amounts);
  const hi = Math.max(0, ...amounts);
  const y = (v: number) => 150 - (v - lo) / (hi - lo || 1) * 88;
  const shift = 26; // the growth panel sits lower to leave room for the labels above the bars
  const svgH = panel ? (hasCrossovers ? 300 : 278) + shift : 180;
  const tickY = panel ? (hasCrossovers ? 281 : 258) + shift : 174;
  const bandH = panel ? 218 + shift : 140;
  const toneColor = { faster: 'hsl(158 65% 49%)', slower: CHART.negative, same: 'hsl(211 82% 69%)' } as const;
  const toneText = { faster: t('grew faster than expected', 'צמיחה מהירה מהצפוי'), slower: t('grew slower than expected', 'צמיחה איטית מהצפוי'), same: t('about as expected', 'בערך כצפוי') } as const;
  // short on purpose: these sit in a row above the bars and must fit one quarter's width
  const topLabel = (row: typeof rows[number]) => row.value == null ? null
    : row.crossover ? (row.crossover === 'up' ? '↑' : '↓')
    : row.growth != null ? shortPct(row.growth)
    : row.lossRate != null ? shortPct(row.lossRate) : null;
  const topColor = (row: typeof rows[number]) => row.tone ? toneColor[row.tone] : row.crossover ? crossoverColor(row.crossover)
    : row.growth == null && row.lossRate != null ? lossColor : 'currentColor';
  const subLabel = (row: typeof rows[number]) => row.expected == null ? null : (row.expectKind === 'guidance' ? 'g ' : '') + shortPct(row.expected);
  const judged = rows.filter(row => row.tone);
  const fasterCount = judged.filter(row => row.tone === 'faster').length;
  const anyAdjusted = rows.some(row => row.adjusted != null && row.growth != null);
  const amountTicks = hi === lo ? [0] : lo < 0 && hi > 0 ? [lo, 0, hi] : [lo, (lo + hi) / 2, hi];

  const maxRate = Math.max(5, ...rows.flatMap(row => [row.rate, row.lossRate, panel && row.adjusted == null ? row.expected : null]).filter(isNumber).map(Math.abs));
  const step = 10 ** Math.floor(Math.log10(maxRate));
  const bound = Math.ceil(maxRate / step) * step;
  const ry = (v: number) => 200 + shift - v / bound * 37;
  const plotLeft = 62;
  const plotRight = 476;
  const x = (i: number) => plotLeft + (i + 0.5) * (plotRight - plotLeft) / Math.max(1, rows.length);
  const series = [
    { key: 'rate', color: CHART.growth, dash: undefined },
    { key: 'lossRate', color: lossColor, dash: '5 4' },
  ] as const;
  const line = (key: 'rate' | 'lossRate') => rows.map((row, i) => row[key] === null ? '' :
    (i === 0 || rows[i - 1][key] === null ? 'M' : 'L') + x(i) + ' ' + ry(row[key])).join(' ');
  const textStyle = { fontSize: 14, fill: 'currentColor', opacity: 0.78 };
  const bar = (value: number | null, position: number, active: boolean, comparison: boolean, accent?: string, forecast = false, width = 22) => {
    if (value === null) return null;
    const color = accent ?? (value < 0 ? CHART.negative : CHART.positive);
    if (value === 0 && !comparison) return <line x1={position + 2} x2={position + width - 2} y1={y(0)} y2={y(0)}
      stroke={color} strokeWidth={active ? 4 : 3} strokeLinecap="round" />;
    return <rect x={position} y={Math.min(y(value), y(0))} width={width}
      height={Math.max(1, Math.abs(y(value) - y(0)))} rx="2"
      fill={forecast ? CHART.neutral : comparison ? 'none' : color} fillOpacity={forecast ? 0.25 : 1}
      stroke={forecast || comparison ? CHART.neutral : 'none'} strokeDasharray={forecast ? '3 2' : undefined}
      strokeWidth={forecast ? 2.5 : 1.5} opacity={active || forecast ? 1 : 0.72} />;
  };

  return <section className={"min-w-0 rounded-xl border border-border bg-card/50 " + (compact ? "p-2.5" : "p-4")}>
    <div className="flex min-h-11 items-start justify-between gap-2">
      <h3 className="min-w-0 font-semibold leading-5"><AutoTerms text={label}/></h3>
      <div role="group" aria-label={t(label + ' growth comparison', label + ' השוואת צמיחה')} className="flex shrink-0 rounded-lg border border-border p-0.5">
        {([1, 4] as const).map(n => <button key={n} aria-pressed={lag === n} onClick={() => setLag(n)}
          className={'rounded-md px-2 py-1 text-xs ' + (lag === n ? 'bg-primary/20 text-primary' : 'text-muted-foreground')}>
          {n === 1 ? t('QoQ', 'רבעוני') : t('YoY', 'שנתי')}
        </button>)}
      </div>
    </div>
    {detail ? <>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <bdi className={"font-mono " + (compact ? "text-lg" : "text-2xl")}>{formatAmount(detail.value)}</bdi>
        {detail.value == null || detail.surprise?.status === "pending" ? null : detail.crossover
          ? <span className="text-sm font-medium" style={{ color: crossoverColor(detail.crossover) }}>
              {detail.crossover === 'up' ? '↑' : '↓'} {crossoverLabel(detail.crossover)}
            </span>
          : detail.lossRate !== null
            ? <span className="text-sm font-medium" style={{ color: lossColor }}><Term id="loss_change">{lossDetail(detail.lossRate)}</Term> <bdi>{modeTerm}</bdi></span>
            : <bdi className="font-mono text-sm" style={{ color: CHART.growth }}>{pct(detail.rate)} {modeTerm}</bdi>}
        <bdi className="text-xs text-muted-foreground">{periodLabel(detail)}</bdi>
      </div>
      {field === 'revenue' && detail.value == null && <p className="mt-1 text-xs text-muted-foreground">
        {t('Revenue figure unavailable for this quarter', 'לא זמין נתון הכנסות לרבעון הזה')}
        {detail.sourceUrl && <> · <a href={detail.sourceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">{t('Open filing', 'פתיחת דוח')}</a></>}
      </p>}
      {field === 'revenue' && detail.value === 0 && <p className="mt-1 text-xs text-muted-foreground">
        {detail.priorValue === 0
          ? t('Zero revenue in both periods. Growth is undefined.', 'ההכנסות אפס בשתי התקופות. שיעור הצמיחה אינו מוגדר.')
          : t('Zero revenue for this quarter.', 'ההכנסות ברבעון הזה הן אפס.')}
      </p>}
      {detail.surprise && !detail.listed && <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs">
        {detail.tone ? <span className="font-semibold" style={{color:toneColor[detail.tone]}}>
            <bdi>{pct(detail.growth)}</bdi> {t('vs', 'מול')} <bdi>{pct(detail.expected)}</bdi> {t('expected', 'צפוי')} · {toneText[detail.tone]}
          </span>
          : detail.value == null && detail.expected != null ? <span className="font-semibold text-muted-foreground">{t('Expected growth', 'צמיחה צפויה')} <bdi>{pct(detail.expected)}</bdi></span>
          : <span className="font-semibold" style={{color:outcomeColor[detail.surprise.status]}}>{outcomeLabel[detail.surprise.status]}</span>}
        {detail.surprise.estimate != null && <bdi className="font-medium text-foreground">{forecastLabel(detail)} {formatConsensus(detail.surprise.estimate)}</bdi>}
        {detail.surprise.actual !== null && <bdi className="text-muted-foreground">{t('Reported', 'בפועל')} {formatConsensus(detail.surprise.actual)}{detail.adjusted != null && <> {t('(adjusted)', '(מתואם)')}</>}</bdi>}
        {detail.adjusted != null && <bdi className="text-muted-foreground">· {t('Filed amount', 'הסכום בדוח')} {formatAmount(detail.filedValue)}</bdi>}
        {detail.surprise.source && <span className="text-muted-foreground">{detail.surprise.source}</span>}
      </div>}
      {detail.listed && <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs">
        <bdi className="font-semibold" style={{color:detail.listed.guidance ? GUIDANCE_COLOR : ESTIMATE_COLOR}}>{forecastLabel(detail)} {forecastText(detail)}</bdi>
        {detail.listed.guidance?.url
          ? <a className="text-muted-foreground underline underline-offset-2" href={detail.listed.guidance.url} target="_blank" rel="noreferrer">{t('Source', 'מקור')}</a>
          : <span className="text-muted-foreground">{detail.listed.source}</span>}
      </p>}
      {detail.baseline && <p className="mt-1 flex flex-wrap gap-x-2 text-xs">
        <bdi className="font-semibold" style={{color:BASELINE_COLOR}} title={baselineHint}>{baselineLabel} {formatConsensus(detail.forecast)}</bdi>
        <span className="text-muted-foreground">{t('median of the previous 4 quarters, not a forecast', 'חציון 4 הרבעונים הקודמים, לא תחזית')}</span>
        {baselineOutcome(detail) && <span className="text-muted-foreground">{baselineOutcome(detail)}</span>}
      </p>}
      {field === 'net' && (() => { const q = history.find(h => h.id === detail.id)?.period; const note = q ? profitBridgeText(q, he, { en: 'This quarter', he: 'ברבעון הזה' }) : null;
        return note && <p className="mt-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs leading-snug">{note}</p>; })()}
      {showEstimates && detail.forecast == null && <p className="mt-1 text-xs text-muted-foreground">{detail.value == null
        ? t('No analyst estimate or company forecast for this figure yet', 'אין עדיין צפי אנליסטים או תחזית חברה לנתון הזה')
        : t('Estimate unavailable', 'אין תחזית זמינה')}</p>}
      {!compact && <><p className="mt-1 text-xs text-muted-foreground">
        <Term id={lag === 1 ? 'qoq' : 'yoy'}>{baseLabel}</Term>{' · '}<bdi>{detail.priorEnd ?? '—'}</bdi>{' · '}<bdi>{formatAmount(detail.priorValue)}</bdi>
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {showingLoss
          ? <AutoTerms text={t('Loss change vs previous quarter’s rate', 'השינוי בהפסד מול קצב הרבעון הקודם')} />
          : <AutoTerms text={t('Growth vs previous quarter’s rate', 'קצב הצמיחה מול קצב הרבעון הקודם')} />}{' · '}
        <bdi style={{ color: acceleration === null ? undefined : acceleration < 0 ? CHART.negative : CHART.positive }}>
          {acceleration === null ? '—' : <>{signed(acceleration)} <Term id="percentage_points">pp</Term></>}
        </bdi>
      </p></>}
      <div className="relative mt-2" dir="ltr" onPointerLeave={() => setHover(null)}>
      <svg viewBox={`0 0 540 ${svgH}`} role="img" direction="ltr" className="w-full"
        aria-label={t('Paired quarterly amounts and ' + mode + ' percentage changes with a zero baseline. Exact data below.',
          'סכומי רבעון מול תקופת ההשוואה ושינויים באחוזים עם קו אפס. נתונים מדויקים בהמשך.')}>
        <text x={plotLeft} y="15" {...textStyle}>{t('Quarterly amounts', 'סכומים רבעוניים')}</text>
        {panel && <text x={plotLeft} y={151 + shift} fill={hasLoss ? lossColor : CHART.growth} fontSize="14">
          {hasLoss ? (hasGrowth ? t('Growth and loss change', 'צמיחה ושינוי בהפסד') : t('Loss change', 'שינוי בהפסד')) : t('Growth', 'צמיחה')} · <Term svg id={lag === 1 ? 'qoq' : 'yoy'}>{mode}</Term>
        </text>}
        <rect x={x(chosen) - 23} y="23" width="46" height={bandH} rx="4" fill={CHART.positive} opacity=".08" />
        {hover !== null && hover !== chosen && <rect x={x(hover) - 23} y="23" width="46" height={bandH} rx="4" fill="currentColor" opacity=".05" />}
        {amountTicks.map(n => <g key={n}>
          <line x1={plotLeft} x2={plotRight} y1={y(n)} y2={y(n)} stroke="currentColor" opacity={n === 0 ? '.35' : '.14'} />
          {(n === 0 || Math.abs(y(n) - y(0)) >= 22) &&
            <text x={plotLeft - 6} y={y(n) + 4} textAnchor="end" {...textStyle}>{formatAmount(n)}</text>}
        </g>)}
        {panel && [bound, 0, -bound].map(n => <g key={n}>
          <line x1={plotLeft} x2={plotRight} y1={ry(n)} y2={ry(n)} stroke={n === 0 ? CHART.growth : 'currentColor'}
            strokeDasharray={n === 0 ? '5 4' : undefined} opacity={n === 0 ? '.68' : '.18'} />
          <text x={plotRight + 6} y={ry(n) + 4} fontSize="14" fill={CHART.growth}>{n > 0 ? '+' : ''}{count.format(n)}%</text>
        </g>)}
        {rows.map((row, i) => <g key={row.id}>
          <title>{periodLabel(row)}{row.growth != null ? ' · ' + t('growth', 'צמיחה') + ' ' + pct(row.growth) : ''}{row.expected != null ? ' · ' + t('expected', 'צפוי') + ' ' + pct(row.expected) : ''}{row.adjusted != null && row.growth != null ? ' · ' + t('adjusted figures', 'נתונים מתואמים') : ''}</title>
          {bar(row.value, x(i) - 11, chosen === i, false)}
          {row.value == null && bar(row.forecast, x(i) - 11, chosen === i, true, undefined, true)}
          {lag === 4 && isNumber(row.priorValue) && <line x1={x(i) - 15} x2={x(i) + 15} y1={y(row.priorValue)} y2={y(row.priorValue)}
            stroke={CHART.neutral} strokeWidth="2.5" strokeLinecap="round" />}
          {(() => {
            // labels live in their own row above the plot, so they never cover a bar or a neighbour's label
            const main = topLabel(row), sub = subLabel(row);
            return <g fontFamily="'JetBrains Mono', ui-monospace, monospace" textAnchor="middle" letterSpacing="-0.5">
              {main && <text x={x(i)} y={38} fontSize={row.crossover ? 17 : 14} fontWeight="700"
                fill={topColor(row)} opacity={row.tone || row.crossover ? 1 : 0.8}>{main}</text>}
              {sub && <text x={x(i)} y={53} fontSize="11" fill="currentColor" opacity=".55">{sub}</text>}
            </g>;
          })()}
          <text x={x(i)} y={tickY} textAnchor="middle" {...textStyle}>{tick(row)}</text>
        </g>)}
        {panel && rows.map((row, i) => {
          if (!row.crossover) return null;
          const color = crossoverColor(row.crossover);
          return <g key={row.id} transform={`translate(${x(i)} ${252 + shift})`}>
            <title>{row.end} · {crossoverLabel(row.crossover)} · {formatAmount(row.priorValue)} → {formatAmount(row.value)}</title>
            <rect x="-10" y="-90" width="20" height="75" rx="4" fill={color} opacity=".12" />
            <line x1="0" x2="0" y1="-89" y2="-10" stroke={color} strokeDasharray="3 4" opacity=".48" />
            <circle r="10" fill={color} fillOpacity=".18" stroke={color} />
            <path d={row.crossover === 'up' ? 'M0 5V-5M-4 -1L0 -5L4 -1' : 'M0 -5V5M-4 1L0 5L4 1'}
              stroke={color} fill="none" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </g>;
        })}
        {panel && rows.some(row => row.expected != null && row.adjusted == null) && <g>
          <path d={rows.map((row, i) => row.expected == null || row.adjusted != null ? '' : (i === 0 || rows[i - 1].expected == null || rows[i - 1].adjusted != null ? 'M' : 'L') + x(i) + ' ' + ry(row.expected)).join(' ')}
            fill="none" stroke="currentColor" strokeOpacity=".6" strokeWidth="2" strokeDasharray="5 4" />
          {rows.map((row, i) => row.expected == null || row.adjusted != null ? null : <circle key={row.id} cx={x(i)} cy={ry(row.expected)} r="2.5" fill="currentColor" opacity=".6" />)}
        </g>}
        {panel && series.map(({ key, color, dash }) => <g key={key}>
          <path d={line(key)} fill="none" stroke={color} strokeWidth="2.5" strokeDasharray={dash} />
          {rows.map((row, i) => {
            const value = row[key];
            if (value === null) return null;
            return <circle key={row.id} cx={x(i)} cy={ry(value)} r={i === chosen || i === hover ? 5 : 3.5} fill={color}
              stroke={i === hover ? 'hsl(var(--background))' : undefined} strokeWidth={i === hover ? 1.5 : undefined} />;
          })}
        </g>)}
        {panel && !hasGrowth && !hasLoss && <text x="269" y="184" textAnchor="middle" {...textStyle}>
          {t('Growth unavailable', 'אין נתוני צמיחה')}
        </text>}
        {/* one hover/click area per quarter: covers both bars and the growth dot */}
        {rows.map((row, i) => <rect key={row.id} x={x(i) - (plotRight - plotLeft) / rows.length / 2} y="20" width={(plotRight - plotLeft) / rows.length} height={bandH + 4}
          fill="transparent" style={{ cursor: 'pointer' }} onPointerEnter={event => {
            const anchor = event.currentTarget.getBoundingClientRect();
            setHover({ index:i,x:anchor.left + anchor.width / 2,y:event.clientY });
          }} onClick={() => setSelected(row.id)} />)}
      </svg>
      {extras.boxes && !compact && <div className="grid gap-0.5" role="group" aria-label={t('Growth against expected growth, per quarter', 'צמיחה מול צמיחה צפויה, לפי רבעון')}
        style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))`, paddingLeft: plotLeft / 540 * 100 + '%', paddingRight: (540 - plotRight) / 540 * 100 + '%' }}>
        {rows.map(row => {
          const c = row.tone ? toneColor[row.tone] : undefined, main = topLabel(row);
          return <div key={row.id} className="min-w-0 rounded border px-0 py-0.5 text-center font-mono leading-tight tracking-tighter"
            style={{ borderColor: c ? `color-mix(in srgb, ${c} 45%, transparent)` : 'hsl(var(--border))', background: c ? `color-mix(in srgb, ${c} 10%, transparent)` : undefined }}>
            <div className="truncate text-[10px] font-semibold">{row.crossover ? (row.crossover === 'up' ? '↑' : '↓') : main ?? '—'}</div>
            <div className="truncate text-[9px] text-muted-foreground">{row.expected == null ? '—' : subLabel(row)}</div>
            {row.gap != null && <div className="truncate text-[9px] font-semibold" style={{ color: c }}>{(row.gap >= 0 ? '+' : '−') + (Math.abs(row.gap) < 10 ? Math.abs(row.gap).toFixed(1) : Math.abs(row.gap).toFixed(0))}</div>}
          </div>;
        })}
      </div>}
      {hovered && rows[hovered.index] && (() => {
        const row = rows[hovered.index];
        const g = row.crossover ? crossoverLabel(row.crossover) : row.lossRate !== null ? lossDetail(row.lossRate) : pct(row.rate);
        const gColor = row.crossover ? crossoverColor(row.crossover) : row.lossRate !== null ? lossColor : row.rate === null ? undefined : row.rate < 0 ? CHART.negative : CHART.growth;
        return <QuarterTooltip x={hovered.x} y={hovered.y} rtl={he}>
          <div className="font-semibold"><bdi>{periodLabel(row)}</bdi></div>
          <div className="mt-0.5 flex justify-between gap-3"><span className="text-muted-foreground">{t('This quarter', 'הרבעון הזה')}</span><bdi className="font-mono" style={{ color: row.value !== null && row.value < 0 ? CHART.negative : CHART.positive }}>{formatAmount(row.value)}</bdi></div>
          <div className="flex justify-between gap-3"><span className="text-muted-foreground">{baseLabel}</span><bdi className="font-mono">{formatAmount(row.priorValue)}</bdi></div>
          <div className="mt-0.5 flex justify-between gap-3 border-t border-border/60 pt-0.5"><span className="text-muted-foreground">{row.lossRate !== null ? t('Loss change', 'שינוי בהפסד') : t('Growth', 'צמיחה')} · {mode}</span><bdi className="font-mono font-semibold" style={{ color: gColor }}>{g}</bdi></div>
          {row.expected != null && <div className="flex justify-between gap-3"><span className="text-muted-foreground">{t('Expected growth', 'צמיחה צפויה')}{row.adjusted != null ? ' · ' + t('adjusted', 'מתואם') : ''}</span><bdi className="font-mono">{pct(row.expected)}</bdi></div>}
          {row.gap != null && row.tone && <div className="flex justify-between gap-3"><span className="text-muted-foreground">{t('Gap', 'פער')}</span><bdi className="font-mono font-semibold" style={{color:toneColor[row.tone]}}>{(row.gap >= 0 ? '+' : '−') + Math.abs(row.gap).toFixed(1)} pp</bdi></div>}
          {row.forecast != null && <div className="flex justify-between gap-3 border-t border-border/60">
            <span>{forecastLabel(row)}</span><bdi className="font-semibold">{forecastText(row)}</bdi>
          </div>}
          {row.listed ? <div className="text-muted-foreground">{row.listed.source} · <bdi>{row.listed.observedOn}</bdi></div>
            : row.baseline ? <div className="text-muted-foreground">
            {baselineOutcome(row) && baselineOutcome(row) + ' · '}
            {t('Median of earlier filed quarters', 'חציון רבעונים קודמים שדווחו')} ({row.baseline.count})
          </div> : row.surprise && <div className="text-muted-foreground">{outcomeLabel[row.surprise.status]}</div>}
        </QuarterTooltip>;
      })()}
      </div>
      {!compact && <div className="mb-2 mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
        {([['line', t('Growth chart', 'תרשים צמיחה')], ['boxes', t('Growth boxes', 'תיבות צמיחה')]] as const).map(([k, name]) =>
          <button key={k} type="button" aria-pressed={extras[k]} onClick={() => toggleExtra(k)}
            className={'rounded-md border px-2 py-0.5 ' + (extras[k] ? 'border-primary/50 bg-primary/15 text-primary' : 'border-border text-muted-foreground hover:text-foreground')}>
            {extras[k] ? '−' : '+'} {name}
          </button>)}
      </div>}
      {(judged.length > 0 || hasForecast) && <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        {judged.length > 0 && <>
          <span>{t('Growth', 'צמיחה')}: <b style={{color:toneColor.faster}}>{t('faster', 'מהר')}</b> · <b style={{color:toneColor.slower}}>{t('slower', 'לאט')}</b> · <b style={{color:toneColor.same}}>{t('as', 'כמו')}</b> {t('expected', 'הצפוי')}</span>
          <span>{t(`faster in ${fasterCount} of ${judged.length} quarters`, `מהר מהצפוי ב־${fasterCount} מתוך ${judged.length} רבעונים`)}</span>
        </>}
        {extras.boxes && <span>{t('Boxes: growth · expected · gap in points', 'תיבות: צמיחה · צפוי · פער בנקודות')}</span>}
        {anyAdjusted && <span title={t('Analysts estimate the company\'s adjusted figure, not the amount in the filing, so growth and expected growth both use adjusted figures.', 'האנליסטים מעריכים את הנתון המתואם של החברה, לכן הצמיחה והצמיחה הצפויה מחושבות שתיהן על נתונים מתואמים.')}>{t('Growth uses the adjusted figures analysts estimate', 'הצמיחה מחושבת על הנתונים המתואמים שהאנליסטים מעריכים')}</span>}
        {panel && rows.some(row => row.expected != null && row.adjusted == null) && <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-muted-foreground" aria-hidden="true" />{t('Expected growth', 'צמיחה צפויה')}</span>}
      </div>}
      {!compact && <><div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span><span style={{ color: CHART.positive }}>■</span> {t('Each quarter', 'כל רבעון')}</span>
        {lag === 4 && <span><span style={{ color: CHART.neutral }}>━</span> {baseLabel}</span>}
        <span>{t('Top row: growth · below it: expected growth', 'שורה עליונה: צמיחה · מתחתיה: הצמיחה הצפויה')}{rows.some(r => r.expectKind === 'guidance') ? t(' (g = company guidance)', ' (g = הנחיית החברה)') : ''}</span>
        {hasCrossovers && <span>↑ {upLabel} · ↓ {downLabel}</span>}
        {rows.some(r => r.growth == null && r.lossRate != null) && <span><span style={{ color: lossColor }}>%</span> {t('change in the loss (+ = smaller loss)', 'שינוי בהפסד (+ = הפסד קטן יותר)')}</span>}
        <span><span style={{ color: CHART.negative }}>■</span> {t('Negative amount', 'סכום שלילי')}</span>
      </div>
      {panel && hasLoss && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {hasGrowth && <span><span style={{ color: CHART.growth }}>━</span> {t('Growth', 'צמיחה')}</span>}
        <span><span style={{ color: lossColor }}>┄</span> <AutoTerms text={t('Loss change: above zero means a smaller loss', 'שינוי בהפסד: מעל האפס ההפסד הצטמצם')}/></span>
      </div>}
      {panel && hasCrossovers && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span><span style={{ color: CHART.positive }}>↑</span> {upLabel}</span>
        <span><span style={{ color: CHART.negative }}>↓</span> {downLabel}</span>
        <span>{t('Arrows mark a crossover with no growth %.', 'החצים מסמנים מעבר ללא שיעור צמיחה.')}</span>
      </div>}
      <div className="mt-3 grid gap-1" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }} role="group" aria-label={t(label + ' quarter details', label + ' בחירת רבעון')}>
        {rows.map((row, i) => <button key={row.id} onClick={() => setSelected(row.id)} aria-pressed={chosen === i}
          className={'rounded px-0 py-1 text-center font-mono text-[10.5px] tabular-nums ' + (chosen === i ? 'bg-primary/20 text-primary' : 'bg-muted/30 text-muted-foreground')}>
          {tick(row)}
        </button>)}
      </div>
      <details className="mt-3 text-xs text-muted-foreground">
        <summary className="cursor-pointer">{t('How to read this + exact figures', 'איך לקרוא את התרשים + נתונים מדויקים')}</summary>
        <p className="mt-2 leading-relaxed">{<AutoTerms text={t(
          'Each bar is one quarter. The number above it is growth against the comparison quarter (QoQ: the quarter before; YoY: the same quarter a year earlier). The smaller number is the growth that was expected: the analyst estimate (or company guidance) compared with that same quarter. Green means the company grew faster than expected, red slower. A company can grow fast and still show red when even more was expected. Growth below 0% means the amount fell, and growth is unavailable across losses, a zero base or missing periods.',
          'כל עמודה היא רבעון. המספר שמעליה הוא הצמיחה מול רבעון ההשוואה (רבעוני: הרבעון הקודם; שנתי: אותו רבעון אשתקד). המספר הקטן הוא הצמיחה שהייתה צפויה: צפי האנליסטים (או הנחיית החברה) מול אותו רבעון. ירוק: צמיחה מהירה מהצפוי, אדום: איטית מהצפוי. גם צמיחה מהירה יכולה להופיע באדום כשציפו ליותר. צמיחה מתחת ל־0% פירושה ירידה, ואין שיעור צמיחה כשיש הפסד, בסיס אפס או תקופה חסרה.'
        )}/>}</p>
        {hasLoss && <p className="mt-2 leading-relaxed">{<AutoTerms text={t(
          'When both periods report a loss, the dashed line measures the dollar change as a share of the earlier loss. A move from −$100M to −$80M gives +20%. Changes in the rate are shown in percentage points when both rates measure loss change.',
          'כשבשתי התקופות יש הפסד, הקו המקווקו מודד את השינוי בסכום ביחס לגודל ההפסד הקודם. מעבר מ־100 מיליון דולר הפסד ל־80 מיליון נותן 20%+. ההפרש בין הקצבים מוצג בנקודות אחוז כששניהם מודדים שינוי בהפסד.'
        )}/>}</p>}
        {hasConsensus && <p className="mt-2 leading-relaxed">{t('When analysts estimate an adjusted figure that differs from the filed amount (common for EPS), both growth and expected growth use the adjusted figures from the same provider, so they compare like with like. The filed amount stays in the table below.', 'כשהאנליסטים מעריכים נתון מתואם השונה מהסכום שבדוח (נפוץ ברווח למניה), גם הצמיחה וגם הצמיחה הצפויה מחושבות על הנתונים המתואמים מאותו ספק. הסכום שבדוח מופיע בטבלה.')}</p>}
        {hasGuidance && <p className="mt-2 leading-relaxed">{t('The dashed cyan marker shows the midpoint of company guidance. The full range appears in the details. Company guidance is counted separately from analyst surprises.', 'הקו התכול המקווקו מציג את אמצע טווח תחזית החברה. הטווח המלא מופיע בפרטים.')}</p>}
        {hasBaseline && <p className="mt-2 leading-relaxed">{t('The dotted marker is a filing baseline. It uses the median of the latest two to four earlier quarterly amounts with filing dates before the report. Historical baselines are reconstructed from available filings, which may include revisions.', 'הקו המנוקד מסמן תחזית לפי דוחות. היא מבוססת על חציון שניים עד ארבעה רבעונים קודמים שדווחו לפני פרסום התוצאות. דוחות קודמים עשויים לכלול תיקונים.')}</p>}
        <div className="overflow-x-auto">
          <table className="mt-2 w-full text-start">
            <thead><tr><th>{t('Period', 'תקופה')}</th><th>{t('Amount', 'סכום')}</th><th>{t('Compared with', 'בהשוואה ל־')}</th><th>{modeTerm}</th>{hasForecast && <th>{t("Estimate", "צפי")}</th>}</tr></thead>
            <tbody>{rows.map(row => <tr key={row.id}>
              <td><bdi>{row.end}</bdi></td><td><bdi>{formatAmount(row.value)}</bdi></td>
              <td><bdi>{row.priorEnd ? row.priorEnd + ' · ' + formatAmount(row.priorValue) : '—'}</bdi></td>
              <td><bdi>{row.crossover ? crossoverLabel(row.crossover) : row.lossRate === null ? pct(row.rate) : <AutoTerms text={lossDetail(row.lossRate)} />}</bdi></td>
              {hasForecast && <td>{row.forecast == null ? '—' : <><bdi>{forecastText(row)}</bdi> · {forecastLabel(row)}
                {row.listed ? ' · ' + row.listed.source : ' · ' + (row.baseline ? baselineOutcome(row) ?? outcomeLabel.pending : row.surprise ? outcomeLabel[row.surprise.status] : '')}</>}</td>}
            </tr>)}</tbody>
          </table>
        </div>
      </details></>}
    </> : <p className="mt-2 text-sm text-muted-foreground">{t('Quarterly data unavailable.', 'אין נתוני רבעון זמינים.')}</p>}
  </section>;
}


export function QuarterlyTrends({periods, symbol, currency='USD', primary=false, financial=false, compact=false, stacked=false, report, suppliedReports}:{
  periods:StatementPeriod[];symbol?:string;currency?:string;primary?:boolean;financial?:boolean;compact?:boolean;stacked?:boolean;report?:QuarterReport;suppliedReports?:QuarterReport[];
}) {
 const he=useLensLang()==='he';
 const [analysis,setAnalysis]=useState<EarningsAnalysisContext|null>(null);
 const [explainable,setExplainable]=useState<Record<string,Omit<EarningsAnalysisContext,"symbol">|null>>({});
 const onExplainable=(field:string,ctx:Omit<EarningsAnalysisContext,"symbol">|null)=>setExplainable(prev=>({...prev,[field]:ctx}));
 const deep=explainable.revenue ?? explainable.dilutedEPS ?? null;
 const consensus=useQuery({...quarterConsensusOptions(symbol ?? "",report?.date),enabled:!!symbol && !compact && currency === 'USD'});
 const fields: [keyof StatementPeriod,string][]=[
   ['revenue',he?'הכנסות':'Revenue'],['dilutedEPS',he?'רווח למניה':'Diluted EPS'],
   ['net',he?'רווח נקי':'Net profit'],['operating',he?'רווח מהפעילות':'Operating profit'],
   ['ocf',he?'מזומן מפעילות':'Operating cash flow'],['sbc',he?'תגמול במניות':'Stock compensation'],
   ['shares',he?'מספר המניות בדילול':'Diluted average shares'],
 ];
 const visible = compact ? fields.slice(0,6) : primary
   ? [fields[0],fields[2],financial ? fields[6] : fields[4],fields[1]]
   : fields.filter(([field]) => !financial || field !== 'operating');
 const usedReports = currency === 'USD' ? suppliedReports ?? consensus.data : undefined;
 return <>
   {symbol && !compact && <div className="mb-2 flex justify-end">
     <ResultsChat symbol={symbol} periods={periods} reports={usedReports} he={he} explain={deep} onDeepAnalysis={ctx => setAnalysis({...ctx,symbol})} />
   </div>}
   <div className={stacked ? "grid grid-cols-1 gap-2" : compact ? "grid items-start grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" : "grid items-start gap-4 md:grid-cols-2 " + (primary ? "xl:grid-cols-4" : "xl:grid-cols-3 2xl:grid-cols-4")}>
     {visible.map(([field,label])=><QuarterlyChart key={field} periods={periods} field={field} label={label}
       currency={currency} reports={currency === 'USD' ? suppliedReports ?? consensus.data : undefined} activeReport={currency === 'USD' ? report : undefined} compact={compact}
       onExplainable={symbol && !compact ? onExplainable : undefined}/>)}
   </div>
   {analysis && <EarningsAnalysisPanel ctx={analysis} onClose={() => setAnalysis(null)} autoExplain />}
 </>;
}
