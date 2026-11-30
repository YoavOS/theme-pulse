import { hasTradytics, mergeTradyticsStatements, tradyticsData } from "./tradytics.ts";
// Compact shared SEC cache: both Lens and Proven consume the same parsed filing snapshot.
import { SEC_UA, secCik, reportingCurrency } from "./secFundamentals.ts";
import { parseLensHistory, consecutiveQuarters, type QuarterRow } from "./lensMetrics.ts";
import { parseAnnualPanel } from "./provenEngine.ts";
import { classifyLabel } from "./gicsTaxonomy.ts";
import { findEarningsFiling, reportingWindow } from "./earningsRelease.ts";
import { repairFinancialFacts } from "./faceStatements.ts";
import { foreignReleaseCandidates, foreignQuarterlyReports } from "./foreignEarnings.ts";
export const COMPANY_FINANCIAL_VERSION = 16; // Reconciled SEC statements and native reporting currencies.
export async function companyFinancials(sb: any, symbol: string, refresh = false, vendorFallback: "quarter" | "annual" | false = false) {
  const { data: hit } = await sb.from("company_financial_cache").select("payload, fetched_at").eq("symbol", symbol).maybeSingle();
  const cacheHours = reportingWindow(hit?.payload?.history?.quarters?.[0]?.end ?? null) ? 1 : 12;
  if (!refresh && hit?.payload?.version === COMPANY_FINANCIAL_VERSION && Date.now() - Date.parse(hit.fetched_at) < cacheHours * 3600000) {
    const payload = hit.payload;
    if ((payload.history?.currency ?? "USD") !== "USD" || !vendorFallback || Date.now() - Date.parse(payload.vendorChecks?.[vendorFallback]) < 3600_000) return payload;
    const patched = await fillVendorFacts(symbol,payload.cik,payload,vendorFallback);
    if (!patched) return payload;
    await sb.from("company_financial_cache").upsert({symbol,payload:patched,fetched_at:hit.fetched_at});
    return patched;
  }
  const cik = await secCik(symbol);
  if (!cik) throw new Error("Company identity not found in SEC data. Check the ticker and listing.");
  const url = "https://data.sec.gov/api/xbrl/companyfacts/CIK" + String(cik).padStart(10, "0") + ".json";
  const res = await fetch(url, { headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(10000) }).catch(() => null);
  // An issuer can have useful 6-K releases without an aggregated companyfacts document.
  if (!res?.ok) {
    await res?.body?.cancel();
    if (res?.status !== 404) {
      if (hit?.payload?.history?.quarters?.length || hit?.payload?.annual?.length) return hit.payload;
      throw new Error("SEC financial statements are temporarily unavailable.");
    }
  }
  const facts = res?.ok ? await res.json() : {};
  let company = typeof facts.entityName === "string" ? facts.entityName : null;
  const currency = reportingCurrency(facts);
  let history = parseLensHistory(facts, 12, currency);
  let annual = parseAnnualPanel(facts, 13, currency);
  let sic: number | null = null;
  let secBusiness: { industry: string | null; annualUrl: string | null; annualFiled: string | null } | null = null;
  let earningsFiling: ReturnType<typeof findEarningsFiling> = null;
  let foreignRelease: Awaited<ReturnType<typeof foreignQuarterlyReports>>["earningsRelease"] = null;
  try {
    const r = await fetch("https://data.sec.gov/submissions/CIK" + String(cik).padStart(10, "0") + ".json", { headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(10000) });
    if (r.ok) {
      const submission = await r.json();
      company ??= typeof submission.name === "string" ? submission.name : null;
      sic = Number(submission.sic) || null;
      const recent = submission.filings?.recent;
      const annualIndex = recent?.form?.findIndex((form: string) => /^(?:10-K|20-F|40-F)$/.test(form)) ?? -1;
      const accession = recent?.accessionNumber?.[annualIndex] ?? "";
      const doc = recent?.primaryDocument?.[annualIndex] ?? "";
      secBusiness = {
        industry: typeof submission.sicDescription === "string" ? submission.sicDescription : null,
        annualUrl: /^\d{10}-\d{2}-\d{6}$/.test(accession) && /^[\w.-]+\.html?$/i.test(doc)
          ? `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replace(/-/g, "")}/${doc}` : null,
        annualFiled: annualIndex < 0 ? null : recent.filingDate?.[annualIndex] ?? null,
      };
      const corrections = currency === "USD" ? await repairFinancialFacts(facts, cik, SEC_UA, recent, !!vendorFallback, vendorFallback === "quarter" && sic === 5812).catch(() => []) : [];
      if (corrections.length) {
        history = parseLensHistory(facts);
        annual = parseAnnualPanel(facts);
        for (const source of corrections) {
          const fieldSources = Object.fromEntries([
            ...(source.tags.some(tag => /^(?:Revenue|SalesRevenue)/.test(tag)) ? ["revenue"] : []),
            ...(source.tags.some(tag => /^CostOf/.test(tag)) ? ["costOfRevenue", "grossProfit"] : []),
            ...(source.tags.includes("OperatingIncomeLoss") ? ["operatingIncome"] : []),
            ...(source.tags.includes("NetIncomeLoss") ? ["netIncome"] : []),
            ...(source.tags.includes("GrossProfit") && !source.tags.some(tag => /^CostOf/.test(tag)) ? ["grossProfit"] : []),
            ...(source.tags.includes("RestaurantLevelOperatingCosts") ? ["restaurantCosts"] : []),
          ].map(field => [field, { provider: field === "operatingIncome" ? "SEC statement operating-profit reconciliation" : "SEC face statement reconciliation", url:source.url, filed:source.filed }]));
          const rows = source.form === "10-K" ? [...annual, ...history.quarters] : history.quarters;
          for (const row of rows) if (row.end === source.end) {
            const present = Object.entries(fieldSources).filter(([field]) => row.flow[field as keyof typeof row.flow] != null);
            row.fieldSources = { ...row.fieldSources, ...Object.fromEntries(present) };
          }
        }
      }
      const latest = history.quarters[0];
      if (latest && submission.filings?.recent) {
        earningsFiling = findEarningsFiling(cik, submission.filings.recent, latest.end, latest.filed);
      }
      const annualForm = recent?.form?.[annualIndex] ?? "";
      if (recent && (!latest || /^(20-F|40-F)$/.test(annualForm))) {
        const filings = foreignReleaseCandidates(cik, recent)
          .filter(filing => currency !== "USD" || !latest?.filed || filing.filed >= latest.filed);
        if (filings.length) {
          const release = await foreignQuarterlyReports(filings, currency);
          foreignRelease = currency === "USD" ? release.earningsRelease : null;
          const quarters = mergeForeignQuarters(history.quarters, release.quarters);
          const fyEnd = recent.reportDate?.[annualIndex];
          const currentYear = annual.find(row => row.end === fyEnd);
          if (currency !== "USD" && currentYear && secBusiness.annualUrl) {
            const yearQuarter = remainingFiscalQuarter(currentYear, quarters, secBusiness.annualUrl);
            if (yearQuarter) quarters.push(yearQuarter);
          }
          history = {...history, quarters:quarters.sort((a,b) => b.end.localeCompare(a.end)).slice(0,12)};
        }
      }
    } else await r.body?.cancel();
  } catch { /* Classification remains explicitly unknown when SEC metadata is unavailable. */ }
  const base = {version:COMPANY_FINANCIAL_VERSION,cik,company,sic,secBusiness,history,annual,earningsFiling,foreignRelease,fetchedAt:new Date().toISOString(),source:url};
  const payload = (vendorFallback && currency === "USD" ? await fillVendorFacts(symbol,cik,base,vendorFallback) : null) ?? base;
  await sb.from("company_financial_cache").upsert({ symbol, payload, fetched_at: payload.fetchedAt });
  return payload;
}
/** Reconstruct only additive fiscal-year lines when all three earlier quarters match. */
function remainingFiscalQuarter(year: ReturnType<typeof parseAnnualPanel>[number], quarters: QuarterRow[], sourceUrl: string): QuarterRow | null {
  if (quarters.some(row => row.end === year.end)) return null;
  const prior = quarters.filter(row => row.end < year.end).slice(0, 3);
  const row: QuarterRow = { end:year.end, flow:{}, inst:year.inst, shares:null, fallback:[], filed:year.filed, sourceUrl };
  if (prior.length !== 3 || !consecutiveQuarters([row,...prior])) return null;
  const fields = ["revenue", "costOfRevenue", "grossProfit", "operatingIncome", "netIncome", "tax", "rnd", "sga", "ocf", "capex", "sbc"] as const;
  for (const field of fields) {
    const total = year.flow[field], values = prior.map(q=>q.flow[field]);
    if (total == null || !values.every(value => typeof value === "number" && Number.isFinite(value))) continue;
    row.flow[field] = total - values.reduce((sum,value)=>sum + value,0);
  }
  if (row.flow.revenue == null || row.flow.revenue < 0) return null;
  row.fieldSources = Object.fromEntries(Object.keys(row.flow).map(field=>[
    field,{provider:"SEC annual statement less three filed quarters",url:sourceUrl,filed:year.filed},
  ]));
  return row;
}

type CompanyPeriods = {history:ReturnType<typeof parseLensHistory>; annual:ReturnType<typeof parseAnnualPanel>; vendorChecks?:Record<string,string>; sic?:number|null};
async function fillVendorFacts<T extends CompanyPeriods>(symbol: string, cik: number, payload: T, period: "quarter" | "annual") {
  if (!hasTradytics()) return null;
  const periods = period === "annual" ? payload.annual : payload.history.quarters;
  const recent = periods.slice(0,4);
  const researchIndustry = /^(?:28|35|36|38|737)/.test(String(payload.sic ?? ""));
  const kinds = [
    ...(recent.some(q=>q.flow.ocf == null || period === "quarter" && q.flow.sbc == null) ? ["cash-flow" as const] : []),
    ...(recent.some(q=>q.flow.revenue == null || q.flow.netIncome == null ||
      q.flow.operatingIncome == null && q.flow.grossProfit != null ||
      q.flow.rnd == null && (researchIndustry || periods.some(other=>other.flow.rnd != null))) ? ["income-statement" as const] : []),
  ];
  if (!kinds.length) return null;
  const results = await Promise.all(kinds.map(kind=>tradyticsData("fundamentals/"+kind,{symbol,period,limit:"12"})));
  const apply = <R extends typeof periods[number]>(original: R[]) => results.reduce((rows,result,index) =>
    result ? mergeTradyticsStatements(rows,result.data,symbol,cik,kinds[index],period === "annual") : rows, original);
  if (!results.some(Boolean)) return null;
  const vendorChecks = {...payload.vendorChecks,...(results.every(Boolean) ? {[period]:new Date().toISOString()} : {})};
  return period === "annual" ? {...payload,annual:apply(payload.annual),vendorChecks} :
    {...payload,history:{...payload.history,quarters:apply(payload.history.quarters)},vendorChecks};
}

function mergeAvailable<T extends Record<string, number | null | undefined>>(filed: T, release: T): T {
  const combined = { ...release };
  for (const key of Object.keys(filed) as (keyof T)[]) {
    if (filed[key] != null) combined[key] = filed[key];
  }
  return combined;
}

export function mergeForeignQuarters(filed: QuarterRow[], released: QuarterRow[]) {
  const byEnd = new Map(filed.map(row => [row.end, row]));
  for (const release of released) {
    const existing = byEnd.get(release.end);
    if (!existing) { byEnd.set(release.end, release); continue; }
    byEnd.set(release.end, {
      ...existing,
      filed:existing.filed ?? release.filed,
      sourceUrl:existing.sourceUrl ?? release.sourceUrl,
      shares:existing.shares ?? release.shares,
      dilutedShares:existing.dilutedShares ?? release.dilutedShares,
      dilutedEPS:existing.dilutedEPS ?? release.dilutedEPS,
      flow:mergeAvailable(existing.flow, release.flow),
      inst:mergeAvailable(existing.inst, release.inst),
    });
  }
  return [...byEnd.values()].sort((a,b) => b.end.localeCompare(a.end)).slice(0, 12);
}

export function companyClassification(label: string | null, sic: number | null) {
  const known = classifyLabel(label);
  if (known.sector !== "Unknown" && known.sector !== "Other") return known;
  // SEC SIC identifies the economic model, not the company's investment quality.
  const sub = sic && sic >= 6000 && sic < 6100 ? "Diversified Banks"
    : sic && sic >= 6100 && sic < 6200 ? "Consumer Finance"
    : sic && sic >= 6200 && sic < 6300 ? "Investment Banking & Brokerage"
    : sic && sic >= 6300 && sic < 6400 ? "Multi-line Insurance" : null;
  return sub ? classifyLabel(sub) : known;
}
