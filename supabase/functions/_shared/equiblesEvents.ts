// Equibles events for the chart: coming dates (next earnings, scheduled investor events, expected deal closings)
// and past company catalysts (the company's own press releases, merger announcements).
import { equiblesCompany, equiblesMarket } from "./equiblesCompany.ts";
import type { FutureEvent, FutureKind } from "./futureEvents.ts";

import { dealsFor, dealTerms, type Deal } from "./equiblesText.ts";
export { dealsFor, dealTerms, type Deal };
type InvestorEvent = { ticker?: string; eventType?: string; eventTypeName?: string; title?: string; callDate?: string; status?: string; webcastUrl?: string | null };

const KIND: Record<string, FutureKind> = { EarningsCall: "Earnings", InvestorDay: "Investor day", AnalystDay: "Investor day", ShareholderMeeting: "Shareholder vote", AnnualMeeting: "Shareholder vote" };

/** Coming dates from Equibles for one stock. Uses cached data; costs at most one request per part per day. */
// deno-lint-ignore no-explicit-any
export async function equiblesUpcoming(db: any, symbol: string, today: string): Promise<FutureEvent[]> {
  const [own, upcoming, mergers] = await Promise.all([
    equiblesCompany(db, symbol, ["irEvents"]).catch(() => null),
    equiblesMarket(db, "upcoming").catch(() => null),
    equiblesMarket(db, "mergers").catch(() => null),
  ]);
  const out: FutureEvent[] = [];
  const next = (own?.data.irEvents as { nextEarnings?: { date?: string; basis?: string } } | null)?.nextEarnings;
  if (next?.date && next.date > today) {
    const estimated = next.basis !== "confirmed";
    out.push({ date: next.date, kind: "Earnings", title: estimated ? "Next earnings (estimated date)" : "Next earnings report",
      quote: estimated ? "Estimated from the company's usual reporting schedule; the company hasn't confirmed it yet." : "Date confirmed by the company.",
      source: "Equibles", exact: !estimated, found: today });
  }
  for (const e of ((upcoming as { data?: InvestorEvent[] } | null)?.data ?? [])) {
    if (e.ticker?.toUpperCase() !== symbol || !e.callDate) continue;
    const date = e.callDate.slice(0, 10);
    if (date <= today) continue;
    const kind = KIND[e.eventType ?? ""] ?? "Webcast / presentation";
    if (kind === "Earnings" && out.some((x) => x.kind === "Earnings")) continue;
    out.push({ date, kind, title: String(e.title ?? e.eventTypeName ?? kind).slice(0, 80), quote: `${e.eventTypeName ?? "Event"} scheduled by the company (${e.status ?? "scheduled"}).`,
      source: "Equibles", url: e.webcastUrl ?? undefined, exact: true, found: today });
  }
  for (const d of dealsFor(mergers, symbol)) {
    const other = d.role === "target" ? d.acquirer?.name : d.target?.name;
    const by = d.expectedClosingBy && d.expectedClosingBy > today ? d.expectedClosingBy : null;
    if (!by) continue;
    out.push({ date: today, end: by, kind: "Deal closing",
      title: (d.role === "target" ? `Sale to ${other}` : `Purchase of ${other}`).slice(0, 80),
      quote: `${d.expectedClosing ? `Expected to close ${d.expectedClosing}` : "Expected closing window from the filing"}${dealTerms(d) ? ` · ${dealTerms(d)}` : ""}.`,
      source: "Equibles (SEC filings)", url: d.filings?.[0]?.url, exact: false, found: d.announcementDate ?? today });
  }
  return out;
}

export type ReleaseItem = { headline: string; summary: string | null; source: string; url: string; time: number; related: string };

/** The company's own press releases and merger announcements, as chart news items. Uses cached data. */
// deno-lint-ignore no-explicit-any
export async function equiblesReleases(db: any, symbol: string): Promise<ReleaseItem[]> {
  const [own, mergers] = await Promise.all([
    equiblesCompany(db, symbol, ["irNews"]).catch(() => null),
    equiblesMarket(db, "mergers").catch(() => null),
  ]);
  const news = ((own?.data.irNews as { data?: { publishedAt?: string; title?: string; url?: string; summary?: string | null }[] } | null)?.data ?? []);
  const items: ReleaseItem[] = news.flatMap((n) => {
    const time = Date.parse(n.publishedAt ?? "");
    return n.title && n.url && Number.isFinite(time) ? [{ headline: n.title, summary: n.summary ?? null, source: "Company press release", url: n.url, time: time / 1000, related: symbol }] : [];
  });
  for (const d of dealsFor(mergers, symbol)) {
    const time = Date.parse(d.announcementDate ?? "");
    if (!Number.isFinite(time)) continue;
    const headline = `${d.acquirer?.name ?? "A buyer"} agrees to acquire ${d.target?.name ?? symbol}${dealTerms(d) ? ` (${dealTerms(d)})` : ""}`;
    items.push({ headline, summary: d.expectedClosing ? `Expected to close ${d.expectedClosing}.` : null, source: "SEC merger filing",
      url: d.filings?.[0]?.url ?? "", time: time / 1000 + 12 * 3600, related: symbol });
  }
  return items;
}
