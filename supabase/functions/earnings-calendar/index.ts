import { hasTradytics, tradyticsCalendar } from "../_shared/tradytics.ts";
import { consensusAmounts, type ConsensusAmounts } from "../_shared/earningsConsensus.ts";
import { discoverEarningsFilings, recoverEarningsTiming } from "../_shared/recoverEarningsTiming.ts";
import { cachedEarnings, issuerCalendarActuals, verifiedEarningsSession } from "../_shared/earningsFacts.ts";
import { fetchFmpCalendar } from "../_shared/fmpCalendar.ts";
import { benzingaEarnings } from "../_shared/benzingaEarnings.ts";
// Earnings calendar — TODAY's earnings reporters with EPS estimates,
// market cap filter, report time (BMO/AMC), and current-vs-prevclose gap %.
// Merge configured calendar sources; optional enrichment must never remove reporters.

import { normalizeCalendar, filterCalendar } from "../_shared/earningsCalendar.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const UA = "Mozilla/5.0 (compatible; LovableEarnings/1.0)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface EarningsRow {
  consensus?: ConsensusAmounts;
  confirmed?: boolean;
  periodEnd?: string | null;
  epsSource?: string | null;
  revenueSource?: string | null;
  symbol: string;
  company: string | null;
  sector?: string | null;
  marketCap: number | null;
  reportTime: "BMO" | "AMC" | "DMH" | null;
  epsEstimate: number | null;
  epsActual: number | null;
  revenueEstimate: number | null;
  revenueActual: number | null;
  currentPrice: number | null;
  previousClose: number | null;
  quoteTime: number | null;
  gapPct: number | null;
  date: string;
}

function jsonResponse(body: any, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function todayET(): string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit",
  });
  return fmt.format(new Date());
}

function mapHour(h: any): EarningsRow["reportTime"] {
  const s = String(h || "").toLowerCase();
  if (s === "bmo" || s.includes("before")) return "BMO";
  if (s === "amc" || s.includes("after")) return "AMC";
  if (s === "dmh" || s.includes("during")) return "DMH";
  return null;
}

// ───────── Finnhub: calendar ─────────
async function fetchFinnhubCalendar(date: string, endDate: string, apiKey: string): Promise<any[]> {
  const url = `https://finnhub.io/api/v1/calendar/earnings?from=${date}&to=${endDate}&token=${apiKey}`;
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(7000) });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`Finnhub calendar unavailable (HTTP ${res.status})`);
  }
  const j = await res.json().catch(() => null);
  if (!Array.isArray(j?.earningsCalendar)) throw new Error("Finnhub returned an invalid calendar response");
  return j.earningsCalendar;
}

// ───────── Finnhub: quote + profile2 enrichment ─────────
interface Enrichment { price: number | null; prevClose: number | null; quoteTime: number | null; marketCap: number | null; name: string | null; }

async function fetchFinnhubQuote(sym: string, apiKey: string): Promise<{ price: number | null; prevClose: number | null; quoteTime: number | null } | null> {
  try {
    const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(sym)}&token=${apiKey}`;
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(7000) });
    if (!res.ok) return null;
    const j = await res.json().catch(() => null);
    if (!j) return null;
    const c = Number(j.c), pc = Number(j.pc);
    return {
      price: Number.isFinite(c) && c > 0 ? c : null,
      prevClose: Number.isFinite(pc) && pc > 0 ? pc : null,
      quoteTime: Number.isFinite(j.t) && j.t > 0 ? j.t : null,
    };
  } catch (e) { console.error(`Finnhub quote ${sym}`, e); return null; }
}

async function fetchFinnhubProfile(sym: string, apiKey: string): Promise<{ marketCap: number | null; name: string | null } | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const url = `https://finnhub.io/api/v1/stock/profile2?symbol=${encodeURIComponent(sym)}&token=${apiKey}`;
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(7000) });
      if (res.status === 429) { await sleep(1500 + Math.random() * 1000); continue; }
      if (!res.ok) { console.error(`Finnhub profile ${sym} status=${res.status}`); return null; }
      const j = await res.json().catch(() => null);
      if (!j || !j.name) return null;
      const mcRaw = Number(j.marketCapitalization);
      const marketCap = Number.isFinite(mcRaw) && mcRaw > 0 ? mcRaw * 1_000_000 : null;
      return { marketCap, name: j.name ?? null };
    } catch (e) { console.error(`Finnhub profile ${sym}`, e); return null; }
  }
  return null;
}

// FMP fallback for profile (per-symbol)
async function fetchFmpProfile(sym: string, apiKey: string): Promise<{ marketCap: number | null; name: string | null } | null> {
  try {
    const url = `https://financialmodelingprep.com/stable/profile?symbol=${encodeURIComponent(sym)}&apikey=${apiKey}`;
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(7000) });
    if (!res.ok) return null;
    const arr = await res.json().catch(() => null);
    const p = Array.isArray(arr) ? arr[0] : null;
    if (!p) return null;
    return {
      marketCap: Number.isFinite(p.marketCap) ? Number(p.marketCap) : null,
      name: p.companyName ?? p.name ?? null,
    };
  } catch { return null; }
}

async function enrichFinnhub(symbols: string[], finnhubKey: string, fmpKey: string | null): Promise<Map<string, Enrichment>> {
  const out = new Map<string, Enrichment>();
  const deadline=Date.now()+12000;
  for (const sym of symbols) {
    if(Date.now()>deadline)break;
    const q = await fetchFinnhubQuote(sym, finnhubKey);
    await sleep(150);
    let p = await fetchFinnhubProfile(sym, finnhubKey);
    await sleep(150);
    if ((!p || p.marketCap === null) && fmpKey) {
      const fmp = await fetchFmpProfile(sym, fmpKey);
      if (fmp) p = fmp;
      await sleep(380);
    }
    out.set(sym.toUpperCase(), {
      price: q?.price ?? null,
      prevClose: q?.prevClose ?? null,
      quoteTime: q?.quoteTime ?? null,
      marketCap: p?.marketCap ?? null,
      name: p?.name ?? null,
    });
  }
  return out;
}


serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const FINNHUB_API_KEY = Deno.env.get("FINNHUB_API_KEY");
    const FMP_API_KEY = Deno.env.get("FMP_API_KEY");
    const benzingaKey = Deno.env.get("BENZINGA_API_KEY");

    let body: any = {};
    try { body = await req.json(); } catch {}

    const floor = Number(body?.minMarketCap ?? 0);
    if (!Number.isFinite(floor) || floor < 0) return jsonResponse({error:"Invalid market-cap filter"},400);
    const minMarketCap = floor;
    const universeFilter: string[] | null = Array.isArray(body?.universe) ? body.universe.map((s:any)=>String(s).toUpperCase()) : null;
    const date = String(body?.date || todayET());
    const endDate = String(body?.endDate ?? date);
    const day = (value: string) => {
      const ts = Date.parse(value + "T00:00:00Z");
      return Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === value ? ts : NaN;
    };
    const start = day(date), end = day(endDate);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 6 * 86400_000) {
      return jsonResponse({ error: "Use an earnings calendar range of up to seven days." }, 400);
    }
    const warnings: string[] = [];
    const sources: string[] = [];
    const requests: {name:string;request:Promise<any[]>}[] = [];
    if(FINNHUB_API_KEY) requests.push({name:"Finnhub",request:fetchFinnhubCalendar(date,endDate,FINNHUB_API_KEY)});
    if(FMP_API_KEY) requests.push({name:"FMP",request:fetchFmpCalendar(date,endDate,FMP_API_KEY)});
    if(benzingaKey) requests.push({name:"Benzinga",request:benzingaEarnings(date,endDate,benzingaKey)});
    const sb=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    if(hasTradytics()) requests.push({name:"Tradytics",request:tradyticsCalendar(sb,date,endDate,todayET()).then(result=>{
      if (!result) throw new Error("Tradytics calendar unavailable");
      if (result.partial) warnings.push("Tradytics calendar is partially available.");
      return result.rows;
    })});
    if(!requests.length) throw new Error("No earnings calendar provider is configured");
    const results=await Promise.allSettled(requests.map(x=>x.request));
    const raw:any[]=[];
    results.forEach((result,i)=>{
      if(result.status==='fulfilled'){sources.push(requests[i].name);raw.push(...result.value.map(row=>({...row,source:requests[i].name})));}
      else warnings.push(`${requests[i].name} calendar unavailable; coverage may be incomplete.`);
    });
    let rows: EarningsRow[] = normalizeCalendar(raw,date,endDate);
    // Calendar membership never depends on successful quote/profile enrichment.
    const metadata=new Map<string,any>();
    for(let offset=0;offset<rows.length;offset+=200){
      const symbols=rows.slice(offset,offset+200).map(r=>r.symbol);
      const {data,error}=await sb.from("qualified_rs_universe").select("symbol,company_name,market_cap,current_price,sector").in("symbol",symbols);
      if(error){warnings.push("Cached company details unavailable; reporters are still included.");break;}
      for(const r of data??[]) metadata.set(r.symbol,r);
    }
    rows=rows.map(r=>{const m=metadata.get(r.symbol);return {...r,company:r.company??m?.company_name??null,sector:m?.sector??null,
      marketCap:r.marketCap??(typeof m?.market_cap==='number'&&m.market_cap>0?m.market_cap*1000000:null)};});
    const cached = await cachedEarnings(sb, date, endDate);
    if (body?.verifyTiming === true || body?.enrich === true) {
      const marketDay = todayET();
      const untimed = filterCalendar(rows, universeFilter, 0).filter(row => !row.reportTime && row.date <= marketDay);
      const hasActuals = (row: EarningsRow) => row.epsActual != null || row.revenueActual != null;
      const indexed = await discoverEarningsFilings(date, endDate < marketDay ? endDate : marketDay);
      const allowed = universeFilter ? new Set(universeFilter.map(symbol => symbol.toUpperCase())) : null;
      const known = new Set(rows.map(row => row.symbol + ":" + row.date));
      const candidates = [
        ...untimed.filter(hasActuals),
        ...indexed.filter(row => (!allowed || allowed.has(row.symbol)) && !known.has(row.symbol + ":" + row.date)),
        ...untimed.filter(row => !hasActuals(row) && (row.marketCap ?? 0) >= 1e9 &&
          (row.epsEstimate != null || row.revenueEstimate != null)).slice(0, 6),
      ];
      await recoverEarningsTiming(sb, candidates, cached, Date.now() + 6_000);
    }
    if (!sources.length && !cached.size) throw new Error("Earnings calendar sources are unavailable. Retry shortly.");
    if (cached.size) sources.push("SEC verified releases");
    const eventRows = new Map<string, EarningsRow>();
    for (const row of rows) {
      const verified = cached.get(row.symbol + ":" + row.date);
      const actualDate = verified?.reportDate ?? row.date;
      if (actualDate < date || actualDate > endDate) continue;
      const sameDate = actualDate === row.date;
      const issuer = issuerCalendarActuals(verified);
      const canonical = {
        ...row,
        date: actualDate,
        periodEnd:sameDate ? row.periodEnd : null,
        confirmed:sameDate && row.confirmed,
        reportTime: verifiedEarningsSession(verified) ?? (sameDate ? row.reportTime : null),
        epsActual: (sameDate ? row.epsActual : null) ?? (sameDate && row.epsEstimate != null ? null : issuer.eps),
        epsEstimate: sameDate ? row.epsEstimate : null,
        revenueActual: (sameDate ? row.revenueActual : null) ?? (sameDate && row.revenueEstimate != null ? null : issuer.revenue),
        revenueEstimate: sameDate ? row.revenueEstimate : null,
        verified: verified ?? null,
        consensus: sameDate ? consensusAmounts(row, row.epsSource === row.revenueSource ? row.epsSource ?? "Earnings calendar consensus" : "Earnings calendar providers") : undefined,
      };
      const id = row.symbol + ":" + actualDate;
      if (!eventRows.has(id) || sameDate) eventRows.set(id, canonical);
    }
    for (const [key, verified] of cached) {
      const symbol = key.split(":")[0];
      if (!verified.reportDate || verified.reportDate < date || verified.reportDate > endDate) continue;
      const id = symbol + ":" + verified.reportDate;
      if (eventRows.has(id)) continue;
      const [record] = normalizeCalendar([{symbol,date:verified.reportDate,hour:verifiedEarningsSession(verified)}], date, endDate);
      const actuals = issuerCalendarActuals(verified);
      if (record) eventRows.set(id, {...record, epsActual:actuals.eps, revenueActual:actuals.revenue, verified});
    }
    rows = [...eventRows.values()];
    const calendarTotal=rows.length;
    const scoped = filterCalendar(rows,universeFilter,0);
    const excludedByUniverse=rows.length-scoped.length;
    // Use calendar + cached metadata immediately. Request quote/profile only on manual refresh,
    // in a small bounded batch. This must never trim the calendar itself.
    let enrichment=new Map<string,Enrichment>();
    if(body?.enrich===true && date===endDate && date===todayET() && FINNHUB_API_KEY){
      enrichment=await enrichFinnhub(scoped.slice(0,10).map(r=>r.symbol),FINNHUB_API_KEY,FMP_API_KEY??null);
    }
    rows=scoped.map(r=>{const q=enrichment.get(r.symbol);const px=q?.price??null,pc=q?.prevClose??null;
      return {...r,company:q?.name??r.company,marketCap:q?.marketCap??r.marketCap,currentPrice:px,previousClose:pc,quoteTime:q?.quoteTime??null,
        gapPct:px!==null&&pc!==null&&pc>0?Math.round((px-pc)/pc*10000)/100:null};});
    const filtered=filterCalendar(rows,null,minMarketCap);
    const source=sources.join(" + ");
    const enrichedAny=filtered.some(r=>r.marketCap!==null);
    const coverage={calendarTotal,excludedByUniverse,excludedByMarketCap:rows.length-filtered.length,
      unknownMarketCap:filtered.filter(r=>r.marketCap===null).length,source,fetchedAt:new Date().toISOString(),warnings};
    const order = (t: EarningsRow["reportTime"]) => t === "BMO" ? 0 : t === "DMH" ? 1 : t === "AMC" ? 2 : 3;
    filtered.sort((a, b) => a.date.localeCompare(b.date) || order(a.reportTime) - order(b.reportTime) || (b.marketCap ?? 0) - (a.marketCap ?? 0));

    return jsonResponse({
      date,
      endDate,
      total: filtered.length,
      universeFiltered: !!universeFilter,
      minMarketCap,
      source,
      enriched: enrichedAny,
      enrichmentSource: body?.enrich===true ? "cached + bounded refresh" : "cached metadata",
      coverage,
      rows: filtered,
    });
  } catch (e) {
    console.error("earnings-calendar error:", e);
    return jsonResponse({ error: e instanceof Error ? e.message : "internal_error" }, 500);
  }
});
