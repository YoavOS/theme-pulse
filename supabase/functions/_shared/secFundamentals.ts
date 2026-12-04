import { capMap } from "./boundedCache.ts";
import { repairFinancialFacts } from "./faceStatements.ts";
// ─────────────────────────────────────────────────────────────
// SEC EDGAR XBRL "company facts" → clean 3-month quarters.
//
// Free, keyless, authoritative (the filings themselves), ~10+ years deep.
// 10-Qs report the quarter and/or year-to-date; the 4th quarter only exists
// inside the 10-K year. Every fact carries its own start/end dates, so each
// quarter is either reported directly (≈3-month duration) or derived:
//   year-to-date − previous year-to-date of the same fiscal year, or
//   full year − the three earlier quarters.
// Balance-sheet items are instants (value at the quarter end).
// Annual filings include 20-F/40-F. Foreign quarters require explicitly reported three-month facts.
// ─────────────────────────────────────────────────────────────

export interface SecFact { start?: string; end: string; val: number; fy?: number; fp?: string; accn?: string; form?: string; filed?: string; frame?: string }
export interface SecQuarter {
  end: string; start: string;
  revenue: number | null; netIncome: number | null; eps: number | null; operatingIncome: number | null; grossProfit: number | null;
  operatingCashFlow: number | null; capex: number | null;
  equity: number | null; debt: number | null; currentAssets: number | null; currentLiabilities: number | null;
  assets: number | null; shares: number | null;   // total assets; diluted weighted-average shares
  filed: string | null;                            // when this period was first reported (point-in-time tests)
  derived: string[];          // fields that were computed from year-to-date / annual figures
}

const DAY = 86_400_000;
export const dur = (f: SecFact) => (f.start ? (Date.parse(f.end) - Date.parse(f.start)) / DAY : 0);

/** Concept preference lists (first concept with data wins, per period). */
export const CONCEPTS = {
  revenue: ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerIncludingAssessedTax", "RevenuesNetOfInterestExpense"],
  netIncome: ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
  eps: ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"],
  operatingIncome: ["OperatingIncomeLoss"],
  grossProfit: ["GrossProfit"],
  operatingCashFlow: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
  capex: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
  equity: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
  debtLong: ["LongTermDebtNoncurrent", "LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"],
  debtShort: ["LongTermDebtCurrent", "DebtCurrent", "ShortTermBorrowings"],
  currentAssets: ["AssetsCurrent"],
  currentLiabilities: ["LiabilitiesCurrent"],
  assets: ["Assets"],
  shares: ["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted", "WeightedAverageNumberOfSharesOutstandingBasic"],
  costOfRevenue: ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"],
} as const;

export type Facts = Record<string, { units?: Record<string, SecFact[]> }>;

const IFRS_CONCEPTS: Record<string, string> = {
  Revenue: "Revenues",
  ProfitLoss: "ProfitLoss",
  DilutedEarningsLossPerShare: "EarningsPerShareDiluted",
  ProfitLossFromOperatingActivities: "OperatingIncomeLoss",
  GrossProfit: "GrossProfit",
  CostOfSales: "CostOfRevenue",
  ResearchAndDevelopmentExpense: "ResearchAndDevelopmentExpense",
  DistributionCosts: "SellingAndMarketingExpense",
  AdministrativeExpense: "GeneralAndAdministrativeExpense",
  ProfitLossBeforeTax: "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
  IncomeTaxExpenseContinuingOperations: "IncomeTaxExpenseBenefit",
  CashFlowsFromUsedInOperatingActivities: "NetCashProvidedByUsedInOperatingActivities",
  CashFlowsFromUsedInInvestingActivities: "NetCashProvidedByUsedInInvestingActivities",
  CashFlowsFromUsedInFinancingActivities: "NetCashProvidedByUsedInFinancingActivities",
  PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities: "PaymentsToAcquirePropertyPlantAndEquipment",
  CashAndCashEquivalents: "CashAndCashEquivalentsAtCarryingValue",
  CurrentContractLiabilities: "ContractWithCustomerLiabilityCurrent",
  CurrentTradeReceivables: "AccountsReceivableNetCurrent",
  CurrentBorrowings: "DebtCurrent",
  NoncurrentBorrowings: "LongTermDebtNoncurrent",
  CurrentAssets: "AssetsCurrent",
  CurrentLiabilities: "LiabilitiesCurrent",
  Equity: "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
  EquityAttributableToOwnersOfParent: "StockholdersEquity",
  Assets: "Assets",
  Goodwill: "Goodwill",
  DilutedWeightedAverageNumberOfOrdinarySharesOutstanding: "WeightedAverageNumberOfDilutedSharesOutstanding",
};

export const isAnnualReport = (form?: string) => /^(?:10-K|20-F|40-F)(?:\/A)?$/.test(form ?? "");
const isPeriodicReport = (form?: string) => isAnnualReport(form) || /^(?:10-Q|6-K)(?:\/A)?$/.test(form ?? "");

/** Pick the currency of the latest unambiguous audited IFRS revenue series. */
export function reportingCurrency(json: { facts?: Record<string, Facts> }) {
  const gaap = json.facts?.["us-gaap"];
  if (CONCEPTS.revenue.some(name => gaap?.[name]?.units?.USD?.length)) return "USD";
  const units = json.facts?.["ifrs-full"]?.Revenue?.units ?? {};
  const latest = Object.entries(units).flatMap(([currency, facts]) => /^[A-Z]{3}$/.test(currency) ? facts
    .filter(f => isAnnualReport(f.form) && dur(f) >= 350 && dur(f) <= 380)
    .map(f => ({ currency, end: f.end })) : []).sort((a,b) => b.end.localeCompare(a.end));
  if (!latest.length || latest.some(f => f.end === latest[0].end && f.currency !== latest[0].currency)) return "USD";
  return latest[0].currency;
}

export function reportingFacts(json: { facts?: Record<string, Facts> }, currency = "USD"): Facts | undefined {
  const gaap = json?.facts?.["us-gaap"];
  if (currency === "USD" && [...CONCEPTS.revenue, ...CONCEPTS.netIncome].some(name => gaap?.[name]?.units?.USD?.length)) return gaap;
  const ifrs = json?.facts?.["ifrs-full"];
  if (!ifrs?.Revenue?.units?.[currency]?.length && !ifrs?.ProfitLoss?.units?.[currency]?.length) return currency === "USD" ? gaap : undefined;
  return Object.fromEntries(Object.entries(IFRS_CONCEPTS).flatMap(([tag, canonical]) =>
    ifrs[tag] ? [[canonical, ifrs[tag]]] : []));
}

export function factsFor(gaap: Facts, names: readonly string[], unitPref: string[], asOf?: string): SecFact[][] {
  const out: SecFact[][] = [];
  for (const n of names) {
    const u = gaap[n]?.units;
    if (!u) continue;
    const key = unitPref.find((k) => u[k]?.length);
    if (!key || !u[key]?.length) continue;
    // point-in-time: only facts already filed on `asOf`
    const list = asOf ? u[key].filter((f) => (f.filed ?? "") <= asOf) : u[key];
    if (list.length) out.push(list);
  }
  return out;
}

/** Revenue concepts that name the company's TOTAL revenue. "RevenueFromContractWithCustomer…" covers only
 *  sales under customer contracts (ASC 606); lessors, lenders, insurers and others report the rest (lease
 *  income, interest, premiums) outside it and tag the total as "Revenues". So per period the largest of these
 *  is the total — taking the first concept with data picked a part (e.g. PRG: $144M of $726M). */
export const TOTAL_REVENUE = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"] as const;

/** Per-period lists for a concept preference list (each list = one concept, latest filing per period).
 *  For revenue the total-revenue concepts are merged into one list keeping the largest value per period. */
export function periodLists(gaap: Facts, names: readonly string[], unitPref: string[], asOf?: string): SecFact[][] {
  if (names !== CONCEPTS.revenue) return factsFor(gaap, names, unitPref, asOf).map(byPeriod);
  const totals = TOTAL_REVENUE.flatMap((n) => factsFor(gaap, [n], unitPref, asOf).map(byPeriod));
  const rest = factsFor(gaap, names.filter((n) => !(TOTAL_REVENUE as readonly string[]).includes(n)), unitPref, asOf).map(byPeriod);
  if (totals.length < 2) return [...totals, ...rest];
  const best = new Map<string, SecFact>();
  for (const list of totals) for (const f of list) {
    const k = `${f.start ?? ""}|${f.end}`, prev = best.get(k);
    if (!prev || f.val > prev.val) best.set(k, f);
  }
  return [[...best.values()], ...rest];
}

/** Latest-filed value per (start,end) — amendments and later comparatives win. */
export function byPeriod(list: SecFact[]) {
  const m = new Map<string, SecFact>();
  for (const f of list) {
    if (!isPeriodicReport(f.form)) continue;
    const k = `${f.start ?? ""}|${f.end}`;
    const prev = m.get(k);
    const isRelease = (fact: SecFact) => /^6-K/.test(fact.form ?? "");
    if (!prev || (isRelease(prev) === isRelease(f) ? (f.filed ?? "") > (prev.filed ?? "") : isRelease(prev))) m.set(k, f);
  }
  return [...m.values()];
}

/** 3-month value for the quarter ending `end` from duration facts (direct or derived). */
export function quarterValue(facts: SecFact[], end: string): { v: number | null; derived: boolean } {
  const atEnd = facts.filter((f) => f.end === end && f.start);
  const direct = atEnd.find((f) => dur(f) >= 75 && dur(f) <= 105);
  if (direct) return { v: direct.val, derived: false };
  for (const ytd of atEnd.sort((a, b) => dur(a) - dur(b))) {
    // previous year-to-date of the same fiscal year, ending ~3 months earlier
    const prev = facts.find((f) => f.start === ytd.start && f.end < end && (Date.parse(end) - Date.parse(f.end)) / DAY >= 75 && (Date.parse(end) - Date.parse(f.end)) / DAY <= 105);
    if (prev) return { v: Math.round((ytd.val - prev.val) * 1e4) / 1e4, derived: true };
    // full year minus three 3-month quarters inside it
    if (dur(ytd) > 330) {
      const qs = facts.filter((f) => f.start && f.start >= ytd.start! && f.end < end && dur(f) >= 75 && dur(f) <= 105);
      const uniq = new Map(qs.map((f) => [f.end, f]));
      if (uniq.size === 3) return { v: Math.round((ytd.val - [...uniq.values()].reduce((t, f) => t + f.val, 0)) * 1e4) / 1e4, derived: true };
    }
  }
  return { v: null, derived: false };
}

export function instantValue(facts: SecFact[], end: string): number | null {
  const f = facts.find((x) => !x.start && x.end === end);
  return f ? f.val : null;
}

/** Quarter ends present in the filings (any 10-Q/10-K period end), newest first. */
export function quarterEnds(all: SecFact[][]): string[] {
  const s = new Set<string>();
  for (const list of all) for (const f of list) {
    const days = dur(f);
    if (f.start && days >= 75 && (/^10-[QK]/.test(f.form ?? "") || (days <= 105 && isPeriodicReport(f.form)))) s.add(f.end);
  }
  // collapse ends within 10 days of each other (52/53-week calendars)
  const ends = [...s].sort().reverse();
  const out: string[] = [];
  for (const e of ends) if (!out.length || (Date.parse(out[out.length - 1]) - Date.parse(e)) / DAY > 40) out.push(e);
  return out;
}

/** Diluted share count for a period (weighted average — not additive, so no year-to-date subtraction). */
function sharesValue(facts: SecFact[], end: string): number | null {
  const at = facts.filter((f) => f.end === end && f.start).sort((a, b) => dur(a) - dur(b));
  return at.length ? at[0].val : null;
}

export function parseCompanyFacts(json: { facts?: Record<string, Facts> }, maxQuarters = 24, asOf?: string): SecQuarter[] {
  const gaap = reportingFacts(json);
  if (!gaap) return [];
  const pick = (names: readonly string[], unit: string[]) => periodLists(gaap, names, unit, asOf);
  const usd = ["USD"], eps = ["USD/shares", "USD-per-shares"], sh = ["shares"];
  const series = {
    revenue: pick(CONCEPTS.revenue, usd), netIncome: pick(CONCEPTS.netIncome, usd), eps: pick(CONCEPTS.eps, eps),
    operatingIncome: pick(CONCEPTS.operatingIncome, usd), grossProfit: pick(CONCEPTS.grossProfit, usd), costOfRevenue: pick(CONCEPTS.costOfRevenue, usd),
    operatingCashFlow: pick(CONCEPTS.operatingCashFlow, usd), capex: pick(CONCEPTS.capex, usd),
    equity: pick(CONCEPTS.equity, usd), debtLong: pick(CONCEPTS.debtLong, usd), debtShort: pick(CONCEPTS.debtShort, usd),
    currentAssets: pick(CONCEPTS.currentAssets, usd), currentLiabilities: pick(CONCEPTS.currentLiabilities, usd),
    assets: pick(CONCEPTS.assets, usd), shares: pick(CONCEPTS.shares, sh),
  };
  const ends = quarterEnds([...series.revenue, ...series.netIncome, ...series.eps]).slice(0, maxQuarters);
  const flow = (lists: SecFact[][], end: string) => {
    for (const l of lists) { const r = quarterValue(l, end); if (r.v !== null) return r; }
    return { v: null, derived: false };
  };
  const inst = (lists: SecFact[][], end: string) => {
    for (const l of lists) { const v = instantValue(l, end); if (v !== null) return v; }
    return null;
  };
  const firstFiled = (end: string) => {
    let f: string | null = null;
    for (const l of series.revenue.concat(series.netIncome)) for (const x of l) if (x.end === end && x.filed && (!f || x.filed < f)) f = x.filed;
    return f;
  };
  return ends.map((end) => {
    const derived: string[] = [];
    const f = (k: keyof typeof series) => { const r = flow(series[k], end); if (r.derived) derived.push(k); return r.v; };
    const dl = inst(series.debtLong, end), ds = inst(series.debtShort, end);
    const revenue = f("revenue");
    let grossProfit = f("grossProfit");
    if (grossProfit === null && revenue !== null) { const c = f("costOfRevenue"); if (c !== null) grossProfit = revenue - c; }
    let shares: number | null = null;
    for (const l of series.shares) { shares = sharesValue(l, end); if (shares !== null) break; }
    return {
      end, start: new Date(Date.parse(end) - 91 * DAY).toISOString().slice(0, 10),
      revenue, netIncome: f("netIncome"), eps: series.eps
        .map(list => list.find(fact => fact.end === end && dur(fact) >= 75 && dur(fact) <= 105)?.val ?? null)
        .find(value => value !== null) ?? null, operatingIncome: f("operatingIncome"), grossProfit,
      operatingCashFlow: f("operatingCashFlow"), capex: f("capex"),
      equity: inst(series.equity, end), debt: dl === null && ds === null ? null : (dl ?? 0) + (ds ?? 0),
      currentAssets: inst(series.currentAssets, end), currentLiabilities: inst(series.currentLiabilities, end),
      assets: inst(series.assets, end), shares, filed: firstFiled(end),
      derived,
    };
  });
}

/** Fiscal years from 10-K full-year facts (≈ 1-year durations), newest first. */
export function parseCompanyFactsAnnual(json: { facts?: Record<string, Facts> }, maxYears = 10, asOf?: string, currency = "USD"): SecQuarter[] {
  const gaap = reportingFacts(json, currency);
  if (!gaap) return [];
  const usd = [currency], epsU = [currency + "/shares", currency + "-per-shares"];
  const lists = (names: readonly string[], unit: string[]) => periodLists(gaap, names, unit, asOf);
  const fyFact = (names: readonly string[], unit: string[], end: string) => {
    for (const l of lists(names, unit)) { const f = l.find((x) => x.end === end && dur(x) >= 350 && dur(x) <= 380); if (f) return f; }
    return null;
  };
  const fy = (names: readonly string[], unit: string[], end: string) => fyFact(names, unit, end)?.val ?? null;
  const inst = (names: readonly string[], end: string) => {
    for (const l of lists(names, usd)) { const f = l.find((x) => !x.start && x.end === end); if (f) return f.val; }
    return null;
  };
  const ends = new Set<string>();
  for (const l of [...lists(CONCEPTS.revenue, usd), ...lists(CONCEPTS.netIncome, usd)]) for (const f of l) if (dur(f) >= 350 && dur(f) <= 380 && isAnnualReport(f.form)) ends.add(f.end);
  return [...ends].sort().reverse().slice(0, maxYears).map((end) => {
    const dl = inst(CONCEPTS.debtLong, end), ds = inst(CONCEPTS.debtShort, end);
    const revenue = fy(CONCEPTS.revenue, usd, end);
    let grossProfit = fy(CONCEPTS.grossProfit, usd, end);
    if (grossProfit === null && revenue !== null) { const c = fy(CONCEPTS.costOfRevenue, usd, end); if (c !== null) grossProfit = revenue - c; }
    const revFact = fyFact(CONCEPTS.revenue, usd, end) ?? fyFact(CONCEPTS.netIncome, usd, end);
    return {
      end, start: new Date(Date.parse(end) - 364 * DAY).toISOString().slice(0, 10),
      revenue, netIncome: fy(CONCEPTS.netIncome, usd, end), eps: fy(CONCEPTS.eps, epsU, end),
      operatingIncome: fy(CONCEPTS.operatingIncome, usd, end), grossProfit,
      operatingCashFlow: fy(CONCEPTS.operatingCashFlow, usd, end), capex: fy(CONCEPTS.capex, usd, end),
      equity: inst(CONCEPTS.equity, end), debt: dl === null && ds === null ? null : (dl ?? 0) + (ds ?? 0),
      currentAssets: inst(CONCEPTS.currentAssets, end), currentLiabilities: inst(CONCEPTS.currentLiabilities, end),
      assets: inst(CONCEPTS.assets, end), shares: fy(CONCEPTS.shares, ["shares"], end), filed: revFact?.filed ?? null, derived: [],
    };
  });
}

/** Stock splits: periods filed before a split keep the old share count and EPS. A share-count jump
 *  of a near-whole ratio (2:1, 3:1, 10:1 … or the reverse) between consecutive periods is treated as a
 *  split and older periods are restated. rows: newest first (quarters or years). */
export function adjustForSplits(rows: SecQuarter[]): SecQuarter[] {
  const out = rows.map((r) => ({ ...r }));
  let factor = 1;
  for (let i = 0; i < out.length; i++) {
    if (factor !== 1) {
      if (out[i].shares !== null) out[i].shares = out[i].shares! * factor;
      if (out[i].eps !== null) out[i].eps = Math.round((out[i].eps! / factor) * 1e4) / 1e4;
    }
    const a = out[i].shares, b = rows[i + 1]?.shares;
    if (a && b) {
      const ratio = a / (b * factor);
      const near = (x: number) => Math.abs(x - Math.round(x)) / Math.round(x) < 0.04;
      if (ratio >= 1.9 && near(ratio)) factor *= Math.round(ratio);
      else if (ratio <= 0.55 && near(1 / ratio)) factor /= Math.round(1 / ratio);
    }
  }
  return out;
}

// ── network (edge function only) ─────────────────────────────────
export const SEC_UA = "ThemePulse research app (contact: noreply@anthropic.com)";
let tickerMap: { at: number; m: Map<string, { cik: number; name: string }> } | null = null;

export async function secTickerIdentity(symbol: string): Promise<{ cik: number; name: string } | null> {
  if (!tickerMap || Date.now() - tickerMap.at > 24 * 3600_000) {
    const r = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) { await r.body?.cancel(); return null; }
    const j = await r.json() as Record<string, { cik_str: number; ticker: string; title: string }>;
    const m = new Map<string, { cik: number; name: string }>();
    for (const v of Object.values(j)) m.set(v.ticker.toUpperCase(), { cik: v.cik_str, name: v.title });
    tickerMap = { at: Date.now(), m };
  }
  return tickerMap.m.get(symbol.toUpperCase().replace(".", "-")) ?? tickerMap.m.get(symbol.toUpperCase()) ?? null;
}

export async function secCik(symbol: string): Promise<number | null> {
  return (await secTickerIdentity(symbol))?.cik ?? null;
}

const secCache = new Map<string, { at: number; v: { quarters: SecQuarter[]; annual: SecQuarter[]; status: string } }>();
export async function fetchSecQuarters(symbol: string, fresh = false): Promise<{ quarters: SecQuarter[]; annual: SecQuarter[]; status: string }> {
  const hit = fresh ? undefined : secCache.get(symbol);
  if (hit && Date.now() - hit.at < 12 * 3600_000) return hit.v;
  try {
    const cik = await secCik(symbol);
    if (!cik) return { quarters: [], annual: [], status: "not an SEC filer (foreign listing or unknown ticker)" };
    const r = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`, { headers: { "User-Agent": SEC_UA } });
    if (!r.ok) { await r.body?.cancel(); return { quarters: [], annual: [], status: `HTTP ${r.status}` }; }
    const j = await r.json();
    const latest = parseCompanyFacts(j, 1)[0];
    const needsFaceStatement = !!latest && (latest.revenue === null || (latest.grossProfit !== null && latest.operatingIncome === null));
    await repairFinancialFacts(j, cik, SEC_UA, undefined, needsFaceStatement).catch(() => []);
    const q = adjustForSplits(parseCompanyFacts(j)), a = adjustForSplits(parseCompanyFactsAnnual(j));
    const v = { quarters: q, annual: a, status: q.length ? `ok (${q.length} quarters, ${a.length} years)` : "no quarterly data (20-F/40-F filer?)" };
    secCache.set(symbol, { at: Date.now(), v });
    capMap(secCache, 300);
    return v;
  } catch (e) {
    return { quarters: [], annual: [], status: `error: ${e instanceof Error ? e.message : String(e)}` };
  }
}
