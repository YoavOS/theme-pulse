import type { EpsPair } from "../../supabase/functions/_shared/earningsFacts";
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface EarningsAnalysisContext {
  symbol: string;
  company?: string | null;
  verified?: NonNullable<EarningsAnalysis["reported"]> | null;
  calendarFigures?: { epsActual: number | null; epsEstimate: number | null; revenueActual: number | null; revenueEstimate: number | null };
  gapPct?: number | null;
  moveKind?: "opening" | "quote" | "surprise";
  surpriseMetric?: "eps" | "revenue";
  expectedQuarter?: string;
  epsSurprisePct?: number | null;
  revenueSurprisePct?: number | null;
  reportDate: string;
  reportTime?: "BMO" | "AMC" | "DMH" | null;
  reactionDate?: string | null;
}

type Item = { id: string; type: "outlook" | "product" | "results" | "news" | "performance"; text: string; label: string; url?: string; published?: string };
export type EarningsAnalysis = {
  evidence: Item[]; drivers: { id: string; explanation: string }[]; mode: "ai" | "evidence";
  reaction?: string | null; upcoming?: boolean;
  reported?: { end: string; revenue: number | null; dilutedEPS: number | null; reportDate: string | null; url: string; epsPairs?: EpsPair[]; revenueComparison?: {current:number;prior:number;currency:string;basis?:"reported"|"adjusted";source?:string} } | null;
  issuerLinks?: { url: string; label: string }[];
  webcast?: { url: string; date: string; time: string | null } | null;
  filing?: { url: string; label: string; published: string; knownBefore: boolean } | null;
};

export type OpeningGapReport = Omit<EarningsAnalysisContext, "moveKind">;

export function openingGapContext(report: OpeningGapReport): EarningsAnalysisContext {
  const { symbol, company, reportDate, reportTime, reactionDate, gapPct, epsSurprisePct, revenueSurprisePct, calendarFigures } = report;
  return { symbol, company, reportDate, reportTime, reactionDate, gapPct, epsSurprisePct, revenueSurprisePct, calendarFigures, moveKind: "opening" };
}

export async function fetchEarningsAnalysis(ctx: EarningsAnalysisContext, ai: boolean, signal: AbortSignal) {
  const { calendarFigures: _calendarFigures, verified: _verified, ...request } = ctx;
  const { data, error } = await supabase.functions.invoke<EarningsAnalysis>("earnings-deep-analysis", {
    body: { ...request, ai }, signal,
  });
  if (error || !data || !Array.isArray(data.evidence) || !Array.isArray(data.drivers)) throw new Error("Could not load earnings evidence.");
  return data;
}

const evidenceQueue: Array<() => void> = [];
let activeEvidence = 0;
const evidenceConcurrency = 3;
const evidenceTtl = 15 * 60_000;

export function earningsEvidenceOptions(ctx: EarningsAnalysisContext) {
  return queryOptions({
    queryKey: ["earnings-evidence", ctx.symbol, ctx.reportDate, ctx.reportTime ?? null, ctx.reactionDate ?? null,
      ctx.moveKind ?? null, ctx.surpriseMetric ?? null, ctx.expectedQuarter ?? null, ctx.gapPct ?? null, ctx.epsSurprisePct ?? null, ctx.revenueSurprisePct ?? null] as const,
    staleTime: evidenceTtl,
    gcTime: evidenceTtl,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (activeEvidence < evidenceConcurrency) activeEvidence++;
      else await new Promise<void>(resolve => evidenceQueue.push(resolve));
      try {
        signal.throwIfAborted();
        return await fetchEarningsAnalysis(ctx, false, signal);
      } finally {
        const next = evidenceQueue.shift();
        if (next) next();
        else activeEvidence--;
      }
    },
  });
}
