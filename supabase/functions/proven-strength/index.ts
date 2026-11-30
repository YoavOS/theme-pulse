// proven-strength — has this business earned more than its capital costs, for how long, and is it
// holding? (Damodaran's definition of a good business, measured over ~10 years of 10-Ks.)
//
//   POST { symbol }                         compute one now (also used on demand by the app)
//   POST { action: "batch", limit?, force? } scheduled: work through the RS universe, missing first,
//                                           then any company that filed a new annual report (sec_filings), then the stalest (≥ 90 days); re-scored only
//                                           when a newer 10-K appears, the scoring version changes, or it
//                                           was scored before Damodaran's figures were loaded.
//                                           Skipped entirely until the Damodaran table is loaded.
//
// Hurdle = Damodaran's cost of capital for the company's industry (January table; floor 6%).
// Every company gets a verdict — young ones on their own track (see _shared/provenEngine.ts).

import { companyFinancials, companyClassification } from "../_shared/companyFinancials.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { SEC_UA, secCik } from "../_shared/secFundamentals.ts";
import { classifyLabel } from "../_shared/gicsTaxonomy.ts";
import { resolveDamodaranIndustry } from "../_shared/damodaranMap.ts";
import { defaultRndLife, TOTAL_MARKET } from "../_shared/damodaran.ts";
import { evaluate, parseAnnualPanel, PROVEN_VERSION, yearMetrics, type EngineCtx } from "../_shared/provenEngine.ts";
import { classifyLifeCycle, computeMetrics, parseLensHistory } from "../_shared/lensMetrics.ts";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const STALE_MS = 7 * 86400_000;        // on-demand: serve a stored score younger than this
const BATCH_STALE_MS = 90 * 86400_000; // batch: safety re-check; new annual reports are spotted from sec_filings
const BUDGET_MS = 100_000;       // stay well inside the 150 s response / wall-clock limits
const CONCURRENCY = 1;           // companyfacts JSON can be 10+ MB — keep memory (256 MB) and CPU per run low
const MAX_BATCH = 8;            // hard cap per run, whatever the caller asks (CPU budget per request)
const ERROR_RETRY_MS = 86400_000; // a company that failed (SEC hiccup) is retried after a day, not 14
const FALLBACK_PREFIX = "app assumption";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
const cleanSymbol = (s: unknown) => String(s ?? "").trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, "").slice(0, 12);
// deno-lint-ignore no-explicit-any
type Sb = any;

/** Damodaran industry figures the engine needs (latest January table), keyed by industry. */
async function loadBench(sb: Sb) {
  const { data: latest } = await sb.from("damodaran_benchmarks").select("source_year, as_of").order("source_year", { ascending: false }).limit(1).maybeSingle();
  const idx = new Map<string, Record<string, number>>();
  if (!latest) return { idx, asOf: null as string | null };
  const { data } = await sb.from("damodaran_benchmarks").select("industry, metric, value")
    .eq("source_year", latest.source_year).in("metric", ["cost_of_capital", "cost_of_equity", "gross_margin", "sales_to_capital"]);
  for (const r of data ?? []) { if (!idx.has(r.industry)) idx.set(r.industry, {}); idx.get(r.industry)![r.metric] = Number(r.value); }
  return { idx, asOf: latest.as_of ?? `January ${latest.source_year}` };
}
type Bench = Awaited<ReturnType<typeof loadBench>>;

type Prev = { last_10k_filed: string | null; calc_version: number; hurdle_source?: string | null } | null;
/** Scored with the assumed 8% hurdle while Damodaran's table was empty → must be redone once it's loaded. */
const scoredWithoutBench = (p: Prev, bench: Bench) => !!bench.asOf && !!p?.hurdle_source && p.hurdle_source.startsWith(FALLBACK_PREFIX);

async function scoreOne(sb: Sb, symbol: string, sector: string | null, bench: Bench, prev: Prev, force: boolean, single = false) {
  const shared = await companyFinancials(sb, symbol, force, single ? "annual" : false);
  const cik = shared.cik;
  const currency = shared.history.currency ?? "USD";
  const inUsd = (value:number|null) => currency === "USD" ? value : null;
  const base = { symbol, cik, calc_version: PROVEN_VERSION, computed_at: new Date().toISOString() };
  const panel = shared.annual;
  if (!panel.length) return { ...base, status: "no_annual_filings", sentence: "No supported annual statements were available." };
  const lastFiled = panel[0].filed;
  // unchanged since the last scoring → just mark it checked
  // Always recompute from the shared compact snapshot: industry and benchmarks can change without a new filing.

  const baseClassification = companyClassification(sector, shared.sic);
  let classification = baseClassification;
  if (baseClassification.subIndustry === "Other") {
    const {data} = await sb.from("ticker_classification").select("sub_industry,industry").eq("symbol",symbol).maybeSingle();
    for (const label of [data?.sub_industry,data?.industry]) {
      if (!label) continue;
      const match = companyClassification(label,shared.sic);
      if (match.subIndustry === "Other") continue;
      classification = match;
      break;
    }
  }
  const financial = classification.sector === "Financials";
  const { data: own } = await sb.from("damodaran_tickers").select("industry").eq("symbol", symbol).maybeSingle();
  let ind = resolveDamodaranIndustry(own?.industry ?? null, classification.subIndustry !== "Other" ? classification.subIndustry : null);
  if (!bench.idx.has(ind.name)) ind = resolveDamodaranIndustry(null, classification.subIndustry);
  const row = bench.idx.get(ind.name) ?? bench.idx.get(TOTAL_MARKET) ?? {};
  const hurdleSource = bench.idx.has(ind.name) && ind.match !== "market"
    ? `Damodaran cost of capital, ${ind.name} (${bench.asOf})` : bench.idx.has(TOTAL_MARKET) ? `Damodaran cost of capital, whole market (${bench.asOf})` : `${FALLBACK_PREFIX} (8%) — Damodaran data not loaded`;
  // the same life-cycle stage the Lens shows (Damodaran's six stages, from the latest quarters)
  let stage: EngineCtx["stage"] = null;
  try {
    const h = shared.history;
    stage = classifyLifeCycle(computeMetrics(h, { price: null, marketCap: null }, { financial }), h)?.stage ?? null;
  } catch { stage = null; }
  const ctx: EngineCtx = {
    stage, currency,
    hurdle: row.cost_of_capital ?? 8, costOfEquity: row.cost_of_equity ?? null, financial,
    rndLife: defaultRndLife(ind.match !== "market" ? ind.name : null, classification.sector),
    industry: ind.match !== "market" ? ind.name : null, industryGm: row.gross_margin ?? null, industrySalesToCapital: row.sales_to_capital ?? null,
  };
  const ms = yearMetrics(panel, ctx);
  const v = evaluate(ms, ctx);

  const years = ms.filter((m) => m.end).map((m) => ({
    symbol, fy_end: m.end, filed: m.filed, revenue: inUsd(m.revenue), nopat: inUsd(m.nopat), invested_capital: inUsd(m.ic), roic: m.roic, roic_rd: m.roicRd, roic_ex_gw: m.roicExGw,
    primary_roic: m.primary, hurdle: m.hurdle, spread: m.spread, economic_profit: inUsd(m.ep), pooled3: m.pooled3, margin: m.margin, turnover: m.turnover,
    gross_margin: m.gm, op_margin: m.opMargin, fcf: inUsd(m.fcf), rnd_rev: m.rndRev, sbc_rev: m.sbcRev, reinvest: m.reinvest, coverage: m.coverage,
    nd_ebitda: m.ndEbitda, roe: m.roe, rev_growth: m.revGrowth, shares: m.shares, calc_version: PROVEN_VERSION,
  }));
  const { error: yErr } = await sb.from("company_year_metrics").upsert(years, { onConflict: "symbol,fy_end" });
  if (yErr) console.error("company_year_metrics", symbol, yErr.message);
  return {
    ...base, status: "ok", error: null, as_of: v.asOf, last_10k_filed: lastFiled, track: v.track, label: v.label, sentence: v.sentence, why: v.why,
    years_valid: v.yearsValid, years_above: v.yearsAbove, median_spread: v.medianSpread, min_pooled_spread: v.minPooledSpread, cum_ep: inUsd(v.cumEp),
    spread_slope: v.spreadSlope, hurdle: v.hurdle, hurdle_source: hurdleSource, industry: ctx.industry, archetype: v.archetype, archetypes: v.archetypes,
    flags: v.flags, checks: v.checks, gates: v.gates, series: v.series, score: v.score, life_stage: v.stage,
  };
}

async function save(sb: Sb, row: Record<string, unknown>) {
  if (row.status === "unchanged") {
    await sb.from("proven_strength").update({ computed_at: row.computed_at }).eq("symbol", row.symbol);
    return;
  }
  const { error } = await sb.from("proven_strength").upsert(row, { onConflict: "symbol" });
  if (error) throw new Error(`proven_strength: ${error.message}`);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const sb: Sb = createClient(SB_URL, SB_KEY);
  const body = await req.json().catch(() => ({}));
  const t0 = Date.now();
  try {
    const bench = await loadBench(sb);

    const missingOnly = body.action === "backfill-missing";
    if (body.action !== "batch" && !missingOnly) {
      const symbol = cleanSymbol(body.symbol);
      if (!symbol) return json({ error: "symbol required" }, 400);
      const [{ data: u }, { data: prev }] = await Promise.all([
        sb.from("qualified_rs_universe").select("sector").eq("symbol", symbol).maybeSingle(),
        sb.from("proven_strength").select("*").eq("symbol", symbol).maybeSingle(),
      ]);
      // fresh enough → serve what's stored
      // Cheap re-evaluation ensures current classification and benchmark consistency.
      let sector: string | null = u?.sector ?? null;
      if (!sector) { const { data: f } = await sb.from("stock_fundamentals").select("sector").eq("symbol", symbol).maybeSingle(); sector = f?.sector ?? null; }
      const row = await scoreOne(sb, symbol, sector, bench, prev, body.force === true, true);
      await save(sb, row);
      if (row.status === "unchanged") return json({ ...prev, computed_at: row.computed_at });
      return json(row);
    }

    // ── batch ──
    // Without Damodaran's table every company would get the assumed 8% hurdle — don't spend the run on that.
    if (!bench.asOf) return json({ skipped: true, reason: "Damodaran benchmarks not loaded yet — run damodaran-benchmarks first", ms: Date.now() - t0 });
    const limit = Math.max(1, Math.min(MAX_BATCH, Number(body.limit) || MAX_BATCH));
    const universe: { symbol: string; sector: string | null }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("qualified_rs_universe").select("symbol, sector").range(from, from + 999);
      if (error) throw error;
      universe.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    const known = new Map<string, { computed_at: string; calc_version: number; last_10k_filed: string | null; hurdle_source: string | null; status: string }>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("proven_strength").select("symbol, computed_at, calc_version, last_10k_filed, hurdle_source, status").range(from, from + 999);
      if (error) throw error;
      for (const r of data ?? []) known.set(r.symbol, r);
      if (!data || data.length < 1000) break;
    }
    // Annual reports filed since a company was scored (sec-filings-watch records every listed company's
    // 10-K / 20-F / 40-F nightly) → rescore it then, instead of downloading its filings every few weeks.
    const newAnnual = new Map<string, string>();
    const since = new Date(Date.now() - 400 * 86400_000).toISOString().slice(0, 10);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("sec_filings").select("symbol, filed").in("form", ["10-K", "20-F", "40-F"]).gte("filed", since).range(from, from + 999);
      if (error) break;                                  // table missing: fall back to the age check
      for (const r of (data ?? []) as { symbol: string; filed: string }[]) if (r.filed > (newAnnual.get(r.symbol) ?? "")) newAnnual.set(r.symbol, r.filed);
      if (!data || data.length < 1000) break;
    }
    const filedSinceScore = (sym: string, k: { last_10k_filed: string | null; computed_at: string }) => {
      const f = newAnnual.get(sym);
      return !!f && f > (k.last_10k_filed ?? "") && f >= k.computed_at.slice(0, 10);
    };
    const now = Date.now();
    const due = universe
      .map((u) => ({ ...u, symbol: u.symbol.toUpperCase(), k: known.get(u.symbol.toUpperCase()) }))
      .filter((u) => !u.k || (missingOnly
        ? u.k.status === "no_annual_filings" && u.k.calc_version !== PROVEN_VERSION
        : body.force === true || u.k.calc_version !== PROVEN_VERSION || scoredWithoutBench(u.k, bench)
          || (u.k.status === "error" && now - Date.parse(u.k.computed_at) > ERROR_RETRY_MS) || filedSinceScore(u.symbol, u.k)
          || now - Date.parse(u.k.computed_at) > BATCH_STALE_MS))
      .sort((a, b) => (a.k ? Date.parse(a.k.computed_at) : 0) - (b.k ? Date.parse(b.k.computed_at) : 0))
      .slice(0, limit);

    const counts: Record<string, number> = {};
    const errors: string[] = [];
    let i = 0;
    let saved = 0;
    const worker = async () => {
      while (i < due.length && Date.now() - t0 < BUDGET_MS) {
        const u = due[i++];
        try {
          const row = await scoreOne(sb, u.symbol, u.sector, bench, u.k ?? null, body.force === true);
          await save(sb, row);
          saved++;
          counts[row.status] = (counts[row.status] ?? 0) + 1;
          if (row.status === "ok" && "label" in row) counts[`label:${row.label}`] = (counts[`label:${row.label}`] ?? 0) + 1;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          errors.push(`${u.symbol}: ${msg}`);
          if (!u.k) await sb.from("proven_strength").upsert({ symbol: u.symbol, status: "error", error: msg.slice(0, 300), calc_version: PROVEN_VERSION, computed_at: new Date().toISOString() }, { onConflict: "symbol" });
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    const remaining = universe.filter((u) => { const k = known.get(u.symbol.toUpperCase()); return !k || k.calc_version !== PROVEN_VERSION; }).length;
    return json({ processed: Math.min(i, due.length), saved, due: due.length, counts, errors: errors.slice(0, 10), universe: universe.length, notYetScored: remaining, ms: Date.now() - t0, benchmarks: bench.asOf ?? "not loaded" });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("proven-strength", msg);
    return json({ error: msg }, 500);
  }
});
