export async function fetchFmpCalendar(date: string, endDate: string, apiKey: string): Promise<any[]> {
  const url = `https://financialmodelingprep.com/stable/earnings-calendar?from=${date}&to=${endDate}&apikey=${apiKey}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`FMP calendar unavailable (HTTP ${res.status})`); }
  const arr = await res.json().catch(() => null);
  if (!Array.isArray(arr)) throw new Error("FMP returned an invalid calendar response");
  return arr;
}
