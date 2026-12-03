/**
 * One shared allowance per data provider, counted in the database so every backend function sees
 * the same numbers. Background work (scans, the "Fill missing data" button) gets a smaller share,
 * so the screens you open always have requests left.
 *  - Finnhub free: 60 requests a minute.        Background may use 35, screens up to 55.
 *  - FMP free: 250 requests a day.               Background may use 150, screens up to 245.
 *  - Tradytics free: 5 a minute and 50 a day.    Background 3/min and 30/day, screens 5/min and 50/day.
 *  - Equibles free: 100 requests a day.          Background 60, screens up to 100.
 *  - Massive (Stocks Basic): 5 requests a minute. Background 3, screens 5.
 * Bookkeeping problems never block the app: if the allowance table is missing, calls go ahead.
 */
export type ApiSource = "finnhub" | "fmp" | "tradytics" | "massive" | "equibles";
type Limit = { minute?: number; bgMinute?: number; day?: number; bgDay?: number };
export const API_LIMITS: Record<ApiSource, Limit> = {
  finnhub: { minute: 55, bgMinute: 35 },
  fmp: { day: 245, bgDay: 150 },
  tradytics: { minute: 5, bgMinute: 3, day: 50, bgDay: 30 },
  equibles: { minute: 30, bgMinute: 20, day: 100, bgDay: 60 },
  massive: { minute: 5, bgMinute: 3 },
};

// Plain REST calls (no client library import), so this file also loads in the Node test scripts.
async function rest(path: string, body?: unknown): Promise<{ data: unknown; error: { message: string } | null }> {
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return { data: null, error: { message: "does not exist: no database settings" } };
  const r = await fetch(`${url}/rest/v1/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(4000),
  });
  const data = await r.json().catch(() => null);
  return r.ok ? { data, error: null } : { data: null, error: { message: `${r.status} ${(data as { message?: string; code?: string })?.code ?? ""} ${(data as { message?: string })?.message ?? ""}` } };
}
let unavailable = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Take n requests if the allowance allows it right now. */
export async function takeApi(source: ApiSource, background = false, n = 1): Promise<boolean> {
  if (unavailable) return true;
  const l = API_LIMITS[source];
  try {
    const { data, error } = await rest("rpc/api_take", {
      p_source: source, p_n: n,
      p_minute_cap: (background ? l.bgMinute : l.minute) ?? null,
      p_day_cap: (background ? l.bgDay : l.day) ?? null,
    });
    if (error) { if (/does not exist|schema cache|PGRST202|42883|404/i.test(error.message)) unavailable = true; return true; }
    return data === true;
  } catch { return true; }
}

/** Wait (up to maxWaitMs) for a free request in the current or next minute. */
export async function paceApi(source: ApiSource, background = false, maxWaitMs = 20_000): Promise<boolean> {
  const end = Date.now() + maxWaitMs;
  for (;;) {
    if (await takeApi(source, background)) return true;
    if (API_LIMITS[source].minute == null || Date.now() + 1500 > end) return false;
    await sleep(1500);
  }
}

/** The provider said today's allowance is used up: nobody asks it again today. */
export async function exhaustApi(source: ApiSource) {
  if (unavailable) return;
  try { await rest("rpc/api_exhaust", { p_source: source, p_cap: API_LIMITS[source].day ?? 0 }); } catch { /* ignore */ }
}

/** Is this response the provider's "daily limit reached" answer? (FMP answers 429 or 403 with this text.) */
export const isDailyLimit = (status: number, text: string) => (status === 429 || status === 403) && /limit reach|upgrade your plan/i.test(text);

/** Requests used today and in the current minute, per provider (for the status panel). */
export async function apiUsage() {
  const day = new Date().toISOString().slice(0, 10);
  const minute = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();
  const out: Record<string, { today: number; minute: number; limit: Limit }> = {};
  for (const s of Object.keys(API_LIMITS) as ApiSource[]) out[s] = { today: 0, minute: 0, limit: API_LIMITS[s] };
  try {
    const [{ data: d }, { data: m }] = await Promise.all([
      rest(`classification_usage?select=source,calls&day=eq.${day}`),
      rest(`api_minute_usage?select=source,calls&minute=eq.${encodeURIComponent(minute)}`),
    ]);
    for (const r of (d ?? []) as { source: string; calls: number }[]) if (out[r.source]) out[r.source].today = r.calls;
    for (const r of (m ?? []) as { source: string; calls: number }[]) if (out[r.source]) out[r.source].minute = r.calls;
  } catch { /* ignore */ }
  return out;
}
