// Live quotes for many stocks at once from Yahoo's quote endpoint (no key; needs a cookie + crumb).
// Gives the pre-market, regular-session and after-hours price and change for each symbol.
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
let auth: { cookie: string; crumb: string; ts: number } | null = null;

async function getAuth(force = false): Promise<{ cookie: string; crumb: string } | null> {
  if (!force && auth && Date.now() - auth.ts < 30 * 60_000) return auth;
  try {
    const c = await fetch("https://fc.yahoo.com", { headers: { "User-Agent": UA, Accept: "*/*" }, redirect: "manual", signal: AbortSignal.timeout(8000) });
    await c.body?.cancel().catch(() => {});
    const m = (c.headers.get("set-cookie") ?? "").match(/A3=([^;]+)/);
    if (!m) return null;
    const cookie = `A3=${m[1]}`;
    const r = await fetch("https://query2.finance.yahoo.com/v1/test/getcrumb", { headers: { "User-Agent": UA, Cookie: cookie, Accept: "text/plain" }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) { await r.body?.cancel().catch(() => {}); return null; }
    const crumb = (await r.text()).trim();
    if (!crumb || crumb.length > 64) return null;
    auth = { cookie, crumb, ts: Date.now() };
    return auth;
  } catch { return null; }
}

export interface YQuote {
  symbol: string; name: string | null; state: string | null; marketCap: number | null;
  price: number | null; prevClose: number | null; regularPrice: number | null; regularChg: number | null; regularTime: number | null;
  prePrice: number | null; preChg: number | null; preTime: number | null; postPrice: number | null; postChg: number | null; postTime: number | null;
  avgVolume: number | null; volume: number | null;
}
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function batch(symbols: string[], retry = true): Promise<YQuote[]> {
  const a = await getAuth(!retry);
  if (!a) return [];
  const fields = "symbol,shortName,marketState,marketCap,regularMarketPrice,regularMarketChangePercent,regularMarketPreviousClose,regularMarketTime,preMarketPrice,preMarketChangePercent,preMarketTime,postMarketPrice,postMarketChangePercent,postMarketTime,averageDailyVolume10Day,averageDailyVolume3Month,regularMarketVolume";
  const url = `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(","))}&fields=${fields}&crumb=${encodeURIComponent(a.crumb)}`;
  const r = await fetch(url, { headers: { "User-Agent": UA, Cookie: a.cookie, Accept: "application/json" }, signal: AbortSignal.timeout(12000) }).catch(() => null);
  if (!r) return [];
  if ((r.status === 401 || r.status === 403) && retry) { await r.body?.cancel().catch(() => {}); auth = null; return batch(symbols, false); }
  if (!r.ok) { await r.body?.cancel().catch(() => {}); return []; }
  const j = await r.json().catch(() => null);
  return ((j?.quoteResponse?.result ?? []) as any[]).map((q) => {
    const state = q.marketState ?? null;
    const regularPrice = n(q.regularMarketPrice), prePrice = n(q.preMarketPrice), postPrice = n(q.postMarketPrice);
    return {
      symbol: String(q.symbol).toUpperCase(), name: q.shortName ?? null, state, marketCap: n(q.marketCap),
      price: state === "PRE" || state === "PREPRE" ? prePrice ?? regularPrice : state === "POST" || state === "POSTPOST" ? postPrice ?? regularPrice : regularPrice,
      prevClose: n(q.regularMarketPreviousClose), regularPrice, regularChg: n(q.regularMarketChangePercent), regularTime: n(q.regularMarketTime),
      prePrice, preChg: n(q.preMarketChangePercent), preTime: n(q.preMarketTime), postPrice, postChg: n(q.postMarketChangePercent), postTime: n(q.postMarketTime),
      avgVolume: n(q.averageDailyVolume10Day) ?? n(q.averageDailyVolume3Month), volume: n(q.regularMarketVolume),
    };
  });
}

/** Quotes for any number of symbols (150 per request, 4 at a time). */
export async function yahooQuotes(symbols: string[]): Promise<Map<string, YQuote>> {
  const uniq = [...new Set(symbols.map((s) => s.toUpperCase()).filter((s) => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(s)))].map((s) => s.replace(".", "-"));
  const chunks: string[][] = [];
  for (let i = 0; i < uniq.length; i += 150) chunks.push(uniq.slice(i, i + 150));
  const out = new Map<string, YQuote>();
  let k = 0;
  await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, async () => {
    while (k < chunks.length) { const c = chunks[k++]; for (const q of await batch(c)) out.set(q.symbol.replace("-", "."), { ...q, symbol: q.symbol.replace("-", ".") }); }
  }));
  return out;
}

/** The move in each session as of this quote. Pre-market and after-hours are only "now" while that session runs. */
export function yMoves(q: YQuote, today: string): { pre?: number; regular?: number; post?: number; live: "pre" | "regular" | "post" | null } {
  const day = (t: number | null) => (t ? new Date(t * 1000).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) : null);
  const out: { pre?: number; regular?: number; post?: number; live: "pre" | "regular" | "post" | null } = { live: null };
  const s = q.state ?? "";
  if (q.preChg != null && day(q.preTime) === today) out.pre = q.preChg;
  if (day(q.regularTime) === today && q.regularChg != null && s !== "PRE" && s !== "PREPRE") out.regular = q.regularChg;
  if (q.postChg != null && day(q.postTime) === today && (s === "POST" || s === "POSTPOST" || s === "CLOSED")) out.post = q.postChg;
  out.live = s === "PRE" || s === "PREPRE" ? "pre" : s === "REGULAR" ? "regular" : s === "POST" || s === "POSTPOST" ? "post" : null;
  return out;
}
