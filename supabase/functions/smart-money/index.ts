import { eventReleaseExhibit, extractIssuerAppearances, releaseWebcastLink } from "../_shared/issuerAppearances.ts";
import { htmlToText } from "../_shared/filingText.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { eq, ms, smartKeys, td } from "../_shared/smartSources.ts";
import {
  parseAnalysts, parseBrief, parseClusters, parseDarkDaily, parseDarkLevels, parseEvents, parseFlowLeaders, parseFundList, parseGamma,
  parseFamousFunds, parseInsiders, parseIpos, parseMovers, parseOwners, parseScreener, parseSectorFlows, parseShorts, parseSqueeze, parseUnusual, parseVolatility, filingIdentity, submissionEvents, type FilingEvent,
} from "../_shared/smartParse.ts";
import { nyNow } from "../_shared/usMarketDates.ts";
import { lastFinishedSession } from "../_shared/fillLogic.ts";
import { dueListKeys } from "../_shared/smartSchedule.ts";
import { SEC_UA, secCik } from "../_shared/secFundamentals.ts";
import { earningsReleaseExhibit } from "../_shared/earningsRelease.ts";
import { newsCatalyst } from "../_shared/chartNewsSignals.ts";

/**
 * smart-money — who is behind a stock and where big money is going.
 *   stock        { symbol, parts? } → funds, insiders, short interest + float, options + dark pool, analysts, last earnings call, 8-K events
 *                               (each part cached in smart_stocks for as long as it can change; every saved part is
 *                               returned, only `parts` are fetched when missing or old — the panel asks for the
 *                               Tradytics parts only when they are opened, since Tradytics allows 50 a day)
 *   lists                    → every whole-market list (13F, insider clusters, squeeze, options flow, dark pool, gamma, breadth…)
 *   refresh-lists            → background: refresh the lists that are due (Fill missing data)
 *   sponsorship  { symbols } → background: Equibles screener for up to 1,600 stocks, 200 per request
 *   short-interest           → background: FINRA short interest for the whole market (Massive), newest settlement
 */
// deno-lint-ignore-file no-explicit-any
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const H = 3600_000, D = 24 * H;
const dayAgo = (n: number) => new Date(Date.now() - n * D).toISOString().slice(0, 10);
const symOk = (s: string) => /^[A-Z][A-Z0-9.-]{0,9}$/.test(s);

// ---------------- one stock ----------------
type Part = "owners" | "insiders" | "shorts" | "options" | "analysts" | "brief" | "events";
/** How long each part stays fresh: fund filings are quarterly, insider filings daily, options change every session. */
const TTL: Record<Part, number> = { owners: 21 * D, insiders: 2 * D, shorts: 3 * D, options: 12 * H, analysts: 3 * D, brief: 21 * D, events: 1 * D };
const PARTS = Object.keys(TTL) as Part[];

async function fetchPart(sym: string, part: Part): Promise<unknown | null> {
  const s = encodeURIComponent(sym);
  switch (part) {
    case "owners": {
      const [o, a, m] = await Promise.all([eq(`/stocks/${s}/institutional-ownership?periods=8`), eq(`/stocks/${s}/institutional-activity?limit=8`), eq(`/stocks/${s}/ownership-summary`)]);
      return o || a ? parseOwners(o, a, m) : null;
    }
    case "insiders": {
      const [t, p] = await Promise.all([eq(`/stocks/${s}/insider-transactions?limit=60&startDate=${dayAgo(365)}`), eq(`/stocks/${s}/proposed-sales?limit=10&startDate=${dayAgo(120)}`)]);
      return t || p ? parseInsiders(t, p, nyNow().date) : null;
    }
    case "shorts": {
      const rows = await ms(`/stocks/v1/short-interest?ticker=${s}&limit=12&sort=settlement_date.desc`);
      const fl = await ms(`/stocks/vX/float?ticker=${s}`);
      return rows || fl ? parseShorts(rows, fl) : null;
    }
    case "options": {
      const [v, l] = await Promise.all([td("options/volatility", { symbol: sym }), td("darkpool/levels", { symbol: sym, window: 20, limit: 8 })]);
      return v || l ? { vol: v ? parseVolatility(v) : null, dark: l ? parseDarkLevels(l) : null } : null;
    }
    case "analysts": { const a = await td("fundamentals/analysts", { symbol: sym }); return a ? parseAnalysts(a) : null; }
    case "brief": {
      const [b, i] = await Promise.all([eq(`/stocks/${s}/earnings-briefs?limit=1`), eq(`/stocks/${s}/call-insights?limit=1`)]);
      return b ? parseBrief(b, i) ?? { none: true } : null;
    }
    case "events": {
      const cik = await secCik(sym).catch(() => null);
      const filter = cik == null ? `tickers=${s}` : `cik=${String(cik).padStart(10,"0")}`;
      const response = await ms(`/stocks/filings/8-K/vX/disclosures?${filter}&limit=24&sort=filing_date.desc`);
      const rows = parseEvents(response,{ symbol:sym,cik });
      if (rows.length || cik == null) return response ? { v:3, rows } : null;
      const sec = await fetch(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10,"0")}.json`, {
        headers: { "User-Agent":SEC_UA }, signal:AbortSignal.timeout(4_000),
      }).catch(() => null);
      if (!sec?.ok) { await sec?.body?.cancel().catch(() => {}); return null; }
      const data = await sec.json().catch(() => null);
      if (!data?.filings?.recent || Number(data.cik) !== cik) return null;
      return { v:3, rows:submissionEvents(cik,data.filings.recent,nyNow().date) };
    }
  }
}

/** 6-K reports carry no description in EDGAR's list: read the start of the document for its headline
 *  ("Nu Holdings Ltd. Reports Second Quarter 2026 Financial Results"), so results releases can be found. */
async function describeIssuerFilings(rows: FilingEvent[], documents: Map<string, string>) {
  const dated = [...rows].sort((a,b) => b.date.localeCompare(a.date));
  const recentReports = new Set([
    ...dated.filter(row => row.url && (row.category === "earnings_and_performance" || row.form === "6-K")).slice(0,4),
    ...dated.filter(row => row.url && row.publicUpdate && row.category !== "earnings_and_performance").slice(0,2),
  ]);
  const todo = rows.filter(row => row.url && (recentReports.has(row) || (!row.text && (row.form === "6-K" || row.category === "earnings_and_performance")))).slice(0,30);
  const named: Record<string,string> = { nbsp:" ", amp:"&", quot:'"', apos:"'", lt:"<", gt:">", mdash:"—", ndash:"–", rsquo:"’", lsquo:"‘", rdquo:"”", ldquo:"“", atilde:"ã", eacute:"é", aacute:"á", ccedil:"ç", otilde:"õ", iacute:"í", oacute:"ó", uacute:"ú" };
  const decode = (t: string) => t.replace(/&#(\d+);/g,(_,n) => { const c = Number(n); return c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : " "; })
    .replace(/&#x([0-9a-f]+);/gi,(_,n) => { const c = parseInt(n,16); return c > 31 && c <= 0x10ffff ? String.fromCodePoint(c) : " "; })
    .replace(/&([a-z]+);/gi,(_,n) => named[n.toLowerCase()] ?? " ");
  const lead = /\b(?:reports?|announc(?:e[sd]?|ing)|issued?|launch(?:es)?|completes?|enters?|receives?|appoints?|declares?|prices?)\b/i;
  const topic = /\b(?:results|acquisition|agreement|approv\w*|offering|dividend|guidance|outlook|license|merger|partnership)\b/i;
  const read = async (url: string, maxLength = 60_000) => {
    if (!/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d{18}\/[\w.-]+\.html?$/i.test(url)) return "";
    const response = await fetch(url,{headers:{"User-Agent":SEC_UA},signal:AbortSignal.timeout(4_000),redirect:"error"}).catch(() => null);
    if (response?.ok) return (await response.text().catch(() => "")).slice(0,maxLength);
    await response?.body?.cancel().catch(() => {});
    return "";
  };
  const describe = (html: string) => {
    const text = decode(html.replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi," ")
      .replace(/<\/(?:p|div|h[1-6]|tr)>|<br\b[^>]*>/gi,"\n").replace(/<[^>]+>/g," "))
      .replace(/^.{0,5000}?(?:Form 40-F|Form 20-F)[^.]{0,200}\./is,"").split(/\bSIGNATURES?\b/i)[0];
    const lines = text.split(/\n|(?<=[.!?])\s+(?=[A-Z])/).map(x => x.replace(/\s+/g," ").trim())
      .filter(x => x.length >= 14 && x.length <= 260 && !/assurance|auditor|forward-looking|may differ|resolution/i.test(x));
    return lines.find(x => newsCatalyst(x)?.label === "Earnings")
      ?? lines.find(x => /\b(?:(?:q[1-4]|(?:first|second|third|fourth) quarter|half.year|full.year)\b.{0,32}\b(?:financial )?results|financial results for the (?:quarter|half|year))\b/i.test(x) && !/\b(?:will|to report|trial|meeting|notice)\b/i.test(x))
      ?? lines.find(x => newsCatalyst(x) != null)
      ?? lines.find(x => lead.test(x) && topic.test(x))
      ?? text.replace(/\s+/g," ").split(/(?<=[.!?])\s+/).find(x => x.length <= 260 && lead.test(x) && topic.test(x)
        && !/assurance|auditor|forward-looking|may differ|resolution/i.test(x));
  };
  for (let i = 0; i < todo.length; i += 3) await Promise.all(todo.slice(i,i + 3).map(async row => {
    const url = documents.get(filingIdentity(row.url) ?? "") ?? row.url!;
    const html = await read(url);
    const pick = describe(html);
    const scanAppearances = recentReports.has(row);
    const exhibit = (!pick || scanAppearances) && (earningsReleaseExhibit(html) || (scanAppearances && eventReleaseExhibit(html)));
    const exhibitUrl = exhibit ? new URL(exhibit,url).href : null;
    const release = exhibitUrl ? await read(exhibitUrl,scanAppearances ? 420_000 : 60_000) : "";
    const headline = pick || (release ? describe(release) : undefined);
    if (headline) row.text = headline.slice(0,220);
    if (scanAppearances) {
      const source = { url:exhibitUrl && release ? exhibitUrl : url,source:"SEC-filed issuer release" };
      const events = extractIssuerAppearances(htmlToText(release || html),source,row.date);
      if (events.length) {
        if (events.length === 1) events[0].webcastUrl = releaseWebcastLink(release || html);
        row.appearances = events;
      }
    }
  }));
  return rows;
}

// Companies that moved their legal home get a new SEC registration (CIK); their earlier filings stay under the old one.
// Known moves, plus every ticker → CIK change seen from now on (saved in smart_lists "sec-cik-history:all").
const PREDECESSOR_CIKS: Record<string, number[]> = { NVGS: [1581804] }; // Navigator Holdings → Navigator Gas plc (England), Dec 2026
const CIK_HISTORY_KEY = "sec-cik-history:all";
async function earlierCiks(db: SupabaseClient, symbol: string, cik: number | null): Promise<number[]> {
  const { data } = await db.from("smart_lists").select("data").eq("key",CIK_HISTORY_KEY).maybeSingle();
  const seen: Record<string, number[]> = (data?.data as Record<string, number[]> | null) ?? {};
  const list = [...new Set([...(PREDECESSOR_CIKS[symbol] ?? []), ...(seen[symbol] ?? [])])];
  if (cik != null && !(seen[symbol] ?? []).includes(cik)) {
    // remember this ticker's current registration; a later change to it makes this one a predecessor
    seen[symbol] = [...(seen[symbol] ?? []), cik].slice(-5);
    await db.from("smart_lists").upsert({key:CIK_HISTORY_KEY,data:seen,as_of:nyNow().date,fetched_at:new Date().toISOString()},{onConflict:"key"});
  }
  return list.filter(x => x !== cik);
}

async function filingHistory(db: SupabaseClient, symbol: string, days: number) {
  const key = `chart-filing-history:v12:${symbol}:${days}`;
  const { data:saved } = await db.from("smart_lists").select("data,fetched_at").eq("key",key).maybeSingle();
  const to = nyNow().date, from = new Date(Date.parse(to) - (days - 1) * D).toISOString().slice(0,10);
  if (saved?.data?.to === to && Date.now() - Date.parse(saved.fetched_at) < (saved.data.limited ? H : D)) return saved.data;
  const cik = await secCik(symbol).catch(() => null);
  const filter = cik == null ? `tickers=${encodeURIComponent(symbol)}` : `cik=${String(cik).padStart(10,"0")}`;
  const payload = await ms(`/stocks/filings/8-K/vX/disclosures?${filter}&filing_date.gte=${from}&filing_date.lte=${to}&limit=150&sort=filing_date.desc`,false,4_000);
  let rows = parseEvents(payload,{symbol,cik}).filter(event => event.date >= from && event.date <= to);
  let covered = !!payload;
  let secComplete = false;
  const documents = new Map<string,string>();
  if (cik != null) {
    const response = await fetch(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10,"0")}.json`,{
      headers:{"User-Agent":SEC_UA},signal:AbortSignal.timeout(4_000),
    }).catch(() => null);
    if (response?.ok) {
      const data = await response.json().catch(() => null);
      if (data?.filings?.recent && Number(data.cik) === cik) {
        const supplemental = submissionEvents(cik,data.filings.recent,to,days,250).filter(event => event.date >= from);
        for (const row of supplemental) if (row.url) documents.set(filingIdentity(row.url)!,row.url);
        const publicUpdates = new Set(supplemental.filter(row => row.publicUpdate).map(row => filingIdentity(row.url)).filter(Boolean));
        for (const row of rows) if (publicUpdates.has(filingIdentity(row.url))) row.publicUpdate = true;
        const known = new Set(rows.map(row => filingIdentity(row.url)).filter(Boolean));
        rows.push(...supplemental.filter(event => !known.has(filingIdentity(event.url))));
        secComplete = supplemental.length < 250 && !data.filings.files?.some((file: { filingTo?: string }) => (file.filingTo ?? "") >= from);
        covered = true;
      }
    } else await response?.body?.cancel().catch(() => {});
  }
  // filings made under the company's earlier registration (same ticker, old CIK)
  for (const old of await earlierCiks(db,symbol,cik).catch(() => [])) {
    const response = await fetch(`https://data.sec.gov/submissions/CIK${String(old).padStart(10,"0")}.json`,{
      headers:{"User-Agent":SEC_UA},signal:AbortSignal.timeout(4_000),
    }).catch(() => null);
    if (!response?.ok) { await response?.body?.cancel().catch(() => {}); continue; }
    const data = await response.json().catch(() => null);
    if (!data?.filings?.recent || Number(data.cik) !== old) continue;
    const earlier = submissionEvents(old,data.filings.recent,to,days,250).filter(event => event.date >= from);
    const known = new Set(rows.map(row => filingIdentity(row.url)).filter(Boolean));
    for (const row of earlier) if (row.url) documents.set(filingIdentity(row.url)!,row.url);
    rows.push(...earlier.filter(event => !known.has(filingIdentity(event.url))));
    covered = true;
  }
  if (!covered && saved) return { ...saved.data,stale:true,limited:true };
  if (Array.isArray(saved?.data?.rows)) {
    const descriptions = new Map<string, string>(saved.data.rows.flatMap((row: FilingEvent) => row.url && row.text ? [[row.url,row.text]] : []));
    for (const row of rows) if (row.url && !row.text) row.text = descriptions.get(row.url) ?? row.text;
  }
  rows = await describeIssuerFilings(rows,documents);
  const undescribed = rows.filter(row => !row.text && (row.form === "6-K" || row.category === "earnings_and_performance")).length;
  const result = { rows,covered,to,undescribed,limited:!secComplete || !!payload?.next_url || undescribed > 0 };
  if (covered) await db.from("smart_lists").upsert({key,data:result,as_of:to,fetched_at:new Date().toISOString()},{onConflict:"key"});
  return result;
}

/** Returns every part that is saved; fetches only the parts in `fetchParts` that are missing or old. */
async function stock(db: SupabaseClient, sym: string, fetchParts: Part[]) {
  const want = PARTS;
  const { data: cached } = await db.from("smart_stocks").select("part, data, fetched_at").eq("symbol", sym);
  const have = new Map(((cached ?? []) as { part: Part; data: unknown; fetched_at: string }[]).map((r) => [r.part, r]));
  // parts saved before % owned / % of holding were added are fetched again once
  const outdated = (p: Part, d: unknown) => p === "owners" ? (d as { v?: number } | null)?.v !== 3
    : p === "events" ? (d as { v?: number } | null)?.v !== 3
    : p === "insiders" && (d as { v?: number } | null)?.v !== 2;
  const due = fetchParts.filter((p) => { const c = have.get(p); return !c || Date.now() - Date.parse(c.fetched_at) > TTL[p] || outdated(p, c.data); });
  const fresh = await Promise.all(due.map(async (p) => [p, await fetchPart(sym, p).catch(() => null)] as const));
  const now = new Date().toISOString();
  const save = fresh.filter(([, d]) => d != null).map(([part, data]) => ({ symbol: sym, part, data, fetched_at: now }));
  if (save.length) await db.from("smart_stocks").upsert(save, { onConflict: "symbol,part" });
  const out: Record<string, { data: unknown; fetchedAt: string; stale?: boolean } | null> = {};
  for (const p of want) {
    const f = fresh.find(([q]) => q === p)?.[1];
    const existing = have.get(p);
    const data = f ?? existing?.data;
    const validatedEvents = data as { v?: number; rows?: unknown[] } | null;
    if (data != null && (p !== "events" || validatedEvents?.v === 3 ||
      (validatedEvents?.v === 2 && validatedEvents.rows?.length))) {
      out[p] = { data: p === "events" ? (data as { rows: unknown }).rows : data,
        fetchedAt:f != null ? now : existing!.fetched_at, stale:f == null && due.includes(p) };
    }
    else out[p] = null;
  }
  const [{ data: sp }, { data: si }] = await Promise.all([
    db.from("sponsorship").select("*").eq("symbol", sym).maybeSingle(),
    db.from("short_interest").select("settlement_date, short_interest, days_to_cover").eq("symbol", sym).order("settlement_date", { ascending: false }).limit(1),
  ]);
  return { ok: true, symbol: sym, parts: out, sponsorship: sp ?? null, shortLatest: (si ?? [])[0] ?? null, keys: smartKeys() };
}

// ---------------- whole-market lists ----------------
type ListKey = "funds-top-buys" | "funds-new-positions" | "funds-most-new-holders" | "funds-sector-flows" | "insider-clusters" | "squeeze"
  | "flow-bullish" | "flow-bearish" | "flow-sectors" | "options-unusual" | "darkpool-daily" | "gamma-spy" | "gamma-qqq" | "breadth" | "themes" | "short-volume"
  | "ipos" | "funds-famous" | "movers";
/** How to fetch each list; when each is due lives in _shared/smartSchedule.ts. */
const LISTS: { key: ListKey; get: () => Promise<{ data: unknown; asOf: string | null } | null> }[] = [
  { key: "funds-top-buys", get: async () => { const j = await eq("/13f/market-activity?bucket=top-buys&limit=100", true); return j && { data: parseFundList(j), asOf: j.reportDate ?? null }; } },
  { key: "funds-new-positions", get: async () => { const j = await eq("/13f/market-activity?bucket=new-positions&limit=100", true); return j && { data: parseFundList(j), asOf: j.reportDate ?? null }; } },
  { key: "funds-most-new-holders", get: async () => { const j = await eq("/13f/most-held?sort=filersDelta&limit=100", true); return j && { data: parseFundList(j), asOf: j.reportDate ?? null }; } },
  { key: "funds-sector-flows", get: async () => { const j = await eq("/13f/flows?groupBy=sector", true); return j && { data: parseSectorFlows(j), asOf: j.reportDate ?? null }; } },
  { key: "insider-clusters", get: async () => { const j = await eq("/insider-sentiment-scores?clusterBuysOnly=true&limit=200", true); return j && { data: parseClusters(j), asOf: nyNow().date }; } },
  { key: "squeeze", get: async () => { const j = await eq("/short-squeeze-scores?limit=200&minMarketCap=300000000", true); return j && { data: parseSqueeze(j), asOf: j.settlementDate ?? null }; } },
  { key: "flow-bullish", get: async () => { const j = await td("options/flow/leaders", { direction: "bullish", limit: 100 }, true); return j && { data: parseFlowLeaders(j), asOf: j.meta?.date ?? null }; } },
  { key: "flow-bearish", get: async () => { const j = await td("options/flow/leaders", { direction: "bearish", limit: 100 }, true); return j && { data: parseFlowLeaders(j), asOf: j.meta?.date ?? null }; } },
  { key: "flow-sectors", get: async () => { const j = await td("options/flow/leaders", { by: "sector", limit: 20 }, true); return j && { data: parseFlowLeaders(j), asOf: j.meta?.date ?? null }; } },
  { key: "options-unusual", get: async () => { const j = await td("options/unusual", { limit: 200, min_premium: 250000 }, true); return j && { data: parseUnusual(j), asOf: j.meta?.date ?? null }; } },
  { key: "darkpool-daily", get: async () => { const j = await td("darkpool/daily", { limit: 200 }, true); return j && { data: parseDarkDaily(j), asOf: j.meta?.date ?? null }; } },
  { key: "gamma-spy", get: async () => { const j = await td("options/exposure", { symbol: "SPY", limit: 1 }, true); return j?.data && { data: parseGamma(j), asOf: j.data.date ?? null }; } },
  { key: "gamma-qqq", get: async () => { const j = await td("options/exposure", { symbol: "QQQ", limit: 1 }, true); return j && { data: parseGamma(j), asOf: j.data?.date ?? null }; } },
  { key: "breadth", get: async () => { const j = await td("market/breadth", {}, true); return j?.data && { data: { up: j.data.up, down: j.data.down, total: j.data.total, strongUp: j.data.strong_up, strongDown: j.data.strong_down, equalWeight: j.data.equal_weight_change_pct, capWeight: j.data.cap_weight_change_pct }, asOf: String(j.meta?.as_of ?? "").slice(0, 10) || null }; } },
  { key: "themes", get: async () => {
    const j = await td("market/sectors", { type: "theme", limit: 50 }, true);
    const rows = ((j?.data ?? []) as any[]).map((t) => ({ name: t.name, basket: t.basket ?? [], change: t.change_pct ?? null, w1: t.return_1w_pct ?? null, m1: t.return_1m_pct ?? null, m3: t.return_3m_pct ?? null, ytd: t.return_ytd_pct ?? null, up: t.members_up ?? null, down: t.members_down ?? null }));
    return rows.length ? { data: { rows }, asOf: j.meta?.date ?? null } : null;
  } },
  { key: "short-volume", get: async () => shortVolume() },
  // IPOs listed in the last 14 months (lock-ups end about 6 months after listing)
  { key: "ipos", get: async () => { const j = await ms(`/vX/reference/ipos?listing_date.gte=${dayAgo(425)}&order=desc&sort=listing_date&limit=1000`, true); const rows = j ? parseIpos(j) : []; return rows.length ? { data: { rows }, asOf: nyNow().date } : null; } },
  { key: "funds-famous", get: async () => { const j = await td("disclosures/funds", { limit: 50 }, true); const rows = j ? parseFamousFunds(j) : []; return rows.length ? { data: { rows }, asOf: j.meta?.as_of_date ?? null } : null; } },
  { key: "movers", get: async () => { const j = await td("insights/movers", { limit: 50 }, true); const rows = j ? parseMovers(j) : []; return rows.length ? { data: { rows }, asOf: String(j.meta?.as_of ?? "").slice(0, 10) || nyNow().date } : null; } },
];

/** Whole-market short-volume ratio for the last session (Massive, one request), plus the per-stock ratios. */
async function shortVolume() {
  const date = lastFinishedSession();
  const j = await ms(`/stocks/v1/short-volume?date=${date}&limit=50000`, true);
  const rows = (j?.results ?? []) as { ticker: string; short_volume: number; total_volume: number }[];
  if (!rows.length) return null;
  let sv = 0, tv = 0;
  const by: Record<string, number> = {};
  for (const r of rows) { if (r.total_volume > 0) { sv += r.short_volume; tv += r.total_volume; if (r.total_volume >= 200_000) by[r.ticker] = Math.round((r.short_volume / r.total_volume) * 1000) / 10; } }
  return { data: { date, marketRatio: tv ? Math.round((sv / tv) * 1000) / 10 : null, bySymbol: by }, asOf: date };
}

async function lists(db: SupabaseClient) {
  const { data } = await db.from("smart_lists").select("key, data, as_of, fetched_at").not("key", "like", "%:%");
  return { ok: true, lists: Object.fromEntries(((data ?? []) as any[]).map((r) => [r.key, { data: r.data, asOf: r.as_of, fetchedAt: r.fetched_at }])), keys: smartKeys() };
}

async function dueLists(db: SupabaseClient) {
  const { data } = await db.from("smart_lists").select("key, as_of, fetched_at");
  return dueListKeys((data ?? []) as any[], smartKeys());
}

async function refreshLists(db: SupabaseClient) {
  const started = Date.now();
  const due = await dueLists(db);
  const done: string[] = [], failed: string[] = [];
  for (const key of due) {
    if (Date.now() - started > 50_000) break;
    const r = await LISTS.find((l) => l.key === key)!.get().catch(() => null);
    if (!r) { failed.push(key); continue; }
    await db.from("smart_lists").upsert({ key, data: r.data, as_of: r.asOf, fetched_at: new Date().toISOString() }, { onConflict: "key" });
    done.push(key);
  }
  return { ok: true, done, failed, left: due.length - done.length - failed.length, ms: Date.now() - started };
}

// ---------------- sponsorship for the RS list ----------------
async function sponsorship(db: SupabaseClient, symbols: string[]) {
  const started = Date.now();
  const list = [...new Set(symbols.map((s) => s.toUpperCase()).filter(symOk))].slice(0, 800);
  let saved = 0, asked = 0; const notFound: string[] = [];
  for (let i = 0; i < list.length; i += 200) {
    if (Date.now() - started > 50_000) break;
    const chunk = list.slice(i, i + 200);
    const j = await eq(`/screener/stocks?tickers=${encodeURIComponent(chunk.join(","))}&limit=200`, true);
    if (!j) break;
    asked += chunk.length;
    const { rows, notFound: nf } = parseScreener(j);
    notFound.push(...nf);
    const now = new Date().toISOString();
    // stocks Equibles doesn't cover get an empty row, so they aren't asked again every day
    const empty = chunk.filter((s) => !rows.some((r) => r.symbol === s)).map((symbol) => ({ symbol, fetched_at: now }));
    const { error } = await db.from("sponsorship").upsert([...rows.map((r) => ({ ...r, fetched_at: now })), ...empty], { onConflict: "symbol" });
    if (!error) saved += rows.length;
  }
  return { ok: true, asked, saved, notFound: notFound.length, ms: Date.now() - started };
}

// ---------------- short interest for the whole market ----------------
async function shortInterest(db: SupabaseClient) {
  const started = Date.now();
  const head = await ms("/stocks/v1/short-interest?limit=1&sort=settlement_date.desc", true);
  const date: string | undefined = head?.results?.[0]?.settlement_date;
  if (!date) return { ok: true, saved: 0, note: "no answer" };
  const { count } = await db.from("short_interest").select("symbol", { count: "exact", head: true }).eq("settlement_date", date);
  if ((count ?? 0) > 1000) return { ok: true, date, saved: 0, note: "already saved" };
  let url: string | null = `/stocks/v1/short-interest?settlement_date=${date}&limit=50000`, saved = 0, pages = 0;
  while (url && pages < 4 && Date.now() - started < 100_000) {
    const j = await ms(url, true, 60_000);
    if (!j) break;
    pages++;
    const rows = ((j.results ?? []) as any[]).filter((r) => r.ticker && r.short_interest != null)
      .map((r) => ({ symbol: String(r.ticker).toUpperCase(), settlement_date: r.settlement_date, short_interest: Math.round(r.short_interest), avg_daily_volume: r.avg_daily_volume != null ? Math.round(r.avg_daily_volume) : null, days_to_cover: r.days_to_cover ?? null }));
    for (let i = 0; i < rows.length; i += 1000) { const { error } = await db.from("short_interest").upsert(rows.slice(i, i + 1000), { onConflict: "symbol,settlement_date" }); if (!error) saved += Math.min(1000, rows.length - i); }
    url = j.next_url ?? null;
  }
  // keep a year
  await db.from("short_interest").delete().lt("settlement_date", dayAgo(400));
  return { ok: true, date, saved, pages, ms: Date.now() - started };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const db = createClient(SB_URL, SB_KEY);
  try {
    const body = await req.json().catch(() => ({})) as { action?: string; symbol?: string; parts?: string[]; symbols?: string[]; days?: number };
    const action = body.action ?? "lists";
    let result: unknown;
    if (action === "stock") {
      const sym = String(body.symbol ?? "").toUpperCase();
      if (!symOk(sym)) return json({ ok: false, error: "bad symbol" }, 400);
      // an empty list = only what is saved (no requests), e.g. while walking a list in the chart view
      const want = (Array.isArray(body.parts) ? body.parts.filter((p) => (PARTS as string[]).includes(p)) : PARTS) as Part[];
      return json(await stock(db, sym, want));
    }
    if (action === "chart-filing-history") {
      const symbol = typeof body.symbol === "string" ? body.symbol.toUpperCase() : "";
      if (!symOk(symbol)) return json({ok:false,error:"Invalid ticker"},400);
      const days = [183,365,730].includes(Number(body.days)) ? Number(body.days) : 365;
      const [history, archive] = await Promise.all([
        filingHistory(db,symbol,days),
        db.from("smart_lists").select("data").eq("key","chart-verified-issuer-events:" + symbol).maybeSingle(),
      ]);
      return json({ ...history, appearances:Array.isArray(archive.data?.data?.events) ? archive.data.data.events : [] });
    }
    if (action === "lists") return json(await lists(db));
    if (action === "refresh-lists") result = await refreshLists(db);
    else if (action === "sponsorship") result = await sponsorship(db, body.symbols ?? []);
    else if (action === "short-interest") result = await shortInterest(db);
    else return json({ ok: false, error: "unknown action" }, 400);
    console.log("smart-money " + action + " " + JSON.stringify(result));
    return json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("smart-money", msg);
    return json({ ok: false, error: msg, setupNeeded: /smart_|sponsorship|short_interest|share_float|does not exist|schema cache/i.test(msg) }, 500);
  }
});
