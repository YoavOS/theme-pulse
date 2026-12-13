import { appearanceHint } from "../_shared/issuerAppearances.ts";
import { getChartTwoHour } from "../_shared/chartTwoHour.ts";
import { EQUIBLES_PARTS, equibles13f, equiblesCompany, equiblesMarket, type EquiblesPart } from "../_shared/equiblesCompany.ts";
import { revenueSources } from "../_shared/revenueSources.ts";
import { loadBars, techAt, type TechRow } from "../_shared/fundTest.ts";
import { equiblesReleases, equiblesUpcoming } from "../_shared/equiblesEvents.ts";
import { chartBulkNews, recentMassiveNews } from "../_shared/chartBulkNews.ts";
import { scoreReportDates } from "../_shared/scoreReportDates.ts";
import { cachedTradyticsCalendar, hasTradytics, tradyticsHistory, tradyticsCalendar, tradyticsData } from "../_shared/tradytics.ts";
import { mergeReportPairs } from "../_shared/earningsCalendar.ts";
import { parseEquiblesConsensus, parseEquiblesGuidance, parseTradyticsEstimates, type ForwardEstimate, type GuidanceEstimate } from "../_shared/forwardEstimates.ts";
import { nyNow, prevTradingDay } from "../_shared/usMarketDates.ts";
import { consensusAmounts, type ConsensusAmounts } from "../_shared/earningsConsensus.ts";
// portfolio-live — live data for the Portfolio tab, for the handful of stocks you hold.
//   POST { symbols: string[], parts?: ("quotes"|"earnings"|"news")[], force?: boolean }
//   quotes   — Yahoo: last price, previous close, today's high/low/volume, market state (not cached)
//   earnings — Finnhub calendar ~2 years back + next ~4 months: dates, before/after the bell, EPS and
//              revenue actual vs estimate (cached 12 h; 1 h on a reporting day)
//   news     — Finnhub company news, last 10 days, newest first (cached 30 min)
// Small by design (≤ 40 symbols, 4 at a time) so the local backend never stops it for CPU time.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { cachedEarnings, issuerCalendarActuals, rememberEarnings, verifiedEarningsSession, type ReportedQuarter } from "../_shared/earningsFacts.ts";
import { reportFiling } from "../_shared/earningsCatalysts.ts";
import { secCik } from "../_shared/secFundamentals.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { paceApi, takeApi } from "../_shared/apiBudget.ts";
import { googleNews } from "../_shared/googleNews.ts";
import { extractJson, groundingStatus, llmFetch } from "../_shared/llm.ts";
import { catalystMentions, newsCatalyst } from "../_shared/chartNewsSignals.ts";
import { futureEvents, futureHint, type FutureEvent, type FutureKind } from "../_shared/futureEvents.ts";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const FINNHUB_KEY = Deno.env.get("FINNHUB_API_KEY") ?? "";
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

async function quote(symbol: string) {
  try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d&includePrePost=false`, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!r.ok) { await r.body?.cancel(); return null; }
    const res = (await r.json().catch(() => null))?.chart?.result?.[0], m = res?.meta;
    if (!m) return null;
    const opens = res?.indicators?.quote?.[0]?.open;
    return {
      open: num(Array.isArray(opens) ? opens.at(-1) : null),
      price: num(m.regularMarketPrice), prevClose: num(m.chartPreviousClose ?? m.previousClose),
      dayHigh: num(m.regularMarketDayHigh), dayLow: num(m.regularMarketDayLow), volume: num(m.regularMarketVolume),
      time: num(m.regularMarketTime), currency: m.currency ?? null, name: m.longName ?? m.shortName ?? null,
    };
  } catch { return null; }
}

async function earnings(symbol: string, from = day(Date.now() - 800 * 86400_000), to = day(Date.now() + 130 * 86400_000)) {
  if (!FINNHUB_KEY) return { rows: [], note: "no_finnhub_key" };
  const r = await fetch(`https://finnhub.io/api/v1/calendar/earnings?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}&token=${FINNHUB_KEY}`,
    { signal:AbortSignal.timeout(7_000) }).catch(() => null);
  if (!r || !r.ok) { await r?.body?.cancel(); return null; }
  const j = await r.json().catch(() => null);
  const rows = ((j?.earningsCalendar ?? []) as any[]).map((e) => ({
    date: String(e.date), hour: e.hour ? String(e.hour).toLowerCase() : null, quarter: num(e.quarter), year: num(e.year),
    epsActual: num(e.epsActual), epsEstimate: num(e.epsEstimate), revenueActual: num(e.revenueActual), revenueEstimate: num(e.revenueEstimate),
  })).sort((a, b) => a.date.localeCompare(b.date));
  return { rows };
}

type EarnRow = NonNullable<Awaited<ReturnType<typeof earnings>>>["rows"][number];
type TrackedRow = EarnRow & {periodEnd?:string|null; source?:string; epsSource?:string; revenueSource?:string; priorEstimate?: { eps:number|null; revenue:number|null } };

async function chartEarningsReport(sb: SupabaseClient, symbol: string, date: string) {
  const kind = "chart-earnings-report-v4:" + date;
  const { data:saved } = await sb.from("portfolio_cache").select("data,fetched_at").eq("symbol",symbol).eq("kind",kind).maybeSingle();
  const complete = ["eps","revenue"].every(metric => saved?.data?.row?.[metric + "Estimate"] != null ||
    saved?.data?.forecasts?.some((forecast: ForwardEstimate) => forecast.values[metric as "eps" | "revenue"] != null));
  if (saved && Date.now() - Date.parse(saved.fetched_at) < (complete ? 7 * 86400_000 : 3600_000)) return saved.data;
  const [remembered, calendar, vendor, filing, stored] = await Promise.all([
    cachedEarnings(sb,date,date,[symbol]).catch(() => new Map<string,ReportedQuarter>()),
    (async () => FINNHUB_KEY && await paceApi("finnhub",false,1_000) ? earnings(symbol,date,date) : null)(),
    tradyticsHistory(sb,symbol,nyNow().date,true).catch(() => null),
    secCik(symbol).then(cik => reportFiling(cik,date,null,true,undefined,true)).catch(() => null),
    sb.from("portfolio_cache").select("kind,data").eq("symbol",symbol).in("kind",["earnings","quarterly-consensus","equibles-estimates","tradytics-estimates"]),
  ]);
  const match = filing?.reported?.reportDate === date ? filing.reported : undefined;
  const cached = remembered.get(symbol + ":" + date);
  const verified = cached?.reportDate === date && (!match || cached.end === match.end) ? { ...cached, ...(match ?? {}),
    dilutedEPS:match?.dilutedEPS ?? cached.dilutedEPS,revenue:match?.revenue ?? cached.revenue,
    verifiedSchedule:match?.verifiedSchedule ?? cached.verifiedSchedule,
    verifiedBeforeOpen:match?.verifiedBeforeOpen || cached.verifiedBeforeOpen } : match;
  if (match) await rememberEarnings(sb,symbol,date,match);
  const cachedCalendar = stored.data?.find(entry => entry.kind === "earnings")?.data;
  const savedReport = (cachedCalendar?.rows as TrackedRow[] | undefined)?.find(x => x.date === date);
  const vendorCalendar = calendar?.rows.find(x => x.date === date);
  const row = { ...(vendorCalendar ?? {
    date,hour:null,quarter:null,year:null,epsActual:null,epsEstimate:null,revenueActual:null,revenueEstimate:null,
  }), ...(vendorCalendar ? {epsSource:"Finnhub",revenueSource:"Finnhub"} : {}) } as TrackedRow;
  for (const backup of [savedReport,vendor?.rows.find(x => x.date === date)]) {
    if (!backup || verified?.end && backup.periodEnd && verified.end !== backup.periodEnd) continue;
    mergeReportPairs(row,backup);
    row.hour ??= backup.hour;
    row.periodEnd ??= backup.periodEnd;
    row.quarter ??= backup.quarter;
    row.year ??= backup.year;
  }
  const end = verified?.end ?? row.periodEnd;
  const missing = row.epsEstimate == null || row.revenueEstimate == null;
  const historical = stored.data?.find(entry => entry.kind === "quarterly-consensus")?.data;
  const [fiscal, snapshot] = await Promise.all([
    row.epsEstimate == null && end && (!Array.isArray(historical) || !historical.some(entry => sameQuarterEnd(entry.end,end))) && await paceApi("finnhub",false,1000)
      ? earningsQuarterHistory(symbol) : historical,
    missing && end ? preReportEstimates(sb,symbol,date,end) : [],
  ]);
  // keep the quarterly EPS history fetched here, so the next hover (and other quarters) don't ask again
  if (Array.isArray(fiscal) && fiscal !== historical && fiscal.length)
    await sb.from("portfolio_cache").upsert({symbol,kind:"quarterly-consensus",data:fiscal,fetched_at:new Date().toISOString()},{onConflict:"symbol,kind"});
  if (row.epsEstimate == null && Array.isArray(fiscal)) {
    const matches = fiscal.filter(entry => (end && sameQuarterEnd(entry.end,end)) || (!end && row.year != null && row.quarter != null && entry.year === row.year && entry.quarter === row.quarter));
    if (matches.length === 1) {
      const [entry] = matches;
      row.epsActual = entry.actual;
      row.epsEstimate = entry.estimate;
      row.epsSource = "Finnhub quarterly EPS history";
    }
  }
  const forecasts: ForwardEstimate[] = end ? [...snapshot,...(stored.data ?? []).flatMap(entry =>
    entry.kind.endsWith("-estimates") && Array.isArray(entry.data) ? entry.data : [])]
    .filter(item => item.end === end && item.observedOn < date).sort((a,b) => b.observedOn.localeCompare(a.observedOn)) : [];
  const amounts = issuerCalendarActuals(verified);
  if (row.epsActual == null) { row.epsActual = amounts.eps; row.epsEstimate = null; row.epsSource = amounts.eps == null ? undefined : "SEC filing"; }
  if (row.revenueActual == null) { row.revenueActual = amounts.revenue; row.revenueEstimate = null; row.revenueSource = amounts.revenue == null ? undefined : "SEC filing"; }
  row.hour = verifiedEarningsSession(verified)?.toLowerCase() ?? row.hour;
  const highlights = match ? [filing?.reportHighlights?.find(e => e.type === "outlook"),filing?.performance?.[0]]
    .flatMap(e => e ? [e.text.replace(/^[\s•]+/,"")] : []) : [];
  const result = { row,verified:verified ?? null,highlights,forecasts };
  await sb.from("portfolio_cache").upsert({symbol,kind,data:result,fetched_at:new Date().toISOString()},{onConflict:"symbol,kind"});
  return result;
}

/** Finnhub dates a quarter by the month's last day; the SEC by the company's own last day (e.g. Sept 27): within ~10 days is the same quarter. */
const sameQuarterEnd = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && Math.abs(Date.parse(a) - Date.parse(b)) <= 10 * 86400_000;

function retainEstimates(rows: EarnRow[], previous: TrackedRow[]) {
  const byDate = new Map(previous.map(row => [row.date,row]));
  const kept: TrackedRow[] = rows.map(row => {
    const prior = byDate.get(row.date);
    const fiscalMatch = prior && (prior.quarter == null || row.quarter == null || prior.quarter === row.quarter) &&
      (prior.year == null || row.year == null || prior.year === row.year);
    const saved = fiscalMatch ? prior.priorEstimate : undefined;
    const priorEstimate = {
      eps: row.epsActual == null ? row.epsEstimate ?? saved?.eps ?? null : saved?.eps ?? null,
      revenue: row.revenueActual == null ? row.revenueEstimate ?? saved?.revenue ?? null : saved?.revenue ?? null,
    };
    return { ...row, priorEstimate };
  });
  // the free calendar only lists about a month back: keep the past reports it no longer returns (with their
  // estimates and actuals), so the chart's older E markers keep their numbers
  const have = new Set(kept.map(row => row.date));
  const today = day(Date.now()), oldest = day(Date.now() - 800 * 86400_000);
  const older = previous.filter(row => !have.has(row.date) && row.date < today && row.date >= oldest);
  return [...kept,...older].sort((a,b) => a.date.localeCompare(b.date));
}

function applyVerifiedEarnings(symbol: string, rows: TrackedRow[], shared: Map<string, ReportedQuarter>) {
  const events = new Map<string, TrackedRow & { verified?: ReportedQuarter; consensus?: ConsensusAmounts }>();
  function apply(row: TrackedRow, verified?: ReportedQuarter) {
    const date = verified?.reportDate ?? row.date;
    const sameDate = date === row.date;
    const amounts = issuerCalendarActuals(verified);
    const epsEstimate = sameDate ? row.epsEstimate : null;
    const revenueEstimate = sameDate ? row.revenueEstimate : null;
    const consensus = sameDate ? consensusAmounts({
      ...row, epsEstimate:row.epsEstimate ?? (row.epsSource && row.epsSource !== "Finnhub" ? null : row.priorEstimate?.eps) ?? null,
      revenueEstimate:row.revenueEstimate ?? (row.revenueSource && row.revenueSource !== "Finnhub" ? null : row.priorEstimate?.revenue) ?? null,
    }, row.epsSource === row.revenueSource ? row.epsSource ?? row.source ?? "Finnhub consensus" : "Earnings providers") : undefined;
    const resolved = {
      ...row, date, periodEnd:sameDate ? row.periodEnd : null,
      hour: verifiedEarningsSession(verified)?.toLowerCase() ?? (sameDate ? row.hour : null),
      epsActual: (sameDate ? row.epsActual : null) ?? (epsEstimate == null ? amounts.eps : null),
      revenueActual: (sameDate ? row.revenueActual : null) ?? (revenueEstimate == null ? amounts.revenue : null),
      epsEstimate, revenueEstimate,
      quarter: sameDate ? row.quarter : null, year: sameDate ? row.year : null,
      ...(verified ? { verified } : {}), consensus,
    };
    if (sameDate || !events.has(date)) events.set(date, resolved);
  }
  for (const row of rows) apply(row, shared.get(symbol + ":" + row.date));
  for (const [key, verified] of shared) {
    if (!key.startsWith(symbol + ":") || !verified.reportDate || events.has(verified.reportDate)) continue;
    apply({date:verified.reportDate, hour:null, epsActual:null, revenueActual:null, epsEstimate:null,
      revenueEstimate:null, quarter:null, year:null}, verified);
  }
  return [...events.values()].sort((a,b) => a.date.localeCompare(b.date));
}

async function earningsQuarterHistory(symbol: string) {
  if (!FINNHUB_KEY) return null;
  const url = new URL("https://finnhub.io/api/v1/stock/earnings");
  url.searchParams.set("symbol",symbol);
  url.searchParams.set("limit","12");
  const response = await fetch(url, {headers:{"X-Finnhub-Token":FINNHUB_KEY},signal:AbortSignal.timeout(4000)}).catch(() => null);
  if (!response?.ok) { await response?.body?.cancel(); return null; }
  const rows = await response.json().catch(() => null);
  if (!Array.isArray(rows)) return null;
  return rows.flatMap(row => {
    const year = num(row.year), quarter = num(row.quarter), estimate = num(row.estimate), actual = num(row.actual);
    return row.symbol === symbol && year != null && quarter != null && Number.isInteger(year) && Number.isInteger(quarter) &&
      quarter >= 1 && quarter <= 4 && estimate != null && actual != null
      ? [{ year, quarter, estimate, actual, end:typeof row.period === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.period) ? row.period : null }] : [];
  });
}

let nextTradyticsCall = 0;

async function forwardEstimates(symbol: string): Promise<ForwardEstimate[] | null> {
  if (!hasTradytics() || Date.now() < nextTradyticsCall) return null;
  nextTradyticsCall = Date.now() + 13_000;
  const observedOn = nyNow().date;
  const result = await tradyticsData("fundamentals/estimates",{symbol,period:"quarter"});
  return result ? parseTradyticsEstimates(result,symbol,observedOn) : null;
}

const EQUIBLES_KEY = Deno.env.get("EQUIBLES_API_KEY")?.trim();
let nextEquiblesCall = 0;

async function equiblesData(symbol: string, path: "guidance" | "analyst-estimates", params: Record<string,string>) {
  if (!EQUIBLES_KEY || Date.now() < nextEquiblesCall) return null;
  if (!(await takeApi("equibles"))) return null; // 100 a day for the whole app
  const url = new URL("https://api.equibles.com/v1/stocks/" + encodeURIComponent(symbol) + "/" + path);
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url,{headers:{Authorization:"Bearer " + EQUIBLES_KEY},
    signal:AbortSignal.timeout(3000),redirect:"error"}).catch(() => null);
  if (!response?.ok) {
    if (response?.status === 429) nextEquiblesCall = Date.now() + 60_000;
    if (response?.status === 401 || response?.status === 403) nextEquiblesCall = Date.now() + 3600_000;
    await response?.body?.cancel();
    return null;
  }
  return await response.json().catch(() => null);
}

async function preReportEstimates(sb: SupabaseClient, symbol: string, date: string, end: string): Promise<ForwardEstimate[]> {
  const kind = "equibles-pre-report:" + date;
  const {data:cached,error} = await sb.from("portfolio_cache").select("data,fetched_at")
    .eq("symbol",symbol).eq("kind",kind).maybeSingle();
  const previous: ForwardEstimate[] = Array.isArray(cached?.data) ? cached.data.filter(row => row.end === end && row.observedOn < date) : [];
  if (error || !EQUIBLES_KEY || cached && Date.now() - Date.parse(cached.fetched_at) < (previous.length ? 7 * 86400_000 : 3600_000)) return previous;
  const asOf = new Date(Date.parse(date)-1).toISOString();
  const found = parseEquiblesConsensus(await equiblesData(symbol,"analyst-estimates",{limit:"100",asOf}),symbol,nyNow().date);
  if (!found) return previous;
  const exact = found.filter(row=>row.end===end && row.observedOn<date);
  await sb.from("portfolio_cache").upsert({symbol,kind,data:exact,fetched_at:new Date().toISOString()},{onConflict:"symbol,kind"});
  return exact;
}

async function news(symbol: string, from = day(Date.now() - 10 * 86400_000), to = day(Date.now()), limit = 12) {
  if (!FINNHUB_KEY) return { items: [], note: "no_finnhub_key", raw: 0, oldest: null };
  const r = await fetch(`https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}&token=${FINNHUB_KEY}`,
    {signal:AbortSignal.timeout(7_000)}).catch(() => null);
  if (!r || !r.ok) { await r?.body?.cancel(); return null; }
  const arr = await r.json().catch(() => null);
  if (!Array.isArray(arr)) return null;
  const seen = new Set<string>();
  const items = arr.filter((n) => n?.headline && n?.url).sort((a, b) => (b.datetime ?? 0) - (a.datetime ?? 0))
    .filter((n) => {
      const published = num(n.datetime);
      const date = published != null && Number.isFinite(new Date(published * 1000).getTime()) ? nyNow(new Date(published * 1000)).date : "";
      const k = date + ":" + String(n.headline).toLowerCase().trim();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, limit).map((n) => ({ headline: String(n.headline).slice(0, 300), summary: n.summary ? String(n.summary).slice(0, 400) : null, source: n.source ?? null, url: String(n.url), time: num(n.datetime), related: n.related ?? null }));
  const times = arr.map((n) => num(n?.datetime)).filter((t): t is number => t != null);
  return { items, raw: arr.length, oldest: times.length ? Math.min(...times) : null };
}

async function chartNews(sb: SupabaseClient, symbol: string, company: string, days: number) {
  const recent = days === 5;
  const kind = `chart-news-v8:${days}`;
  const {data:saved} = await sb.from("portfolio_cache").select("data,fetched_at").eq("symbol",symbol).eq("kind",kind).maybeSingle();
  const end = Date.parse(nyNow().date), start = end - (days - 1) * 86400_000;
  const cached = saved?.data;
  const age = saved ? Date.now() - Date.parse(saved.fetched_at) : Infinity;
  if (cached?.to === day(end) && age < (recent || cached.checked !== cached.total ? 10 * 60_000 : 12 * 3600_000)) return cached;
  const ranges: {from:string;to:string}[] = [];
  for (let at = start; at <= end; at += 61 * 86400_000) ranges.push({ from:day(at),to:day(Math.min(end,at + 60 * 86400_000)) });
  const name = company.replace(/[^\p{L}\p{N} &.-]/gu," ").trim().replace(/(?:[, .]+(?:incorporated|inc|corp|corporation|ltd|limited|plc|class [a-z]))+\.?$/i,"");
  const alias = name.match(/^([\p{L}\p{N}-]{5,})(?:\s+(?:holdings?|group|corporation))$/iu)?.[1];
  const terms = alias ? `("${name}" OR "${alias}")` : name.length >= 4 ? `"${name}"` : `"${symbol}"`;
  const about = catalystMentions({symbol,company});
  const isRelevant = (item: {headline: string; summary?: string | null}) =>
    about(item.headline) && !!(newsCatalyst(item.headline) || appearanceHint.test(item.headline) ||
      futureHint.test(`${item.headline} ${item.summary ?? ""}`));
  const results: { headline: string; summary: string | null; source: string | null; url: string; time: number | null; related: string | null }[] = [];
  const incomplete: { from: string; to: string; reason: string }[] = [];
  await pool(ranges,3,async ({from,to}) => {
    if (cached?.to === day(end) && age < 12 * 3600_000 && Array.isArray(cached.incomplete) &&
      !cached.incomplete.some((slice: { from: string; to: string }) => slice.from === from && slice.to === to)) {
      results.push(...cached.items.filter((item: { time: number }) => {
        const date = nyNow(new Date(item.time * 1000)).date;
        return date >= from && date <= to;
      }));
      return;
    }
    const before = day(Date.parse(to)+86400_000);
    const [primary,rss,massive] = await Promise.all([
      (async () => {
        if (!FINNHUB_KEY || !await paceApi("finnhub",false,2_000)) return null;
        // Finnhub returns only the newest few hundred articles of a range: for busy stocks, ask again for the part before the oldest one
        const first = await news(symbol,from,to,1000);
        if (!first) return null;
        const all = [...first.items];
        let oldest = first.oldest, raw = first.raw, pageTo = to, boundaryLimited = false;
        for (let i = 0; i < 6 && raw >= 150; i++) {
          if (!oldest) return { items:all, reason:"Missing publication dates" };
          const boundary = day(oldest * 1000);
          // A saturated single day is ambiguous. Continue on earlier days while exposing that hole.
          if (boundary >= pageTo) boundaryLimited = true;
          const nextTo = boundary >= pageTo ? day(Date.parse(pageTo) - 86400_000) : boundary;
          if (nextTo < from) return { items:all, reason:"Provider page limit on a single day" };
          if (!await paceApi("finnhub",false,2_000)) return { items:all, reason:"Provider allowance" };
          const more = await news(symbol,from,nextTo,1000);
          if (!more) return { items:all, reason:"Provider request failed" };
          all.push(...more.items);
          oldest = more.oldest;
          raw = more.raw;
          pageTo = nextTo;
        }
        return { items:all, reason:raw >= 150 || boundaryLimited ? "Page limit reached" : null };
      })(),
      googleNews(`${terms} (results OR contract OR partnership OR acquisition OR launch OR guidance OR FDA OR approval OR upgrade OR downgrade OR offering OR lawsuit OR PDUFA OR webcast OR "fireside chat" OR "medical congress") after:${from} before:${before}`),
      recent ? recentMassiveNews(symbol,new Date(Date.parse(from) - 86400_000).toISOString(),new Date(Date.parse(before) + 86400_000).toISOString()) : null,
    ]);
    if ((!primary || primary.reason) && !massive) {
      incomplete.push({from,to,reason:primary?.reason ?? "Provider unavailable"});
      // Retain evidence already collected for this slice if a later attempt hits a throttle.
      if (Array.isArray(cached?.items)) results.push(...cached.items.filter((item: { time: number }) => {
        const date = nyNow(new Date(item.time * 1000)).date;
        return date >= from && date <= to;
      }));
    }
    // busy stocks have hundreds of articles a month: keep the ones that can be a catalyst or name a coming date
    const items = [...(primary?.items ?? []),...(massive ?? [])].filter(item => {
      if (!item.time || (item.related && !String(item.related).toUpperCase().split(/[,\s]+/).includes(symbol))) return false;
      if (!isRelevant(item)) return false;
      const date = nyNow(new Date(item.time * 1000)).date;
      return date >= from && date <= to;
    });
    results.push(...items,...rss.flatMap(item => {
      if (!item.time || !isRelevant({ headline:item.title })) return [];
      const date = nyNow(new Date(item.time)).date;
      return date >= from && date <= to ? [{ headline:item.title,summary:null,source:item.source,url:item.url,time:Date.parse(item.time)/1000,related:symbol }] : [];
    }));
  });
  // the company's own press releases and merger announcements (Equibles, cached; one request per stock per 12 hours)
  const releases = await equiblesReleases(sb,symbol).catch(() => []);
  results.push(...releases.filter(item => item.time * 1000 >= start && item.time * 1000 < end + 86400_000 &&
    !!(newsCatalyst(item.headline) || appearanceHint.test(item.headline) || futureHint.test(`${item.headline} ${item.summary ?? ""}`))));
  const seen = new Set<string>();
  const items = results.sort((a,b) => (b.time ?? 0) - (a.time ?? 0)).filter(item => {
    if (!item.time || !Number.isFinite(new Date(item.time * 1000).getTime())) return false;
    const published = nyNow(new Date(item.time*1000)).date;
    const key = published + ":" + item.headline.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
    if (seen.has(key) || published < day(start) || published > day(end)) return false;
    seen.add(key); return true;
  });
  const checked = ranges.length - incomplete.length;
  const result = { items,from:day(start),to:day(end),checked,total:ranges.length,
    incomplete:incomplete.sort((a,b) => a.from.localeCompare(b.from)) };
  await sb.from("portfolio_cache").upsert({ symbol,kind,data:result,fetched_at:new Date().toISOString() },{onConflict:"symbol,kind"});
  return result;
}

type SectorDay = { date: string; stock: number | null; group: string | null; peers: number | null; peerCount: number; sameWay: number;
  spy: number | null; qqq: number | null; driver: { title: string; summary: string; url: string | null } | null;
  headlines: { title: string; url: string; source: string | null; about: "group" | "market" }[] };
/** For days a stock moved a lot without company news: did its industry peers or the whole market move the same way,
 *  and what was the story that day (the Movers page's saved market drivers, else dated news headlines)?
 *  Evidence is the saved daily closes of the stock's peers (same sub-industry, else industry), SPY and QQQ. */
async function chartSectorDays(sb: SupabaseClient, symbol: string, dates: string[]) {
  const kind = "sector-days-v4";
  const { data:saved } = await sb.from("portfolio_cache").select("data").eq("symbol",symbol).eq("kind",kind).maybeSingle();
  const have: Record<string, SectorDay> = (saved?.data as {days?: Record<string, SectorDay>} | undefined)?.days ?? {};
  const todo = dates.filter(d => !have[d] && d < nyNow().date);
  if (!todo.length) return { days:dates.map(d => have[d]).filter(Boolean) };
  const { data:cls } = await sb.from("ticker_classification").select("industry,sub_industry,sector").eq("symbol",symbol).maybeSingle();
  let peers: string[] = [], group: string | null = null;
  for (const [col, value] of [["sub_industry", cls?.sub_industry], ["industry", cls?.industry]] as const) {
    if (!value) continue;
    const { data } = await sb.from("ticker_classification").select("symbol").eq(col,value).neq("symbol",symbol).limit(80);
    peers = (data ?? []).map((r: {symbol: string}) => r.symbol);
    group = value;
    if (peers.length >= 5) break;
  }
  const words = (group ?? "").toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 4 && !["and","other","services","products","equipment"].includes(w));
  await pool(todo,3,async date => {
    const prior = prevTradingDay(date);
    const symbols = [symbol,"SPY","QQQ",...peers];
    const rows: {symbol: string; d: string; c: number}[] = [];
    for (let i = 0; i < symbols.length; i += 25) {
      const { data,error } = await sb.from("daily_bars").select("symbol,d,c").in("symbol",symbols.slice(i,i + 25)).in("d",[prior,date]);
      if (error) return;
      rows.push(...((data ?? []) as {symbol: string; d: string; c: number}[]));
    }
    const move = (s: string) => {
      const before = rows.find(r => r.symbol === s && r.d === prior)?.c;
      const close = rows.find(r => r.symbol === s && r.d === date)?.c;
      return before && before > 0 && close != null ? (close / before - 1) * 100 : null;
    };
    const stock = move(symbol);
    if (stock == null) return;
    const pm = peers.map(move).filter((v): v is number => v != null).sort((a,b) => a - b);
    const median = pm.length ? (pm[Math.floor((pm.length - 1) / 2)] + pm[Math.floor(pm.length / 2)]) / 2 : null;
    const sameWay = stock == null ? 0 : pm.filter(v => Math.sign(v) === Math.sign(stock) && Math.abs(v) >= 1).length;
    // the Movers page saves the day's market drivers; pick the one about this industry (or the stock)
    const { data:drv } = await sb.from("smart_lists").select("data").eq("key",`drivers:${date}`).maybeSingle();
    const items = ((drv?.data as {items?: any[]} | undefined)?.items ?? []);
    const next = day(Date.parse(date) + 2 * 86400_000);
    // dated searches return plenty of unrelated pieces: keep headlines about the group or the market moving
    const moving = /\b(?:rall(?:y|ies|ied)|surg\w*|jump\w*|soar\w*|gain\w*|ris(?:e|es|ing)|climb\w*|fall\w*|fell|drop\w*|slid\w*|slide|tumbl\w*|plung\w*|sink\w*|sank|sell-?off|rout|rebound\w*|lead(?:s)? (?:gains|losses)|higher|lower|selloff)\b/i;
    const noise = /trefis|fair value|\betf\b|options chain|top holdings|dividend|reddit says|buy this|should you|\?|most shorted|price target|valuation/i;
    const score = (title: string, about: RegExp) => (about.test(title) ? 2 : 0) + (moving.test(title) ? 2 : 0) - (noise.test(title) ? 4 : 0);
    const groupRe = words.length ? new RegExp(`\\b(?:${words.join("|")})\\w*\\b`, "i") : /$^/;
    const marketRe = /\b(?:stocks?|stock market|wall street|dow|s&p|nasdaq|market)\b/i;
    // the headline must move the same way the stock did (dated searches also return the next day's wrap)
    const upWords = /\b(?:rall(?:y|ies|ied)|surg\w*|jump\w*|soar\w*|gain\w*|ris(?:e|es|ing)|climb\w*|higher|rebound\w*|record|lead(?:s)? gains|outperf\w*|spik\w*)\b/i;
    const downWords = /\b(?:fall\w*|fell|drop\w*|slid\w*|slide|tumbl\w*|plung\w*|sink\w*|sank|sell-?off|selloff|rout|lower|declin\w*|lead(?:s)? losses|retreat\w*|correction|slump\w*|dives?)\b/i;
    const withMove = (t: string) => stock > 0 ? upWords.test(t) && !downWords.test(t) : downWords.test(t) && !upWords.test(t);
    const hit = items.find(it => withMove(String(it.title)) &&
      ((it.tickers ?? []).includes(symbol) || groupRe.test(`${it.title} ${(it.affects ?? []).join(" ")}`)));
    const pick = (list: Awaited<ReturnType<typeof googleNews>>, about: RegExp) => list
      .filter(h => h.time && nyNow(new Date(h.time)).date === date && withMove(h.title))
      .map(h => ({ title:h.title, url:h.url, source:h.source, s:score(h.title,about) })).filter(h => h.s >= 4)
      .sort((a,b) => b.s - a.s).slice(0,3).map(({s:_s,...h}) => h);
    const [groupNews, marketNews] = hit ? [[],[]] : await Promise.all([
      group ? googleNews(`"${group}" stocks after:${date} before:${next}`) : Promise.resolve([]),
      googleNews(`(stocks OR "stock market" OR "Wall Street") (Dow OR "S&P 500" OR Nasdaq) after:${date} before:${day(Date.parse(date) + 86400_000)}`),
    ]);
    const headlines = [...pick(groupNews,groupRe).map(h => ({...h,about:"group" as const})), ...pick(marketNews,marketRe).map(h => ({...h,about:"market" as const}))];
    have[date] = { date, stock, group, peers:median, peerCount:pm.length, sameWay, spy:move("SPY"), qqq:move("QQQ"),
      driver:hit ? { title:String(hit.title), summary:String(hit.summary ?? ""), url:hit.sources?.[0]?.url ?? null } : null, headlines };
  });
  await sb.from("portfolio_cache").upsert({ symbol,kind,data:{days:have},fetched_at:new Date().toISOString() },{onConflict:"symbol,kind"});
  return { days:dates.map(d => have[d]).filter(Boolean) };
}

const UPCOMING_KINDS: FutureKind[] = ["FDA decision","FDA meeting","Trial data","Earnings","Shareholder vote","Investor day","Deal closing","Lock-up expiry","Other"];
/** Upcoming dated events for one company from a web search (free AI with Google Search), each with the sentence
 *  and page it came from. Saved for 3 days; a failed search keeps the last saved list. */
async function chartUpcoming(sb: SupabaseClient, symbol: string, company: string) {
  const kind = "upcoming-events-v1";
  const {data:saved} = await sb.from("portfolio_cache").select("data,fetched_at").eq("symbol",symbol).eq("kind",kind).maybeSingle();
  const today = nyNow().date;
  const fresh = (d: {events?: FutureEvent[]}) => ({ ...d, events:(d.events ?? []).filter(e => (e.end ?? e.date) > today) });
  const savedData = saved?.data as {events: FutureEvent[]; searched?: boolean} | undefined;
  // a list with the web search in it lasts 3 days; one from headlines only is retried after 12 hours
  if (saved && Date.now() - Date.parse(saved.fetched_at) < (savedData?.searched ? 3 * 86400_000 : 12 * 3600_000)) return fresh(savedData!);
  // headlines that name a date ("FDA sets PDUFA date of May 1, 2027") — free, no quota
  const name = company.replace(/[^\p{L}\p{N} &.-]/gu," ").trim().replace(/(?:[, .]+(?:incorporated|inc|corp|corporation|ltd|limited|plc|class [a-z]|holdings?))+\.?$/i,"");
  const rss = name.length >= 3 ? (await Promise.all([
    googleNews(`"${name}" (PDUFA OR "target action date" OR "advisory committee" OR "FDA decision") when:1y`),
    googleNews(`"${name}" (topline OR readout OR "data expected" OR "expected to close" OR "special meeting" OR "investor day" OR "to report") when:1y`),
  ])).flat().filter(item => item.time && item.title.toLowerCase().includes(name.toLowerCase().split(" ")[0])) : [];
  const fromHeadlines = futureEvents(rss.map(item => ({ title:item.title, text:"", source:item.source ?? "News", url:item.url, published:nyNow(new Date(item.time!)).date })), today);
  const system = [
    "You list a public company's UPCOMING dated events, using web search.",
    "Only events after today, and only when a source states the date or window (company press release, SEC filing, FDA, exchange, or a reputable news site). Never guess or estimate a date yourself.",
    `Kinds: ${UPCOMING_KINDS.join(", ")}. Examples: FDA PDUFA/target action dates, FDA advisory committee meetings, expected clinical trial data, the next earnings date, shareholder meetings or votes, investor/analyst days, expected deal closings, IPO lock-up expiries, index changes (use Other).`,
    'Return JSON only: {"events":[{"date":"YYYY-MM-DD","end":"YYYY-MM-DD or omit","kind":"...","title":"at most 8 words","quote":"the exact sentence from the source that gives the date","url":"the source page"}]}',
    "Use date = first day and end = last day when only a month, quarter, half or year part is given (for example first half of 2027: 2027-01-01 to 2027-06-30). Return {\"events\":[]} if nothing is found.",
  ].join("\n");
  const r = await llmFetch({ model:"google/gemini-3-flash-preview", temperature:0.1, response_format:{type:"json_object"},
    messages:[{role:"system",content:system},{role:"user",content:`Company: ${company || symbol} (ticker ${symbol}). Today is ${today}.`}] },
    { task:"grounded", label:"chart-upcoming", skipLocal:true, budgetMs:30_000, searchOnly:true }).catch(() => null);
  const body = r?.ok ? await r.json().catch(() => null) : null;
  if (!body || body.provider !== "gemini+search") {
    // say why: the free daily web-search allowance is used up (until it resets), or the search failed
    const until = (await groundingStatus()).until;
    const result = { events:fromHeadlines, at:new Date().toISOString(), searched:false, search:until ? "unavailable" : "failed", searchUntil:until };
    if (fromHeadlines.length || !saved) await sb.from("portfolio_cache").upsert({ symbol,kind,data:result,fetched_at:result.at },{onConflict:"symbol,kind"});
    return fromHeadlines.length || !saved ? result : { ...fresh(savedData!), stale:true, search:result.search, searchUntil:until };
  }
  const web = ((body.sources ?? []) as {url?: string; title?: string}[]).filter(x => x.url);
  const limit = day(Date.now() + 550 * 86400_000);
  const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v));
  let raw: any[] = [];
  try { raw = JSON.parse(extractJson(body.choices?.[0]?.message?.content ?? "{}"))?.events ?? []; } catch { raw = []; }
  const events: FutureEvent[] = (Array.isArray(raw) ? raw : []).flatMap((e: any) => {
    if (!isDay(e?.date) || typeof e?.quote !== "string" || e.quote.trim().length < 15) return [];
    const end = isDay(e.end) && e.end > e.date ? e.end : undefined;
    if ((end ?? e.date) <= today || e.date > limit) return [];
    const k = UPCOMING_KINDS.includes(e.kind) ? e.kind as FutureKind : "Other";
    const url = typeof e.url === "string" && /^https?:\/\//.test(e.url) ? e.url : web[0]?.url;
    return [{ date:e.date < today ? today : e.date, end, kind:k, title:String(e.title ?? k).slice(0,80), quote:e.quote.trim().slice(0,300),
      source:"Web search", url, exact:!end, found:today } satisfies FutureEvent];
  }).slice(0,12);
  for (const e of fromHeadlines) if (!events.some(x => x.kind === e.kind && Math.abs(Date.parse(x.date) - Date.parse(e.date)) <= 3 * 86400_000)) events.push(e);
  const result = { events, at:new Date().toISOString(), sources:web.slice(0,6), searched:true };
  await sb.from("portfolio_cache").upsert({ symbol,kind,data:result,fetched_at:result.at },{onConflict:"symbol,kind"});
  return result;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    if (body?.action === "chart-bars-2h") {
      const symbol = typeof body.symbol === "string" ? body.symbol.toUpperCase() : "";
      if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) return json({error:"Valid ticker required"},400);
      const db = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return json({ series:await getChartTwoHour(db,symbol) });
    }
    if (["chart-bulk-news-status", "chart-bulk-news-start", "chart-bulk-news-tick", "chart-bulk-news-symbol", "chart-bulk-news-pause",
      "chart-bulk-news-stock", "chart-bulk-news-stock-status"].includes(body?.action)) {
      const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return json(await chartBulkNews(db, body.action, typeof body.symbol === "string" ? body.symbol.toUpperCase() : undefined));
    }
    if (body?.action === "fund-test-tech") {
      // backtest: technical state + forward returns for a batch of symbols on the given dates (read-only)
      const symbols: string[] = (Array.isArray(body.symbols) ? body.symbols : []).filter((x: unknown): x is string => typeof x === "string" && /^[A-Z][A-Z0-9.-]{0,14}$/.test(x)).slice(0, 120);
      const dates: string[] = (Array.isArray(body.dates) ? body.dates : []).filter((x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x)).slice(0, 40);
      if (!symbols.length || !dates.length) return json({error:"symbols and dates required"},400);
      const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const from = new Date(Date.parse([...dates].sort()[0]) - 420 * 86400_000).toISOString().slice(0, 10);
      const rows: TechRow[] = [];
      const spy = new Map((await loadBars(db, "SPY", from)).map((b) => [b.d, b.c] as const));
      for (let i = 0; i < symbols.length; i += 8) {
        const batch = await Promise.all(symbols.slice(i, i + 8).map(async (sym) => techAt(sym, await loadBars(db, sym, from), dates, spy)));
        rows.push(...batch.flat());
      }
      return json({ rows });
    }
    if (body?.action === "equibles-13f") {
      const list = body.list === "market-activity" ? "market-activity" : "most-held";
      const params: Record<string, string> = {};
      const reportDate = typeof body.reportDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.reportDate) ? body.reportDate : null;
      if (reportDate) params.reportDate = reportDate;
      params.limit = String(Math.min(500, Math.max(1, Number(body.limit) || 500)));
      if (list === "most-held") params.sort = ["filers", "filersDelta", "value", "conviction", "crowding"].includes(body.sort) ? body.sort : "filersDelta";
      else params.bucket = ["top-buys", "top-sells", "new-positions", "sold-out-positions"].includes(body.bucket) ? body.bucket : "top-buys";
      const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return json(await equibles13f(db, list, params));
    }
    if (body?.action === "equibles-market") {
      const name = body.name === "upcoming" ? "upcoming" : "mergers";
      const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return json({ data: await equiblesMarket(db, name) });
    }
    if (body?.action === "equibles-company") {
      const symbol = typeof body.symbol === "string" ? body.symbol.toUpperCase() : "";
      if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) return json({error:"Valid ticker required"},400);
      const allowed: readonly string[] = EQUIBLES_PARTS;
      const parts = (Array.isArray(body.parts) ? body.parts : []).filter((p: unknown): p is EquiblesPart => typeof p === "string" && allowed.includes(p)).slice(0, 8);
      if (!parts.length) return json({error:"parts required"},400);
      const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return json(await equiblesCompany(db, symbol, parts));
    }
    if (body?.action === "revenue-sources") {
      const symbol = typeof body.symbol === "string" ? body.symbol.toUpperCase() : "";
      if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) return json({error:"Valid ticker required"},400);
      const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return json({ sources: await revenueSources(db, symbol) });
    }
    if (body?.action === "score-report-dates") {
      const sb = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const today = nyNow().date;
      const since = day(Date.parse(today)-130*86400_000);
      const future = day(Date.parse(today)+100*86400_000);
      const [rows,issuer] = await Promise.all([
        cachedTradyticsCalendar(sb,since,future).catch(()=>[]),
        cachedEarnings(sb,since,today).catch(()=>new Map<string,ReportedQuarter>()),
      ]);
      return json({today,dates:scoreReportDates(rows,issuer,today)});
    }
    const symbols = [...new Set(((body?.symbols ?? []) as unknown[]).map((s) => String(s ?? "").toUpperCase().trim()).filter((s) => /^[A-Z][A-Z0-9.-]{0,9}$/.test(s)))].slice(0, 40);
    if (body?.action === "chart-sector-days") {
      const symbol = typeof body.symbol === "string" ? body.symbol.toUpperCase() : "";
      if (!/^[A-Z][A-Z0-9./-]{0,14}$/.test(symbol)) return json({error:"Valid ticker required"},400);
      const dates = (Array.isArray(body.dates) ? body.dates : []).filter((d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0,15);
      const client = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return json(await chartSectorDays(client,symbol,dates));
    }
    if (body?.action === "chart-upcoming") {
      const symbol = typeof body.symbol === "string" ? body.symbol.toUpperCase() : "";
      if (!/^[A-Z][A-Z0-9./-]{0,14}$/.test(symbol)) return json({error:"Valid ticker required"},400);
      const client = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const [base, own] = await Promise.all([
        chartUpcoming(client,symbol,typeof body.company === "string" ? body.company.slice(0,120) : ""),
        equiblesUpcoming(client,symbol,nyNow().date).catch(() => [] as FutureEvent[]),
      ]);
      // Equibles dates (next earnings, scheduled events, deal closings) join the list; when both name the same kind of
      // event within 10 days, keep the exact one (Equibles when both are exact)
      const near = (a: FutureEvent, b: FutureEvent) => a.kind === b.kind && Math.abs(Date.parse(a.date) - Date.parse(b.date)) <= 10 * 86400_000;
      const keepOwn = own.filter(e => !(base.events ?? []).some(b => near(e,b) && b.exact && !e.exact));
      const events = [...keepOwn, ...(base.events ?? []).filter(b => !keepOwn.some(e => near(e,b)))].sort((a,b) => a.date.localeCompare(b.date));
      return json({ ...base, events });
    }
    if (body?.action === "chart-earnings-report") {
      const symbol = String(body.symbol ?? "").trim().toUpperCase(), date = String(body.date ?? "");
      if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || day(Date.parse(date)) !== date || date > nyNow().date || Date.now() - Date.parse(date) > 735 * 86400_000)
        return json({error:"Valid symbol and past earnings date required."},400);
      const client = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return json(await chartEarningsReport(client,symbol,date));
    }
    if (body?.action === "chart-news") {
      const symbol = typeof body.symbol === "string" ? body.symbol.toUpperCase() : "";
      if (!/^[A-Z][A-Z0-9./-]{0,14}$/.test(symbol)) return json({error:"Valid ticker required"},400);
      const days = [5,183,365,730].includes(body.days) ? Number(body.days) : 365;
      const client = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return json(await chartNews(client,symbol,typeof body.company === "string" ? body.company.slice(0,120) : "",days));
    }
    const parts: string[] = Array.isArray(body?.parts) && body.parts.length ? body.parts : ["quotes", "earnings", "news"];
    const force = !!body?.force;
    if (!symbols.length) return json({ quotes: {}, earnings: {}, news: {} });
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const out: { quotes: Record<string, unknown>; earnings: Record<string, unknown>; news: Record<string, unknown>; finnhub: boolean } = { quotes: {}, earnings: {}, news: {}, finnhub: !!FINNHUB_KEY };

    if (parts.includes("quotes")) await pool(symbols, 4, async (s) => { out.quotes[s] = await quote(s); });

    for (const kind of ["earnings", "news"] as const) {
      if (!parts.includes(kind)) continue;
      const { data: cached } = await sb.from("portfolio_cache").select("symbol, data, fetched_at").eq("kind", kind).in("symbol", symbols);
      const today = day(Date.now());
      const fresh = new Map<string, unknown>();
      for (const c of cached ?? []) {
        const age = Date.now() - new Date(c.fetched_at).getTime();
        const reportsToday = kind === "earnings" && ((c.data as any)?.rows ?? []).some((x: any) => x.date === today || (x.date < today && x.epsActual == null && x.date >= day(Date.now() - 3 * 86400_000)));
        const ttl = kind === "news" ? 30 * 60_000 : reportsToday ? 60 * 60_000 : 12 * 3600_000;
        if (!force && age < ttl) fresh.set(c.symbol, { ...(c.data as object), fetchedAt: c.fetched_at });
      }
      const need = symbols.filter((s) => !fresh.has(s));
      await pool(need, 3, async (s) => {
        const d = kind === "earnings" ? await earnings(s) : await news(s);
        if (d) {
          const at = new Date().toISOString();
          const old = (cached ?? []).find(c => c.symbol === s);
          const updated = "rows" in d && Array.isArray(d.rows)
            ? { ...d, rows:retainEstimates(d.rows, old?.data?.rows ?? []) } : d;
          fresh.set(s, { ...updated, fetchedAt: at });
          if (!(updated as any).note) await sb.from("portfolio_cache").upsert({ symbol: s, kind, data: updated, fetched_at: at }, { onConflict: "symbol,kind" });
        } else {
          const old = (cached ?? []).find((c) => c.symbol === s);
          fresh.set(s, old ? { ...(old.data as object), fetchedAt: old.fetched_at, stale: true } : { error: "unavailable" });
        }
      });
      if (kind === "earnings") {
        const marketDay = nyNow().date;
        const needed = symbols.filter(symbol => {
          const prior = fresh.get(symbol) as {rows?: EarnRow[]} | undefined;
          const recent = prior?.rows?.filter(row=>row.date>=day(Date.now()-60*86400_000) && row.date<=marketDay).at(-1);
          return !recent || recent.epsActual == null || recent.revenueActual == null;
        });
        const vendor = new Map<string,Awaited<ReturnType<typeof tradyticsHistory>>>();
        const upcoming = hasTradytics() && symbols.length > 1 && needed.length
          ? tradyticsCalendar(sb,day(Date.now()-6*86400_000),day(Date.now()+7*86400_000),marketDay).catch(()=>null) : null;
        const [shared,broad] = await Promise.all([
          cachedEarnings(sb,day(Date.now()-800*86400_000),today,symbols),upcoming,
          hasTradytics() ? pool(symbols,3,async symbol => {
            const onlyCached = symbols.length !== 1 || (!parts.includes("quarterly-consensus") && !needed.includes(symbol));
            vendor.set(symbol,await tradyticsHistory(sb,symbol,marketDay,onlyCached).catch(()=>null));
          }) : null,
        ]);
        for (const symbol of symbols) {
          const prior = fresh.get(symbol) as {rows?: TrackedRow[]} | undefined;
          const byDate = new Map((prior?.rows ?? []).map(row=>[row.date,{...row}]));
          for (const row of [...(vendor.get(symbol)?.rows ?? []),...(broad?.rows.filter(row=>row.symbol===symbol) ?? [])]) {
            const existing = byDate.get(row.date);
            if (!existing) {byDate.set(row.date,row);continue;}
            existing.hour ??= row.hour;
            existing.periodEnd ??= row.periodEnd;
            existing.year ??= row.year;
            existing.quarter ??= row.quarter;
            mergeReportPairs(existing,row);
          }
          const rows = applyVerifiedEarnings(symbol,[...byDate.values()],shared);
          out.earnings[symbol] = rows.length ? {...prior, rows} : prior ?? null;
        }
      } else {
        for (const symbol of symbols) out.news[symbol] = fresh.get(symbol) ?? null;
      }
    }
    if (parts.includes("quarterly-consensus")) {
      const {data: saved} = await sb.from("portfolio_cache").select("symbol,data,fetched_at")
        .eq("kind","quarterly-consensus").in("symbol",symbols);
      const forward: Record<string, ForwardEstimate[]> = {};
      const fetchForward = async (provider: "Tradytics" | "Equibles") => {
        if (symbols.length !== 1 || (provider === "Tradytics" ? !hasTradytics() : !EQUIBLES_KEY)) return;
        const symbol = symbols[0], kind = provider.toLowerCase()+"-estimates";
        const {data: cached,error} = await sb.from("portfolio_cache").select("data,fetched_at")
          .eq("symbol",symbol).eq("kind",kind).maybeSingle();
        if (error) return;
        const previous: ForwardEstimate[] = Array.isArray(cached?.data) ? cached.data : [];
        const fresh = cached && Date.now() - Date.parse(cached.fetched_at) < 12*3600_000;
        const found = fresh ? null : provider === "Tradytics" ? await forwardEstimates(symbol)
          : parseEquiblesConsensus(await equiblesData(symbol,"analyst-estimates",{limit:"100"}),symbol,nyNow().date);
        if (!found) {
          forward[symbol] = [...(forward[symbol] ?? []),...previous];
          return;
        }
        const byEnd = new Map<string, ForwardEstimate[]>();
        const snapshots = [...found,...previous].sort((a,b) => b.observedOn.localeCompare(a.observedOn));
        for (const row of snapshots) {
          const dates = byEnd.get(row.end) ?? [];
          if (dates.length < 4 && !dates.some(saved => saved.observedOn === row.observedOn)) byEnd.set(row.end,[...dates,row]);
        }
        const estimates = [...byEnd].sort(([a],[b]) => b.localeCompare(a)).slice(0,16).flatMap(([,rows]) => rows);
        forward[symbol] = [...(forward[symbol] ?? []),...estimates];
        await sb.from("portfolio_cache").upsert({symbol,kind,data:estimates,fetched_at:new Date().toISOString()},
          {onConflict:"symbol,kind"});
      };
      const guidance: Record<string, GuidanceEstimate[]> = {};
      const fetchGuidance = async () => {
        if (!EQUIBLES_KEY || symbols.length !== 1) return;
        const symbol = symbols[0], kind = "equibles-guidance";
        const {data:cached,error} = await sb.from("portfolio_cache").select("data,fetched_at")
          .eq("symbol",symbol).eq("kind",kind).maybeSingle();
        if (error) return;
        guidance[symbol] = Array.isArray(cached?.data) ? cached.data : [];
        if (cached && Date.now() - Date.parse(cached.fetched_at) < 12 * 3600_000) return;
        const found = parseEquiblesGuidance(await equiblesData(symbol,"guidance",{maxReleases:"12"}),symbol);
        if (!found) return;
        guidance[symbol] = found.slice(0,150);
        await sb.from("portfolio_cache").upsert({symbol,kind,data:guidance[symbol],fetched_at:new Date().toISOString()},
          {onConflict:"symbol,kind"});
      };
      const fetchHistoricalConsensus = async () => {
        if (symbols.length !== 1) return;
        const symbol = symbols[0], today = nyNow().date;
        const {data:snapshots} = await sb.from("portfolio_cache").select("data").eq("symbol",symbol).like("kind","equibles-pre-report:%").limit(16);
        forward[symbol] = [...(forward[symbol] ?? []),...(snapshots ?? []).flatMap(entry => Array.isArray(entry.data) ? entry.data : [])];
        const reports = (out.earnings[symbol] as {rows?: (TrackedRow & {verified?:ReportedQuarter;consensus?:ConsensusAmounts})[]} | undefined)?.rows ?? [];
        const report = [...reports].reverse().find(row => row.date < today && Date.parse(today)-Date.parse(row.date) < 120*86400_000 &&
          (row.verified?.end || row.periodEnd) && (row.epsActual != null || row.revenueActual != null) &&
          (row.consensus?.eps.estimate == null || row.consensus?.revenue.estimate == null));
        const end = report?.verified?.end ?? report?.periodEnd;
        if (!report || !end) return;
        forward[symbol] = [...await preReportEstimates(sb,symbol,report.date,end),...(forward[symbol] ?? [])];
      };
      const supplements = Promise.allSettled([fetchForward("Tradytics"),fetchForward("Equibles"),fetchGuidance(),fetchHistoricalConsensus()]);
      const history: Record<string, unknown> = {};
      await pool(symbols,3,async symbol => {
        const old = (saved ?? []).find(row => row.symbol === symbol);
        if (old && Date.now() - Date.parse(old.fetched_at) < 12 * 3600_000) { history[symbol]=old.data; return; }
        const found = await earningsQuarterHistory(symbol);
        if (found == null) { history[symbol]=old?.data ?? []; return; }
        const unique = new Map<number,{year:number;quarter:number}>((Array.isArray(old?.data) ? old.data : []).map(row => [row.year*4+row.quarter,row]));
        for (const row of found) unique.set(row.year*4+row.quarter,row);
        const quarterHistory = [...unique].sort(([a],[b]) => Number(b)-Number(a)).slice(0,12).map(([,row])=>row);
        history[symbol]=quarterHistory;
        await sb.from("portfolio_cache").upsert({symbol,kind:"quarterly-consensus",data:quarterHistory,
          fetched_at:new Date().toISOString()},{onConflict:"symbol,kind"});
      });
      await supplements;
      return json({...out,quarterlyConsensus:history,forwardEstimates:forward,issuerGuidance:guidance});
    }
    return json(out);
  } catch (e) {
    console.error("portfolio-live error:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
