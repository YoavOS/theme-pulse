// Top movers & catalysts: the day's biggest moving stocks per session and the reason for each move,
// the market-wide news behind the day (drivers), and the "ripple" of a catalyst to related stocks.
//   { action: "get", date? }            saved day + drivers + days with data (no outside calls)
//   { action: "refresh", minCap? }      today: movers (Tradytics, 3 requests) + earnings + company news (Finnhub)
//   { action: "write", date? }          the AI writes catalysts for one batch of rows still missing one
//   { action: "drivers", force? }       market-wide news (incl. non-listed companies, policy, macro), cached 20 min
//   { action: "ripple", symbol, date? } related stocks: why linked, moving now, how they moved on past reports
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { sessionMoves, sessionNow, peerEvidence, pathFrom, reactionIndex, type Bar, type Session } from "../_shared/moversLogic.ts";
import { td } from "../_shared/smartSources.ts";
import { nyNow, isTradingDay, prevTradingDay } from "../_shared/usMarketDates.ts";
import { extractJson, hasAnyLlm, llmFetch } from "../_shared/llm.ts";
import { tradyticsHistory } from "../_shared/tradytics.ts";
import { paceApi } from "../_shared/apiBudget.ts";

type CatType = "EARNINGS" | "GUIDANCE" | "ANALYST" | "DEAL" | "INDEX" | "FDA" | "OFFERING" | "PRODUCT" | "SECTOR" | "MACRO" | "NO NEWS";
interface Source { title: string; url: string | null; source: string | null; time: string | null }
interface Earn { date: string; time: string | null; epsA: number | null; epsE: number | null; revA: number | null; revE: number | null }
export interface MoverRow {
  symbol: string; name: string | null; chg: number; price: number | null; marketCap: number | null; sector: string | null; industry: string | null;
  rvol: number | null; rs: number | null; stage: number | null; inRs: boolean; spark: number[];
  sentiment: "Bullish" | "Bearish"; type: CatType | null; catalyst: string | null; sources: Source[]; earnings: Earn | null;
  search: boolean; at: string;
}
interface Day { date: string; updatedAt: string | null; sessions: Record<Session, MoverRow[]> }
interface Driver { title: string; summary: string; tone: "positive" | "negative" | "mixed"; affects: string[]; tickers: string[]; sources: Source[] }
interface Drivers { date: string; at: string; items: Driver[] }

const SB_URL = Deno.env.get("SUPABASE_URL")!, SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, FINNHUB = Deno.env.get("FINNHUB_API_KEY") ?? "";
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const MIN_MOVE = 3, MIN_GAP_MS = 10 * 60_000;
const SESSIONS: Session[] = ["pre", "regular", "post"];
const TYPES: CatType[] = ["EARNINGS", "GUIDANCE", "ANALYST", "DEAL", "INDEX", "FDA", "OFFERING", "PRODUCT", "SECTOR", "MACRO", "NO NEWS"];
const day10 = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function getList<T>(db: SupabaseClient, key: string): Promise<T | null> {
  const { data } = await db.from("smart_lists").select("data").eq("key", key).maybeSingle();
  return (data?.data as T) ?? null;
}
const putList = (db: SupabaseClient, key: string, data: unknown, asOf: string) =>
  db.from("smart_lists").upsert({ key, data, as_of: asOf, fetched_at: new Date().toISOString() }, { onConflict: "key" });
const loadDay = async (db: SupabaseClient, date: string): Promise<Day> =>
  (await getList<Day>(db, `catalysts:${date}`)) ?? { date, updatedAt: null, sessions: { pre: [], regular: [], post: [] } };
async function days(db: SupabaseClient) {
  const { data } = await db.from("smart_lists").select("key").like("key", "catalysts:%");
  return ((data ?? []) as { key: string }[]).map((r) => r.key.slice(10)).sort();
}

// ---------------- Finnhub ----------------
async function fh(path: string): Promise<any | null> {
  if (!FINNHUB || !(await paceApi("finnhub", false, 8_000))) return null;
  const r = await fetch(`https://finnhub.io/api/v1/${path}${path.includes("?") ? "&" : "?"}token=${FINNHUB}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!r?.ok) { await r?.body?.cancel().catch(() => {}); return null; }
  return r.json().catch(() => null);
}
async function companyNews(symbol: string, from: string, to: string): Promise<{ src: Source; text: string }[]> {
  const j = await fh(`company-news?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}`);
  return ((Array.isArray(j) ? j : []) as any[]).slice(0, 8).map((n) => ({
    src: { title: String(n.headline ?? ""), url: n.url ?? null, source: n.source ?? null, time: n.datetime ? new Date(n.datetime * 1000).toISOString() : null },
    text: `- [${n.datetime ? new Date(n.datetime * 1000).toISOString().slice(0, 16) : ""}] ${n.headline ?? ""}${n.summary ? ` — ${String(n.summary).slice(0, 300)}` : ""}`,
  }));
}
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

/** Earnings reported yesterday or today for these symbols (the app's own earnings calendar). */
async function earningsFor(symbols: string[], today: string): Promise<Map<string, Earn>> {
  const out = new Map<string, Earn>();
  if (!symbols.length) return out;
  const r = await fetch(`${SB_URL}/functions/v1/earnings-calendar`, { method: "POST", headers: { Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ date: prevTradingDay(today), endDate: today, minMarketCap: 0, universe: symbols }), signal: AbortSignal.timeout(25_000) }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  for (const e of (j?.rows ?? []) as any[]) {
    // yesterday counts only after the close; today before the open or during the day
    if (e.date !== today && e.reportTime === "BMO") continue;
    out.set(e.symbol, { date: e.date, time: e.reportTime ?? null, epsA: num(e.epsActual), epsE: num(e.epsEstimate), revA: num(e.revenueActual), revE: num(e.revenueEstimate) });
  }
  return out;
}

// ---------------- refresh: the movers ----------------
async function refresh(db: SupabaseClient, minCap: number) {
  const now = nyNow(), date = now.date, live = sessionNow(now.mins);
  const day = await loadDay(db, date);
  if (!isTradingDay(date) || !live) return { day, note: "The market is closed now; showing the last saved list." };
  if (day.updatedAt && Date.now() - Date.parse(day.updatedAt) < MIN_GAP_MS) return { day, note: "Updated less than 10 minutes ago." };

  const params = { sort: "change_pct", kind: "stock", min_market_cap_usd: minCap, limit: 40 };
  const up = await td("stocks/snapshot", { ...params, order: "desc" }, true), down = await td("stocks/snapshot", { ...params, order: "asc" }, true);
  const snap = [...(up?.data ?? []), ...(down?.data ?? [])] as Record<string, unknown>[];
  if (!snap.length) return { day, note: "Couldn't reach the market data (Tradytics may be at its daily limit)." };
  const info = new Map(snap.map((r) => [String(r.symbol).toUpperCase(), r]));
  const symbols = [...info.keys()].filter((s) => Math.abs(num(info.get(s)!.change_pct) ?? 0) >= MIN_MOVE).slice(0, 60);
  const quotes = symbols.length ? await td("stocks/quotes", { symbol: symbols.join(",") }, true) : null;
  const qBy = new Map(((quotes?.data ?? []) as Record<string, unknown>[]).map((q) => [String(q.symbol).toUpperCase(), q]));

  // the app's own data about each stock
  const since = day10(Date.now() - 20 * 86400_000);
  const [cls, rsu, stg, bars, earn] = await Promise.all([
    db.from("ticker_classification").select("symbol, industry, sub_industry, sector, company_name").in("symbol", symbols),
    db.from("qualified_rs_universe").select("symbol, rs_overall").not("rs_overall", "is", null).limit(20000),
    db.from("stock_stages").select("symbol, stage").in("symbol", symbols),
    db.from("daily_bars").select("symbol, d, c").in("symbol", symbols).gte("d", since).order("d"),
    earningsFor(symbols, date),
  ]);
  const clsBy = new Map(((cls.data ?? []) as any[]).map((r) => [r.symbol, r]));
  // RS rating 1–99: the stock's rank across the whole universe (as RS Alpha shows it)
  const ranked = ((rsu.data ?? []) as any[]).map((r) => ({ s: r.symbol as string, v: Number(r.rs_overall) })).filter((r) => Number.isFinite(r.v)).sort((a, b) => a.v - b.v);
  const rsBy = new Map(ranked.map((r, i) => [r.s, ranked.length > 1 ? Math.round(1 + (98 * i) / (ranked.length - 1)) : 50]));
  const stBy = new Map(((stg.data ?? []) as any[]).map((r) => [r.symbol, r.stage as number]));
  const closes = new Map<string, number[]>();
  for (const b of (bars.data ?? []) as any[]) if (b.d < date) closes.set(b.symbol, [...(closes.get(b.symbol) ?? []), Number(b.c)]);

  // company news, last 2 days (Finnhub, 60 a minute)
  const from = day10(Date.now() - 2 * 86400_000), to = day10(Date.now());
  const old = new Map(SESSIONS.flatMap((s) => day.sessions[s].map((x) => [x.symbol, x] as const)));
  const needNews = symbols.filter((s) => !(old.get(s)?.sources.length));
  const news = await pool(needNews, 6, (s) => companyNews(s, from, to));
  const newsBy = new Map(needNews.map((s, i) => [s, news[i]]));

  const at = new Date().toISOString();
  const fresh: Record<Session, MoverRow[]> = { pre: [], regular: [], post: [] };
  for (const s of symbols) {
    const r = info.get(s)!, q = qBy.get(s), o = old.get(s), c = clsBy.get(s);
    const moves: Partial<Record<Session, number>> = q ? sessionMoves(q) : { [live]: num(r.change_pct) ?? undefined };
    const price = num(q?.price) ?? num(r.price);
    const spark = [...(closes.get(s) ?? []).slice(-9), ...(price ? [price] : [])];
    for (const ses of SESSIONS) {
      const chg = moves[ses];
      if (chg == null || Math.abs(chg) < MIN_MOVE) continue;
      fresh[ses].push({
        symbol: s, name: (r.name as string) ?? c?.company_name ?? null, chg: Math.round(chg * 100) / 100, price, marketCap: num(r.market_cap_usd),
        sector: (r.sector as string) ?? c?.sector ?? null, industry: c?.sub_industry ?? c?.industry ?? (r.industry as string) ?? null,
        rvol: num(q?.relative_volume) ?? num(r.relative_volume), rs: rsBy.get(s) ?? null, stage: stBy.get(s) ?? null, inRs: rsBy.has(s), spark,
        sentiment: chg >= 0 ? "Bullish" : "Bearish", type: null, catalyst: null,
        sources: newsBy.get(s)?.map((n) => n.src) ?? o?.sources ?? [], earnings: earn.get(s) ?? o?.earnings ?? null, search: false, at,
      });
    }
  }
  // finished sessions keep what they had; the live one is replaced; a catalyst is kept unless the move flipped
  const sessions: Record<Session, MoverRow[]> = { pre: [], regular: [], post: [] };
  for (const ses of SESSIONS) {
    const prev = new Map(day.sessions[ses].map((x) => [x.symbol, x]));
    const merged = new Map<string, MoverRow>();
    if (ses !== live) for (const x of day.sessions[ses]) merged.set(x.symbol, x);
    for (const x of fresh[ses]) {
      const p = prev.get(x.symbol), keep = p && Math.sign(p.chg) === Math.sign(x.chg);
      merged.set(x.symbol, { ...x, catalyst: keep ? p.catalyst : null, type: keep ? p.type : null, search: keep ? p.search : false });
    }
    sessions[ses] = [...merged.values()].sort((a, b) => b.chg - a.chg);
  }
  // news text kept for the writer (not shown): a separate list so the day stays small
  const texts = (await getList<Record<string, string[]>>(db, `catalysts-news:${date}`)) ?? {};
  for (const [s, n] of newsBy) texts[s] = n.map((x) => x.text);
  await putList(db, `catalysts-news:${date}`, texts, date);
  const next: Day = { date, updatedAt: at, sessions };
  await putList(db, `catalysts:${date}`, next, date);
  return { day: next, note: null };
}

// ---------------- write: catalysts, one batch per call ----------------
const evidence = (x: MoverRow, texts: string[]) => {
  const e = x.earnings, f = (a: number | null, b: number | null, money: boolean) => a == null ? "n/a" : `${money ? "$" : ""}${a}${b != null ? ` vs estimate ${money ? "$" : ""}${b}` : ""}`;
  return [
    e ? `- EARNINGS reported ${e.date} ${e.time ?? ""}: EPS ${f(e.epsA, e.epsE, true)}; revenue ${f(e.revA, e.revE, true)}` : "",
    ...texts.slice(0, 7),
  ].filter(Boolean);
};
const SYS = (drivers: Drivers | null) => [
  "You explain why stocks moved, for a trader's dashboard. For EACH stock write 1–2 plain sentences (max ~45 words) naming the specific catalyst,",
  "using ONLY the evidence given (earnings numbers, news, and the market-wide drivers below). Quote figures exactly as given; for earnings, say whether EPS and revenue beat or missed and by how much if known.",
  "Wrap each key figure in braces with a sign for its meaning to the company: {+$293.6 million} for good, {-$22 billion} for bad.",
  "If no company-specific news explains it but a market-wide driver plausibly does — ONLY when the stock's industry is in the part of the market that driver moves (e.g. news about OpenAI for AI/semiconductor/cloud stocks, a rates headline for banks/homebuilders) — say that and name the driver, type SECTOR or MACRO. Don't use a driver for unrelated stocks; that is NO NEWS.",
  "If nothing explains it, say so honestly ('No company-specific catalyst was found in today's news.') with type NO NEWS. Never give buy/sell/hold advice or price predictions.",
  `type is one of: ${TYPES.join(", ")}.`,
  'Answer JSON only: {"items":[{"symbol":"GTLB","type":"EARNINGS","catalyst":"..."}]}',
  drivers?.items.length ? `\nMARKET-WIDE DRIVERS TODAY:\n${drivers.items.map((d) => `- ${d.title}: ${d.summary} (affects: ${d.affects.join(", ")}${d.tickers.length ? `; ${d.tickers.join(", ")}` : ""})`).join("\n")}` : "",
].join("\n");
function readItems(content: string) {
  try { return ((JSON.parse(extractJson(content))?.items ?? []) as any[]).filter((i) => i?.symbol && typeof i.catalyst === "string"); } catch { return []; }
}

async function write(db: SupabaseClient, date: string) {
  const day = await loadDay(db, date);
  const drivers = await getList<Drivers>(db, `drivers:${date}`);
  const texts = (await getList<Record<string, string[]>>(db, `catalysts-news:${date}`)) ?? {};
  const rows = SESSIONS.flatMap((s) => day.sessions[s].map((x) => ({ x, s })));
  const todo = rows.filter(({ x }) => !x.catalyst);
  if (!todo.length || !hasAnyLlm()) return { day, left: 0 };
  const sesName = { pre: "pre-market", regular: "the regular session", post: "after hours" };
  // one batch from the news; stocks it can't explain are searched on the web (Gemini + Google Search)
  const batch = todo.filter(({ x }) => !x.search).slice(0, 12);
  if (batch.length) {
    const user = batch.map(({ x, s }) => `### ${x.symbol}${x.name ? ` (${x.name})` : ""}${x.industry ? ` · ${x.industry}` : ""} — ${x.chg >= 0 ? "+" : ""}${x.chg.toFixed(2)}% in ${sesName[s]}\n${evidence(x, texts[x.symbol] ?? []).join("\n") || "(no company news found)"}`).join("\n\n");
    const r = await llmFetch({ model: "openai/gpt-oss-120b", reasoning_effort: "low", temperature: 0.2, max_tokens: 5000, response_format: { type: "json_object" },
      messages: [{ role: "system", content: SYS(drivers) }, { role: "user", content: user }] }, { task: "fast", label: "movers-catalysts" }).catch(() => null);
    const items = r?.ok ? readItems((await r.json())?.choices?.[0]?.message?.content ?? "") : [];
    const by = new Map(items.map((i) => [String(i.symbol).toUpperCase(), i]));
    for (const { x } of batch) {
      const it = by.get(x.symbol);
      const type = TYPES.includes(it?.type) ? it.type as CatType : null;
      // nothing in the news → try a web search next round instead of keeping "no news"
      if (!it || type === "NO NEWS") { x.search = true; continue; }
      x.catalyst = it.catalyst.trim(); x.type = type;
    }
  } else {
    const group = todo.filter(({ x }) => x.search).slice(0, 6);
    const user = `Today is ${date} (New York). For each stock below, search the web for why it moved today and answer in the format described.\n` +
      group.map(({ x, s }) => `- ${x.symbol}${x.name ? ` (${x.name})` : ""}: ${x.chg >= 0 ? "+" : ""}${x.chg.toFixed(2)}% in ${sesName[s]}`).join("\n");
    const r = await llmFetch({ model: "google/gemini-3-flash-preview", temperature: 0.2, response_format: { type: "json_object" },
      messages: [{ role: "system", content: SYS(drivers) + "\nOnly report what you found in today's or yesterday's sources; if you found nothing specific, use type NO NEWS." }, { role: "user", content: user }] },
      { task: "grounded", label: "movers-catalysts-search" }).catch(() => null);
    const body = r?.ok ? await r.json() : null;
    const by = new Map(readItems(body?.choices?.[0]?.message?.content ?? "").map((i) => [String(i.symbol).toUpperCase(), i]));
    const web: Source[] = ((body?.sources ?? []) as any[]).slice(0, 4).map((s) => ({ title: s.title ?? "Web source", url: s.url ?? null, source: "web search", time: null }));
    for (const { x } of group) {
      const it = by.get(x.symbol);
      x.catalyst = it?.catalyst?.trim() || "No company-specific catalyst was found in today's news or a web search.";
      x.type = TYPES.includes(it?.type) ? it.type : "NO NEWS";
      if (it && x.sources.length < 2) x.sources = [...x.sources, ...web].slice(0, 6);
    }
  }
  await putList(db, `catalysts:${date}`, day, date);
  return { day, left: SESSIONS.flatMap((s) => day.sessions[s]).filter((x) => !x.catalyst).length };
}

// ---------------- drivers: market-wide news ----------------
async function drivers(db: SupabaseClient, force: boolean) {
  const date = nyNow().date, key = `drivers:${date}`;
  const have = await getList<Drivers>(db, key);
  if (have && !force && Date.now() - Date.parse(have.at) < 20 * 60_000) return have;
  if (!hasAnyLlm()) return have;
  const general = await fh("news?category=general");
  const cutoff = Date.now() / 1000 - 18 * 3600;
  const heads = ((Array.isArray(general) ? general : []) as any[]).filter((n) => n.datetime >= cutoff).slice(0, 60)
    .map((n) => `- [${new Date(n.datetime * 1000).toISOString().slice(11, 16)}Z] ${n.headline} (${n.source})${n.summary ? ` — ${String(n.summary).slice(0, 200)}` : ""}`);
  const sys = [
    "You brief a US stock trader on the news that moves the WHOLE market or big parts of it today: futures, sectors and themes (like the AI trade).",
    "Include news about private companies (e.g. OpenAI, Anthropic, SpaceX), central banks and rates, economic data, policy/tariffs/regulation, geopolitics, commodities, and mega-cap news that spills over.",
    "Search the web for today's market news as well as using the headlines given. Pick the 3–6 most important drivers, newest first.",
    'Answer JSON only: {"items":[{"title":"short headline","summary":"1–2 sentences: what happened and which part of the market it moves","tone":"positive|negative|mixed","affects":["AI trade","semiconductors"],"tickers":["NVDA","ORCL"]}]}',
    "Never give buy/sell advice or predictions.",
  ].join("\n");
  const r = await llmFetch({ model: "google/gemini-3-flash-preview", temperature: 0.2, response_format: { type: "json_object" },
    messages: [{ role: "system", content: sys }, { role: "user", content: `Today is ${date} (New York time ${String(Math.floor(nyNow().mins / 60)).padStart(2, "0")}:${String(nyNow().mins % 60).padStart(2, "0")}).\nHEADLINES (Finnhub, last 18 hours):\n${heads.join("\n") || "(none)"}` }] },
    { task: "grounded", label: "movers-drivers" }).catch(() => null);
  const body = r?.ok ? await r.json() : null;
  let items: Driver[] = [];
  try {
    const web: Source[] = ((body?.sources ?? []) as any[]).slice(0, 6).map((s) => ({ title: s.title ?? "Web source", url: s.url ?? null, source: "web search", time: null }));
    items = ((JSON.parse(extractJson(body?.choices?.[0]?.message?.content ?? "{}"))?.items ?? []) as any[]).filter((d) => d?.title).slice(0, 6).map((d) => ({
      title: String(d.title), summary: String(d.summary ?? ""), tone: ["positive", "negative", "mixed"].includes(d.tone) ? d.tone : "mixed",
      affects: (Array.isArray(d.affects) ? d.affects : []).map(String).slice(0, 4), tickers: (Array.isArray(d.tickers) ? d.tickers : []).map((t: unknown) => String(t).toUpperCase()).slice(0, 6), sources: web,
    }));
  } catch { /* keep the old list */ }
  if (!items.length) return have;
  const next: Drivers = { date, at: new Date().toISOString(), items };
  await putList(db, key, next, date);
  return next;
}

// ---------------- ripple: related stocks ----------------
async function ripple(db: SupabaseClient, symbol: string) {
  const date = nyNow().date, key = `ripple:${symbol}`;
  const have = await getList<any>(db, key);
  if (have && have.date === date && Date.now() - Date.parse(have.at) < 15 * 60_000) return have;
  const [{ data: me }, { data: themes }] = await Promise.all([
    db.from("ticker_classification").select("symbol, sub_industry, industry, sector").eq("symbol", symbol).maybeSingle(),
    db.from("theme_tickers").select("theme_id, themes(name)").eq("ticker_symbol", symbol),
  ]);
  const links = new Map<string, Set<string>>();
  const add = (s: string, why: string) => { s = s.toUpperCase(); if (s === symbol || !/^[A-Z.]{1,6}$/.test(s)) return; links.set(s, (links.get(s) ?? new Set()).add(why)); };
  const themeIds = ((themes ?? []) as any[]).map((t) => t.theme_id);
  const themeName = new Map(((themes ?? []) as any[]).map((t) => [t.theme_id, t.themes?.name ?? "theme"]));
  if (themeIds.length) {
    const { data } = await db.from("theme_tickers").select("ticker_symbol, theme_id").in("theme_id", themeIds).limit(400);
    for (const r of (data ?? []) as any[]) add(r.ticker_symbol, `${themeName.get(r.theme_id)} theme`);
  }
  if (me?.sub_industry || me?.industry) {
    const col = me.sub_industry ? "sub_industry" : "industry";
    const { data } = await db.from("ticker_classification").select("symbol").eq(col, me[col]).limit(300);
    for (const r of (data ?? []) as any[]) add(r.symbol, "same industry");
  }
  const peers = await fh(`stock/peers?symbol=${encodeURIComponent(symbol)}`);
  for (const p of (Array.isArray(peers) ? peers : []) as string[]) add(p, "close peer");
  // keep the best-linked stocks that the app tracks, biggest first
  const cands = [...links.keys()];
  const { data: uni } = cands.length ? await db.from("qualified_rs_universe").select("symbol, market_cap, company_name").in("symbol", cands) : { data: [] };
  const cap = new Map(((uni ?? []) as any[]).map((u) => [u.symbol, Number(u.market_cap) || 0]));
  const pick = cands.filter((s) => cap.has(s)).sort((a, b) => links.get(b)!.size - links.get(a)!.size || cap.get(b)! - cap.get(a)!).slice(0, 10);

  // past reports and daily closes
  const hist = await tradyticsHistory(db, symbol, date).catch(() => null) as any;
  const reports = (((hist?.rows ?? []) as any[]).filter((r) => r.date < date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8)).map((r) => ({ date: r.date, hour: r.hour ?? null }));
  const oldest = reports.at(-1)?.date ?? day10(Date.now() - 800 * 86400_000);
  const since = day10(Date.parse(oldest) - 10 * 86400_000);
  const { data: barRows } = await db.from("daily_bars").select("symbol, d, c").in("symbol", [symbol, ...pick]).gte("d", since).order("d").limit(20000);
  const bars = new Map<string, Bar[]>();
  for (const b of (barRows ?? []) as any[]) bars.set(b.symbol, [...(bars.get(b.symbol) ?? []), { d: b.d, c: Number(b.c) }]);
  const mainBars = bars.get(symbol) ?? [];

  // moving now (one Tradytics quote call for all peers; Finnhub quotes as a fallback)
  const q = pick.length ? await td("stocks/quotes", { symbol: pick.join(",") }, true) : null;
  const now = new Map<string, number | null>(((q?.data ?? []) as any[]).map((x) => [String(x.symbol).toUpperCase(), num(x.change_pct)]));
  if (!now.size) for (const s of pick) { const j = await fh(`quote?symbol=${s}`); now.set(s, num(j?.dp)); }

  const list = pick.map((s) => ({ symbol: s, name: ((uni ?? []) as any[]).find((u) => u.symbol === s)?.company_name ?? null, links: [...links.get(s)!], now: now.get(s) ?? null, ...peerEvidence(mainBars, bars.get(s) ?? [], reports) }));
  // what happened next: the reporting stock and the peers' average, in its direction, over 10 sessions
  const mainPaths: number[][] = [], peerPaths: number[][] = [];
  for (const r of reports) {
    const ri = reactionIndex(mainBars, r); if (ri == null) continue;
    const d = mainBars[ri].d, mp = pathFrom(mainBars, d, 10); if (!mp || mp.length < 11) continue;
    const dir = Math.sign(mp[0]) || 1;
    mainPaths.push(mp.map((v) => v * dir));
    const ps = pick.map((s) => pathFrom(bars.get(s) ?? [], d, 10)).filter((p): p is number[] => !!p && p.length === 11);
    if (ps.length) peerPaths.push(ps[0].map((_, k) => ps.reduce((a, p) => a + p[k], 0) / ps.length * dir));
  }
  const avg = (paths: number[][]) => paths.length ? paths[0].map((_, k) => Math.round(paths.reduce((a, p) => a + p[k], 0) / paths.length * 100) / 100) : [];
  const out = { date, at: new Date().toISOString(), symbol, industry: me?.sub_industry ?? me?.industry ?? null, reports: reports.length, peers: list, path: { main: avg(mainPaths), peers: avg(peerPaths), n: mainPaths.length } };
  await putList(db, key, out, date);
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const db = createClient(SB_URL, SB_KEY);
    const body = await req.json().catch(() => ({}));
    const today = nyNow().date, live = sessionNow(nyNow().mins);
    const date = typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : null;
    switch (body?.action) {
      case "refresh": { const r = await refresh(db, Math.max(0, Number(body.minCap) || 1e9)); return json({ ok: true, ...r, days: await days(db), today, live }); }
      case "write": { const r = await write(db, date ?? today); return json({ ok: true, ...r }); }
      case "drivers": return json({ ok: true, drivers: await drivers(db, !!body.force) });
      case "ripple": {
        const s = String(body?.symbol ?? "").toUpperCase();
        if (!/^[A-Z.]{1,6}$/.test(s)) return json({ ok: false, error: "symbol required" }, 400);
        return json({ ok: true, ripple: await ripple(db, s) });
      }
      default: {
        const all = await days(db);
        const pick = date ?? (all.includes(today) ? today : all.at(-1) ?? today);
        return json({ ok: true, day: await loadDay(db, pick), drivers: await getList<Drivers>(db, `drivers:${pick}`), days: all, today, live });
      }
    }
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
