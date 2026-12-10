import { supabase } from "@/integrations/supabase/client";

export type EmaLength = 9 | 21 | 50 | 200;
export type EmaTimeframe = "daily" | "weekly";
export type GainStart = "firstAbove" | "previousClose";
export type EmaScanSort = "gain" | "rating" | "fundamentals" | "emaDistance";
export type EmaScanSettings = {
  emaLength: EmaLength; timeframe: EmaTimeframe; minGainPct: number; minPeriod: number; gainStart: GainStart;
};

export interface Clean21EmaRow {
  symbol: string;
  gainPct: number;
  latestClose: number | null;
  startClose: number | null;
  ema21: number | null;
  emaValue?: number | null;
  emaLength?: EmaLength;
  timeframe?: EmaTimeframe;
  daysWithoutBelow?: number;
  periodsWithoutBelow?: number;
  source: "cache" | "yahoo" | "none";
}

export function emaDistancePct(row: Clean21EmaRow) {
  const ema = row.emaValue ?? row.ema21;
  return ema && row.latestClose ? (row.latestClose - ema) / ema * 100 : null;
}

export function sortEmaRows(rows: Clean21EmaRow[], sort: EmaScanSort, score?: (symbol: string) => number | null | undefined) {
  const distance = (row: Clean21EmaRow) => Math.abs(emaDistancePct(row) ?? Infinity);
  return [...rows].sort((a,b) => sort === "emaDistance" ? distance(a) - distance(b)
    : sort === "gain" ? b.gainPct - a.gainPct : (score?.(b.symbol) ?? -1) - (score?.(a.symbol) ?? -1));
}

export async function runCleanEmaScan(
  symbols: string[], settings: EmaScanSettings, options: {
    signal?: AbortSignal;
    onProgress?: (rows: Clean21EmaRow[], processed: number, partial: boolean) => void;
  } = {},
) {
  const rows: Clean21EmaRow[] = [];
  let partial = false;
  const chunk = settings.emaLength >= 200 || settings.timeframe === "weekly" ? 125 : 250;
  for (let i = 0; i < symbols.length; i += chunk) {
    options.signal?.throwIfAborted();
    const slice = symbols.slice(i,i + chunk);
    const { data,error } = await supabase.functions.invoke("clean-21-ema-scan", {
      body:{ symbols:slice, ...settings }, signal:options.signal,
    });
    if (error || data?.error || !Array.isArray(data?.rows)) throw new Error(error?.message ?? data?.error ?? "Invalid EMA scan response.");
    rows.push(...(data.rows as Clean21EmaRow[]).filter(row => Number.isFinite(row.gainPct)));
    partial ||= !!data.partial;
    if (options.onProgress) options.onProgress(sortEmaRows(rows,"gain"), i + slice.length, !!data.partial);
  }
  return { rows:sortEmaRows(rows,"gain"), partial };
}
