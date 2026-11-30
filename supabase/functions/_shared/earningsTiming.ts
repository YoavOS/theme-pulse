import { isTradingDay, marketCloseMinutes, nextTradingDay, prevTradingDay } from "./usMarketDates.ts";

export type EarningsSession = "BMO" | "AMC" | "DMH";

export function earningsSession(value: unknown): EarningsSession | null {
  const time = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (time === "bmo" || time.includes("before")) return "BMO";
  if (time === "amc" || time.includes("after")) return "AMC";
  if (time === "dmh" || time.includes("during")) return "DMH";
  return null;
}

export function reactionSessions(date: string, time: EarningsSession | null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isTradingDay(date)) return null;
  if (time === "BMO") return { prior: prevTradingDay(date), reaction: date };
  if (time === "AMC") return { prior: date, reaction: nextTradingDay(date) };
  return null;
}

export function sessionAt(date: string, mins: number): EarningsSession | null {
  if (!isTradingDay(date)) return null;
  return mins < 570 ? "BMO" : mins >= marketCloseMinutes(date) ? "AMC" : "DMH";
}
