import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { apiUsage, paceApi, takeApi } from "../_shared/apiBudget.ts";
import { hasTradytics, tradyticsCalendar } from "../_shared/tradytics.ts";
import { nyNow } from "../_shared/usMarketDates.ts";
import { SEC_UA, secCik } from "../_shared/secFundamentals.ts";
import { dueListKeys, SHORT_INTEREST_DAYS, SPONSOR_DAYS } from "../_shared/smartSchedule.ts";
import { type DateCandidate, type Gaps, lastFinishedSession, lastFromSecFilings, mayTryAgain, pickLastDate, pickNextDate, planTasks, recentSessions } from "../_shared/fillLogic.ts";

/**
 * data-filler — the "Fill missing data" button's backend. The app calls { action: "plan" }, runs the
 * first task it gets back (here or in another function), then plans again, until nothing is left.
 * Every step is short (under a minute) and uses the background share of each provider's allowance.
 *
 *   plan          → what is missing across the app, allowances used today, the next tasks
 *   earnings-bulk → whole earnings calendar (Finnhub week by week + Tradytics) → next/last report dates
 *   earnings-each → Finnhub per company, for the dates the calendars did not have
 *   sessions      → whole-market daily prices from Massive (one request per day), shared cache
 *   prices        → daily-bars for stocks behind, remembering the ones that still have nothing
 *   stages        → stage-scan for stocks without a stage, same memory
 */
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FINNHUB_KEY = Deno.env.get("FINNHUB_API_KEY")?.trim();
const MASSIVE_KEY = Deno.env.get("MASSIVE_API_KEY")?.trim();
const EQUIBLES_KEY = Deno.env.get("EQUIBLES_API_KEY")?.trim();
const STEP_MS = 45_000;
const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const validDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

async function fetchAll<T>(db: SupabaseClient, table: string, cols: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}
const tryAll = <T>(db: SupabaseClient, table: string, cols: string) => fetchAll<T>(db, table, cols).catch(() => [] as T[]);

async function invoke(fn: string, body: unknown, timeoutMs = 140_000) {
  const r = await fetch(`${SB_URL}/functions/v1/${fn}`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY },
    body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error((data as { error?: string })?.error ?? `${fn} HTTP ${r.status}`);
  return data;
}

type Attempt = { symbol: string; item: string; tries: number; last_try: string };
async function attempts(db: SupabaseClient, item: string) {
  const rows = await tryAll<Attempt>(db, "data_fill_attempts", "symbol, item, tries, last_try");
  return new Map(rows.filter((r) => r.item === item).map((r) => [r.symbol, r]));
}
async function recordAttempts(db: SupabaseClient, item: string, found: string[], missed: string[], previous: Map<string, Attempt>, result = "nothing found") {
  const now = new Date().toISOString();
  if (found.length) await db.from("data_fill_attempts").delete().eq("item", item).in("symbol", found);
  if (missed.length) await db.from("data_fill_attempts").upsert(
    missed.map((symbol) => ({ symbol, item, tries: (previous.get(symbol)?.tries ?? 0) + 1, last_try: now, result })), { onConflict: "symbol,item" });
}
async function getState(db: SupabaseClient, key: string) {
  const { data } = await db.from("data_fill_state").select("value, updated_at").eq("key", key).maybeSingle();
  return data as { value: unknown; updated_at: string } | null;
}
const setState = (db: SupabaseClient, key: string, value: unknown) =>
  db.from("data_fill_state").upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });

/** Universe in the order to fill it: open positions first, then the largest companies. */
async function universe(db: SupabaseClient) {
  const [u, open] = await Promise.all([
    fetchAll<{ symbol: string; market_cap: number | null }>(db, "qualified_rs_universe", "symbol, market_cap"),
    tryAll<{ symbol: string; status: string }>(db, "trade_positions", "symbol, status"),
  ]);
  const held = new Set(open.filter((p) => p.status === "open").map((p) => p.symbol.toUpperCase()));
  return u.map((r) => ({ symbol: r.symbol.toUpperCase(), cap: Number(r.market_cap) || 0 }))
    .sort((a, b) => Number(held.has(b.symbol)) - Number(held.has(a.symbol)) || b.cap - a.cap).map((r) => r.symbol);
}

type Sp = { symbol: string; next_report: string | null; last_report: string | null };
const needsNext = (r: Sp | undefined, today: string) => !!r && (!validDay(r.next_report) || r.next_report < today);

async function plan(db: SupabaseClient, skip: string[]) {
  // The tables come from a database migration that runs when Theme Pulse starts.
  const probe = await db.from("data_fill_state").select("key").limit(1);
  if (probe.error) throw new Error("data_fill_state: " + probe.error.message);
  const today = nyNow().date;
  const session = lastFinishedSession();
  const [symbols, sp, cls, stages, proven, bars, att, sessions, bulk, lists, sponsors, siHead] = await Promise.all([
    universe(db),
    tryAll<Sp>(db, "superperformance_stocks", "symbol, next_report, last_report"),
    tryAll<{ symbol: string; industry: string | null; status: string | null }>(db, "ticker_classification", "symbol, industry, status"),
    tryAll<{ symbol: string }>(db, "stock_stages", "symbol"),
    tryAll<{ symbol: string; status: string }>(db, "proven_strength", "symbol, status"),
    tryAll<{ symbol: string; last_d: string | null }>(db, "daily_bars_state", "symbol, last_d"),
    tryAll<Attempt>(db, "data_fill_attempts", "symbol, item, tries, last_try"),
    tryAll<{ session_date: string }>(db, "massive_daily_sessions", "session_date"),
    getState(db, "earnings_bulk"),
    tryAll<{ key: string; as_of: string | null; fetched_at: string }>(db, "smart_lists", "key, as_of, fetched_at"),
    tryAll<{ symbol: string; fetched_at: string }>(db, "sponsorship", "symbol, fetched_at"),
    db.from("short_interest").select("settlement_date").order("settlement_date", { ascending: false }).limit(1).then((r) => r.error ? null : (r.data?.[0]?.settlement_date as string | undefined) ?? ""),
  ]);
  // the smart-money tables come with a migration; until Theme Pulse restarts once, skip those steps
  const smartReady = siHead !== null;
  const smartOn = { equibles: smartReady && !!EQUIBLES_KEY, tradytics: smartReady && hasTradytics(), massive: smartReady && !!MASSIVE_KEY };
  const sponsorAt = new Map(sponsors.map((r) => [r.symbol, Date.parse(r.fetched_at)]));
  const sponsorMissing = symbols.filter((s) => !(Date.now() - (sponsorAt.get(s) ?? 0) < SPONSOR_DAYS * 86400_000));
  const spBy = new Map(sp.map((r) => [r.symbol, r]));
  const clsBy = new Map(cls.map((r) => [r.symbol, r]));
  const stageSet = new Set(stages.map((r) => r.symbol));
  const provenBy = new Map(proven.map((r) => [r.symbol, r.status]));
  const barsBy = new Map(bars.map((r) => [r.symbol, r.last_d]));
  const attBy = (item: string) => new Map(att.filter((a) => a.item === item).map((a) => [a.symbol, a]));
  const [aNext, aStage, aPrice, aLast] = [attBy("next"), attBy("stage"), attBy("prices"), attBy("last-sec")];
  const ready = (m: Map<string, Attempt>) => (s: string) => mayTryAgain(m.get(s));

  const missingNext = symbols.filter((s) => needsNext(spBy.get(s), today));
  const missingIndustry = symbols.filter((s) => { const c = clsBy.get(s); return !c || !c.industry; });
  const missingStage = symbols.filter((s) => !stageSet.has(s));
  const behind = symbols.filter((s) => { const d = barsBy.get(s); return !d || d < session; });
  const have = new Set(sessions.map((r) => String(r.session_date).slice(0, 10)));
  const gaps: Gaps = {
    universe: symbols.length,
    nextEarnings: missingNext.length,
    nextEarningsReady: missingNext.filter(ready(aNext)).length,
    lastEarnings: symbols.filter((s) => { const r = spBy.get(s); return !!r && !validDay(r.last_report); }).length,
    lastEarningsReady: symbols.filter((s) => { const r = spBy.get(s); return !!r && !validDay(r.last_report); }).filter(ready(aLast)).length,
    industry: missingIndustry.length,
    industryReady: missingIndustry.filter((s) => { const c = clsBy.get(s); return !c || c.status === "pending" || c.status === "needs_ai"; }).length,
    stage: missingStage.length,
    stageReady: missingStage.filter(ready(aStage)),
    longRecord: symbols.filter((s) => !provenBy.has(s)).length,
    longRecordReady: symbols.filter((s) => !provenBy.has(s)).length,
    noAnnualFilings: symbols.filter((s) => provenBy.get(s) === "no_annual_filings").length,
    prices: behind.length,
    pricesReady: behind.filter(ready(aPrice)),
    marketSessions: recentSessions(new Date(), 40).slice(0, 25).filter((d) => !have.has(d)),
    smartLists: dueListKeys(lists, smartOn).length,
    sponsorship: smartReady ? sponsorMissing.length : 0,
    sponsorshipReady: smartOn.equibles ? sponsorMissing : [],
    // null = the table isn't installed yet (restart needed): nothing to do until then
    shortInterest: siHead === null ? 0 : !siHead || Date.now() - Date.parse(siHead) > SHORT_INTEREST_DAYS * 86400_000 ? 1 : 0,
  };
  const bulkFresh = !!bulk && Date.now() - Date.parse(bulk.updated_at) < 12 * 3600_000;
  const tasks = planTasks(gaps, { bulkFresh, skip, finnhub: !!FINNHUB_KEY, tradytics: hasTradytics(), massive: !!MASSIVE_KEY, equibles: smartOn.equibles });
  console.log("data-filler plan " + JSON.stringify({ gaps: { ...gaps, stageReady: gaps.stageReady.length, pricesReady: gaps.pricesReady.length, marketSessions: gaps.marketSessions.length, sponsorshipReady: gaps.sponsorshipReady.length }, bulkFresh, skip, tasks: tasks.map((t) => t.id) }));
  return {
    ok: true, today, lastSession: session, gaps: { ...gaps, stageReady: gaps.stageReady.length, pricesReady: gaps.pricesReady.length, marketSessions: gaps.marketSessions.length, sponsorshipReady: gaps.sponsorshipReady.length },
    usage: await apiUsage(), tasks, bulkAt: bulk?.updated_at ?? null,
    sources: { finnhub: !!FINNHUB_KEY, tradytics: hasTradytics(), massive: !!MASSIVE_KEY },
  };
}

/** Write found dates only where the stored one is empty or already past; never overwrite a good one. */
async function saveDates(db: SupabaseClient, rows: Map<string, Sp>, found: Map<string, { next: string | null; last: string | null }>, today: string) {
  const updates: { symbol: string; patch: Record<string, string> }[] = [];
  for (const [symbol, f] of found) {
    const r = rows.get(symbol);
    if (!r) continue;
    const patch: Record<string, string> = {};
    if (f.last && (!validDay(r.last_report) || f.last > r.last_report)) patch.last_report = f.last;
    if (f.next && needsNext(r, today)) patch.next_report = f.next;
    if (Object.keys(patch).length) updates.push({ symbol, patch });
  }
  for (let i = 0; i < updates.length; i += 20)
    await Promise.all(updates.slice(i, i + 20).map((u) => db.from("superperformance_stocks").update(u.patch).eq("symbol", u.symbol)));
  return { next: updates.filter((u) => u.patch.next_report).length, last: updates.filter((u) => u.patch.last_report).length };
}

type FhRow = { symbol: string; date: string; epsActual: number | null; revenueActual: number | null };
async function finnhubCalendar(params: string, deadline: number): Promise<FhRow[] | null> {
  if (!FINNHUB_KEY || !(await paceApi("finnhub", true, Math.max(0, deadline - Date.now() - 8000)))) return null;
  const r = await fetch(`https://finnhub.io/api/v1/calendar/earnings?${params}&token=${FINNHUB_KEY}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!r?.ok) { await r?.body?.cancel(); return null; }
  const j = await r.json().catch(() => null);
  return Array.isArray(j?.earningsCalendar) ? j.earningsCalendar.map((e: Record<string, unknown>) => ({
    symbol: String(e.symbol ?? "").toUpperCase(), date: String(e.date ?? ""),
    epsActual: typeof e.epsActual === "number" ? e.epsActual : null, revenueActual: typeof e.revenueActual === "number" ? e.revenueActual : null,
  })) : null;
}

async function earningsBulk(db: SupabaseClient) {
  const started = Date.now(), deadline = started + STEP_MS;
  const today = nyNow().date;
  const symbols = new Set(await universe(db));
  const byDate = new Map<string, DateCandidate[]>(), past = new Map<string, { date: string; hasActual: boolean }[]>();
  const add = (s: string, c: DateCandidate) => { if (symbols.has(s)) byDate.set(s, [...(byDate.get(s) ?? []), c]); };
  let weeks = 0, fhRows = 0, weeksFailed = 0;
  if (FINNHUB_KEY) {
    for (let from = addDays(today, -35); from <= addDays(today, 91) && Date.now() < deadline - 5000; from = addDays(from, 7)) {
      const rows = await finnhubCalendar(`from=${from}&to=${addDays(from, 6)}`, deadline);
      if (!rows) { weeksFailed++; continue; }
      weeks++; fhRows += rows.length;
      for (const e of rows) {
        if (!symbols.has(e.symbol) || !validDay(e.date)) continue;
        if (e.date >= today) add(e.symbol, { date: e.date, source: "Finnhub" });
        past.set(e.symbol, [...(past.get(e.symbol) ?? []), { date: e.date, hasActual: e.epsActual != null || e.revenueActual != null }]);
      }
    }
  }
  let tdRows = 0;
  if (hasTradytics() && Date.now() < deadline - 6000) {
    const cal = await tradyticsCalendar(db, today, addDays(today, 90), today).catch(() => null);
    for (const r of cal?.rows ?? []) { tdRows++; if (validDay(r.date)) add(r.symbol, { date: r.date, source: "Tradytics", confirmed: r.confirmed }); }
  }
  const sp = await fetchAll<Sp>(db, "superperformance_stocks", "symbol, next_report, last_report");
  const rows = new Map(sp.map((r) => [r.symbol, r]));
  const found = new Map<string, { next: string | null; last: string | null }>();
  for (const s of symbols) {
    const last = pickLastDate(today, past.get(s) ?? []);
    const known = rows.get(s)?.last_report;
    const next = pickNextDate(today, byDate.get(s) ?? [], [last, validDay(known) ? known : null].filter(Boolean).sort().at(-1) ?? null);
    if (next || last) found.set(s, { next, last });
  }
  const saved = await saveDates(db, rows, found, today);
  // A partial read (allowance or time ran out) is retried on the next plan instead of waiting 12 hours.
  if (!weeksFailed) await setState(db, "earnings_bulk", { weeks, fhRows, tdRows, at: new Date().toISOString() });
  return { ok: true, weeks, weeksFailed, fhRows, tdRows, savedNext: saved.next, savedLast: saved.last, ms: Date.now() - started };
}

async function earningsEach(db: SupabaseClient) {
  const started = Date.now(), deadline = started + STEP_MS;
  const today = nyNow().date;
  const [symbols, sp, prev] = await Promise.all([universe(db), fetchAll<Sp>(db, "superperformance_stocks", "symbol, next_report, last_report"), attempts(db, "next")]);
  const rows = new Map(sp.map((r) => [r.symbol, r]));
  // Finnhub's free plan gives future dates; past report dates come from SEC filings (last-sec)
  const todo = symbols.filter((s) => needsNext(rows.get(s), today) && mayTryAgain(prev.get(s)));
  const found = new Map<string, { next: string | null; last: string | null }>(), ok: string[] = [], missed: string[] = [];
  let checked = 0;
  for (const s of todo) {
    if (Date.now() > deadline - 9000) break;
    const list = await finnhubCalendar(`symbol=${encodeURIComponent(s)}&from=${addDays(today, -200)}&to=${addDays(today, 120)}`, deadline);
    if (!list) break; // allowance or provider busy: stop here, the next plan continues
    checked++;
    const mine = list.filter((e) => e.symbol === s && validDay(e.date));
    const last = pickLastDate(today, mine.map((e) => ({ date: e.date, hasActual: e.epsActual != null || e.revenueActual != null })));
    const known = rows.get(s)?.last_report;
    const next = pickNextDate(today, mine.filter((e) => e.date >= today).map((e) => ({ date: e.date, source: "Finnhub" as const })),
      [last, validDay(known) ? known : null].filter(Boolean).sort().at(-1) ?? null);
    found.set(s, { next, last });
    // done when nothing that was missing is still missing
    (next ? ok : missed).push(s);
  }
  const saved = await saveDates(db, rows, found, today);
  await recordAttempts(db, "next", ok, missed, prev);
  return { ok: true, checked, foundNext: ok.length, savedNext: saved.next, savedLast: saved.last, left: todo.length - checked, ms: Date.now() - started };
}

/** Last report dates from the SEC (free; about 4 requests a second, well under the SEC's 10). */
async function lastFromSec(db: SupabaseClient) {
  const started = Date.now(), deadline = started + STEP_MS;
  const today = nyNow().date;
  const [symbols, sp, prev] = await Promise.all([universe(db), fetchAll<Sp>(db, "superperformance_stocks", "symbol, next_report, last_report"), attempts(db, "last-sec")]);
  const rows = new Map(sp.map((r) => [r.symbol, r]));
  const todo = symbols.filter((s) => { const r = rows.get(s); return !!r && !validDay(r.last_report) && mayTryAgain(prev.get(s)); });
  const found = new Map<string, { next: string | null; last: string | null }>(), ok: string[] = [], missed: string[] = [];
  let checked = 0;
  for (const s of todo) {
    if (Date.now() > deadline - 6000) break;
    const cik = await secCik(s).catch(() => null);
    let last: string | null = null;
    if (cik) {
      const r = await fetch("https://data.sec.gov/submissions/CIK" + String(cik).padStart(10, "0") + ".json",
        { headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
      if (r?.status === 429 || r?.status === 403) { await r.body?.cancel(); break; } // SEC asks to slow down: continue next step
      const j = r?.ok ? await r.json().catch(() => null) : (await r?.body?.cancel(), null);
      last = lastFromSecFilings(today, j?.filings?.recent);
    }
    checked++;
    if (last) { found.set(s, { next: null, last }); ok.push(s); } else missed.push(s);
    await new Promise((res) => setTimeout(res, 250));
  }
  const saved = await saveDates(db, rows, found, today);
  await recordAttempts(db, "last-sec", ok, missed, prev, "no 8-K earnings filing in 200 days");
  return { ok: true, checked, savedLast: saved.last, left: todo.length - checked, ms: Date.now() - started };
}

async function sessions(db: SupabaseClient) {
  const started = Date.now();
  if (!MASSIVE_KEY) return { ok: true, fetched: 0, note: "no Massive key" };
  const have = new Set((await tryAll<{ session_date: string }>(db, "massive_daily_sessions", "session_date")).map((r) => String(r.session_date).slice(0, 10)));
  const missing = recentSessions(new Date(), 40).slice(0, 25).filter((d) => !have.has(d)).slice(0, 2);
  let fetched = 0, refused = 0;
  for (const date of missing) {
    if (!(await paceApi("massive", true, 25_000))) break;
    const r = await fetch(`https://api.massive.com/v2/aggs/grouped/locale/us/market/stocks/${date}?adjusted=true&include_otc=false`,
      { headers: { Authorization: "Bearer " + MASSIVE_KEY, Accept: "application/json" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!r?.ok) { refused++; await r?.body?.cancel(); continue; }
    const body = await r.json().catch(() => null);
    const results = Array.isArray(body?.results) ? body.results as { T: string }[] : [];
    if (!results.length) continue;
    const { error } = await db.from("massive_daily_sessions").upsert({ session_date: date, bars: Object.fromEntries(results.map((x) => [x.T, x])) });
    if (!error) fetched++;
  }
  return { ok: true, fetched, refused, ms: Date.now() - started };
}

async function prices(db: SupabaseClient, symbols: string[]) {
  const started = Date.now();
  const session = lastFinishedSession();
  const prev = await attempts(db, "prices");
  const list = symbols.filter((s) => /^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(s)).slice(0, 60);
  const ran = await invoke("daily-bars", { symbols: list }).catch((e) => ({ error: String(e) }));
  const { data } = await db.from("daily_bars_state").select("symbol, last_d").in("symbol", list);
  const done = new Set(((data ?? []) as { symbol: string; last_d: string | null }[]).filter((r) => r.last_d && r.last_d >= session).map((r) => r.symbol));
  await recordAttempts(db, "prices", [...done], list.filter((s) => !done.has(s)), prev, "no newer prices");
  return { ok: true, asked: list.length, updated: done.size, ran, ms: Date.now() - started };
}

async function stages(db: SupabaseClient, symbols: string[]) {
  const started = Date.now();
  const prev = await attempts(db, "stage");
  const list = symbols.slice(0, 40);
  const ran = await invoke("stage-scan", { action: "chunk", symbols: list }).catch((e) => ({ error: String(e) }));
  const { data } = await db.from("stock_stages").select("symbol").in("symbol", list);
  const done = new Set(((data ?? []) as { symbol: string }[]).map((r) => r.symbol));
  await recordAttempts(db, "stage", [...done], list.filter((s) => !done.has(s)), prev, "no weekly prices");
  return { ok: true, asked: list.length, staged: done.size, ran, ms: Date.now() - started };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const db = createClient(SB_URL, SB_KEY);
  try {
    const body = await req.json().catch(() => ({})) as { action?: string; skip?: string[]; symbols?: string[] };
    const action = body.action ?? "plan";
    const skip = Array.isArray(body.skip) ? body.skip.map(String) : [];
    if (action === "plan") return json(await plan(db, skip));
    const symbols = (body.symbols ?? []).map((s) => String(s).toUpperCase());
    const result = action === "earnings-bulk" ? await earningsBulk(db)
      : action === "earnings-each" ? await earningsEach(db)
      : action === "last-sec" ? await lastFromSec(db)
      : action === "sessions" ? await sessions(db)
      : action === "prices" ? await prices(db, symbols)
      : action === "stages" ? await stages(db, symbols) : null;
    if (!result) return json({ ok: false, error: "unknown action" }, 400);
    // one line per step in the backend log (local/logs/backend-*.log), to check a run afterwards
    console.log("data-filler " + action + " " + JSON.stringify({ ...result, ran: undefined }));
    return json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("data-filler", msg);
    return json({ ok: false, error: msg, setupNeeded: /data_fill_|api_take|does not exist|schema cache/i.test(msg) }, 500);
  }
});
