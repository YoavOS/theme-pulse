// Top movers & catalysts: the biggest moving stocks of the day by session (pre-market, regular, after hours)
// and, for each, the reason — written by the free AI only from news and stories fetched here.
//   POST { action: "get", date? }            the saved day (no outside calls) + the days that have data
//   POST { action: "refresh", minCap? }       today only: fetch moves + news, write the catalysts, save
// Tradytics is 5 a minute / 50 a day: one refresh = 5 requests, so refreshes are on demand and at most every 10 minutes.
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { sessionMoves, sessionNow, type Session } from "../_shared/moversLogic.ts";
import { td } from "../_shared/smartSources.ts";
import { nyNow, isTradingDay } from "../_shared/usMarketDates.ts";
import { extractJson, hasAnyLlm, llmFetch } from "../_shared/llm.ts";

export interface MoverRow {
  symbol: string; name: string | null; chg: number; price: number | null; marketCap: number | null; sector: string | null;
  sentiment: "Bullish" | "Bearish"; catalyst: string | null; sources: { title: string; url: string | null; source: string | null; time: string | null }[];
  at: string;
}
interface Day { date: string; updatedAt: string | null; sessions: Record<Session, MoverRow[]> }

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const KEY = (date: string) => `catalysts:${date}`;
const MIN_MOVE = 3; // % — smaller moves aren't listed
const MIN_GAP_MS = 10 * 60_000;

async function load(db: SupabaseClient, date: string): Promise<Day> {
  const { data } = await db.from("smart_lists").select("data").eq("key", KEY(date)).maybeSingle();
  return (data?.data as Day) ?? { date, updatedAt: null, sessions: { pre: [], regular: [], post: [] } };
}
async function days(db: SupabaseClient) {
  const { data } = await db.from("smart_lists").select("key").like("key", "catalysts:%");
  return ((data ?? []) as { key: string }[]).map((r) => r.key.slice(10)).sort();
}

/** One AI call writes a short catalyst for each stock, only from the news given. Figures wrapped {+…} / {-…}. */
async function writeCatalysts(items: { symbol: string; name: string | null; session: Session; chg: number; news: string[] }[]) {
  if (!items.length || !hasAnyLlm()) return new Map<string, string>();
  const sys = [
    "You explain why stocks moved, for a trader's dashboard. For EACH stock write 1–2 plain sentences (max ~45 words) naming the specific catalyst behind the move,",
    "using ONLY the news and stories given for that stock (they can be from the last two days). Quote concrete figures exactly as given (EPS, revenue, guidance, deal size, % moves).",
    "Wrap each key figure in braces with a sign for its meaning to the company: {+$293.6 million} for good, {-$22 billion} for bad, e.g. 'reported revenue of {+$3.16 billion}, up {+52%}'.",
    "If the news doesn't explain the move, say so honestly, e.g. 'No company-specific catalyst was found in today's news; the move may reflect the broader sector.' and mention any recent relevant story as backdrop.",
    "Never give buy/sell/hold advice or price predictions. Session names: pre = pre-market, regular = the regular session, post = after hours.",
    'Answer JSON only: {"items":[{"symbol":"GTLB","catalyst":"..."}]}',
  ].join("\n");
  const user = items.map((i) => `### ${i.symbol}${i.name ? ` (${i.name})` : ""} — ${i.chg >= 0 ? "+" : ""}${i.chg.toFixed(2)}% in ${i.session}\n${i.news.length ? i.news.join("\n") : "(no news found)"}`).join("\n\n");
  const out = new Map<string, string>();
  try {
    const r = await llmFetch({ model: "openai/gpt-oss-120b", reasoning_effort: "low", temperature: 0.2, max_tokens: 6000, response_format: { type: "json_object" },
      messages: [{ role: "system", content: sys }, { role: "user", content: user.slice(0, 60_000) }] }, { task: "fast", label: "movers-catalysts" });
    if (!r.ok) return out;
    const j = JSON.parse(extractJson((await r.json())?.choices?.[0]?.message?.content ?? "{}"));
    for (const it of j?.items ?? []) if (it?.symbol && typeof it.catalyst === "string") out.set(String(it.symbol).toUpperCase(), it.catalyst.trim());
  } catch { /* leave empty: the row shows without a catalyst */ }
  return out;
}

async function refresh(db: SupabaseClient, minCap: number) {
  const now = nyNow(), date = now.date, live = sessionNow(now.mins);
  const day = await load(db, date);
  if (!isTradingDay(date) || !live) return { day, note: "The market is closed now; showing the last saved list." };
  if (day.updatedAt && Date.now() - Date.parse(day.updatedAt) < MIN_GAP_MS) return { day, note: "Updated less than 10 minutes ago." };

  // 1) the biggest movers right now (both directions)
  const params = { sort: "change_pct", kind: "stock", min_market_cap_usd: minCap, limit: 40 };
  const [up, down] = [await td("stocks/snapshot", { ...params, order: "desc" }), await td("stocks/snapshot", { ...params, order: "asc" })];
  const snap = [...(up?.data ?? []), ...(down?.data ?? [])] as Record<string, unknown>[];
  if (!snap.length) return { day, note: "Couldn't reach the market data (Tradytics may be at its daily limit)." };
  const info = new Map(snap.map((r) => [String(r.symbol).toUpperCase(), r]));
  const symbols = [...info.keys()].filter((s) => Math.abs(num(info.get(s)!.change_pct) ?? 0) >= MIN_MOVE).slice(0, 80);

  // 2) exact per-session moves
  const quotes = symbols.length ? await td("stocks/quotes", { symbol: symbols.join(",") }) : null;
  const qBy = new Map(((quotes?.data ?? []) as Record<string, unknown>[]).map((q) => [String(q.symbol).toUpperCase(), q]));

  // 3) news + "why it's moving" stories
  const from = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
  const [news, stories] = symbols.length
    ? [await td("news", { symbol: symbols.join(","), from, limit: 300 }), await td("insights/movers", { symbol: symbols.join(","), limit: 100 })]
    : [null, null];
  const newsBy = new Map<string, MoverRow["sources"]>();
  const textBy = new Map<string, string[]>();
  for (const n of (news?.data ?? []) as Record<string, unknown>[]) for (const s of ((n.symbols ?? []) as string[]).map((x) => String(x).toUpperCase())) {
    if (!symbols.includes(s)) continue;
    const list = newsBy.get(s) ?? []; if (list.length >= 4) continue;
    list.push({ title: String(n.title ?? ""), url: (n.url as string) ?? null, source: (n.source as string) ?? null, time: (n.time as string) ?? null }); newsBy.set(s, list);
    textBy.set(s, [...(textBy.get(s) ?? []), `- [${String(n.time ?? "").slice(0, 16)}] ${n.title ?? ""}${n.summary ? ` — ${n.summary}` : ""}${n.sentiment ? ` (${n.sentiment})` : ""}`]);
  }
  for (const m of (stories?.data ?? []) as Record<string, unknown>[]) {
    const s = String(m.symbol ?? "").toUpperCase(); if (!symbols.includes(s)) continue;
    textBy.set(s, [`- [story ${String(m.time ?? "").slice(0, 16)}] ${m.title ?? ""} — ${m.summary ?? ""}`, ...(textBy.get(s) ?? [])]);
  }

  // 4) rows per session; keep earlier rows of sessions that are over (their catalyst too)
  const at = new Date().toISOString();
  const fresh: Record<Session, MoverRow[]> = { pre: [], regular: [], post: [] };
  for (const s of symbols) {
    const r = info.get(s)!, q = qBy.get(s);
    const moves: Partial<Record<Session, number>> = q ? sessionMoves(q) : { [live]: num(r.change_pct) ?? undefined };
    for (const ses of ["pre", "regular", "post"] as Session[]) {
      const chg = moves[ses];
      if (chg == null || Math.abs(chg) < MIN_MOVE) continue;
      fresh[ses].push({ symbol: s, name: (r.name as string) ?? null, chg: Math.round(chg * 100) / 100, price: num(q?.price) ?? num(r.price), marketCap: num(r.market_cap_usd), sector: (r.sector as string) ?? null,
        sentiment: chg >= 0 ? "Bullish" : "Bearish", catalyst: null, sources: newsBy.get(s) ?? [], at });
    }
  }
  const sessions: Record<Session, MoverRow[]> = { pre: [], regular: [], post: [] };
  for (const ses of ["pre", "regular", "post"] as Session[]) {
    const old = new Map(day.sessions[ses].map((x) => [x.symbol, x]));
    const merged = new Map<string, MoverRow>();
    // a finished session keeps what it had; the live one is replaced by the new list
    if (ses !== live) for (const x of day.sessions[ses]) merged.set(x.symbol, x);
    for (const x of fresh[ses]) {
      const o = old.get(x.symbol);
      // reuse a catalyst written earlier the same session unless the move changed direction
      merged.set(x.symbol, { ...x, catalyst: o && Math.sign(o.chg) === Math.sign(x.chg) ? o.catalyst : null, sources: x.sources.length ? x.sources : o?.sources ?? [] });
    }
    sessions[ses] = [...merged.values()].sort((a, b) => b.chg - a.chg);
  }
  // 5) the AI writes the missing catalysts (one call)
  const need = (["pre", "regular", "post"] as Session[]).flatMap((ses) => sessions[ses].filter((x) => !x.catalyst).map((x) => ({ x, ses })));
  const written = await writeCatalysts(need.slice(0, 60).map(({ x, ses }) => ({ symbol: x.symbol, name: x.name, session: ses, chg: x.chg, news: (textBy.get(x.symbol) ?? []).slice(0, 6) })));
  for (const { x } of need) { const c = written.get(x.symbol); if (c) x.catalyst = c; }

  const next: Day = { date, updatedAt: at, sessions };
  await db.from("smart_lists").upsert({ key: KEY(date), data: next, as_of: date, fetched_at: at }, { onConflict: "key" });
  return { day: next, note: null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const today = nyNow().date;
    if (body?.action === "refresh") {
      const r = await refresh(db, Math.max(0, Number(body.minCap) || 1e9));
      return json({ ok: true, ...r, days: await days(db), today, live: sessionNow(nyNow().mins) });
    }
    const date = typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : null;
    const all = await days(db);
    const pick = date ?? (all.includes(today) ? today : all.at(-1) ?? today);
    return json({ ok: true, day: await load(db, pick), days: all, today, live: sessionNow(nyNow().mins) });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
