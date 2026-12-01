import { Sparkles } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import EarningsAnalysisPanel from "@/components/earnings/EarningsAnalysisPanel";
import type { EarningsAnalysisContext } from "@/lib/earningsAnalysis";
import { chartQuarters, listedQuarterEstimate, quarterBaseline, quarterConsensusOptions, quarterReportTime, quarterSurprise, type QuarterReport } from "@/lib/quarterConsensus";
import { useState } from 'react';
import type { StatementPeriod } from '../../../supabase/functions/_shared/financialStatements';
import { comparisonQuarter, growthAcceleration, isNumber, lossChange, quarterGrowth, signCrossover } from '@/lib/lens/quarterly';
import { useLensLang } from '@/lib/lens/i18n';
import { AutoTerms, Term } from './Term';

export const CHART = { positive: 'hsl(var(--up))', negative: 'hsl(var(--down))', growth: 'hsl(var(--warn))', neutral: '#94a3b8' };
const ESTIMATE_COLOR = 'hsl(var(--foreground))';
const GUIDANCE_COLOR = 'hsl(191 65% 57%)';
const BASELINE_COLOR = '#b58cf3';
const count = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const signed = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1);
const pct = (v: number | null) => v === null ? '—' : signed(v) + '%';

export function QuarterlyChart({ periods, field, label, currency = 'USD', reports = [], activeReport, compact = false, onExplain, valueFor, showEstimates = true, initialPeriodId }: {
  reports?: QuarterReport[];
  activeReport?: QuarterReport;
  compact?: boolean;
  onExplain?: (ctx: Omit<EarningsAnalysisContext, "symbol">) => void;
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
  const [hover, setHover] = useState<number | null>(null);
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
  const rows = history.slice(offset, offset + limit).map(quarter => {
    const index = all.findIndex(row => row.id === quarter.id);
    const prior = index >= 0 ? comparisonQuarter(all, index, lag) : null;
    const filedValue = read(quarter.period), priorValue = read(prior);
    const surprise = estimateField ? quarterSurprise(estimateField, quarter.report) : null;
    const listed = estimateField && surprise?.estimate == null ? listedQuarterEstimate(estimateField, quarter) : null;
    const baseline = estimateField && surprise?.estimate == null && !listed ? quarterBaseline(estimateField, quarter, all) : null;
    const forecast = surprise?.estimate ?? listed?.estimate ?? baseline?.estimate ?? null;
    const value = compact ? surprise?.actual ?? filedValue : filedValue ?? surprise?.actual ?? null;
    // Estimates (and beat/miss) are for the provider's figure. For EPS that is usually the company's ADJUSTED
    // number, which can be far from the filed (GAAP) amount the bar shows — then the two are drawn separately.
    const adjusted = !compact && surprise?.actual != null && filedValue != null && value === filedValue
      && Math.abs(surprise.actual - filedValue) > Math.max(Math.abs(filedValue) * 0.03, field === 'dilutedEPS' ? 0.01 : 0) ? surprise.actual : null;
    return {
      adjusted,
      id: quarter.id, end: quarter.end ?? quarter.report?.date ?? '', fiscal: quarter.end != null,
      value, filedValue, priorEnd: prior?.end, priorValue, surprise, listed, baseline, forecast, index,
      crossover: signCrossover(filedValue, priorValue),
      rate: index < 0 ? null : quarterGrowth(all, index, read, lag),
      lossRate: profitField ? lossChange(filedValue, priorValue) : null,
    };
  });
  const selectedIndex = rows.findIndex(row => row.id === selected);
  const chosen = selectedIndex < 0 ? rows.length - 1 : selectedIndex;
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
  const baselineLabel = t('Filing baseline', 'תחזית לפי דוחות');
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
  const explanation = (row: typeof rows[number]) => {
    const s = row.surprise;
    if (!s || !canExplain(row)) return;
    onExplain?.({
      reportDate:s.report.filingAnchor ?? s.report.date, reportTime:quarterReportTime(s.report), moveKind:"surprise", surpriseMetric:s.metric,
      expectedQuarter:s.report.fiscalOnly ? row.end : undefined,
      epsSurprisePct:s.metric === 'eps' ? s.percent : null,
      revenueSurprisePct:s.metric === 'revenue' ? s.percent : null,
      calendarFigures:{epsActual:s.metric === 'eps' ? s.actual : null, epsEstimate:s.metric === 'eps' ? s.estimate : null,
        revenueActual:s.metric === 'revenue' ? s.actual : null, revenueEstimate:s.metric === 'revenue' ? s.estimate : null},
    });
  };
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

  const amounts = rows.flatMap(row => [row.value, row.priorValue, row.forecast, row.surprise?.actual]).filter(isNumber);
  const lo = Math.min(0, ...amounts);
  const hi = Math.max(0, ...amounts);
  const y = (v: number) => 124 - (v - lo) / (hi - lo || 1) * 96;
  const amountTicks = hi === lo ? [0] : lo < 0 && hi > 0 ? [lo, 0, hi] : [lo, (lo + hi) / 2, hi];

  const maxRate = Math.max(5, ...rows.flatMap(row => [row.rate, row.lossRate]).filter(isNumber).map(Math.abs));
  const step = 10 ** Math.floor(Math.log10(maxRate));
  const bound = Math.ceil(maxRate / step) * step;
  const ry = (v: number) => 200 - v / bound * 37;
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
  const bar = (value: number | null, position: number, active: boolean, comparison: boolean, accent?: string, forecast = false) => {
    if (value === null) return null;
    const color = accent ?? (value < 0 ? CHART.negative : CHART.positive);
    return <rect x={position} y={Math.min(y(value), y(0))} width="13"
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
        <bdi className={"font-mono " + (compact ? "text-lg" : "text-2xl")}>{formatAmount(detail.value ?? detail.forecast)}</bdi>
        {detail.value == null || detail.surprise?.status === "pending" ? null : detail.crossover
          ? <span className="text-sm font-medium" style={{ color: crossoverColor(detail.crossover) }}>
              {detail.crossover === 'up' ? '↑' : '↓'} {crossoverLabel(detail.crossover)}
            </span>
          : detail.lossRate !== null
            ? <span className="text-sm font-medium" style={{ color: lossColor }}><Term id="loss_change">{lossDetail(detail.lossRate)}</Term> <bdi>{modeTerm}</bdi></span>
            : <bdi className="font-mono text-sm" style={{ color: CHART.growth }}>{pct(detail.rate)} {modeTerm}</bdi>}
        <bdi className="text-xs text-muted-foreground">{periodLabel(detail)}</bdi>
      </div>
      {detail.surprise && !detail.listed && <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs">
        <span className="font-semibold" style={{color:outcomeColor[detail.surprise.status]}}>
          {detail.surprise.status === 'beat' ? '↑ ' : detail.surprise.status === 'miss' ? '↓ ' : detail.surprise.status === 'inline' ? '= ' : detail.surprise.status === 'pending' ? '□ ' : ''}
          {outcomeLabel[detail.surprise.status]}{detail.surprise.percent == null ? '' : ' · ' + pct(detail.surprise.percent)}
        </span>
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
        <bdi className="font-semibold" style={{color:BASELINE_COLOR}}>{baselineLabel} {formatConsensus(detail.forecast)}</bdi>
        {baselineOutcome(detail) && <span className="text-muted-foreground">{baselineOutcome(detail)}</span>}
      </p>}
      {showEstimates && detail.forecast == null && <p className="mt-1 text-xs text-muted-foreground">{t('Estimate unavailable', 'אין תחזית זמינה')}</p>}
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
      <svg viewBox={hasCrossovers ? "0 0 540 300" : "0 0 540 278"} role="img" direction="ltr" className="w-full"
        aria-label={t('Paired quarterly amounts and ' + mode + ' percentage changes with a zero baseline. Exact data below.',
          'סכומי רבעון מול תקופת ההשוואה ושינויים באחוזים עם קו אפס. נתונים מדויקים בהמשך.')}>
        <text x={plotLeft} y="15" {...textStyle}>{t('Quarterly amounts', 'סכומים רבעוניים')}</text>
        <text x={plotLeft} y="151" fill={hasLoss ? lossColor : CHART.growth} fontSize="14">
          {hasLoss ? (hasGrowth ? t('Growth and loss change', 'צמיחה ושינוי בהפסד') : t('Loss change', 'שינוי בהפסד')) : t('Growth', 'צמיחה')} · <Term svg id={lag === 1 ? 'qoq' : 'yoy'}>{mode}</Term>
        </text>
        <rect x={x(chosen) - 23} y="23" width="46" height="215" rx="4" fill={CHART.positive} opacity=".08" />
        {hover !== null && hover !== chosen && <rect x={x(hover) - 23} y="23" width="46" height="215" rx="4" fill="currentColor" opacity=".05" />}
        {amountTicks.map(n => <g key={n}>
          <line x1={plotLeft} x2={plotRight} y1={y(n)} y2={y(n)} stroke="currentColor" opacity={n === 0 ? '.35' : '.14'} />
          {(n === 0 || Math.abs(y(n) - y(0)) >= 22) &&
            <text x={plotLeft - 6} y={y(n) + 4} textAnchor="end" {...textStyle}>{formatAmount(n)}</text>}
        </g>)}
        {[bound, 0, -bound].map(n => <g key={n}>
          <line x1={plotLeft} x2={plotRight} y1={ry(n)} y2={ry(n)} stroke={n === 0 ? CHART.growth : 'currentColor'}
            strokeDasharray={n === 0 ? '5 4' : undefined} opacity={n === 0 ? '.68' : '.18'} />
          <text x={plotRight + 6} y={ry(n) + 4} fontSize="14" fill={CHART.growth}>{n > 0 ? '+' : ''}{count.format(n)}%</text>
        </g>)}
        {rows.map((row, i) => <g key={row.id}>
          {bar(row.priorValue, x(i) - 15, chosen === i, true)}
          {row.forecast != null && <title>{forecastLabel(row)} {forecastText(row)} · {t('Reported','בפועל')} {formatConsensus(row.surprise?.actual ?? row.filedValue)}</title>}
          {bar(row.value, x(i) + 2, chosen === i, false, row.adjusted == null && row.surprise && row.surprise.status !== 'pending' && row.surprise.status !== 'reported' ? outcomeColor[row.surprise.status] : undefined)}
          {row.adjusted != null && row.surprise && <rect x={x(i) + 16} y={Math.min(y(row.adjusted), y(0))} width="7" height={Math.max(1, Math.abs(y(row.adjusted) - y(0)))} rx="1.5"
            fill={outcomeColor[row.surprise.status]} fillOpacity=".3" stroke={outcomeColor[row.surprise.status]} strokeWidth="1.5" opacity={chosen === i ? 1 : 0.8}>
            <title>{t('Adjusted figure the company reported', 'הנתון המתואם שהחברה דיווחה')} {formatConsensus(row.adjusted)} · {t('filed amount', 'הסכום בדוח')} {formatAmount(row.filedValue)}</title>
          </rect>}
          {row.value == null && bar(row.forecast, x(i) + 2, chosen === i, true, undefined, true)}
          {row.forecast != null && <g>
            <line x1={row.adjusted != null ? x(i)+13 : x(i)-5} x2={row.adjusted != null ? x(i)+26 : x(i)+22} y1={y(row.forecast)} y2={y(row.forecast)}
              stroke="hsl(var(--background))" strokeWidth="7" strokeLinecap="round" />
            <line x1={row.adjusted != null ? x(i)+13 : x(i)-5} x2={row.adjusted != null ? x(i)+26 : x(i)+22} y1={y(row.forecast)} y2={y(row.forecast)}
              stroke={row.baseline ? BASELINE_COLOR : row.listed?.guidance ? GUIDANCE_COLOR : ESTIMATE_COLOR} strokeWidth="3.5" strokeLinecap="round"
              strokeDasharray={row.baseline ? "2 5" : row.listed?.guidance ? "7 5" : undefined} />
          </g>}
          {row.adjusted == null && row.surprise?.actual != null && row.surprise.estimate != null && row.surprise.actual !== row.value &&
            <line x1={x(i)+16} x2={x(i)+23} y1={y(row.surprise.actual)} y2={y(row.surprise.actual)}
              stroke={outcomeColor[row.surprise.status]} strokeWidth="2.5" />}
          {row.surprise && row.surprise.status !== 'pending' && row.surprise.status !== 'reported' &&
            <text x={row.adjusted != null ? x(i)+19 : x(i)+8} y={Math.min(y(row.value ?? 0), y(row.adjusted ?? 0), y(row.surprise.estimate ?? 0),y(0))-4} textAnchor="middle" fontSize="17" fontWeight="700" fill={outcomeColor[row.surprise.status]}>
              {row.surprise.status === 'beat' ? '↑' : row.surprise.status === 'miss' ? '↓' : '='}
            </text>}
          <text x={x(i)} y={hasCrossovers ? "281" : "258"} textAnchor="middle" {...textStyle}>{tick(row)}</text>
        </g>)}
        {rows.map((row, i) => {
          if (!row.crossover) return null;
          const color = crossoverColor(row.crossover);
          return <g key={row.id} transform={`translate(${x(i)} 252)`}>
            <title>{row.end} · {crossoverLabel(row.crossover)} · {formatAmount(row.priorValue)} → {formatAmount(row.value)}</title>
            <rect x="-10" y="-90" width="20" height="75" rx="4" fill={color} opacity=".12" />
            <line x1="0" x2="0" y1="-89" y2="-10" stroke={color} strokeDasharray="3 4" opacity=".48" />
            <circle r="10" fill={color} fillOpacity=".18" stroke={color} />
            <path d={row.crossover === 'up' ? 'M0 5V-5M-4 -1L0 -5L4 -1' : 'M0 -5V5M-4 1L0 5L4 1'}
              stroke={color} fill="none" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </g>;
        })}
        {series.map(({ key, color, dash }) => <g key={key}>
          <path d={line(key)} fill="none" stroke={color} strokeWidth="2.5" strokeDasharray={dash} />
          {rows.map((row, i) => {
            const value = row[key];
            if (value === null) return null;
            return <circle key={row.id} cx={x(i)} cy={ry(value)} r={i === chosen || i === hover ? 5 : 3.5} fill={color}
              stroke={i === hover ? 'hsl(var(--background))' : undefined} strokeWidth={i === hover ? 1.5 : undefined} />;
          })}
        </g>)}
        {!hasGrowth && !hasLoss && <text x="269" y="184" textAnchor="middle" {...textStyle}>
          {t('Growth unavailable', 'אין נתוני צמיחה')}
        </text>}
        {/* one hover/click area per quarter: covers both bars and the growth dot */}
        {rows.map((row, i) => <rect key={row.id} x={x(i) - (plotRight - plotLeft) / rows.length / 2} y="20" width={(plotRight - plotLeft) / rows.length} height="222"
          fill="transparent" style={{ cursor: 'pointer' }} onPointerEnter={() => setHover(i)} onClick={() => setSelected(row.id)} />)}
      </svg>
      {onExplain && rows.map((row,i) => canExplain(row) && <button
        type="button" key={row.id} onClick={() => explanation(row)}
        title={t('Explain this result with AI', 'הסבר התוצאה עם הבינה המלאכותית')}
        aria-label={t('Explain ' + label + ' for ' + periodLabel(row) + ' with AI','הסבר תוצאה עם הבינה המלאכותית ' + periodLabel(row))}
        className="absolute z-10 rounded border border-primary/40 bg-popover p-1 text-primary hover:bg-accent focus-visible:outline-primary"
        style={{ left: (x(i)+8)/540*100 + '%', top: '-3px', transform:'translateX(-50%)' }}>
        <Sparkles size={12} aria-hidden="true" />
      </button>)}
      {hover !== null && rows[hover] && (() => {
        const row = rows[hover], h = hasCrossovers ? 300 : 278;
        const dotY = row.lossRate ?? row.rate;
        const top = (isNumber(dotY) ? ry(dotY) : y(Math.max(row.value ?? 0, row.priorValue ?? 0, 0))) / h * 100;
        const left = x(hover) / 540 * 100;
        const below = top < 50; // open below high points so the box isn't cut off at the top of the chart
        const g = row.crossover ? crossoverLabel(row.crossover) : row.lossRate !== null ? lossDetail(row.lossRate) : pct(row.rate);
        const gColor = row.crossover ? crossoverColor(row.crossover) : row.lossRate !== null ? lossColor : row.rate === null ? undefined : row.rate < 0 ? CHART.negative : CHART.growth;
        return <div role="tooltip" className="pointer-events-none absolute z-10 w-max min-w-[150px] rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11.5px] leading-snug text-popover-foreground shadow-lg"
          style={{ left: `${Math.min(Math.max(left, 18), 82)}%`, top: `${top}%`, transform: below ? 'translate(-50%, 10px)' : 'translate(-50%, calc(-100% - 10px))' }} dir={he ? 'rtl' : 'ltr'}>
          <div className="font-semibold"><bdi>{periodLabel(row)}</bdi></div>
          <div className="mt-0.5 flex justify-between gap-3"><span className="text-muted-foreground">{t('This quarter', 'הרבעון הזה')}</span><bdi className="font-mono" style={{ color: row.value !== null && row.value < 0 ? CHART.negative : CHART.positive }}>{formatAmount(row.value)}</bdi></div>
          <div className="flex justify-between gap-3"><span className="text-muted-foreground">{baseLabel}</span><bdi className="font-mono">{formatAmount(row.priorValue)}</bdi></div>
          <div className="mt-0.5 flex justify-between gap-3 border-t border-border/60 pt-0.5"><span className="text-muted-foreground">{row.lossRate !== null ? t('Loss change', 'שינוי בהפסד') : t('Growth', 'צמיחה')} · {mode}</span><bdi className="font-mono font-semibold" style={{ color: gColor }}>{g}</bdi></div>
          {row.forecast != null && <div className="flex justify-between gap-3 border-t border-border/60">
            <span>{forecastLabel(row)}</span><bdi className="font-semibold">{forecastText(row)}</bdi>
          </div>}
          {row.listed ? <div className="text-muted-foreground">{row.listed.source} · <bdi>{row.listed.observedOn}</bdi></div>
            : row.baseline ? <div className="text-muted-foreground">
            {baselineOutcome(row) && baselineOutcome(row) + ' · '}
            {t('Median of earlier filed quarters', 'חציון רבעונים קודמים שדווחו')} ({row.baseline.count})
          </div> : row.surprise && <div className="text-muted-foreground">{outcomeLabel[row.surprise.status]}</div>}
        </div>;
      })()}
      </div>
      {hasForecast && <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        {hasConsensus && <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-foreground" aria-hidden="true" />{t('Analyst estimate', 'צפי אנליסטים')}</span>}
        {rows.some(row => row.adjusted != null) && <span className="flex items-center gap-1.5" title={t('Analysts estimate the company\'s adjusted figure, not the amount in the filing. Beat and miss compare the adjusted figure with the estimate.', 'האנליסטים מעריכים את הנתון המתואם של החברה, לא את הסכום שבדוח. "מעל/מתחת לצפי" משווה את הנתון המתואם לצפי.')}>
          <span className="inline-block h-3 w-1.5 rounded-sm border" style={{borderColor:outcomeColor.beat, background:'hsl(158 65% 49% / .3)'}} aria-hidden="true" />{t('Adjusted figure (what the estimate is for)', 'נתון מתואם (לזה מתייחס הצפי)')}</span>}
        {hasGuidance && <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed" style={{borderColor:GUIDANCE_COLOR}} aria-hidden="true" />{guidanceLabel}</span>}
        {hasBaseline && <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dotted" style={{borderColor:BASELINE_COLOR}} aria-hidden="true" />{baselineLabel}</span>}
        {matched > 0 && <span>{leading ? (leading === 'beat' ? t('Usually beats', 'לרוב מעל הצפי') : leading === 'miss' ? t('Usually misses','לרוב מתחת לצפי') : t('Usually in line','לרוב בהתאם לצפי')) : matched < 3 ? t('Limited history','היסטוריה מוגבלת') : t('Mixed results','תוצאות מעורבות')}
          {' · '}{counts.beat} ↑ · {counts.miss} ↓ · {counts.inline} =</span>}
      </div>}
      {!compact && <><div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span><span style={{ color: CHART.positive }}>■</span> {t('Each quarter', 'כל רבעון')}</span>
        <span><span style={{ color: CHART.neutral }}>□</span> {baseLabel}</span>
        <span><span style={{ color: CHART.negative }}>■</span> {t('Negative amount', 'סכום שלילי')}</span>
      </div>
      {hasLoss && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {hasGrowth && <span><span style={{ color: CHART.growth }}>━</span> {t('Growth', 'צמיחה')}</span>}
        <span><span style={{ color: lossColor }}>┄</span> <AutoTerms text={t('Loss change: above zero means a smaller loss', 'שינוי בהפסד: מעל האפס ההפסד הצטמצם')}/></span>
      </div>}
      {hasCrossovers && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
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
          'Each bar pair compares the two amounts used for the growth point below. Growth below 0% means the amount fell. A positive growth rate can still slow down: going from 20% to 10% is a slowdown of 10 percentage points. Growth is unavailable across losses, a zero base or missing periods.',
          'כל זוג עמודות מציג את שני הסכומים ששימשו לחישוב נקודת הצמיחה שמתחתיו. צמיחה מתחת ל־0% פירושה ירידה בסכום. גם צמיחה חיובית יכולה להאט: מעבר מ־20% ל־10% הוא האטה של 10 נקודות אחוז. אין שיעור צמיחה כשיש הפסד, בסיס אפס או תקופה חסרה.'
        )}/>}</p>
        {hasLoss && <p className="mt-2 leading-relaxed">{<AutoTerms text={t(
          'When both periods report a loss, the dashed line measures the dollar change as a share of the earlier loss. A move from −$100M to −$80M gives +20%. Changes in the rate are shown in percentage points when both rates measure loss change.',
          'כשבשתי התקופות יש הפסד, הקו המקווקו מודד את השינוי בסכום ביחס לגודל ההפסד הקודם. מעבר מ־100 מיליון דולר הפסד ל־80 מיליון נותן 20%+. ההפרש בין הקצבים מוצג בנקודות אחוז כששניהם מודדים שינוי בהפסד.'
        )}/>}</p>}
        {hasConsensus && <p className="mt-2 leading-relaxed">{t('The solid marker is the analyst estimate. Beat and miss counts use matched results from the same provider. A short colored mark shows the provider’s actual if it differs from the filed result, as it can for adjusted EPS.', 'הקו הרציף מסמן צפי אנליסטים. ההשוואה משתמשת בצפי ובתוצאה מאותו ספק. סימון צבעוני מציג את תוצאת הספק אם היא שונה מהדיווח הרשמי.')}</p>}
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


export function QuarterlyTrends({periods, symbol, currency='USD', primary=false, financial=false, compact=false, report, suppliedReports}:{
  periods:StatementPeriod[];symbol?:string;currency?:string;primary?:boolean;financial?:boolean;compact?:boolean;report?:QuarterReport;suppliedReports?:QuarterReport[];
}) {
 const he=useLensLang()==='he';
 const [analysis,setAnalysis]=useState<EarningsAnalysisContext|null>(null);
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
 return <>
   <div className={compact ? "grid items-start grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" : "grid items-start gap-4 md:grid-cols-2 " + (primary ? "xl:grid-cols-4" : "xl:grid-cols-3")}>
     {visible.map(([field,label])=><QuarterlyChart key={field} periods={periods} field={field} label={label}
       currency={currency} reports={currency === 'USD' ? suppliedReports ?? consensus.data : undefined} activeReport={currency === 'USD' ? report : undefined} compact={compact}
       onExplain={symbol && !compact ? ctx => setAnalysis({...ctx,symbol}) : undefined}/>)}
   </div>
   {analysis && <EarningsAnalysisPanel ctx={analysis} onClose={() => setAnalysis(null)} autoExplain />}
 </>;
}
