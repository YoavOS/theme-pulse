import { isTradingDay, marketCloseMinutes, nyNow, prevTradingDay } from "./usMarketDates.ts";

export const PERFORMANCE_STAGES = [1, 2, 3, 4] as const;
export type PerformanceStage = typeof PERFORMANCE_STAGES[number];

type SavedStage = { stage: number; as_of: string; history: string | null };
export type StagePerformanceStock = { symbol: string; name: string | null; change: number | null };
export type StagePerformanceGroup = {
  stage: PerformanceStage;
  median: number | null;
  up: number;
  down: number;
  priced: number;
  stocks: StagePerformanceStock[];
};
export type StagePerformance = {
  session: string;
  stageWeek: string;
  live: boolean;
  updatedAt: number;
  unclassified: number;
  transitions: number;
  groups: StagePerformanceGroup[];
};

const WEEK = 7 * 86_400_000;

export function stagePerformanceSession(now = new Date()) {
  const ny = nyNow(now);
  const started = isTradingDay(ny.date) && ny.mins >= 570;
  const session = started ? ny.date : prevTradingDay(ny.date);
  const date = new Date(session + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7) - 3);
  return {
    session,
    previous: prevTradingDay(session),
    stageWeek: date.toISOString().slice(0, 10),
    live: started && ny.mins < marketCloseMinutes(ny.date),
  };
}

export function stageForSession(row: SavedStage | undefined, stageWeek: string): PerformanceStage | 0 | null {
  if (!row) return null;
  const offset = (Date.parse(row.as_of) - Date.parse(stageWeek)) / WEEK;
  // A recap of Friday can run after the scan has stored that Friday's newly completed week.
  const stage = offset === 0 ? row.stage : offset === 1 && row.history ? row.history.at(-2) : null;
  if (stage === "T" || stage === 0) return 0;
  return PERFORMANCE_STAGES.find(value => value === Number(stage) && stage !== null) ?? null;
}

export function closeChange(close: unknown, previous: unknown): number | null {
  if (typeof close !== "number" || typeof previous !== "number" ||
      !Number.isFinite(close) || !Number.isFinite(previous) || close <= 0 || previous <= 0) return null;
  return ((close - previous) / previous) * 100;
}

export function stageGroup(stage: PerformanceStage, stocks: StagePerformanceStock[]): StagePerformanceGroup {
  const ordered = [...stocks].sort((a, b) => (b.change ?? -Infinity) - (a.change ?? -Infinity) || a.symbol.localeCompare(b.symbol));
  const priced = ordered.filter(stock => stock.change !== null);
  const middle = Math.floor(priced.length / 2);
  const median = priced.length === 0 ? null : priced.length % 2 === 1
    ? priced[middle].change!
    : (priced[middle - 1].change! + priced[middle].change!) / 2;
  return {
    stage,
    stocks: ordered,
    median,
    priced: priced.length,
    up: priced.filter(stock => stock.change! > 0).length,
    down: priced.filter(stock => stock.change! < 0).length,
  };
}
