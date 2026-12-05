import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { computeRsRatings } from "@/components/rs/RsRatingBadge";
import { useFiftyTwoWeekHighs } from "@/hooks/useFiftyTwoWeekHighs";
import { useStockStages } from "@/hooks/useStockStages";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import type { MoverRow, Prefs } from "@/lib/moversCatalysts";
import { passesStageFilter } from "@/lib/stageAnalysis";

type Metrics = Pick<Database["public"]["Tables"]["qualified_rs_universe"]["Row"],
  "symbol" | "rs_overall" | "rs_1m" | "rs_3m" | "adr_percent" | "avg_dollar_volume">;

async function loadRsMetrics(signal: AbortSignal) {
  const rows: Metrics[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.from("qualified_rs_universe")
      .select("symbol,rs_overall,rs_1m,rs_3m,adr_percent,avg_dollar_volume")
      .order("symbol").range(offset, offset + 999).abortSignal(signal);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const ratings = computeRsRatings(rows.map(row => row.rs_overall));
  return new Map(rows.map((row, i) => [row.symbol, { ...row, rating: ratings[i] }]));
}

export function useMoversRsFilters<T extends MoverRow>(rows: T[], prefs: Prefs) {
  const useMetrics = prefs.minRating > 0 || prefs.minAdr > 0 || prefs.minDollarVolumeMillions > 0 || prefs.acceleratingRs;
  const useStages = prefs.stage !== "any" || prefs.minStageConfidence > 0;
  const useHighs = prefs.withinHighPct > 0;
  const metrics = useQuery({
    queryKey: ["movers-rs-alpha-metrics"], queryFn: ({ signal }) => loadRsMetrics(signal),
    enabled: useMetrics && rows.length > 0, staleTime: 5 * 60_000, refetchOnWindowFocus: false, retry: false,
  });
  const stages = useStockStages(useStages && rows.length > 0);
  const filtered = useMemo(() => rows.flatMap(row => {
    const m = useMetrics ? metrics.data?.get(row.symbol) : undefined;
    if (prefs.minRating > 0 && (m?.rating ?? 0) < prefs.minRating) return [];
    if (prefs.minAdr > 0 && (m?.adr_percent ?? 0) < prefs.minAdr) return [];
    if (prefs.minDollarVolumeMillions > 0 && (m?.avg_dollar_volume ?? 0) < prefs.minDollarVolumeMillions * 1e6) return [];
    if (prefs.acceleratingRs && (m?.rs_1m == null || m.rs_3m == null || m.rs_1m <= m.rs_3m)) return [];
    if (useStages && !passesStageFilter(stages.bySymbol.get(row.symbol), prefs.stage, prefs.minStageConfidence)) return [];
    return [m && prefs.minRating > 0 ? { ...row, rs: m.rating } : row];
  }), [rows, prefs, useMetrics, metrics.data, useStages, stages.bySymbol]);
  const symbols = useMemo(() => useHighs ? [...new Set(filtered.map(row => row.symbol))].sort() : [], [filtered, useHighs]);
  const highs = useFiftyTwoWeekHighs(symbols, useHighs);
  const result = useHighs ? filtered.filter(row => {
    const h = highs.highsMap.get(row.symbol);
    return h?.high52w != null && h.high52w > 0 && h.latestClose != null &&
      Math.abs(h.latestClose / h.high52w - 1) * 100 <= prefs.withinHighPct;
  }) : filtered;
  return {
    rows: result,
    loading: (useMetrics && metrics.isFetching) || (useStages && stages.loading) || (useHighs && highs.loading),
    error: (useMetrics && metrics.isError) || (useStages && Boolean(stages.error)),
  };
}
