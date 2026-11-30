import { sessionAt } from "./earningsTiming.ts";

type VendorRow = Record<string, unknown>;

function numeric(value: unknown) {
  return (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
    Number.isFinite(Number(value)) ? Number(value) : null;
}

export function normalizeBenzingaEarnings(raw: VendorRow) {
  const symbol = String(raw.ticker ?? "").trim().toUpperCase();
  const date = String(raw.date ?? "");
  if (!/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(symbol) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const usd = String(raw.currency ?? "").toUpperCase() === "USD";
  const epsActual = usd ? numeric(raw.eps) : null;
  const revenueActual = usd ? numeric(raw.revenue) : null;
  const time = String(raw.time ?? "");
  const hasTime = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time) && time !== "00:00:00" &&
    (numeric(raw.date_confirmed) === 1 || epsActual !== null || revenueActual !== null);
  const hour = hasTime ? sessionAt(date, Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)))?.toLowerCase() ?? null : null;
  return {
    symbol, date, hour, companyName: typeof raw.name === "string" ? raw.name : null, source: "Benzinga" as const,
    epsActual, epsEstimate: usd ? numeric(raw.eps_est) : null,
    revenueActual, revenueEstimate: usd ? numeric(raw.revenue_est) : null,
    quarter: /^Q[1-4]$/.test(String(raw.period)) ? Number(String(raw.period)[1]) : null,
    year: numeric(raw.period_year),
  };
}

type Earnings = NonNullable<ReturnType<typeof normalizeBenzingaEarnings>>;
const earningsCache = new Map<string, { at: number; rows: Earnings[] }>();

export async function benzingaEarnings(from: string, to: string, token: string) {
  const key = from + ":" + to;
  const cached = earningsCache.get(key);
  if (cached && Date.now() - cached.at < 15 * 60_000) return cached.rows;
  const rows: Earnings[] = [];
  const pagesize = 1000;
  for (let page = 0; page < 8; page++) {
    const url = new URL("https://api.benzinga.com/api/v2.1/calendar/earnings");
    url.search = new URLSearchParams({ token, "parameters[date_from]": from, "parameters[date_to]": to, pagesize: String(pagesize), page: String(page) }).toString();
    const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6500) });
    if (!response.ok) { await response.body?.cancel(); throw new Error("Benzinga earnings HTTP " + response.status); }
    const body = await response.json();
    if (!Array.isArray(body?.earnings)) throw new Error("Benzinga did not provide earnings rows");
    for (const entry of body.earnings) {
      const row = entry && normalizeBenzingaEarnings(entry);
      if (row && row.date >= from && row.date <= to) rows.push(row);
    }
    if (body.earnings.length < pagesize) {
      earningsCache.set(key, { at: Date.now(), rows });
      if (earningsCache.size > 24) earningsCache.delete(earningsCache.keys().next().value!);
      return rows;
    }
  }
  throw new Error("Benzinga earnings exceeded the pagination limit");
}

// An actual and its estimate must come from the same vendor when backfilling.
export function mergeBenzingaPair(
  current: [number | null, number | null], incoming: [number | null, number | null],
): [number | null, number | null] {
  if (current.every(value => value == null)) return incoming;
  if (current.some(value => value == null) && incoming.every(value => value != null)) return incoming;
  return current;
}

export async function benzingaCall(symbol: string, date: string, token: string) {
  const url = new URL("https://api.benzinga.com/api/v2.1/calendar/conference-calls");
  url.search = new URLSearchParams({ token, "parameters[tickers]": symbol, "parameters[date]": date, pagesize: "10" }).toString();
  const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000) });
  if (!response.ok) { await response.body?.cancel(); return null; }
  const body = await response.json();
  const calls = Array.isArray(body?.["conference-calls"]) ? body["conference-calls"] : [];
  for (const call of calls) {
    if (String(call.ticker ?? "").toUpperCase() !== symbol || call.date !== date || typeof call.webcast_url !== "string") continue;
    try {
      const webcast = new URL(call.webcast_url);
      if (webcast.protocol === "https:" && !webcast.username && !webcast.password) {
        const time = String(call.start_time || call.time || "");
        return { url: webcast.href, date, time: /^\d{2}:\d{2}:\d{2}$/.test(time) ? time : null };
      }
    } catch { /* Skip invalid or missing webcast URLs. */ }
  }
  return null;
}
