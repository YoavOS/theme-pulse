import { reportFiling } from "./earningsCatalysts.ts";
import { rememberEarnings, verifiedEarningsSession, type ReportedQuarter } from "./earningsFacts.ts";
import { SEC_UA, secCik } from "./secFundamentals.ts";

type Candidate = { symbol:string; date:string; cik?:number };
const recentlyChecked = new Map<string, number>();

type SearchHit = { form?:string; file_date?:string; ciks?:string[]; display_names?:string[] };
const indexCache = new Map<string, { until:number; rows:Candidate[] }>();

export function filingCandidates(hits: SearchHit[]): Candidate[] {
  const candidates = new Map<string, Candidate>();
  for (const hit of hits) {
    if (!/^(?:8-K|6-K)$/.test(hit.form ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(hit.file_date ?? "") || hit.ciks?.length !== 1) continue;
    const cik = Number(hit.ciks[0]);
    if (!Number.isInteger(cik) || cik <= 0) continue;
    for (const name of hit.display_names ?? []) {
      const match = name.match(/\(([A-Z0-9., -]+)\)\s+\(CIK (\d+)\)\s*$/);
      if (!match || Number(match[2]) !== cik) continue;
      for (const symbol of match[1].split(",").map(value => value.trim())) {
        if (!/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) continue;
        candidates.set(symbol + ":" + hit.file_date, {symbol, date:hit.file_date!, cik});
      }
    }
  }
  return [...candidates.values()];
}

export async function discoverEarningsFilings(from: string, to: string): Promise<Candidate[]> {
  if (from > to) return [];
  const key = from + ":" + to;
  const cached = indexCache.get(key);
  if (cached && cached.until > Date.now()) return cached.rows;
  try {
    const query = new URLSearchParams({
      q: '"announces financial results" OR "reports financial results" OR "announces quarterly results"',
      dateRange: "custom", startdt: from, enddt: to, forms: "8-K,6-K",
    });
    const response = await fetch("https://efts.sec.gov/LATEST/search-index?" + query, {
      headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) { await response.body?.cancel(); return []; }
    const result = await response.json();
    const hits = result?.hits?.hits;
    if (!Array.isArray(hits)) return [];
    const rows = filingCandidates(hits.flatMap(hit => hit?._source ? [hit._source] : []));
    indexCache.set(key, {until:Date.now() + 20 * 60_000, rows});
    if (indexCache.size > 35) indexCache.delete(indexCache.keys().next().value!);
    return rows;
  } catch { return []; }
}

// Check only the strongest candidates during a user-requested refresh. Reuse
// dated issuer results across the Calendar, Gappers and Fundamentals Lens.
export async function recoverEarningsTiming(
  db: any, candidates: Candidate[], results: Map<string, ReportedQuarter>, deadline: number,
) {
  let next = 0;
  const shortlist = [...new Map(candidates.map(row => [row.symbol + ":" + row.date, row])).values()]
    .filter(row => {
      const key = row.symbol + ":" + row.date;
      return !verifiedEarningsSession(results.get(key)) && (recentlyChecked.get(key) ?? 0) <= Date.now();
    }).slice(0, 18);
  async function worker() {
    while (next < shortlist.length && Date.now() < deadline) {
      const row = shortlist[next++];
      const key = row.symbol + ":" + row.date;
      if (verifiedEarningsSession(results.get(key)) || (recentlyChecked.get(key) ?? 0) > Date.now()) continue;
      try {
        const cik = row.cik ?? await secCik(row.symbol);
        if (Date.now() >= deadline) return;
        const actual = (await reportFiling(cik, row.date, null, true))?.reported;
        recentlyChecked.set(key, Date.now() + 15 * 60_000);
        if (recentlyChecked.size > 300) recentlyChecked.delete(recentlyChecked.keys().next().value!);
        if (!actual?.reportDate) continue;
        results.set(key, actual);
        results.set(row.symbol + ":" + actual.reportDate, actual);
        await rememberEarnings(db, row.symbol, row.date, actual);
      } catch {
        // A transient provider error leaves the candidate available on a later refresh.
      }
    }
  }
  await Promise.all([worker(), worker()]);
}
