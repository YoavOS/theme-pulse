import { exhaustApi, paceApi, takeApi } from "./apiBudget.ts";

/**
 * Requests to Equibles, Tradytics and Massive through the shared allowances (apiBudget.ts).
 * `bg` = background work (Fill button): it gets the smaller share so screens keep working.
 * Every function returns the parsed JSON or null (no key, allowance used up, refused, timeout).
 */
// deno-lint-ignore-file no-explicit-any
const EQ = () => Deno.env.get("EQUIBLES_API_KEY")?.trim();
const TD = () => Deno.env.get("TRADYTICS_API_KEY")?.trim();
const MS = () => Deno.env.get("MASSIVE_API_KEY")?.trim();
export const smartKeys = () => ({ equibles: !!EQ(), tradytics: !!TD(), massive: !!MS() });

async function readJson(r: Response | null) {
  if (!r) return { ok: false, status: 0, body: null as any };
  const text = await r.text().catch(() => "");
  let body: any = null; try { body = JSON.parse(text); } catch { /* not json */ }
  return { ok: r.ok, status: r.status, body, text };
}

/** Equibles: 100 requests a day on the free plan. */
export async function eq(path: string, bg = false): Promise<any | null> {
  const key = EQ();
  if (!key || !(await takeApi("equibles", bg))) return null;
  const r = await fetch("https://api.equibles.com/v1" + path, { headers: { Authorization: "Bearer " + key, Accept: "application/json" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const j = await readJson(r);
  if (j.status === 429) await exhaustApi("equibles");
  return j.ok ? j.body : null;
}

/** Tradytics: 5 a minute and 50 a day on the free plan. */
export async function td(path: string, params: Record<string, string | number | undefined> = {}, bg = false): Promise<any | null> {
  const key = TD();
  if (!key || !(await paceApi("tradytics", bg, bg ? 30_000 : 6_000))) return null;
  const u = new URL("https://tradytics.com/api/public/v1/" + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
  u.searchParams.set("apiKey", key);
  const r = await fetch(u, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15_000), redirect: "error" }).catch(() => null);
  const j = await readJson(r);
  if (j.status === 429 && /day|daily/i.test(j.text ?? "")) await exhaustApi("tradytics");
  return j.ok ? j.body : null;
}

/** Massive Stocks Basic: 5 a minute. `path` may also be a full next_url from a previous page. */
export async function ms(path: string, bg = false, waitMs?: number): Promise<any | null> {
  const key = MS();
  if (!key || !(await paceApi("massive", bg, waitMs ?? (bg ? 40_000 : 15_000)))) return null;
  const url = path.startsWith("http") ? path : "https://api.massive.com" + path;
  const r = await fetch(url, { headers: { Authorization: "Bearer " + key, Accept: "application/json" }, signal: AbortSignal.timeout(30_000) }).catch(() => null);
  const j = await readJson(r);
  return j.ok ? j.body : null;
}
