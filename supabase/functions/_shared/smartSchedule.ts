import { lastFinishedSession } from "./fillLogic.ts";

/**
 * When each whole-market "smart money" list is due again. Shared by smart-money (which fetches them)
 * and data-filler (which decides whether the Fill button has work to do).
 * 13F lists change once a quarter (checked weekly), short-squeeze data every two weeks (checked every
 * 3 days), options flow, dark pool and insider clusters every session.
 */
export type Every = "week" | "3days" | "session";
export type Source = "equibles" | "tradytics" | "massive";
export const LIST_SCHEDULE: { key: string; every: Every; source: Source }[] = [
  { key: "funds-top-buys", every: "week", source: "equibles" },
  { key: "funds-new-positions", every: "week", source: "equibles" },
  { key: "funds-most-new-holders", every: "week", source: "equibles" },
  { key: "funds-sector-flows", every: "week", source: "equibles" },
  { key: "insider-clusters", every: "session", source: "equibles" },
  { key: "squeeze", every: "3days", source: "equibles" },
  { key: "flow-bullish", every: "session", source: "tradytics" },
  { key: "flow-bearish", every: "session", source: "tradytics" },
  { key: "flow-sectors", every: "session", source: "tradytics" },
  { key: "options-unusual", every: "session", source: "tradytics" },
  { key: "darkpool-daily", every: "session", source: "tradytics" },
  { key: "gamma-spy", every: "session", source: "tradytics" },
  { key: "gamma-qqq", every: "session", source: "tradytics" },
  { key: "breadth", every: "session", source: "tradytics" },
  { key: "themes", every: "session", source: "tradytics" },
  { key: "short-volume", every: "session", source: "massive" },
  { key: "ipos", every: "3days", source: "massive" },
  { key: "funds-famous", every: "week", source: "tradytics" },
  { key: "movers", every: "session", source: "tradytics" },
];

const H = 3600_000, D = 24 * H;
export function listDue(every: Every, fetchedAt: string | null | undefined, asOf: string | null | undefined, now = new Date()) {
  if (!fetchedAt) return true;
  const age = now.getTime() - Date.parse(fetchedAt);
  if (every === "week") return age > 7 * D;
  if (every === "3days") return age > 3 * D;
  // a session list is due once a newer session has finished (but not more than every 2 hours)
  return (asOf ?? "") < lastFinishedSession(now) && age > 2 * H;
}

export function dueListKeys(rows: { key: string; as_of: string | null; fetched_at: string }[], keys: Record<Source, boolean>, now = new Date()) {
  const by = new Map(rows.map((r) => [r.key, r]));
  return LIST_SCHEDULE.filter((l) => keys[l.source] && listDue(l.every, by.get(l.key)?.fetched_at, by.get(l.key)?.as_of, now)).map((l) => l.key);
}

/** A stock's fund/short numbers (Equibles screener) are asked again after a week. */
export const SPONSOR_DAYS = 7;
/** FINRA publishes short interest twice a month; ask Massive once the newest saved date is this old. */
export const SHORT_INTEREST_DAYS = 15;
