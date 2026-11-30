import { supabase } from "@/integrations/supabase/client";

type Coverage = {
  coverageRetryMs?: number | null;
  missingMarketSessions?: number;
  missingReactionBars?: number;
  coverageMetricOffset?: number | null;
  coverageNextSymbol?: string | null;
  symbolsScanned?: number;
  noBars?: number;
  coverageVolumeDates?: string[];
};
type EarningsScan = { rows: unknown[]; diagnostics?: Coverage; error?: string };

function waitForCoverage(delay: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal.aborted) { resolve(); return; }
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, delay);
    signal.addEventListener("abort", finish, { once: true });
  });
}

const coverageGroups = [
  ["epsGrowthYoY", "epsComparison", "epsGrowthSource"],
  ["revenueGrowthYoY", "revenueGrowthSource", "revenueGrowthBasis", "revenueGrowthRounded"],
  ["relativeVolume", "volumeSource"],
  ["industry", "industrySource"],
  ["aiAnalysis"],
];

function retainCoverage<T extends EarningsScan>(current: T, next: T): T {
  const identity = (row: Record<string, unknown>) =>
    [row.symbol, row.reportDate, row.reportTime, row.reactionDate, row.prevClose, row.openPrice, row.gapPct].join(":");
  const rows = current.rows as Record<string, unknown>[];
  const previous = new Map(rows.map(row => [identity(row), row]));
  const merged = (next.rows as Record<string, unknown>[]).map(row => {
    const saved = previous.get(identity(row));
    if (!saved) return row;
    const result = { ...row };
    for (const group of coverageGroups) {
      const strongerEps = group[0] === "epsGrowthYoY" && row.epsComparison == null && saved.epsComparison != null;
      if (strongerEps || group.every(field => row[field] == null)) for (const field of group) {
        if (strongerEps || saved[field] != null) result[field] = saved[field];
      }
    }
    return result;
  });
  return { ...next, rows: merged };
}

/** Publish each usable result, then continue across a bounded number of price batches. */
export async function scanEarningsWithCoverage<T extends EarningsScan>(
  body: Record<string, unknown>,
  signal: AbortSignal,
  onResult: (result: T) => void,
  onWaiting: () => void,
  reconcile?: (first: T, next: T) => T,
) {
  async function fetchScan(coverageFollowUp: boolean, coverage?: Coverage, symbolAfter = "") {
    const { data, error } = await supabase.functions.invoke<T>("earnings-historical-gappers", {
      body: {
        ...body, coverageFollowUp, coverageSymbolAfter:symbolAfter,
        coverageVolumeDates: coverage?.coverageVolumeDates,
        coverageMetricOffset: coverage?.missingMarketSessions ? 0 : coverage?.coverageMetricOffset,
        coverageSkipMetrics: coverage != null && !coverage.missingMarketSessions && coverage.coverageMetricOffset == null,
      }, signal,
    });
    if (error || data?.error || !Array.isArray(data?.rows)) throw new Error(data?.error ?? "Earnings scan failed");
    return data;
  }
  const first = await fetchScan(false);
  if (signal.aborted) return;
  onResult(first);
  const completePages: T[] = [];
  let current = first;
  let coverage = first.diagnostics;
  let symbolAfter = "";
  function publish(page: T) {
    if (!completePages.length) { onResult(page); return; }
    const rows = [...completePages.flatMap(section => section.rows), ...page.rows] as Record<string, unknown>[];
    rows.sort((a,b) => Number(b.gapPct) - Number(a.gapPct));
    const sum = (field: "symbolsScanned" | "noBars" | "missingReactionBars") =>
      [...completePages, page].reduce((total, section) => total + (section.diagnostics?.[field] ?? 0), 0);
    onResult({ ...page, rows, total:rows.length, diagnostics: { ...page.diagnostics,
      symbolsScanned:sum("symbolsScanned"), noBars:sum("noBars"), missingReactionBars:sum("missingReactionBars"),
    } });
  }
  for (let batch = 0; batch < 32; batch++) {
    if (!coverage) return;
    const hasPriceWork = Boolean(coverage.missingMarketSessions && coverage.missingReactionBars);
    const hasVolumeWork = Boolean(coverage.coverageVolumeDates?.length);
    const hasMetricWork = coverage.coverageMetricOffset != null;
    const delay = coverage.coverageRetryMs;
    const canContinue = (hasPriceWork || hasVolumeWork || hasMetricWork) &&
      typeof delay === "number" && Number.isFinite(delay) && delay >= 0 && delay <= 65_000;
    const nextSymbol = canContinue ? null : coverage.coverageNextSymbol;
    if (!canContinue && !nextSymbol) return;
    onWaiting();
    await waitForCoverage(canContinue ? delay ?? 0 : 0, signal);
    if (signal.aborted) return;
    try {
      const next = await fetchScan(true, nextSymbol ? undefined : coverage, nextSymbol ?? symbolAfter);
      if (signal.aborted) return;
      const nextCoverage = next.diagnostics;
      if (nextSymbol) {
        completePages.push(current);
        symbolAfter = nextSymbol;
        current = next;
        publish(next);
      } else if (nextCoverage && (nextCoverage.missingReactionBars ?? 0) <= (current.diagnostics?.missingReactionBars ?? 0)) {
        const combined = retainCoverage(current, next);
        current = reconcile?.(first, combined) ?? combined;
        publish(current);
      }
      coverage = nextCoverage;
    } catch {
      return;
    }
  }
}
