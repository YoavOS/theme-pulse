const dayMs = 86_400_000;
const publicTable = "https://index.naaim.org/embeddable/table";

export type ExposureBand = "low" | "neutral" | "high";
type Report = { date: string; exposure: number };
type ExposureReport = Report & { band: ExposureBand; percentile: number | null; change: number | null };
type Feed = { source: "public" | "partner"; reports: Report[] };
type Bar = { date: number; close: number };
const bands = ["low", "neutral", "high"] as const;

function orderedReports(rows: Report[], today: string) {
  const byDate = new Map<string, Report>();
  for (const row of rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date > today || !Number.isFinite(row.exposure) || Math.abs(row.exposure) > 200) continue;
    const time = Date.parse(row.date);
    if (Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === row.date) byDate.set(row.date, row);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function parsePublicExposure(html: string, today: string) {
  const rows = [...html.matchAll(/<tr\b[^>]*>\s*<td\b[^>]*>\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*<\/td>\s*<td\b[^>]*>\s*([+-]?\d+(?:\.\d+)?)\s*<\/td>/gi)];
  return orderedReports(rows.map(([, month, day, year, exposure]) => ({
    date: [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-"), exposure: Number(exposure),
  })), today);
}

let cached: { at: number; feed: Feed } | null = null;
export async function loadExposure(today: string): Promise<Feed | null> {
  if (cached && Date.now() - cached.at < 6 * 60 * 60_000) return cached.feed;
  const token = Deno.env.get("LEEWAY_API_TOKEN");
  if (token) {
    try {
      const url = new URL("https://api.leeway.tech/api/v1/public/sentiment/naaim");
      url.searchParams.set("from", new Date(Date.parse(today) - 3 * 366 * dayMs).toISOString().slice(0, 10));
      url.searchParams.set("apitoken", token);
      const response = await fetch(url, { signal: AbortSignal.timeout(3500) });
      if (response.ok) {
        const { points } = await response.json();
        const reports = orderedReports((Array.isArray(points) ? points : []).map(point => ({ date: String(point?.date ?? ""), exposure: point?.mean })), today);
        if (reports.length) {
          const feed = { source: "partner", reports } as const;
          cached = { at: Date.now(), feed };
          return feed;
        }
      } else await response.body?.cancel();
    } catch { /* Use the public historical series if the licensed feed is unavailable. */ }
  }
  try {
    const response = await fetch(publicTable, { signal: AbortSignal.timeout(3500) });
    if (!response.ok) { await response.body?.cancel(); return null; }
    const reports = parsePublicExposure(await response.text(), today);
    if (!reports.length) return null;
    const feed = { source: "public", reports } as const;
    // Retry a configured licensed feed earlier after a temporary failure.
    cached = token ? null : { at: Date.now(), feed };
    return feed;
  } catch {
    return null;
  }
}

export function exposureSnapshot(feed: Feed, today: string, prices: Bar[]) {
  const reports: ExposureReport[] = feed.reports.map((report, i) => {
    const prior = feed.reports.slice(Math.max(0, i - 52), i);
    const rank = prior.length < 26 ? null : prior.reduce((sum, p) => sum + (p.exposure < report.exposure ? 1 : p.exposure === report.exposure ? 0.5 : 0), 0) / prior.length;
    const previous = feed.reports[i - 1];
    return { ...report,
      band: rank !== null && rank <= 0.1 ? "low" : rank !== null && rank >= 0.9 ? "high" : "neutral",
      percentile: rank === null ? null : Math.round(rank * 1000) / 10,
      change: previous && Date.parse(report.date) - Date.parse(previous.date) <= 10 * dayMs ? report.exposure - previous.exposure : null,
    };
  });
  const latest = reports[reports.length - 1];
  const age = (Date.parse(today) - Date.parse(latest.date)) / dayMs;
  // Survey dates are not release dates. The public series is always historical.
  const eligible = feed.source === "partner" && age >= 0 && age <= 10 && latest.percentile !== null;
  const score = eligible ? latest.band === "low" ? 1 : latest.band === "high" ? -1 : 0 : 0;

  const bars = prices.filter(bar => bar.close > 0 && bar.date < Date.parse(today));
  const returns = bands.map(band => ({ band, five: [] as number[], twenty: [] as number[] }));
  for (const report of reports) {
    if (report.percentile === null) continue;
    const entryAt = Date.parse(report.date) + 2 * dayMs;
    if (!bars.length || entryAt < Date.parse(new Date(bars[0].date).toISOString().slice(0, 10))) continue;
    const i = bars.findIndex(bar => bar.date >= entryAt);
    if (i < 0 || bars[i].date - entryAt > 7 * dayMs) continue;
    const bucket = returns.find(item => item.band === report.band)!;
    if (bars[i + 5]) bucket.five.push((bars[i + 5].close / bars[i].close - 1) * 100);
    if (bars[i + 20]) bucket.twenty.push((bars[i + 20].close / bars[i].close - 1) * 100);
  }
  const stats = (values: number[]) => {
    const sorted = values.sort((a, b) => a - b);
    const n = sorted.length;
    return { n, median: n ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2 : null,
      up: n ? Math.round(sorted.filter(value => value > 0).length / n * 100) : null };
  };
  return {
    source: feed.source, reports: reports.slice(-26), latest, age, eligible, score,
    backtest: returns.map(({ band, five, twenty }) => ({ band, five: stats(five), twenty: stats(twenty) })),
  };
}
