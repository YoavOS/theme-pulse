import { hasTradytics, tradyticsCalendar, tradyticsHistory, tradyticsYearAgo } from "../_shared/tradytics.ts";
import { mergeReportPairs } from "../_shared/earningsCalendar.ts";
import { earningsSession, reactionSessions } from "../_shared/earningsTiming.ts";
import { discoverEarningsFilings, recoverEarningsTiming } from "../_shared/recoverEarningsTiming.ts";
import { fetchFmpCalendar } from "../_shared/fmpCalendar.ts";
import { benzingaEarnings } from "../_shared/benzingaEarnings.ts";
import { COMPANY_FINANCIAL_VERSION, companyFinancials } from "../_shared/companyFinancials.ts";
import { reportFiling, type ReportedQuarter } from "../_shared/earningsCatalysts.ts";
import { cachedEarnings, compareEps, rememberEarnings, verifiedEarningsSession, completeIssuerComparisons, type EpsPair } from "../_shared/earningsFacts.ts";
import { secCik } from "../_shared/secFundamentals.ts";
import type { QuarterRow } from "../_shared/lensMetrics.ts";
import { massiveBars } from "../_shared/massiveBars.ts";
// Historical big earnings gappers — find stocks that gapped ≥ +X% the day after
// reporting earnings in the past N days. Finnhub is the primary earnings calendar
// and profile source; daily bars use Finnhub when available with Yahoo as the
// practical fallback when candle access is restricted. FMP remains profile fallback.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { nextTradingDay, prevTradingDay, nyNow } from "../_shared/usMarketDates.ts";
import { hasAnyLlm, llmFetch } from "../_shared/llm.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const UA = "Mozilla/5.0 (compatible; LovableEarnings/1.0)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SYMBOLS_PER_SCAN = 1600;
const METRICS_BATCH = 24;
const BAR_CONCURRENCY = 14;
const PROFILE_CONCURRENCY = 3;
const EDGE_DEADLINE_MS = 125_000;

interface Report {
  symbol: string;
  date: string;
  time: "BMO" | "AMC" | "DMH" | null;
  epsEst: number | null;
  epsAct: number | null;
  revEst: number | null;
  revAct: number | null;
  fiscalYear: number | null;
  fiscalQuarter: number | null;
  epsSource: string;
  revenueSource: string;
}

interface Profile {
  mcap: number | null;
  sector: string | null;
  name: string | null;
}

interface Gapper {
  symbol: string;
  company: string | null;
  reportDate: string;
  reportTime: "BMO" | "AMC" | "DMH" | null;
  gapPct: number;
  prevClose: number;
  openPrice: number;
  marketCap: number | null;
  sector: string | null;
  epsEstimate: number | null;
  epsActual: number | null;
  epsSurprisePct: number | null;
  revenueEstimate: number | null;
  revenueActual: number | null;
  revenueSurprisePct: number | null;
  rsRating: number | null;
  aiAnalysis?: string | null;
  reactionDate?: string;
  reactionClosePct?: number | null;
  relativeVolume?: number | null;
  epsGrowthYoY?: number | null;
  revenueGrowthYoY?: number | null;
  epsSource?: string;
  revenueSource?: string;
  growthSource?: "Finnhub" | "SEC filings" | null;
  epsGrowthSource?: string | null;
  epsComparison?: EpsPair & ReturnType<typeof compareEps>;
  filing?: ReportedQuarter;
  volumeSource?: string;
  verifiedDate?: string;
  revenueGrowthSource?: string | null;
  revenueGrowthBasis?: "reported"|"adjusted";
  revenueGrowthRounded?: boolean;
  industry?: string | null;
  industrySource?: string | null;
  priceSource?: string;
}

interface DailyBar { date: string; open: number; close: number; volume?: number | null; }

function reactionIndex(bars: DailyBar[], report: Pick<Report, "date" | "time">): number {
  const sessions = reactionSessions(report.date, report.time);
  if (!sessions) return -1;
  const index = bars.findIndex(bar => bar.date === sessions.reaction);
  return index > 0 && bars[index - 1].date === sessions.prior ? index : -1;
}

function relativeVolume(bars: DailyBar[], index: number, today: string) {
  const reaction = bars[index];
  if (!reaction || reaction.date >= today || (reaction.volume ?? 0) <= 0 || index < 20) return null;
  const history = bars.slice(index - 20, index);
  if (!history.every((bar, i) => (bar.volume ?? 0) > 0 && nextTradingDay(bar.date) === (history[i + 1] ?? reaction).date)) return null;
  return rounded(reaction.volume! / (history.reduce((sum, bar) => sum + bar.volume!, 0) / 20), 2);
}

function industryLabel(...labels: (string | null | undefined)[]): string | null {
  return labels.find(label => label?.trim() && !/^(?:unknown|other|unclassified|n\/a|—)$/i.test(label.trim()))?.trim() ?? null;
}

function jsonResponse(body: any, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function isoDate(d: Date): string { return d.toISOString().slice(0, 10); }
function finiteNumber(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function rounded(n: number, places = 2): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}
function isUsLikeSymbol(symbol: string): boolean {
  return /^[A-Z][A-Z0-9-]{0,5}$/.test(symbol);
}
function deadlineExceeded(startedAt: number): boolean {
  return Date.now() - startedAt > EDGE_DEADLINE_MS;
}

const reportRanges = new Map<string, { until:number; rows:any[] }>();
async function fetchFinnhubRange(from: string, to: string, apiKey: string, onFailure: () => void = () => {}): Promise<any[]> {
  const key = from + ":" + to;
  const cached = reportRanges.get(key);
  if (cached && cached.until > Date.now()) return cached.rows;
  let failed = false;
  const failure = () => { failed = true; onFailure(); };
  const fromD = new Date(from + "T00:00:00Z");
  const toD = new Date(to + "T00:00:00Z");
  const out: any[] = [];
  let cur = new Date(fromD);
  while (cur <= toD) {
    const chunkEnd = new Date(Math.min(cur.getTime() + 29 * 86400_000, toD.getTime()));
    const f = isoDate(cur);
    const t = isoDate(chunkEnd);
    try {
      const url = `https://finnhub.io/api/v1/calendar/earnings?from=${f}&to=${t}&token=${apiKey}`;
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const j = await res.json().catch(() => null);
        if (!Array.isArray(j?.earningsCalendar)) failure();
        const arr = Array.isArray(j?.earningsCalendar) ? j.earningsCalendar : [];
        out.push(...arr);
      } else {
        failure();
        console.error("Finnhub earnings calendar error", res.status);
      }
    } catch (e) {
      failure();
      console.error("Finnhub earnings calendar failed", e instanceof Error ? e.name : "unknown");
    }
    cur = new Date(chunkEnd.getTime() + 86400_000);
    await sleep(120);
  }
  if (!failed) {
    reportRanges.set(key, {until:Date.now() + 5 * 60_000, rows:out});
    if (reportRanges.size > 16) reportRanges.delete(reportRanges.keys().next().value!);
  }
  return out;
}

async function fetchFinnhubProfileOne(sym: string, apiKey: string): Promise<Profile | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const url = `https://finnhub.io/api/v1/stock/profile2?symbol=${encodeURIComponent(sym)}&token=${apiKey}`;
      const res = await fetch(url, { headers: { "User-Agent": UA } });
      if (res.status === 429) { await sleep(1200 + attempt * 900); continue; }
      if (!res.ok) return null;
      const j = await res.json().catch(() => null);
      if (!j || !j.name) return null;
      const mcRaw = finiteNumber(j.marketCapitalization);
      return {
        mcap: mcRaw && mcRaw > 0 ? mcRaw * 1_000_000 : null,
        sector: j.finnhubIndustry ?? j.sector ?? null,
        name: j.name ?? null,
      };
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchFmpProfileOne(sym: string, apiKey: string): Promise<Profile | null> {
  try {
    const url = `https://financialmodelingprep.com/stable/profile?symbol=${encodeURIComponent(sym)}&apikey=${apiKey}`;
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (!res.ok) return null;
    const arr = await res.json().catch(() => null);
    const p = Array.isArray(arr) ? arr[0] : null;
    if (!p) return null;
    return {
      mcap: finiteNumber(p.marketCap),
      sector: p.sector ?? p.industry ?? null,
      name: p.companyName ?? p.name ?? null,
    };
  } catch {
    return null;
  }
}

async function fetchProfiles(symbols: string[], finnhubKey: string, fmpKey: string | null): Promise<Map<string, Profile>> {
  const out = new Map<string, Profile>();
  let idx = 0;
  async function worker() {
    while (idx < symbols.length) {
      const sym = symbols[idx++];
      let p = await fetchFinnhubProfileOne(sym, finnhubKey);
      if ((!p || p.mcap === null) && fmpKey) {
        const fmp = await fetchFmpProfileOne(sym, fmpKey);
        if (fmp) p = fmp;
      }
      if (p) out.set(sym.toUpperCase(), p);
      await sleep(180);
    }
  }
  await Promise.all(Array.from({ length: PROFILE_CONCURRENCY }, () => worker()));
  return out;
}

async function fetchFinnhubDaily(symbol: string, fromTs: number, toTs: number, apiKey: string): Promise<{ bars: DailyBar[]; restricted: boolean }> {
  try {
    const url = `https://finnhub.io/api/v1/stock/candle?symbol=${encodeURIComponent(symbol)}&resolution=D&from=${fromTs}&to=${toTs}&token=${apiKey}`;
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.status === 403 || res.status === 429) return { bars: [], restricted: true };
    if (!res.ok) return { bars: [], restricted: false };
    const j = await res.json().catch(() => null);
    if (!j || j.s !== "ok") return { bars: [], restricted: false };
    const ts: number[] = j.t ?? [];
    const opens: number[] = j.o ?? [];
    const closes: number[] = j.c ?? [];
    const out: DailyBar[] = [];
    for (let i = 0; i < ts.length; i++) {
      const o = finiteNumber(opens[i]);
      const c = finiteNumber(closes[i]);
      if (o === null || c === null || o <= 0 || c <= 0) continue;
      out.push({ date: isoDate(new Date(ts[i] * 1000)), open: o, close: c });
    }
    return { bars: out, restricted: false };
  } catch {
    return { bars: [], restricted: false };
  }
}

async function fetchYahooDailyFallback(symbol: string, fromTs: number, toTs: number): Promise<DailyBar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${fromTs}&period2=${toTs}&interval=1d&includePrePost=false`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, "Accept": "application/json" }, signal: AbortSignal.timeout(4500) });
    if (!res.ok) { await res.body?.cancel(); return []; }
    const j = await res.json().catch(() => null);
    const r = j?.chart?.result?.[0];
    if (!r) return [];
    const ts: number[] = r.timestamp ?? [];
    const quote = r.indicators?.quote?.[0] ?? {};
    const opens: (number | null)[] = quote.open ?? [];
    const closes: (number | null)[] = quote.close ?? [];
    const out: DailyBar[] = [];
    for (let i = 0; i < ts.length; i++) {
      const o = finiteNumber(opens[i]);
      const c = finiteNumber(closes[i]);
      if (o === null || c === null || o <= 0 || c <= 0) continue;
      out.push({ date: nyNow(new Date(ts[i] * 1000)).date, open: o, close: c, volume: finiteNumber(quote.volume?.[i]) });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return [];
  }
}

async function groqSummarize(g: Gapper): Promise<string | null> {
  const surprise = g.epsSurprisePct !== null ? `EPS surprise ${g.epsSurprisePct.toFixed(1)}%` : "EPS surprise N/A";
  const revSurprise = g.revenueSurprisePct !== null ? `, Revenue surprise ${g.revenueSurprisePct.toFixed(1)}%` : "";
  const prompt = `Stock ${g.symbol} (${g.company ?? "?"} — sector: ${g.sector ?? "?"}) gapped +${g.gapPct.toFixed(1)}% the day after reporting on ${g.reportDate} (${g.reportTime ?? "?"}). ${surprise}${revSurprise}.

Summarize only the observed opening gap and supplied earnings surprises in one sentence. Omit unknown figures. Do not infer causes, management outlook, products, contracts or other events.`;
  try {
    const res = await llmFetch({
        model: "openai/gpt-oss-120b", reasoning_effort: "low",
        max_tokens: 880,
        temperature: 0.35,
        messages: [
          { role: "system", content: "You are a sharp equity research analyst. Be concise, specific, and never fabricate facts." },
          { role: "user", content: prompt },
        ],
      }, { task: "long", label: "earnings-historical-gappers" });
    if (!res.ok) return null;
    const j = await res.json().catch(() => null);
    return j?.choices?.[0]?.message?.content?.trim() ?? null;
  } catch {
    return null;
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const startedAt = Date.now();
  try {
    const FINNHUB_API_KEY = Deno.env.get("FINNHUB_API_KEY") ?? "";
    const FMP_API_KEY = Deno.env.get("FMP_API_KEY");
    const benzingaKey = Deno.env.get("BENZINGA_API_KEY");
    const massiveKey = Deno.env.get("MASSIVE_API_KEY");
    if (!FINNHUB_API_KEY && !benzingaKey && !FMP_API_KEY && !hasTradytics()) return jsonResponse({ error: "No earnings calendar provider is configured" }, 500);

    const body = await req.json().catch(() => ({}));
    const lookbackDays = Math.min(120, Math.max(7, Number(body?.lookbackDays ?? 60)));
    const minGapPct = Math.max(3, Number(body?.minGapPct ?? 10));
    const minMarketCap = Math.max(0, Number(body?.minMarketCap ?? 1_000_000_000));
    const universeFilter: string[] | null = Array.isArray(body?.universe) && body.universe.length > 0
      ? body.universe.map((s: any) => String(s).toUpperCase()).filter(isUsLikeSymbol)
      : null;
    const localOnly = body?.localOnly === true;
    const fillPrices = body?.fillMissingPrices !== false;
    const requestedPosition = Number(body?.coverageMetricOffset ?? 0);
    const metricOffset = Number.isSafeInteger(requestedPosition) ? Math.max(0, requestedPosition) : 0;
    let nextMetricOffset: number | null = null;
    const enableAi = !localOnly && body?.enableAi !== false && body?.coverageFollowUp !== true;
    const maxAiRows = Math.min(15, Math.max(0, Number(body?.maxAiRows ?? 10)));

    const today = new Date();
    const ny = nyNow(today);
    const from = new Date(today.getTime() - lookbackDays * 86400_000);
    const fromStr = isoDate(from);
    const toStr = ny.date;
    const localDb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const dateConflicts = new Map<string, {symbol: string; calendarDate: string; releaseDate: string}>();
    let verifiedSessionCorrections = 0;

    let providerFailures = 0;
    const onFailure = () => { providerFailures++; };
    const priorDate = (d: string, offset: number) => isoDate(new Date(Date.parse(d) + (offset - 365) * 86400_000));
    const [finnhubCalendar, earlier, benzingaCalendar, fmpCalendar, verifiedEvents, tradytics] = await Promise.all([
      FINNHUB_API_KEY ? fetchFinnhubRange(fromStr, toStr, FINNHUB_API_KEY, onFailure) : [],
      FINNHUB_API_KEY ? fetchFinnhubRange(priorDate(fromStr, -28), priorDate(toStr, 28), FINNHUB_API_KEY, onFailure) : [],
      benzingaKey ? benzingaEarnings(fromStr, toStr, benzingaKey).catch(() => { onFailure(); return []; }) : [],
      FMP_API_KEY ? fetchFmpCalendar(fromStr, toStr, FMP_API_KEY).catch(() => { onFailure(); return []; }) : [],
      cachedEarnings(localDb, fromStr, toStr),
      hasTradytics() ? tradyticsCalendar(localDb,fromStr,toStr,ny.date).then(result => {
        if (!result || result.partial) onFailure();
        return result?.rows ?? [];
      }).catch(()=>{onFailure();return [];}) : [],
    ]);
    const byKey = new Map<string, any>();
    for (const row of finnhubCalendar) byKey.set(String(row.symbol).toUpperCase() + ":" + row.date, { ...row });
    for (const row of benzingaCalendar) {
      const id = row.symbol + ":" + row.date;
      const existing = byKey.get(id);
      if (!existing) { byKey.set(id, row); continue; }
      existing.hour ||= row.hour;
      mergeReportPairs(existing,row);
    }
    for (const row of fmpCalendar) {
      if (typeof row?.symbol !== "string" || typeof row.date !== "string") continue;
      const id = row.symbol.toUpperCase() + ":" + row.date;
      const eps = [finiteNumber(row.epsActual ?? row.eps), finiteNumber(row.epsEstimate ?? row.epsEstimated)] as const;
      const sales = [finiteNumber(row.revenueActual ?? row.revenue), finiteNumber(row.revenueEstimate ?? row.revenueEstimated)] as const;
      const existing = byKey.get(id);
      if (!existing) {
        byKey.set(id, {...row, hour: row.hour ?? row.time, epsActual:eps[0], epsEstimate:eps[1], revenueActual:sales[0], revenueEstimate:sales[1], source:"FMP"});
        continue;
      }
      existing.hour ||= row.hour ?? row.time;
      mergeReportPairs(existing,{epsActual:eps[0],epsEstimate:eps[1],revenueActual:sales[0],revenueEstimate:sales[1],source:"FMP"});
    }
    for (const row of tradytics) {
      const id = row.symbol + ":" + row.date;
      const existing = byKey.get(id);
      if (!existing) { byKey.set(id,row); continue; }
      existing.hour ??= row.hour;
      mergeReportPairs(existing,row);
    }
    if (body?.coverageFollowUp !== true) {
      const verifySymbols = universeFilter ? new Set(universeFilter) : null;
      const candidates = [...byKey.values()].filter(row =>
        isUsLikeSymbol(String(row.symbol)) && (!verifySymbols || verifySymbols.has(String(row.symbol).toUpperCase())) &&
        !earningsSession(row.hour) && row.date <= toStr &&
        (finiteNumber(row.epsActual) !== null || finiteNumber(row.revenueActual) !== null));
      const indexed = await discoverEarningsFilings(fromStr, toStr);
      const discovered = indexed.filter(row => isUsLikeSymbol(row.symbol) && (!verifySymbols || verifySymbols.has(row.symbol)) &&
        !byKey.has(row.symbol + ":" + row.date));
      await recoverEarningsTiming(localDb, [...candidates, ...discovered], verifiedEvents, Date.now() + 6_000);
    }
    const entries = new Map<string, any>();
    for (const [key, row] of byKey) {
      const verified = verifiedEvents.get(key);
      const time = verifiedEarningsSession(verified);
      const releaseDate = verified?.reportDate ?? row.date;
      const changedDate = releaseDate !== row.date;
      if (changedDate && !time) {
        dateConflicts.set(key, {symbol:row.symbol, calendarDate:row.date, releaseDate});
        continue;
      }
      if (releaseDate < fromStr || releaseDate > toStr) continue;
      const id = String(row.symbol).toUpperCase() + ":" + releaseDate;
      if (!changedDate || !entries.has(id)) {
        entries.set(id, changedDate ? {
          symbol:row.symbol, date:releaseDate, hour:time,
          epsActual:null, epsEstimate:null, revenueActual:null, revenueEstimate:null,
        } : {...row, hour:time ?? row.hour});
      }
      if (changedDate || (time && earningsSession(row.hour) !== time)) verifiedSessionCorrections++;
    }
    for (const [key, verified] of verifiedEvents) {
      const symbol = key.split(":")[0];
      const date = verified.reportDate;
      const hour = verifiedEarningsSession(verified);
      if (!date || date < fromStr || date > toStr || !hour) continue;
      const id = symbol + ":" + date;
      if (!entries.has(id)) entries.set(id, { symbol, date, hour });
    }
    const cal = [...entries.values()];
    const fiscalKey = (symbol: string, year: number, quarter: number) => [symbol, year, quarter].join(":");
    const localSymbols = new Map<string, DailyBar[]>();
    const priorByFiscal = new Map(earlier.flatMap(r => {
      const y = finiteNumber(r?.year), q = finiteNumber(r?.quarter);
      return r?.symbol && y !== null && q !== null && Number.isInteger(q) && q >= 1 && q <= 4
        ? [[fiscalKey(String(r.symbol).toUpperCase(), y, q), r] as const] : [];
    }));
    const seen = new Set<string>();
    const universe = universeFilter ? new Set(universeFilter) : null;
    let unconfirmedTiming = 0;
    let calendarOnly = 0;
    let pendingReaction = 0;
    let duringMarket = 0;
    let nonTradingReport = 0;
    const reports: Report[] = cal
      .map((r: any) => ({
        symbol: String(r?.symbol || "").toUpperCase(),
        date: String(r?.date || "").slice(0, 10),
        time: earningsSession(r?.hour),
        epsEst: finiteNumber(r?.epsEstimate),
        epsAct: finiteNumber(r?.epsActual),
        revEst: finiteNumber(r?.revenueEstimate),
        revAct: finiteNumber(r?.revenueActual),
        fiscalYear: finiteNumber(r?.year),
        fiscalQuarter: finiteNumber(r?.quarter),
        epsSource:r.epsSource ?? r.source ?? "Finnhub", revenueSource:r.revenueSource ?? r.source ?? "Finnhub",
      }))
      .filter((r) => {
        if (!r.symbol || !r.date || !isUsLikeSymbol(r.symbol)) return false;
        if (universe && !universe.has(r.symbol)) return false;
        const k = `${r.symbol}|${r.date}`;
        if (seen.has(k)) return false;
        seen.add(k);
        if (r.time === "DMH") { duringMarket++; return false; }
        if (!r.time) {
          if (r.epsAct !== null || r.revAct !== null || verifiedEvents.get(r.symbol + ":" + r.date)) unconfirmedTiming++;
          else calendarOnly++;
          return false;
        }
        const dates = reactionSessions(r.date, r.time);
        if (!dates) { nonTradingReport++; return false; }
        if (dates.reaction > toStr || (dates.reaction === toStr && ny.mins < 570)) {
          pendingReaction++;
          return false;
        }
        return true;
      });

    const timingDiagnostics = { unconfirmedTiming, calendarOnly, pendingReaction, duringMarket, nonTradingReport,
      excludedTiming: unconfirmedTiming + calendarOnly + pendingReaction + duringMarket + nonTradingReport };
    if (reports.length === 0) {
      return jsonResponse({ from: fromStr, to: toStr, total: 0, rows: [], diagnostics: { reports: 0, providerFailures, tradyticsReports:tradytics.length, ...timingDiagnostics, dateConflicts:[...dateConflicts.values()] } });
    }

    const bySymbol = new Map<string, Report[]>();
    for (const r of reports) {
      const arr = bySymbol.get(r.symbol) ?? [];
      arr.push(r);
      bySymbol.set(r.symbol, arr);
    }

    const lastSymbol = typeof body?.coverageSymbolAfter === "string" && isUsLikeSymbol(body.coverageSymbolAfter)
      ? body.coverageSymbolAfter : "";
    const allSymbols = [...bySymbol.keys()];
    if (lastSymbol || allSymbols.length > SYMBOLS_PER_SCAN) allSymbols.sort();
    const remainingSymbols = allSymbols.filter(symbol => symbol > lastSymbol);
    const symbolsToScan = remainingSymbols.slice(0, SYMBOLS_PER_SCAN);
    const queuedSymbols = remainingSymbols.length - symbolsToScan.length;
    const nextSymbol = queuedSymbols ? symbolsToScan.at(-1) : null;
    {
      for (let offset = 0; offset < symbolsToScan.length; offset += 75) {
        const { data, error } = await localDb.rpc("portfolio_bars", { syms: symbolsToScan.slice(offset, offset + 75), n: lookbackDays + 35 });
        if (error) throw new Error("Could not read the local price history.");
        for (const row of data ?? []) {
          const bars = (row.d as string[]).flatMap((date, i) => {
            const open = finiteNumber(row.o[i]), close = finiteNumber(row.c[i]);
            return open !== null && close !== null && open > 0 && close > 0
              ? [{ date, open, close, volume: finiteNumber(row.v[i]) }] : [];
          });
          localSymbols.set(row.symbol, bars);
        }
      }
    }
    const requiredDates = new Map<string, number>();
    const missingSymbols = new Set<string>();
    {
      for (const symbol of symbolsToScan) {
        const local = localSymbols.get(symbol) ?? [];
        for (const report of bySymbol.get(symbol) ?? []) {
          const index = reactionIndex(local, report);
          if (index >= 0) {
            const gap = (local[index].open / local[index - 1].close - 1) * 100;
            if (gap >= minGapPct && relativeVolume(local, index, ny.date) === null) missingSymbols.add(symbol);
            continue;
          }
          const sessions = reactionSessions(report.date, report.time);
          if (!sessions) continue;
          missingSymbols.add(symbol);
          for (const date of [sessions.prior, sessions.reaction]) requiredDates.set(date, (requiredDates.get(date) ?? 0) + 1);
        }
      }
    }
    const volumeFrom = isoDate(new Date(Date.parse(fromStr) - 40 * 86400_000));
    const supportingDates: string[] = Array.isArray(body?.coverageVolumeDates)
      ? [...new Set<string>(body.coverageVolumeDates.filter((date: unknown): date is string =>
        typeof date === "string" && date >= volumeFrom && date < toStr && /^\d{4}-\d{2}-\d{2}$/.test(date)))].slice(0, 40)
      : [];
    // The originating scan identifies price-qualified rows, so later batches can
    // fill their exact volume dates without spending requests on every symbol.
    const extraBars = missingSymbols.size
      ? await massiveBars(missingSymbols, volumeFrom, toStr, fillPrices ? massiveKey : undefined,
        Date.now() + 18_000, localDb, requiredDates, supportingDates)
      : null;
    const fromTs = Math.floor(from.getTime() / 1000) - 10 * 86400;
    const toTs = Math.floor(today.getTime() / 1000) + 2 * 86400;
    const rawGappers: Gapper[] = [];
    const yahooLookups = new Map<string, Promise<DailyBar[]>>();
    function yahooHistory(symbol: string) {
      const cached = yahooLookups.get(symbol);
      if (cached) return cached;
      const request = fetchYahooDailyFallback(symbol, fromTs - 28 * 86400, toTs);
      yahooLookups.set(symbol, request);
      return request;
    }
    const fetchMissingPairs = fillPrices;
    let finnhubBars = 0;
    let finnhubLookups = 0;
    let massiveCount = 0;
    let noBars = 0;
    let finnhubCandlesRestricted = false;
    let yahooPairsUsed = 0;
    let yahooVolumeUsed = 0;
    let idx = 0;
    let missingReactionBars = 0;
    const growth = (current: number | null, previous: number | null) =>
      current !== null && previous !== null && previous > 0 && current >= 0
        ? rounded((current / previous - 1) * 100, 1) : null;

    async function barWorker() {
      while (idx < symbolsToScan.length && !deadlineExceeded(startedAt)) {
        const symbol = symbolsToScan[idx++];
        const localBars = localSymbols.get(symbol) ?? [];
        const fallbackBars = extraBars?.bars.get(symbol) ?? [];
        let usedMassive = false;
        const reports = bySymbol.get(symbol) ?? [];
        let yahoo: DailyBar[] = [];
        if (fetchMissingPairs && yahooLookups.size < 24 && reports.some(r =>
          (r.epsAct != null || r.revAct != null) && reactionIndex(localBars, r) < 0 && reactionIndex(fallbackBars, r) < 0)) {
          yahoo = await yahooHistory(symbol);
        }
        let finnhub: DailyBar[] = [];
        if (fetchMissingPairs && FINNHUB_API_KEY && !finnhubCandlesRestricted && finnhubLookups < 12 &&
            reports.some(r => (r.epsAct != null || r.revAct != null) && [localBars, fallbackBars, yahoo].every(bars => reactionIndex(bars, r) < 0))) {
          finnhubLookups++;
          const fallback = await fetchFinnhubDaily(symbol, fromTs, toTs, FINNHUB_API_KEY);
          if (fallback.restricted) finnhubCandlesRestricted = true;
          finnhub = fallback.bars;
        }
        const sources = [
          {name:"Local daily bars", bars:localBars}, {name:"Massive", bars:fallbackBars},
          {name:"Yahoo Finance", bars:yahoo}, {name:"Finnhub", bars:finnhub},
        ];
        if (sources.every(source => source.bars.length < 2)) noBars++;

        let usedYahoo = false, usedFinnhub = false;
        for (const r of reports) {
          const match = sources.find(source => reactionIndex(source.bars, r) >= 0);
          if (!match) { missingReactionBars++; continue; }
          const {name:priceSource, bars} = match;
          const reactionIdx = reactionIndex(bars, r);
          if (priceSource === "Massive" && !usedMassive) { massiveCount++; usedMassive = true; }
          if (priceSource === "Yahoo Finance" && !usedYahoo) { yahooPairsUsed++; usedYahoo = true; }
          if (priceSource === "Finnhub" && !usedFinnhub) { finnhubBars++; usedFinnhub = true; }
          const prevClose = bars[reactionIdx - 1].close;
          const openPrice = bars[reactionIdx].open;
          if (!prevClose || !openPrice || prevClose <= 0 || openPrice <= 0) continue;
          const gap = ((openPrice - prevClose) / prevClose) * 100;
          if (gap < minGapPct) continue;

          const epsSurprise = (r.epsEst !== null && r.epsAct !== null && Math.abs(r.epsEst) > 0.01)
            ? ((r.epsAct - r.epsEst) / Math.abs(r.epsEst)) * 100 : null;
          const revSurprise = (r.revEst !== null && r.revAct !== null && r.revEst > 0)
            ? ((r.revAct - r.revEst) / r.revEst) * 100 : null;

          const reaction = bars[reactionIdx];
          const volume = relativeVolume(bars, reactionIdx, ny.date);
          const prior = r.fiscalYear !== null && r.fiscalQuarter !== null ? priorByFiscal.get(fiscalKey(symbol, r.fiscalYear - 1, r.fiscalQuarter)) : null;
          rawGappers.push({
            symbol,
            company: null,
            reportDate: r.date,
            reportTime: r.time,
            gapPct: rounded(gap, 2),
            prevClose: rounded(prevClose, 2),
            openPrice: rounded(openPrice, 2),
            reactionDate: r.time === "BMO" || r.time === "AMC" ? reaction.date : undefined,
            priceSource,
            reactionClosePct: reaction.date < ny.date ? rounded((reaction.close / prevClose - 1) * 100, 2) : null,
              relativeVolume: volume,
              ...(volume !== null ? {volumeSource: priceSource} : {}),
              epsGrowthYoY: growth(r.epsAct, r.epsSource === "Finnhub" ? finiteNumber(prior?.epsActual) : null),
              revenueGrowthYoY: growth(r.revAct, r.revenueSource === "Finnhub" ? finiteNumber(prior?.revenueActual) : null),
              growthSource: prior && (r.epsSource === "Finnhub" || r.revenueSource === "Finnhub") ? "Finnhub" : null,
            marketCap: null,
            sector: null,
            epsEstimate: r.epsEst,
            epsSource:r.epsSource, revenueSource:r.revenueSource,
            epsActual: r.epsAct,
            epsSurprisePct: epsSurprise !== null ? rounded(epsSurprise, 1) : null,
            revenueEstimate: r.revEst,
            revenueActual: r.revAct,
            revenueSurprisePct: revSurprise !== null ? rounded(revSurprise, 1) : null,
            rsRating: null,
          });
        }
      }
    }

    await Promise.all(Array.from({ length: BAR_CONCURRENCY }, () => barWorker()));

    rawGappers.sort((a, b) => b.gapPct - a.gapPct || a.reportDate.localeCompare(b.reportDate) || a.symbol.localeCompare(b.symbol));
    const candidates = rawGappers;
    const profileSymbols = Array.from(new Set(candidates.map((g) => g.symbol)));
    const profiles = new Map<string, Profile>();
    if (profileSymbols.length) {
      const [universeRows, classifications, cache] = await Promise.all([
        localDb.from("qualified_rs_universe").select("symbol, company_name, sector, market_cap").in("symbol", profileSymbols),
        localDb.from("ticker_classification").select("symbol, company_name, sub_industry, industry, source").in("symbol", profileSymbols),
        localDb.from("company_financial_cache").select("symbol,payload").in("symbol", profileSymbols),
      ]);
      const classificationBySymbol = new Map<string,{company_name:string|null;sub_industry:string|null;industry:string|null;source:string|null}>(
        (classifications.data ?? []).map(row => [row.symbol,row] as const));
      const filings = new Map<string,{cik:number;company:string|null;version?:number;secBusiness?:{industry:string|null};history?:{quarters:QuarterRow[];currency?:string}}>(
        (cache.data ?? []).map(row => [row.symbol,row.payload] as const));
      for (const row of universeRows.data ?? []) {
        if (!profiles.has(row.symbol)) profiles.set(row.symbol, {
          name: row.company_name ?? null, sector: row.sector ?? null,
          mcap: typeof row.market_cap === "number" ? row.market_cap * 1e6 : null,
        });
      }

      if (!localOnly) {
        const missingProfiles = profileSymbols.filter(symbol => profiles.get(symbol)?.mcap == null);
        const providerProfiles = await fetchProfiles(missingProfiles.slice(0, 24), FINNHUB_API_KEY, FMP_API_KEY ?? null);
        for (const [symbol, profile] of providerProfiles) {
          const existing = profiles.get(symbol);
          profiles.set(symbol, { name: profile.name ?? existing?.name ?? null,
            sector: profile.sector ?? existing?.sector ?? null, mcap: profile.mcap ?? existing?.mcap ?? null });
        }
      }

      const daysBetween = (after: string, before: string) => (Date.parse(after) - Date.parse(before)) / 86400_000;
      function fillGrowth(gapper: Gapper, history?: {quarters:QuarterRow[];currency?:string}) {
        const quarters = history?.quarters ?? [];
        if (gapper.epsGrowthYoY != null && gapper.revenueGrowthYoY != null) return;
        const matching = quarters.filter(q => {
          if (!q.filed) return false;
          const periodLag = daysBetween(gapper.reportDate, q.end);
          const filingLag = daysBetween(q.filed, gapper.reportDate);
          return periodLag >= 0 && periodLag <= 100 && filingLag >= -1 && filingLag <= 21;
        });
        if (matching.length !== 1) return;
        const latest = matching[0];
        const previous = quarters.filter(q => {
          const age = daysBetween(latest.end, q.end);
          return age >= 350 && age <= 380;
        });
        if (previous.length !== 1) return;
        const current = finiteNumber(latest.dilutedEPS), prior = finiteNumber(previous[0].dilutedEPS);
        if (current !== null && prior !== null) {
          setEps(gapper, {current, prior, basis:"reported diluted", currency:history?.currency ?? "USD", unit:"share"}, "SEC filings");
        }
        setRevenue(gapper, growth(finiteNumber(latest.flow.revenue), finiteNumber(previous[0].flow.revenue)), "SEC filings");
      }

      function setEps(gapper: Gapper, pair: EpsPair, source: string) {
        gapper.epsComparison = {...pair, ...compareEps(pair)};
        gapper.epsGrowthYoY = gapper.epsComparison.pct;
        gapper.epsGrowthSource = source;
      }

      function setRevenue(gapper: Gapper, revenue: number | null, source: string) {
        if (gapper.revenueGrowthYoY == null && revenue !== null) {
          gapper.revenueGrowthYoY = revenue;
          gapper.revenueGrowthSource = source;
        }
      }

      function addReported(gapper: Gapper, actual: ReportedQuarter) {
        if (actual.reportDate && actual.reportDate !== gapper.reportDate) {
          gapper.verifiedDate = actual.reportDate;
          dateConflicts.set(gapper.symbol + ":" + gapper.reportDate, {symbol: gapper.symbol, calendarDate: gapper.reportDate, releaseDate: actual.reportDate});
          return;
        }
        gapper.filing = actual;
        const pair = actual.epsPairs?.find(pair => pair.basis === "reported diluted") ?? actual.epsPairs?.[0];
        if (pair) setEps(gapper, pair, pair.source ?? "SEC earnings release");
        const revenue = actual.revenueComparison;
        const reportedGrowth = revenue ? growth(revenue.current, revenue.prior) : growth(actual.revenue, actual.priorRevenue ?? null);
        if (reportedGrowth !== null) {
          gapper.revenueGrowthYoY = reportedGrowth;
          gapper.revenueGrowthSource = revenue?.source ?? "SEC earnings release";
          gapper.revenueGrowthBasis = revenue?.basis ?? "reported";
          gapper.revenueGrowthRounded = revenue?.rounded;
        }
      }

      function addMetadata(gapper: Gapper) {
        const group = classificationBySymbol.get(gapper.symbol);
        const filing = filings.get(gapper.symbol);
        const profile = profiles.get(gapper.symbol);
        const classified = industryLabel(group?.sub_industry, group?.industry);
        const issuer = industryLabel(filing?.secBusiness?.industry);
        gapper.company = group?.company_name ?? filing?.company ?? profile?.name ?? null;
        gapper.industry = classified ?? issuer ?? industryLabel(profile?.sector);
        gapper.industrySource = classified ? group?.source ?? "Theme Pulse classification"
          : issuer ? "SEC issuer classification" : gapper.industry ? "Market profile" : null;
      }

      for (const gapper of candidates) {
        fillGrowth(gapper, filings.get(gapper.symbol)?.history);
        const reported = verifiedEvents.get(gapper.symbol + ":" + gapper.reportDate);
        if (reported) addReported(gapper, reported);
        addMetadata(gapper);
      }

      const near = (price: number, reference: number) => Math.abs(price - reference) <= Math.max(0.02, reference * 0.005);
      function applyVolume(gapper: Gapper, bars: DailyBar[], source: string) {
        const index = reactionIndex(bars, {date:gapper.reportDate, time:gapper.reportTime});
        const volume = relativeVolume(bars, index, ny.date);
        if (volume === null || !near(bars[index].open, gapper.openPrice) || !near(bars[index - 1].close, gapper.prevClose)) return false;
        gapper.relativeVolume = volume;
        gapper.volumeSource = source;
        return true;
      }
      for (const gapper of candidates) {
        const bars = extraBars?.bars.get(gapper.symbol);
        if (bars && gapper.relativeVolume == null && !gapper.verifiedDate) applyVolume(gapper, bars, "Massive");
      }

      {
        const batch = body?.coverageSkipMetrics === true ? [] : candidates.slice(metricOffset, metricOffset + METRICS_BATCH);
        const enrichUntil = Date.now() + 16_000;
        let position = 0;
        let vendorLookups = 0;
        let refreshes = 0;
        async function enrich() {
          while (position < batch.length && Date.now() < enrichUntil) {
            const gapper = batch[position++];
            if (gapper.verifiedDate) continue;
            const time = verifiedEarningsSession(gapper.filing);
            if (gapper.filing && gapper.epsComparison && gapper.revenueGrowthYoY != null && gapper.industry &&
                gapper.relativeVolume != null && (!time || time === gapper.reportTime)) continue;
            try {
              let filing = filings.get(gapper.symbol);
              const stale = filing?.version !== COMPANY_FINANCIAL_VERSION && (!gapper.epsComparison || gapper.revenueGrowthYoY == null);
              if (!filing || (stale && refreshes < 1)) {
                if (filing) refreshes++;
                filing = await companyFinancials(localDb, gapper.symbol, false, "quarter").catch(() => null) ?? filing;
                if (filing) {
                  filings.set(gapper.symbol, filing);
                  fillGrowth(gapper, filing.history);
                  addMetadata(gapper);
                }
              }
              if ((!gapper.filing || (!gapper.filing.epsPairs?.length && !gapper.epsComparison) ||
                  (gapper.revenueGrowthYoY == null && !gapper.filing.revenueComparison)) && Date.now() < enrichUntil) {
                const cik = filing?.cik ?? await secCik(gapper.symbol);
                const event = await reportFiling(cik, gapper.reportDate, gapper.reactionDate ?? null, true);
                const actual = event?.reported;
                if (actual) {
                  addReported(gapper, actual);
                  await rememberEarnings(localDb, gapper.symbol, gapper.reportDate, actual);
                } else if (event?.releaseDate && event.releaseDate !== gapper.reportDate) {
                  gapper.verifiedDate = event.releaseDate;
                  dateConflicts.set(gapper.symbol + ":" + gapper.reportDate, {symbol:gapper.symbol, calendarDate:gapper.reportDate, releaseDate:event.releaseDate});
                }
              }
              if (gapper.verifiedDate) continue;
              if (hasTradytics() && (!gapper.epsComparison || gapper.revenueGrowthYoY == null) && Date.now() < enrichUntil - 3000) {
                const onlyCached = vendorLookups >= 1;
                if (!onlyCached) vendorLookups++;
                const history = await tradyticsHistory(localDb,gapper.symbol,ny.date,onlyCached).catch(()=>null);
                const pair = history && tradyticsYearAgo(history.rows,gapper.reportDate,gapper.filing?.end);
                if (pair) {
                  const {current,prior} = pair;
                  if (!gapper.epsComparison && current.epsDiluted != null && prior.epsDiluted != null) {
                    setEps(gapper,{current:current.epsDiluted,prior:prior.epsDiluted,basis:"reported diluted",currency:"USD",unit:"share"},"Tradytics filings");
                  }
                  setRevenue(gapper,growth(current.revenueActual,prior.revenueActual),"Tradytics filings");
                }
              }
              const latest = gapper.filing;
              const verifiedTime = verifiedEarningsSession(latest);
              if (verifiedTime === "DMH") {
                gapper.verifiedDate = gapper.reportDate;
                duringMarket++;
                continue;
              }
              if (verifiedTime && verifiedTime !== gapper.reportTime) {
                const event = {date:gapper.reportDate, time:verifiedTime};
                const sessions = reactionSessions(event.date, event.time);
                if (sessions && (sessions.reaction > toStr || (sessions.reaction === toStr && ny.mins < 570))) {
                  pendingReaction++;
                  gapper.verifiedDate = gapper.reportDate;
                  continue;
                }
                const sources = [
                  {name:"Local daily bars", bars:localSymbols.get(gapper.symbol) ?? []},
                  {name:"Massive", bars:extraBars?.bars.get(gapper.symbol) ?? []},
                ];
                if (fetchMissingPairs && !sources.some(source => reactionIndex(source.bars, event) >= 0)) {
                  sources.push({name:"Yahoo Finance", bars:await yahooHistory(gapper.symbol)});
                }
                const match = sources.find(source => reactionIndex(source.bars, event) >= 0);
                if (!match) {
                  gapper.verifiedDate = gapper.reportDate;
                  missingReactionBars++;
                  continue;
                }
                const at = reactionIndex(match.bars, event);
                const reaction = match.bars[at], previous = match.bars[at - 1];
                gapper.reportTime = verifiedTime;
                gapper.reactionDate = reaction.date;
                gapper.prevClose = rounded(previous.close, 2);
                gapper.openPrice = rounded(reaction.open, 2);
                gapper.gapPct = rounded((reaction.open / previous.close - 1) * 100, 2);
                gapper.reactionClosePct = reaction.date < ny.date ? rounded((reaction.close / previous.close - 1) * 100, 2) : null;
                gapper.relativeVolume = relativeVolume(match.bars, at, ny.date);
                gapper.priceSource = match.name;
                gapper.volumeSource = gapper.relativeVolume == null ? undefined : match.name;
                verifiedSessionCorrections++;
              }
              if (latest && (!gapper.epsComparison || gapper.revenueGrowthYoY == null) && Date.now() < enrichUntil) {
                const completed = await completeIssuerComparisons(gapper.symbol, latest);
                if (completed !== latest) {
                  addReported(gapper, completed);
                  await rememberEarnings(localDb, gapper.symbol, gapper.reportDate, completed);
                }
              }
              if (gapper.relativeVolume == null && gapper.reactionDate) {
                if (fetchMissingPairs && (yahooLookups.size < 48 || yahooLookups.has(gapper.symbol)) &&
                    applyVolume(gapper, await yahooHistory(gapper.symbol), "Yahoo Finance")) yahooVolumeUsed++;
              }
            } catch { /* Optional source errors leave the other scan evidence available. */ }
          }
        }
        await Promise.all(Array.from({ length: 3 }, enrich));
        const processed = metricOffset + position;
        if (processed < candidates.length && position > 0) nextMetricOffset = processed;
      }

    }

    rawGappers.sort((a, b) => b.gapPct - a.gapPct || a.reportDate.localeCompare(b.reportDate) || a.symbol.localeCompare(b.symbol));
    const gappers = rawGappers
      .filter(g => !g.verifiedDate && g.gapPct >= minGapPct)
      .map((g) => {
        const p = profiles.get(g.symbol);
        return {
          ...g,
          company: g.company ?? p?.name ?? null,
          marketCap: p?.mcap ?? null,
          sector: p?.sector ?? null,
        };
      })
      .filter((g) => g.marketCap === null ? minMarketCap === 0 : g.marketCap >= minMarketCap);

    if (enableAi && hasAnyLlm() && maxAiRows > 0 && gappers.length > 0) {
      const top = gappers.slice(0, maxAiRows);
      let aiIdx = 0;
      async function aiWorker() {
        while (aiIdx < top.length && !deadlineExceeded(startedAt)) {
          const g = top[aiIdx++];
          g.aiAnalysis = await groqSummarize(g);
          await sleep(120);
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, top.length) }, () => aiWorker()));
    }

    const volumeWeights = new Map<string, number>();
    if (fillPrices && massiveKey && extraBars && !extraBars.unavailable) {
      for (const gapper of gappers) {
        let date = gapper.reactionDate;
        if (!date || date >= ny.date || gapper.relativeVolume != null) continue;
        for (let session = 0; session <= 20; session++, date = prevTradingDay(date)) {
          if (date < volumeFrom || extraBars.loadedDates.has(date)) continue;
          volumeWeights.set(date, (volumeWeights.get(date) ?? 0) + 1);
        }
      }
    }
    const volumeDates = [...volumeWeights].sort(([a, aw], [b, bw]) => bw - aw || b.localeCompare(a)).map(([date]) => date).slice(0, 40);
    const candleSource = ["local", massiveCount && "Massive", yahooPairsUsed && "Yahoo", finnhubBars && "Finnhub"].filter(Boolean).join(" + ");

    return jsonResponse({
      from: fromStr,
      to: toStr,
      lookbackDays,
      minGapPct,
      minMarketCap,
      universeFiltered: !!universeFilter,
      total: gappers.length,
      candleSource,
      profileCount: profiles.size,
      rows: gappers,
      diagnostics: {
        reports: reports.length,
        ...timingDiagnostics,
        excludedTiming: unconfirmedTiming + calendarOnly + pendingReaction + duringMarket + nonTradingReport,
        pendingReaction,
        duringMarket,
        symbolsScanned: symbolsToScan.length,
        rawGapMatches: rawGappers.length,
        finnhubBars,
        yahooBars: yahooPairsUsed,
        yahooPairsUsed,
        yahooVolumeUsed,
        dateConflicts: [...dateConflicts.values()],
        verifiedSessionCorrections,
        massiveBars: massiveCount,
        massiveSessions: extraBars?.loaded,
        missingMarketSessions: extraBars?.missingRequired.length ?? 0,
        coverageRetryMs: extraBars?.retryInMs ?? (volumeDates.length || nextMetricOffset !== null ? 1_000 : null),
        coverageMetricOffset: nextMetricOffset,
        coverageNextSymbol: nextSymbol,
        coverageVolumeDates: volumeDates,
        massiveStatus: !fillPrices ? null : !massiveKey ? "not configured" : extraBars?.partial ? "partial coverage" : extraBars ? "loaded" : "no missing symbol histories",
        noBars,
        missingReactionBars,
        tradyticsReports:tradytics.length,
        providerFailures: providerFailures + (extraBars?.failures ?? 0),
        omittedSymbols: queuedSymbols,
        finnhubCandlesRestricted,
        partial: deadlineExceeded(startedAt),
      },
    });
  } catch (e) {
    console.error("earnings-historical-gappers error:", e);
    return jsonResponse({ error: e instanceof Error ? e.message : "internal_error", rows: [] }, 500);
  }
});
