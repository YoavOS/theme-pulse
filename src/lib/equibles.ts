// Equibles data for one stock, loaded only by the screens that show it (portfolio-live action "equibles-company").
// The server caches every part for days, so opening a stock again costs nothing from the daily allowance.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type EquiblesPart = "breakdown" | "kpis" | "briefs" | "insights" | "themes" | "questions" | "irEvents" | "irNews" | "mergers"
  | "activity" | "ownership" | "instHistory" | "buybacks" | "multiples" | "events" | "signals" | "transcript";

export type Brief = {
  fiscalYear: number; fiscalQuarter: number; callDate: string; tldr?: string; bullish?: string[]; bearish?: string[];
  narrativeShift?: string | null; quotes?: { text: string; speakerName?: string; speakerRole?: string }[];
  guidanceComparison?: {
    issuedAtCall?: { filedDate?: string; form?: string; items?: GuidanceItem[] }[];
    reportedVsCompanyGuidance?: { item: GuidanceItem; guidanceForm?: string; guidanceFiledDate?: string }[];
  };
};
export type GuidanceItem = {
  metric: string; period?: string; low?: number | null; high?: number | null; midpoint?: number | null; unit?: string; basis?: string | null;
  quote?: string; actual?: number | null; actualVerdict?: string | null; changeVsPrior?: string | null;
  priorGuidanceRange?: { low?: number | null; high?: number | null } | null;
};
export type Insight = { fiscalYear: number; fiscalQuarter: number; toneScore?: number | null; hedgingScore?: number | null; toneEvidence?: string[];
  themes?: { name: string; tone?: string; mentionCount?: number; keywords?: string[] }[] };
export type ThemeHistory = { calls: { fiscalYear: number; fiscalQuarter: number; callDate?: string }[];
  themes: { name: string; status: "new" | "recurring" | "dropped" | "unknown"; entries: { fiscalYear: number; fiscalQuarter: number; mentionCount: number | null; tone: string | null }[] }[] };
export type Question = { number: number; analyst?: { name?: string; role?: string }; firm?: { name?: string }; question: string; answerers?: { name?: string; role?: string }[]; startTurnIndex?: number; endTurnIndex?: number };
export type Transcript = { totalTurnCount?: number; data?: { speakerName?: string; speakerRole?: string; text?: string }[] };
export type Kpi = { name: string; unit?: string; isNonGaap?: boolean; latestValueFormatted?: string; latestPeriodText?: string; yoYPercent?: number | null;
  points?: { periodLabel: string; value: number | null; valueFormatted?: string; isAnnual?: boolean; sourceQuote?: string }[] };
export type MultiplePoint = { label: string; asOf: string; close?: number | null; peRatio?: number | null; priceToSales?: number | null; priceToBook?: number | null; evToRevenue?: number | null };
export type BuybackPeriod = { periodStart: string; periodEnd: string; dollarsRepurchased?: number | null; sharesRepurchased?: number | null; impliedAveragePrice?: number | null; reportedAveragePrice?: number | null };
export type Buybacks = {
  programs?: { announcedDate?: string; authorizedAmount?: number | null; remainingAmount?: number | null; remainingAsOf?: string | null; authorizedShares?: number | null; remainingShares?: number | null; expiresDate?: string | null }[];
  annualHistory?: BuybackPeriod[]; quarterlyHistory?: BuybackPeriod[];
};
export type Signals = { current?: OwnershipSnapshot; previous?: OwnershipSnapshot };
export type OwnershipSnapshot = { reportDate: string; filers?: number; convictionHolders?: number; convictionShare?: number; crowding?: number; crowdingPercentile?: number | null;
  institutionalOwnership?: number; topTenHolderShare?: number; estimatedCostPerShare?: number | null; estimatedCostCoverage?: number | null; quarterEndPrice?: number | null;
  tenureUnderOneYear?: number; tenureThreeYearsOrMore?: number; topScoreBuyers?: number; topScoreSellers?: number };

export type EquiblesData = {
  briefs?: { data?: Brief[] } | null; insights?: { data?: Insight[] } | null; themes?: ThemeHistory | null;
  questions?: { eventTitle?: string; callDate?: string; questionCount?: number; data?: Question[] } | null;
  kpis?: { data?: Kpi[]; note?: string | null } | null; transcript?: Transcript | null; multiples?: { points?: MultiplePoint[] } | null; buybacks?: Buybacks | null; signals?: Signals | null;
};

export function useEquibles(symbol: string | undefined, parts: EquiblesPart[], enabled = true) {
  const key = [...parts].sort().join(",");
  return useQuery({
    queryKey: ["equibles", symbol, key],
    enabled: !!symbol && enabled,
    staleTime: 6 * 3600_000,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("portfolio-live", { body: { action: "equibles-company", symbol, parts } });
      if (error) throw error;
      return data as { data: EquiblesData; status: Partial<Record<EquiblesPart, string>> };
    },
  });
}

/** Why a part is empty, in words (daily limit, not covered…). */
export function equiblesGap(status: string | undefined, he: boolean): string {
  if (status === "daily limit") return he ? "המכסה היומית של Equibles נוצלה; ננסה שוב מחר." : "Equibles' free daily allowance is used up; it will try again tomorrow.";
  if (status === "no key or offline") return he ? "אין מפתח Equibles או שאין חיבור." : "No Equibles key, or no connection.";
  if (status === "not on plan") return he ? "לא כלול בתוכנית החינמית." : "Not included in the free plan.";
  return he ? "Equibles לא מכסה את החברה הזו." : "Equibles doesn't cover this company.";
}
