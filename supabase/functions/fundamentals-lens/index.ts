import { cachedTradyticsCalendar } from "../_shared/tradytics.ts";
import { reportFiling } from "../_shared/earningsCatalysts.ts";
import { cachedEarnings, rememberEarnings } from "../_shared/earningsFacts.ts";
// fundamentals-lens — the Fundamentals Lens side panel.
//
// POST { symbol, refresh? }                       → LensPayload (metrics, peers, life cycle, concept cards)
// POST { action: "explain", symbol, conceptId }   → grounded explanation for one card (or "story")
//
// Company numbers come from SEC companyfacts (computed in code: lib _shared/lensMetrics.ts).
// Peers come from the app's stock_fundamentals + GICS-style classification of the universe.
// Explanations: the AI only verbalises the computed facts; _shared/lensPayload.ts validates every
// number against them and falls back to a template sentence when it doesn't pass.
// Industry averages: Aswath Damodaran's January data (damodaran_benchmarks, loaded yearly by the
// damodaran-benchmarks function). His own company list picks the industry; otherwise the app's
// GICS → Damodaran crosswalk (_shared/damodaranMap.ts).
// Caches: lens_cache (12h per symbol), lens_explanations (per symbol + concept + facts hash).

import { companyFinancials, companyClassification } from "../_shared/companyFinancials.ts";
import { readEarningsRelease, reportingWindow } from "../_shared/earningsRelease.ts";
import { statements, releaseQuarterCash } from "../_shared/financialStatements.ts";
import { lensConnection } from "../_shared/lensConnections.ts";
import { lensMarketFallback, positive } from "../_shared/lensMarket.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { SEC_UA, secCik } from "../_shared/secFundamentals.ts";
import { classifyLabel } from "../_shared/gicsTaxonomy.ts";
import { parseLensHistory, type CompanyHistory } from "../_shared/lensMetrics.ts";
import {
  LENS_VERSION, PEER_FIELDS, buildPayload, computePeers, explanationPrompt, factsFor, factsHash, templateExplanation, validateExplanation,
  type Explanation, type LensPayload, type PeerRow,
} from "../_shared/lensPayload.ts";
import { industryProfile, indexBenchmarks, TOTAL_MARKET, TOTAL_MARKET_EX_FIN, type BenchIndex, type IndustryProfile } from "../_shared/damodaran.ts";
import { resolveDamodaranIndustry } from "../_shared/damodaranMap.ts";
import { extractJson, hasAnyLlm, llmFetch } from "../_shared/llm.ts";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CACHE_MS = 12 * 3600_000;
const PROMPT_VERSION = 3;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
const cleanSymbol = (s: unknown) => String(s ?? "").trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, "").slice(0, 12);

// deno-lint-ignore no-explicit-any
type Sb = any;

async function readAll<T>(sb: Sb, table: string, cols: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(cols).range(from, from + 999);
    if (error) throw error;
    if (!data?.length) break;
    out.push(...(data as T[]));
    if (data.length < 1000) break;
  }
  return out;
}

async function fetchHistory(symbol: string): Promise<{ history: CompanyHistory; status: string }> {
  const empty: CompanyHistory = { quarters: [], annual: [], firstFiled: null, ifrsOnly: false };
  const cik = await secCik(symbol);
  if (!cik) return { history: empty, status: "Not an SEC filer (foreign listing, ETF or unknown ticker) — no company filings to read." };
  const r = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`, { headers: { "User-Agent": SEC_UA } });
  if (!r.ok) { await r.body?.cancel(); return { history: empty, status: `SEC data unavailable (HTTP ${r.status}).` }; }
  const history = parseLensHistory(await r.json());
  const status = history.quarters.length >= 8 ? "ok"
    : history.ifrsOnly ? "Files under international (IFRS) accounting, usually annual only — quarterly metrics aren't available."
    : history.quarters.length ? `Only ${history.quarters.length} quarters of filings — some year-over-year numbers are missing.`
    : "No quarterly filings found (20-F/40-F filer?).";
  return { history, status };
}

/** Damodaran's latest industry figures for this company's industry (null if not loaded yet). */
async function loadBench(sb: Sb, symbol: string, subIndustry: string | null): Promise<{ idx: BenchIndex; profile: IndustryProfile } | null> {
  const { data: latest } = await sb.from("damodaran_benchmarks").select("source_year, as_of").order("source_year", { ascending: false }).limit(1).maybeSingle();
  if (!latest) return null;
  const { data: own } = await sb.from("damodaran_tickers").select("industry").eq("symbol", symbol).maybeSingle();
  const r = resolveDamodaranIndustry(own?.industry ?? null, subIndustry && subIndustry !== "Other" ? subIndustry : null);
  const { data: rows, error } = await sb.from("damodaran_benchmarks").select("industry, metric, value, unit, n_firms")
    .eq("source_year", latest.source_year).in("industry", [r.name, TOTAL_MARKET, TOTAL_MARKET_EX_FIN]);
  if (error || !rows?.length) return null;
  const idx = indexBenchmarks(rows);
  // his list can name an industry spelled differently from the tables; fall back to the crosswalk
  const res = idx.has(r.name) ? r : resolveDamodaranIndustry(null, subIndustry);
  if (res !== r && res.match === "mapped" && !idx.has(res.name)) {
    const { data: more } = await sb.from("damodaran_benchmarks").select("industry, metric, value, unit, n_firms").eq("source_year", latest.source_year).eq("industry", res.name);
    for (const [k, v] of indexBenchmarks(more ?? [])) idx.set(k, v);
  }
  return { idx, profile: industryProfile(idx, res.name, res.match, res.confidence, res.from, latest.as_of ?? `January ${latest.source_year}`) };
}

let peerInput: { at: number; value: Promise<[any[], any[]]> } | null = null;
function peerInputs(sb: Sb, cols: string) {
  if (!peerInput || Date.now() - peerInput.at > 600000) {
    const value = Promise.all([readAll<any>(sb, "qualified_rs_universe", "symbol, sector"), readAll<any>(sb, "stock_fundamentals", cols)]) as Promise<[any[], any[]]>;
    peerInput = { at: Date.now(), value };
    value.catch(() => { peerInput = null; });
  }
  return peerInput.value;
}
async function buildLens(sb: Sb, symbol: string, refresh = false): Promise<LensPayload> {
  const [{ data: uRow }, { data: fRow }, { data: description }] = await Promise.all([
    sb.from("qualified_rs_universe").select("symbol, company_name, sector, market_cap, current_price, qualified_at").eq("symbol", symbol).maybeSingle(),
    sb.from("stock_fundamentals").select("company_name, sector, market_cap, price, fetched_at, pe_ratio, ps_ratio, pb_ratio").eq("symbol", symbol).maybeSingle(),
    sb.from("ticker_classification").select("description, sub_industry, industry").eq("symbol", symbol).maybeSingle(),
  ]);
  const industryLabel = [description?.sub_industry, description?.industry]
    .find(label => label && !/^(?:unknown|other|unclassified)$/i.test(label));
  const sectorLabel: string | null = industryLabel ?? uRow?.sector ?? fRow?.sector ?? null;
  const hasFundCap = positive(fRow?.market_cap);
  const hasUniversePrice = positive(uRow?.current_price);
  const capDate = hasFundCap ? fRow?.fetched_at : uRow?.qualified_at;
  const priceDate = hasUniversePrice ? uRow?.qualified_at : fRow?.fetched_at;
  const old = (date: string | undefined) => !date || Date.now() - Date.parse(date) > 2 * 86400000;
  const [shared, fresh] = await Promise.all([
    companyFinancials(sb, symbol, refresh, "quarter"),
    lensMarketFallback(symbol, {
      cap: refresh || old(capDate) || (!hasFundCap && !positive(uRow?.market_cap)),
      price: refresh || old(priceDate) || (!hasUniversePrice && !positive(fRow?.price)),
      multiples: ![fRow?.pe_ratio, fRow?.ps_ratio, fRow?.pb_ratio].some(positive),
    }),
  ]);
  const classification = companyClassification(sectorLabel, shared.sic);
  const financial = classification.sector === "Financials";
  const marketCap = fresh.cap ?? (hasFundCap ? fRow.market_cap : positive(uRow?.market_cap) ? uRow.market_cap * 1e6 : null);
  const price = fresh.price ?? (hasUniversePrice ? uRow.current_price : positive(fRow?.price) ? fRow.price : null);

  // Peers: everyone in the universe with provider fundamentals, grouped by the same taxonomy.
  const cols = ["symbol", ...new Set(Object.values(PEER_FIELDS).map((f) => f.col))].join(", ");
  const today = new Date().toISOString().slice(0, 10);
  const usdStatements = (shared.history.currency ?? "USD") === "USD";
  const [uni, funds, bench, directRelease, cached] = await Promise.all([
    peerInputs(sb, cols).then(([u]) => u),
    peerInputs(sb, cols).then(([,f]) => f),
    loadBench(sb, symbol, classification.subIndustry).catch((e) => { console.error("benchmarks", e); return null; }),
    usdStatements && shared.earningsFiling && shared.history.quarters[0]
      ? readEarningsRelease(shared.earningsFiling, shared.history.quarters[0].end)
      : null,
    cachedEarnings(sb, new Date(Date.now() - 130 * 86400_000).toISOString().slice(0, 10), today, [symbol]),
  ]);
  let recent = (usdStatements ? [...cached.values()] : []).filter(row => row.statement && row.filed).sort((a, b) => b.end.localeCompare(a.end))[0];
  const latestEnd = shared.history.quarters[0]?.end ?? null;
  if (usdStatements && reportingWindow(latestEnd) && (recent?.end ?? "") <= (latestEnd ?? "") && !directRelease?.quarter) {
    const since = new Date(Date.now()-60*86400_000).toISOString().slice(0,10);
    const events = await cachedTradyticsCalendar(sb,since,today).catch(()=>[]);
    const candidate = events.filter(row=>row.symbol===symbol && row.periodEnd && row.periodEnd > (latestEnd ?? "") &&
      (row.epsActual != null || row.revenueActual != null)).sort((a,b)=>b.date.localeCompare(a.date))[0];
    if (candidate?.periodEnd) {
      const filing = await reportFiling(shared.cik,candidate.date,null,true,candidate.periodEnd).catch(()=>null);
      if (filing?.reported?.statement && filing.reported.filed) {
        recent = filing.reported;
        await rememberEarnings(sb,symbol,candidate.date,recent).catch(()=>{});
      }
    }
  }
  const preferRecent = recent?.statement && (!directRelease?.quarter || recent.end > directRelease.quarter.end ||
    recent.end === directRelease.quarter.end && (!directRelease.quarter.cashYtd || recent.statement.cashDerived?.length));
  const earningsRelease = preferRecent && recent?.statement && recent.filed
    ? {filed:recent.filed, url:recent.url, quarter:recent.statement} : directRelease;
  const source = directRelease?.quarter ? directRelease : shared.foreignRelease;
  const history: CompanyHistory = shared.history;
  if (source?.quarter) {
    const q = releaseQuarterCash(source.quarter,history,source.filed);
    await rememberEarnings(sb, symbol, source.filed, {
      end:q.end, revenue:q.revenue, dilutedEPS:q.dilutedEPS ?? null,
      reportDate:"reportDate" in source && source.reportDate === source.filed ? source.reportDate : null, url:source.url, filed:source.filed,
      priorRevenue:q.priorRevenue, priorDilutedEPS:q.priorDilutedEPS, statement:q,
      epsPairs:q.dilutedEPS != null && q.priorDilutedEPS != null
        ? [{current:q.dilutedEPS,prior:q.priorDilutedEPS,basis:"reported diluted",currency:"USD",unit:"share"}] : [],
    }).catch(() => {});
  }
  const sectorOf = new Map(uni.map((u) => [u.symbol.toUpperCase(), u.sector]));
  if (!sectorOf.has(symbol)) sectorOf.set(symbol, sectorLabel);
  const rows: PeerRow[] = [];
  for (const f of funds) {
    const sym = String(f.symbol).toUpperCase();
    if (!sectorOf.has(sym)) continue;
    const values: Record<string, number | null> = {};
    for (const { col } of Object.values(PEER_FIELDS)) values[col] = typeof f[col] === "number" ? (f[col] as number) : null;
    rows.push({ symbol: sym, group: classifyLabel(sectorOf.get(sym) ?? null), values });
  }
  const peers = computePeers(symbol, rows);

  const secStatus = !usdStatements ? "SEC statements in " + shared.history.currency + ". USD market values use a separate basis." : shared.foreignRelease ? "Quarterly financial results from SEC Form 6-K and structured filings."
    : history.quarters.length >= 8 ? "ok" : "Limited reported quarterly history. Missing amounts stay blank.";
  const payload = buildPayload({
    symbol, company: uRow?.company_name ?? fRow?.company_name ?? shared.company, classification, financial,
    history, market: { price, marketCap, asOf: fresh.cap !== null ? fresh.capDate : capDate ?? null }, secStatus, peers, bench,
  });
  // An earnings release can precede the structured filing. Show its verified
  // quarter in Statements while keeping complete filing-based trailing metrics.
  const release = earningsRelease?.quarter ? releaseQuarterCash(earningsRelease.quarter,history,earningsRelease.filed) : null;
  const cashSources = release?.cashDerived?.length && earningsRelease
    ? Object.fromEntries(release.cashDerived.map(field=>[field,{provider:"SEC release and earlier filings",url:earningsRelease.url,filed:earningsRelease.filed}]))
    : undefined;
  if (release && earningsRelease && release.end > (history.quarters[0]?.end ?? "")) {
    const [latest] = statements({ ...history, quarters: [{
      end: release.end, filed: earningsRelease.filed, sourceUrl: earningsRelease.url, fieldSources:cashSources,
      shares: null, dilutedEPS: release.dilutedEPS, inst: {}, fallback: [],
      flow: { revenue: release.revenue, netIncome: release.netIncome, operatingIncome: release.operatingIncome,
        costOfRevenue: release.cost, grossProfit: release.gross ?? (release.cost == null ? null : release.revenue - release.cost),
        rnd: release.rnd, sga: release.sga, tax: release.tax, ocf: release.ocf, capex: release.capex, sbc: release.sbc },
    }] });
    payload.statements = [latest, ...payload.statements];
  } else if (release && earningsRelease) {
    payload.statements = payload.statements.map(row => {
      if (row.kind !== "quarter" || row.end !== release.end) return row;
      const rnd = row.rnd ?? release.rnd ?? null, sga = row.sga ?? release.sga ?? null;
      const dilutedEPS = row.dilutedEPS ?? release.dilutedEPS ?? null;
      const ocf = row.ocf ?? release.ocf ?? null, capex = row.capex ?? release.capex ?? null, sbc = row.sbc ?? release.sbc ?? null;
      if (rnd === row.rnd && sga === row.sga && dilutedEPS === row.dilutedEPS && ocf === row.ocf && capex === row.capex && sbc === row.sbc) return row;
      const filledCash = (["ocf","capex","sbc"] as const).filter(field=>row[field] == null && cashSources?.[field]);
      const fieldSources = filledCash.length ? {...row.fieldSources,...Object.fromEntries(filledCash.map(field=>[field,cashSources![field]]))} : row.fieldSources;
      return {...row, rnd, sga, dilutedEPS, ocf, capex, sbc, fieldSources, sourceUrl:row.sourceUrl ?? earningsRelease.url};
    });
  }
  payload.connection = lensConnection(history.quarters);
  payload.businessContext = {
    description: typeof description?.description === "string" ? description.description.trim().slice(0, 700) || null : null,
    industry: shared.secBusiness?.industry ?? null,
    annualUrl: shared.secBusiness?.annualUrl ?? null,
    annualFiled: shared.secBusiness?.annualFiled ?? null,
  };
  payload.marketPricing = {
    capDate: marketCap === null ? null : payload.market.asOf,
    priceDate: price === null ? null : fresh.priceDate ?? priceDate ?? null,
    multiplesDate: fresh.multiplesDate ?? fRow?.fetched_at ?? null,
    pe: positive(fRow?.pe_ratio) ? fRow.pe_ratio : fresh.pe,
    ps: positive(fRow?.ps_ratio) ? fRow.ps_ratio : fresh.ps,
    pb: positive(fRow?.pb_ratio) ? fRow.pb_ratio : fresh.pb,
    peerPe: positive(fRow?.pe_ratio) ? peers.pe ?? null : null,
  };
  return { ...payload, earningsRelease: shared.foreignRelease ?? earningsRelease };
}

async function getLens(sb: Sb, symbol: string, refresh: boolean): Promise<LensPayload> {
  if (!refresh) {
    const { data } = await sb.from("lens_cache").select("payload, computed_at").eq("symbol", symbol).maybeSingle();
    const maxAge = reportingWindow(data?.payload?.sec?.asOf ?? null) ? 3600_000 : CACHE_MS;
    if (data?.payload && data.payload.version === LENS_VERSION && Date.now() - Date.parse(data.computed_at) < maxAge) {
      const payload = data.payload as LensPayload;
      const now = new Date();
      const [current, updates] = await Promise.all([
        loadBench(sb, symbol, payload.classification?.subIndustry ?? null),
        cachedEarnings(sb, new Date(now.getTime() - 130 * 86400_000).toISOString().slice(0, 10),
          now.toISOString().slice(0, 10), [symbol], data.computed_at),
      ]);
      const quarters = payload.statements.filter(row => row.kind === "quarter");
      const latestEnd = quarters.reduce((latest, row) => row.end > latest ? row.end : latest, "");
      const sharedUpdate = (payload.reportingCurrency ?? "USD") === "USD" && [...updates.values()].some(({ statement }) => {
        if (!statement) return false;
        if (statement.end > latestEnd) return true;
        const previous = quarters.find(row => row.end === statement.end);
        return previous != null && (["rnd", "sga", "dilutedEPS", "ocf", "capex", "sbc"] as const).some(
          field => previous[field] == null && statement[field] != null,
        );
      });
      const { source, ...saved } = payload.damodaran ?? {};
      if (!sharedUpdate && JSON.stringify(saved) === JSON.stringify(current?.profile ?? {})) return payload;
    }
  }
  const payload = await buildLens(sb, symbol, refresh);
  await sb.from("lens_cache").upsert({ symbol, payload, computed_at: payload.computedAt }, { onConflict: "symbol" });
  return payload;
}

async function explain(sb: Sb, p: LensPayload, conceptId: string): Promise<Explanation & { facts: number }> {
  const facts = factsFor(p, conceptId);
  const hash = factsHash(facts);
  const { data: hit } = await sb.from("lens_explanations").select("payload").eq("symbol", p.symbol).eq("concept_id", conceptId).eq("facts_hash", hash).eq("prompt_version", PROMPT_VERSION).maybeSingle();
  if (hit?.payload) return { ...(hit.payload as Explanation), facts: facts.length };

  let result: Explanation = templateExplanation(p, conceptId);
  return { ...result, facts: facts.length };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const symbol = cleanSymbol(body.symbol);
    if (!symbol) return json({ error: "symbol required" }, 400);
    const sb: Sb = createClient(SB_URL, SB_KEY);
    if (body.action === "explain") {
      const conceptId = String(body.conceptId ?? "").slice(0, 40);
      const p = await getLens(sb, symbol, false);
      if (conceptId !== "story" && !p.cards.some((c) => c.id === conceptId)) return json({ error: "unknown concept" }, 400);
      return json(await explain(sb, p, conceptId));
    }
    return json(await getLens(sb, symbol, body.refresh === true));
  } catch (e) {
    console.error("fundamentals-lens error", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
