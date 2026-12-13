// Equibles company data (free plan, 100 requests/day for the whole app, shared via takeApi("equibles")).
// Each part is fetched only when a screen asks for it, and cached per ticker in portfolio_cache
// (kind equibles-<part>-v1) so a stock costs at most one request per part every few days.
import { takeApi } from "./apiBudget.ts";

export const EQUIBLES_PARTS = ["breakdown", "kpis", "briefs", "insights", "themes", "questions", "irEvents", "irNews", "mergers",
  "activity", "ownership", "instHistory", "buybacks", "multiples", "events", "signals", "transcript"] as const;
export type EquiblesPart = typeof EQUIBLES_PARTS[number];
type Spec = { path: string; params?: Record<string, string>; ttlDays: number };
const SPEC: Record<Exclude<EquiblesPart, "questions" | "transcript">, Spec> = {
  breakdown: { path: "revenue-breakdown", ttlDays: 5 },
  kpis: { path: "kpis", ttlDays: 5 },
  briefs: { path: "earnings-briefs", params: { limit: "4" }, ttlDays: 3 },
  insights: { path: "call-insights", params: { limit: "2" }, ttlDays: 3 },
  themes: { path: "call-themes/history", params: { calls: "8" }, ttlDays: 5 },
  irEvents: { path: "ir-events", params: { limit: "20" }, ttlDays: 1 },
  irNews: { path: "ir-news", params: { limit: "40" }, ttlDays: 0.5 },
  mergers: { path: "mergers", ttlDays: 3 },
  activity: { path: "institutional-activity", params: { limit: "8" }, ttlDays: 7 },
  ownership: { path: "ownership-summary", ttlDays: 7 },
  instHistory: { path: "institutional-ownership", params: { periods: "8" }, ttlDays: 7 },
  buybacks: { path: "buyback-programs", ttlDays: 7 },
  multiples: { path: "valuation-multiples/history", ttlDays: 3 },
  events: { path: "investor-events", params: { limit: "25" }, ttlDays: 1 },
  signals: { path: "ownership-signals", params: { holders: "10", peers: "5" }, ttlDays: 7 },
};
const KIND = (part: EquiblesPart) => "equibles-" + part + "-v1";

let pausedUntil = 0;

async function equiblesGet(symbol: string | null, path: string, params: Record<string, string>, background: boolean): Promise<{ ok: true; data: unknown } | { ok: false; status: number }> {
  const key = Deno.env.get("EQUIBLES_API_KEY");
  if (!key) return { ok: false, status: 0 };
  if (Date.now() < pausedUntil) return { ok: false, status: 429 };
  if (!(await takeApi("equibles", background))) return { ok: false, status: 429 };
  const url = new URL("https://api.equibles.com/v1/" + (symbol ? "stocks/" + encodeURIComponent(symbol) + "/" : "") + path);
  url.search = new URLSearchParams(params).toString();
  const r = await fetch(url, { headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(10000), redirect: "error" }).catch(() => null);
  if (!r) return { ok: false, status: 0 };
  if (!r.ok) {
    if (r.status === 429) pausedUntil = Date.now() + 60_000;
    if (r.status === 401) pausedUntil = Date.now() + 3600_000; // bad key: stop asking for an hour
    await r.body?.cancel();
    return { ok: false, status: r.status };
  }
  return { ok: true, data: await r.json().catch(() => null) };
}

// deno-lint-ignore no-explicit-any
/** A market-wide Equibles list (not per stock), cached once for the whole app under symbol "*". */
export async function equiblesMarket(db: any, name: "mergers" | "upcoming", background = false): Promise<unknown> {
  const spec: { path: string; params: Record<string, string>; ttl: number } = name === "mergers"
    ? { path: "mergers", params: { status: "announced", limit: "100" }, ttl: 1 }
    : { path: "investor-events/upcoming", params: { limit: "200", minMarketCap: "300000000" }, ttl: 0.5 };
  const kind = "equibles-market-" + name + "-v1";
  const { data: row } = await db.from("portfolio_cache").select("data,fetched_at").eq("symbol", "*").eq("kind", kind).maybeSingle();
  if (row && Date.now() - Date.parse(row.fetched_at) < spec.ttl * 86400_000) return row.data?.value ?? null;
  const got = await equiblesGet(null, spec.path, spec.params, background);
  if (!got.ok) return row?.data?.value ?? null;
  await db.from("portfolio_cache").upsert({ symbol: "*", kind, data: { value: got.data }, fetched_at: new Date().toISOString() }, { onConflict: "symbol,kind" });
  return got.data;
}

// deno-lint-ignore no-explicit-any
/** Market-wide 13F lists for one quarter (all stocks): who got the most new funds, the biggest buys, new positions, sell-outs.
 *  A closed quarter never changes, so it is kept for good; the newest quarter is re-read after 2 days. */
export async function equibles13f(db: any, list: "most-held" | "market-activity", params: Record<string, string>, background = false): Promise<{ value: unknown; status: string }> {
  const key = list + "?" + new URLSearchParams(Object.entries(params).sort()).toString();
  const kind = "equibles-13f-" + key;
  const { data: row } = await db.from("portfolio_cache").select("data,fetched_at").eq("symbol", "*").eq("kind", kind).maybeSingle();
  const closed = params.reportDate && Date.parse(params.reportDate) < Date.now() - 140 * 86400_000;
  if (row && (closed || Date.now() - Date.parse(row.fetched_at) < 2 * 86400_000)) return { value: row.data?.value ?? null, status: "cached" };
  const got = await equiblesGet(null, "13f/" + list, params, background);
  if (!got.ok) return { value: row?.data?.value ?? null, status: "error " + got.status };
  await db.from("portfolio_cache").upsert({ symbol: "*", kind, data: { value: got.data }, fetched_at: new Date().toISOString() }, { onConflict: "symbol,kind" });
  return { value: got.data, status: "fresh" };
}

type Row = { kind: string; data: { value?: unknown; key?: string } | null; fetched_at: string };

/**
 * Cached Equibles parts for one ticker. "Not covered" (404) and "not on this plan" (403) are cached too, as `null`,
 * so the app doesn't spend its daily allowance asking again. "questions" = the analysts' questions on the latest call
 * (needs the latest brief's fiscal year and quarter, so it reads "briefs" first).
 */
// deno-lint-ignore no-explicit-any
export async function equiblesCompany(db: any, symbol: string, parts: EquiblesPart[], background = false) {
  const callBased = parts.includes("questions") || parts.includes("transcript");
  const want = [...new Set(callBased && !parts.includes("briefs") ? [...parts, "briefs" as const] : parts)];
  const { data: rows } = await db.from("portfolio_cache").select("kind,data,fetched_at").eq("symbol", symbol).in("kind", want.map(KIND));
  const out: Partial<Record<EquiblesPart, unknown>> = {};
  const status: Partial<Record<EquiblesPart, string>> = {};
  const one = async (part: EquiblesPart, path: string, params: Record<string, string>, ttlDays: number, key = "") => {
    const row = (rows ?? []).find((r: Row) => r.kind === KIND(part)) as Row | undefined;
    const fresh = row && (row.data?.key ?? "") === key && Date.now() - Date.parse(row.fetched_at) < ttlDays * 86400_000;
    if (fresh) { out[part] = row!.data?.value ?? null; status[part] = "cached"; return; }
    const got = await equiblesGet(symbol, path, params, background);
    if (got.ok || got.status === 404 || got.status === 403) {
      const value = got.ok ? got.data : null;
      await db.from("portfolio_cache").upsert({ symbol, kind: KIND(part), data: { value, key }, fetched_at: new Date().toISOString() }, { onConflict: "symbol,kind" });
      out[part] = value; status[part] = got.ok ? "fresh" : got.status === 403 ? "not on plan" : "not covered";
      return;
    }
    // provider busy / no key: fall back to an older copy if there is one
    out[part] = row?.data?.value ?? null;
    status[part] = got.status === 0 ? "no key or offline" : got.status === 429 ? "daily limit" : "error " + got.status;
  };
  await Promise.all(want.filter((p) => p !== "questions" && p !== "transcript").map((p) => { const s = SPEC[p as keyof typeof SPEC]; return one(p, s.path, s.params ?? {}, s.ttlDays); }));
  // the latest call's questions and full transcript (all turns in spoken order), keyed by that call
  const latest = ((out.briefs as { data?: { fiscalYear?: number; fiscalQuarter?: number }[] } | null)?.data ?? [])[0];
  for (const part of ["questions", "transcript"] as const) {
    if (!want.includes(part)) continue;
    if (!latest?.fiscalYear || !latest.fiscalQuarter) { out[part] = null; status[part] = "no call"; continue; }
    const base = `earnings-calls/${latest.fiscalYear}/${latest.fiscalQuarter}/`;
    await one(part, base + (part === "questions" ? "questions" : "speakers"), part === "transcript" ? { limit: "200" } : {}, 30, `${latest.fiscalYear}Q${latest.fiscalQuarter}`);
  }
  return { data: out, status };
}

export { breakdownLabels, callBriefText, companyExtrasText } from "./equiblesText.ts";
