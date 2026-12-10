import type { EarningsSession } from "./earningsTiming.ts";
import type { EarningsRelease } from "./earningsRelease.ts";

export type ReportedQuarter = {
  end: string;
  revenue: number | null;
  dilutedEPS: number | null;
  reportDate: string | null;
  url: string;
  filed?: string;
  verifiedBeforeOpen?: boolean;
  verifiedSchedule?: {session:EarningsSession; sourceUrl:string};
  priorRevenue?: number | null;
  priorDilutedEPS?: number | null;
  epsPairs?: EpsPair[];
  statement?: EarningsRelease["quarter"];
  revenueComparison?: {current:number; prior:number; currency:string; basis?:"reported"|"adjusted"; rounded?:boolean; source?:string};
};

export function verifiedEarningsSession(reported: ReportedQuarter | undefined): EarningsSession | null {
  return reported?.verifiedSchedule?.session ?? (reported?.verifiedBeforeOpen ? "BMO" : null);
}

/** Issuer-only amounts for calendar rows that don't have a matched vendor estimate. */
export function issuerCalendarActuals(reported: ReportedQuarter | undefined) {
  const eps = reported?.epsPairs?.find(pair => pair.basis === "reported diluted" && pair.currency === "USD" && pair.unit === "share" && !pair.source);
  const revenue = reported?.revenueComparison;
  return {
    eps: reported?.dilutedEPS ?? eps?.current ?? null,
    revenue: reported?.revenue ?? (revenue?.currency === "USD" && revenue.basis !== "adjusted" ? revenue.current : null),
  };
}

const CACHE_VERSION = 4;

export type EpsPair = {
  current: number;
  prior: number;
  basis: "reported diluted" | "adjusted diluted" | "continuing operations";
  currency: string;
  unit: "share" | "ADS";
  source?: string;
};

export function compareEps(pair: EpsPair) {
  const { current, prior } = pair;
  if (prior === 0) return { pct: null, state: "zero-base" as const };
  if (prior < 0 && current >= 0) return { pct: null, state: "turned-profitable" as const };
  if (prior > 0 && current < 0) return { pct: null, state: "turned-loss" as const };
  if (prior < 0) return { pct: null, state: current > prior ? "loss-narrowed" as const : current < prior ? "loss-widened" as const : "loss-unchanged" as const };
  return { pct: Math.round((current / prior - 1) * 1000) / 10, state: "comparable" as const };
}

// Internal service client. A cache miss or read error leaves the caller's provider path available.
export async function cachedEarnings(db: any, from: string, to: string, symbols?: string[], checkedAfter?: string): Promise<Map<string, ReportedQuarter>> {
  if (symbols && symbols.length === 0) return new Map();
  let query = db.from("earnings_release_cache").select("symbol,calendar_date,payload")
    .gte("calendar_date", from).lte("calendar_date", to).eq("payload->>cacheVersion", String(CACHE_VERSION));
  if (symbols) query = query.in("symbol", symbols);
  if (checkedAfter) query = query.gt("checked_at", checkedAfter);
  const { data } = await query;
  return new Map((data ?? []).map((row: {symbol: string; calendar_date: string; payload: ReportedQuarter}) =>
    [row.symbol + ":" + row.calendar_date, row.payload]));
}

export async function rememberEarnings(db: any, symbol: string, calendarDate: string, reported: ReportedQuarter) {
  const dates = [...new Set([calendarDate, reported.reportDate].filter((date): date is string => !!date))];
  if (reported.reportDate) {
    const { data } = await db.from("earnings_release_cache").select("payload")
      .eq("symbol", symbol).eq("calendar_date", reported.reportDate).maybeSingle();
    const earlier: ReportedQuarter | undefined = data?.payload;
    if (earlier?.reportDate === reported.reportDate && earlier.end === reported.end) {
      reported = {...reported,
        verifiedSchedule:reported.verifiedSchedule ?? earlier.verifiedSchedule,
        verifiedBeforeOpen:reported.verifiedBeforeOpen || earlier.verifiedBeforeOpen,
        statement:reported.statement ?? earlier.statement,
        epsPairs:reported.epsPairs?.length ? reported.epsPairs : earlier.epsPairs,
        revenueComparison:reported.revenueComparison ?? (reported.priorRevenue == null ? earlier.revenueComparison : undefined),
      };
    }
  }
  await db.from("earnings_release_cache").upsert(dates.map(date => ({
    symbol, calendar_date: date, payload: {...reported, cacheVersion:CACHE_VERSION}, checked_at: new Date().toISOString(),
  })), {onConflict:"symbol,calendar_date", ignoreDuplicates:!reported.reportDate});
}

export async function yahooQuarterlyComparisons(symbol: string, end: string) {
  const useDays = 400 * 86400;
  const date = Date.parse(end) / 1000;
  if (!Number.isFinite(date)) return null;
  const url = new URL("https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/" + encodeURIComponent(symbol));
  url.search = new URLSearchParams({ symbol, type: "quarterlyDilutedEPS,quarterlyTotalRevenue", period1: String(date - useDays), period2: String(date + 86400) }).toString();
  try {
    const res = await fetch(url, { headers: {"User-Agent": "Mozilla/5.0"}, signal: AbortSignal.timeout(4500) });
    if (!res.ok) { await res.body?.cancel(); return null; }
    const data = await res.json();
    const results = data?.timeseries?.result;
    if (!Array.isArray(results)) return null;
    function pair(field: string) {
      const series = results.find((entry: any) => entry?.meta?.type?.[0] === field);
      const rows = series?.[field];
      if (!Array.isArray(rows)) return null;
      const present = rows.filter(row => row?.periodType === "3M" && row.asOfDate === end);
      const previous = rows.filter(row => {
        const days = (date - Date.parse(row?.asOfDate) / 1000) / 86400;
        return row?.periodType === "3M" && days >= 350 && days <= 380;
      });
      if (present.length !== 1 || previous.length !== 1) return null;
      const [cur, prior] = [present[0], previous[0]];
      if (!/^[A-Z]{3}$/.test(cur.currencyCode ?? "") || cur.currencyCode !== prior.currencyCode) return null;
      const current = cur.reportedValue?.raw, baseline = prior.reportedValue?.raw;
      return typeof current === "number" && Number.isFinite(current) && typeof baseline === "number" && Number.isFinite(baseline)
        ? {current, prior:baseline, currency:cur.currencyCode as string} : null;
    }
    const eps = pair("quarterlyDilutedEPS");
    return {eps:eps ? {...eps,basis:"reported diluted" as const,unit:"share" as const} : null, revenue:pair("quarterlyTotalRevenue")};
  } catch { return null; }
}

/** Anchor comparisons to the issuer's fiscal quarter. Vendor EPS remains attributed
 * to the single vendor and must agree with the issuer when it publishes diluted EPS. */
export async function completeIssuerComparisons(symbol: string, reported: ReportedQuarter) {
  const needsEps = !reported.epsPairs?.length;
  const needsSales = !reported.revenueComparison && reported.priorRevenue == null && reported.revenue != null;
  if (!needsEps && !needsSales) return reported;
  const alternatives = await yahooQuarterlyComparisons(symbol, reported.end);
  const eps = alternatives?.eps;
  const sales = alternatives?.revenue;
  const source = "Yahoo Finance quarterly statements";
  const epsPairs = needsEps && eps?.currency === "USD" &&
    (reported.dilutedEPS == null || Math.abs(eps.current - reported.dilutedEPS) < 0.005)
    ? [{ ...eps, source }] : reported.epsPairs;
  const revenueComparison = needsSales && sales?.currency === "USD" &&
    Math.abs(sales.current - reported.revenue!) <= Math.max(1_000, Math.abs(reported.revenue!) * 0.001)
    ? { ...sales, basis:"reported" as const, source } : reported.revenueComparison;
  return epsPairs !== reported.epsPairs || revenueComparison !== reported.revenueComparison
    ? { ...reported, epsPairs, revenueComparison } : reported;
}
