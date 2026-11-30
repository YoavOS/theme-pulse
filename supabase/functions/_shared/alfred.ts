const series = [
  { id: "CPIAUCSL", label: "CPI inflation", units: "pc1" },
  { id: "UNRATE", label: "Unemployment", units: "lin" },
  { id: "FEDFUNDS", label: "Federal funds rate", units: "lin" },
] as const;

type MacroRow = { id: string; label: string; date: string; value: number };
const cache = new Map<string, { at: number; rows: MacroRow[] }>();

export function validVintage(date: unknown, today: string): date is string {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "1960-01-01" || date > today) return false;
  const ms = Date.parse(date);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date;
}

export function alfredParams(id: string, units: string, asOf: string, key: string) {
  return new URLSearchParams({ series_id: id, api_key: key, file_type: "json", units,
    realtime_start: asOf, realtime_end: asOf, observation_end: asOf, sort_order: "desc", limit: "4" });
}

export async function loadAlfred(asOf: string, key?: string) {
  if (!key) return { asOf, status: "key-required", rows: [] };
  const previous = cache.get(asOf);
  if (previous && Date.now() - previous.at < 86_400_000) return { asOf, status: "ok", rows: previous.rows };
  const responses = await Promise.allSettled(series.map(async ({ id, label, units }) => {
    const response = await fetch("https://api.stlouisfed.org/fred/series/observations?" + alfredParams(id, units, asOf, key), {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) { await response.body?.cancel(); throw new Error("ALFRED HTTP " + response.status); }
    const body = await response.json();
    const observations = Array.isArray(body?.observations) ? body.observations : [];
    const latest = observations.find(row => row && typeof row.value === "string" && row.value.trim() !== "" &&
      Number.isFinite(Number(row.value)) && /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.date <= asOf);
    return latest ? { id, label, date: latest.date, value: Number(latest.value) } : null;
  }));
  const rows = responses.flatMap(r => r.status === "fulfilled" && r.value ? [r.value] : []);
  if (rows.length === series.length) {
    cache.set(asOf, { at: Date.now(), rows });
    if (cache.size > 24) cache.delete(cache.keys().next().value!);
  }
  return { asOf, status: rows.length === series.length ? "ok" : rows.length ? "partial" : "unavailable", rows };
}
