import { isTradingDay, marketCloseMinutes, nyNow, prevTradingDay } from "./usMarketDates.ts";

/**
 * Pure rules behind the "Fill missing data" button (tested in src/lib/dataFillLogic.test.ts):
 * which date to trust, when to ask a source again, which session is the last finished one,
 * and what to do next.
 */

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);

export interface DateCandidate { date: string; source: "Finnhub" | "Tradytics"; confirmed?: boolean }

/**
 * Next report date from several calendars. A date the company confirmed wins; otherwise Finnhub's,
 * then an unconfirmed Tradytics one. Never a date before today, more than 120 days away,
 * or within 30 days after the last report (that would be the same quarter twice).
 */
export function pickNextDate(today: string, candidates: DateCandidate[], lastReport: string | null): string | null {
  const ok = candidates.filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.date) && c.date >= today && c.date <= addDays(today, 120)
    && (!lastReport || c.date > addDays(lastReport, 30)));
  const rank = (c: DateCandidate) => (c.confirmed ? 0 : c.source === "Finnhub" ? 1 : 2);
  ok.sort((a, b) => rank(a) - rank(b) || a.date.localeCompare(b.date));
  return ok[0]?.date ?? null;
}

/** Last report date from SEC filings: the newest 8-K with item 2.02 ("Results of Operations") in the
 *  last 200 days. Companies file it the day they publish results, so its filing date is the report date. */
export function lastFromSecFilings(today: string, recent: { form?: string[]; filingDate?: string[]; items?: string[] } | undefined): string | null {
  if (!recent?.form) return null;
  let best: string | null = null;
  recent.form.forEach((form, i) => {
    const filed = recent.filingDate?.[i] ?? "";
    if (form !== "8-K" || !/(?:^|,\s*)2\.02(?:,|$)/.test(recent.items?.[i] ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(filed)) return;
    if (filed > today || filed < addDays(today, -200)) return;
    if (!best || filed > best) best = filed;
  });
  return best;
}

/** Last report date: the newest past date that came with actual results. */
export function pickLastDate(today: string, rows: { date: string; hasActual: boolean }[]): string | null {
  return rows.filter((r) => r.hasActual && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.date <= today && r.date >= addDays(today, -200))
    .map((r) => r.date).sort().at(-1) ?? null;
}

/** Wait longer after every attempt that found nothing: now, 1, 3, 7, then every 14 days. */
const WAIT_DAYS = [0, 1, 3, 7, 14];
export function mayTryAgain(attempt: { tries: number; last_try: string } | undefined, now = Date.now()) {
  if (!attempt) return true;
  const wait = WAIT_DAYS[Math.min(attempt.tries, WAIT_DAYS.length - 1)] * DAY;
  return now - Date.parse(attempt.last_try) >= wait;
}

/** The newest trading session whose daily bar is final (30 minutes after the close). */
export function lastFinishedSession(now = new Date()) {
  const n = nyNow(now);
  if (isTradingDay(n.date) && n.mins >= marketCloseMinutes(n.date) + 30) return n.date;
  return prevTradingDay(n.date);
}

/** Finished trading sessions in the last `days` calendar days, newest first. */
export function recentSessions(now = new Date(), days = 45) {
  const last = lastFinishedSession(now);
  const out: string[] = [];
  for (let i = 0; i <= days; i++) {
    const d = addDays(last, -i);
    if (isTradingDay(d)) out.push(d);
  }
  return out;
}

export interface Gaps {
  universe: number;
  nextEarnings: number; nextEarningsReady: number;
  lastEarnings: number; lastEarningsReady: number;
  industry: number; industryReady: number;
  stage: number; stageReady: string[];
  longRecord: number; longRecordReady: number; noAnnualFilings: number;
  prices: number; pricesReady: string[];
  marketSessions: string[];
  /** whole-market smart-money lists that are due, stocks whose fund numbers are missing or a week old, short interest out of date (0/1) */
  smartLists: number; sponsorship: number; sponsorshipReady: string[]; shortInterest: number;
}
export interface FillTask { id: string; fn: string; body: Record<string, unknown>; label: string; labelHe: string }

/**
 * What to do next, most useful first. `skip` lists task ids that made no progress in this run,
 * `bulkFresh` says the whole calendar was read in the last 12 hours.
 */
export function planTasks(g: Gaps, opts: { bulkFresh: boolean; skip: string[]; finnhub: boolean; tradytics: boolean; massive: boolean; equibles?: boolean }): FillTask[] {
  const t: FillTask[] = [];
  const add = (task: FillTask) => { if (!opts.skip.includes(task.id)) t.push(task); };
  if ((opts.finnhub || opts.tradytics) && !opts.bulkFresh && (g.nextEarnings || g.lastEarnings))
    add({ id: "earnings-bulk", fn: "data-filler", body: { action: "earnings-bulk" }, label: "Reading the whole earnings calendar", labelHe: "קוראים את כל לוח הדוחות" });
  if (opts.finnhub && g.nextEarningsReady)
    add({ id: "earnings-each", fn: "data-filler", body: { action: "earnings-each" }, label: `Earnings dates, company by company (${g.nextEarningsReady} to check)`, labelHe: `תאריכי דוחות, חברה אחר חברה (נותרו ${g.nextEarningsReady})` });
  if (g.lastEarningsReady)
    add({ id: "last-sec", fn: "data-filler", body: { action: "last-sec" }, label: `Last report dates from SEC earnings filings (${g.lastEarningsReady} to check)`, labelHe: `תאריכי הדוח האחרון מדיווחי SEC (${g.lastEarningsReady} לבדיקה)` });
  if (opts.massive && g.marketSessions.length)
    add({ id: "sessions", fn: "data-filler", body: { action: "sessions" }, label: `Whole-market prices for ${g.marketSessions.length} day(s)`, labelHe: `מחירי כל השוק ל־${g.marketSessions.length} ימים` });
  if (g.pricesReady.length)
    add({ id: "prices", fn: "data-filler", body: { action: "prices", symbols: g.pricesReady.slice(0, 60) }, label: `Daily prices (${g.pricesReady.length} stocks behind)`, labelHe: `מחירים יומיים (${g.pricesReady.length} מניות מאחור)` });
  if (g.industryReady)
    add({ id: "industry", fn: "classify-tickers", body: { action: "run" }, label: `Industries (${g.industryReady} companies)`, labelHe: `ענפים (${g.industryReady} חברות)` });
  if (g.stageReady.length)
    add({ id: "stages", fn: "data-filler", body: { action: "stages", symbols: g.stageReady.slice(0, 40) }, label: `Stages (${g.stageReady.length} stocks)`, labelHe: `שלבים (${g.stageReady.length} מניות)` });
  if (g.smartLists)
    add({ id: "smart-lists", fn: "smart-money", body: { action: "refresh-lists" }, label: `Smart-money lists: funds, insiders, options flow, dark pool (${g.smartLists} due)`, labelHe: `רשימות הכסף החכם: קרנות, בעלי עניין, אופציות, דארק פול (${g.smartLists})` });
  if (opts.massive && g.shortInterest)
    add({ id: "short-interest", fn: "smart-money", body: { action: "short-interest" }, label: "Short interest for the whole market", labelHe: "שורט לכל השוק" });
  if (opts.equibles && g.sponsorshipReady.length)
    add({ id: "sponsorship", fn: "smart-money", body: { action: "sponsorship", symbols: g.sponsorshipReady.slice(0, 800) }, label: `Fund and short numbers (${g.sponsorshipReady.length} stocks)`, labelHe: `נתוני קרנות ושורט (${g.sponsorshipReady.length} מניות)` });
  if (g.longRecordReady)
    add({ id: "long-record", fn: "proven-strength", body: { action: "batch", limit: 6 }, label: `10-year track records (${g.longRecordReady} companies)`, labelHe: `רקורד של 10 שנים (${g.longRecordReady} חברות)` });
  return t;
}
