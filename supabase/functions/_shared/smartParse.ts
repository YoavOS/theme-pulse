/**
 * "Who's behind it" — turns Equibles, Tradytics and Massive answers into the small shapes the app shows.
 * Pure; tested against real saved answers in src/lib/smartParse.test.ts.
 */
// deno-lint-ignore-file no-explicit-any
import type { IssuerAppearance } from "./issuerAppearances.ts";

type J = any;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const arr = (v: unknown): J[] => (Array.isArray(v) ? v : []);

// ---------- Funds (13F) ----------
/** One quarter of 13F filings: reported filer count and aggregate shares. */
export interface FundQuarter { date: string; funds: number | null; changePct: number | null; shares?: number | null; pctOut?: number | null }
export interface FundMove { name: string; deltaShares: number | null; deltaValue: number | null; isNew: boolean; soldOut: boolean }
export interface Owners {
  quarters: FundQuarter[];          // oldest → newest
  reportDate: string | null;
  buyers: FundMove[]; sellers: FundMove[];
  totalBuyers: number | null; totalSellers: number | null;
  instPct: number | null;            // institutions' share of shares outstanding (%)
  ownershipUnavailable?: "inconsistent" | "missing";
  insiderPct: number | null;
  /** registered funds (mutual funds/ETFs, N-PORT) — overlaps with the 13F number, so not added to it */
  fundsPct?: number | null;
  sharesOut?: number | null;
  /** change in shares held by all 13F filers together last quarter (%), the real measure of "more of the company owned" */
  sharesChangePct?: number | null;
  v?: number;
}
export function validOwnershipPercent(value: unknown) {
  const p = num(value);
  return p != null && p >= 0 && p <= 100 ? p : null;
}

/** Existing cached responses used one denominator for every quarter and sometimes inferred the headline ratio. */
export function fundOwnership(o: Owners | null | undefined, fallback: number | null | undefined = null) {
  return o ? o.v === 2 ? null : validOwnershipPercent(o.instPct) : validOwnershipPercent(fallback);
}

export function fundOwnershipIssue(o: Owners) {
  if (o.ownershipUnavailable === "inconsistent" || (o.instPct != null && o.instPct > 100)) {
    return "The provider’s reported holdings exceeded 100% of shares outstanding. A reliable ownership percentage is unavailable.";
  }
  return "A quarter-matched ownership percentage is unavailable.";
}

/** Compare adjacent fiscal quarters, with room for calendar-month length differences. */
export function adjacentFundQuarters(older: string, newer: string) {
  const days = (Date.parse(newer) - Date.parse(older)) / 86_400_000;
  return days >= 75 && days <= 105;
}

export function parseOwners(ownership: J, activity: J, summary?: J): Owners {
  const sharesOut = num(summary?.sharesOutstanding);
  const rows = arr(ownership?.data).map(q => ({
    date: day(q.reportDate)!, funds: num(q.institutions), changePct: num(q.changePercent), shares: num(q.totalShares),
  })).filter(q => q.date);
  const quarters = [...new Map(rows.map(row => [row.date,row])).values()].sort((a,b) => a.date.localeCompare(b.date));
  const qa = quarters.at(-1), qb = quarters.at(-2);
  const summaryDate = day(summary?.reportDate);
  const rawPct = num(summary?.institutional?.percentOutstanding);
  const summaryAligned = !!summaryDate && (!qa || summaryDate === qa.date);
  const instPct = summaryAligned ? validOwnershipPercent(rawPct) : null;
  const activityDate = day(activity?.reportDate);
  const alignedActivity = !qa || activityDate === qa.date;
  const move = (m: J): FundMove => ({ name: str(m.name) ?? "?", deltaShares: num(m.deltaShares), deltaValue: num(m.deltaValue), isNew: m.isNewPosition === true, soldOut: m.isSoldOut === true });
  return {
    quarters,
    reportDate: qa?.date ?? activityDate ?? summaryDate,
    buyers: alignedActivity ? arr(activity?.buyers).map(move) : [], sellers: alignedActivity ? arr(activity?.sellers).map(move) : [],
    totalBuyers: alignedActivity ? num(activity?.totalBuyers) : null, totalSellers: alignedActivity ? num(activity?.totalSellers) : null,
    instPct, ownershipUnavailable: instPct == null ? rawPct != null && rawPct > 100 ? "inconsistent" : "missing" : undefined,
    insiderPct: summaryAligned ? validOwnershipPercent(summary?.insiders?.percentOutstanding) : null,
    fundsPct: summaryAligned ? validOwnershipPercent(summary?.funds?.percentOutstanding) : null, sharesOut,
    sharesChangePct: qa?.shares != null && qb?.shares && adjacentFundQuarters(qb.date,qa.date)
      ? Math.round((qa.shares / qb.shares - 1) * 10000) / 100 : null,
    v: 3,
  };
}

// ---------- Insiders ----------
export interface InsiderTrade {
  date: string; name: string; role: string | null; side: "buy" | "sell"; shares: number | null; value: number | null; price: number | null; plan: boolean;
  /** shares this person still held (in this form of ownership) right after the trade */
  ownedAfter?: number | null; form?: string | null;
  /** the trade as % of what they held before it (a sale of 2% of a holding is not the same as selling 60%) */
  posPct?: number | null;
}
/** One insider's open-market trades over 90 days, against what they held. */
export interface InsiderPerson { name: string; role: string | null; side: "buy" | "sell"; shares: number; value: number; plannedShare: number; heldAfter: number | null; pctOfHolding: number | null; last: string }
export interface ProposedSale { filed: string; name: string; relation: string | null; shares: number | null; value: number | null; saleDate: string | null }
export interface Insiders { trades: InsiderTrade[]; proposed: ProposedSale[]; buyValue90: number; sellValue90: number; buyers90: number; sellers90: number; people90?: InsiderPerson[]; v?: number }
/** Open-market trades only (grants, option exercises and tax sales are not decisions to buy or sell). */
export function parseInsiders(tx: J, proposed: J, today: string): Insiders {
  const trades: InsiderTrade[] = arr(tx?.data).filter((t) => t.isOpenMarketTrade === true && (t.transactionType === "Buy" || t.transactionType === "Sell"))
    .map((t) => ({ date: day(t.transactionDate)!, name: str(t.insiderName) ?? "?", role: str(t.role), side: t.transactionType === "Buy" ? "buy" as const : "sell" as const,
      shares: num(t.shares), value: num(t.value), price: num(t.pricePerShare), plan: t.isRule10b5One === true,
      ownedAfter: num(t.sharesOwnedAfter), form: str(t.ownershipForm),
      posPct: (() => { const sh = num(t.shares), after = num(t.sharesOwnedAfter); if (sh == null || after == null) return null; const before = t.transactionType === "Buy" ? after - sh : after + sh; return before > 0 ? Math.round((sh / before) * 10000) / 100 : null; })() }))
    .filter((t) => t.date);
  const since = new Date(Date.parse(today) - 90 * 864e5).toISOString().slice(0, 10);
  const recent = trades.filter((t) => t.date >= since);
  const who = (side: "buy" | "sell") => new Set(recent.filter((t) => t.side === side).map((t) => t.name)).size;
  const sum = (side: "buy" | "sell") => recent.filter((t) => t.side === side).reduce((s, t) => s + (t.value ?? 0), 0);
  // per person: everything they bought or sold in 90 days vs what they held before the first of those trades
  const people = new Map<string, InsiderPerson & { _after: Map<string, { d: string; v: number }> }>();
  for (const t of recent) {
    const k = `${t.name}|${t.side}`;
    const p = people.get(k) ?? { name: t.name, role: t.role, side: t.side, shares: 0, value: 0, plannedShare: 0, heldAfter: null, pctOfHolding: null, last: t.date, _after: new Map() };
    p.shares += t.shares ?? 0; p.value += t.value ?? 0; if (t.plan) p.plannedShare += t.shares ?? 0;
    if (t.date > p.last) p.last = t.date;
    // latest holding in each form of ownership (direct, through a trust, …)
    const f = t.form ?? "?", prev = p._after.get(f);
    if (t.ownedAfter != null && (!prev || t.date >= prev.d)) p._after.set(f, { d: t.date, v: t.ownedAfter });
    people.set(k, p);
  }
  const people90: InsiderPerson[] = [...people.values()].map(({ _after, ...p }) => {
    const held = _after.size ? [..._after.values()].reduce((a, x) => a + x.v, 0) : null;
    const before = held == null ? null : p.side === "sell" ? held + p.shares : held - p.shares;
    return { ...p, plannedShare: p.shares ? Math.round((p.plannedShare / p.shares) * 100) / 100 : 0, heldAfter: held, pctOfHolding: before && before > 0 ? Math.round((p.shares / before) * 10000) / 100 : null };
  }).sort((a, b) => b.value - a.value);
  return {
    trades, people90, v: 2,
    proposed: arr(proposed?.data).map((p) => ({ filed: day(p.filingDate)!, name: str(p.sellerName) ?? "?", relation: str(p.relationshipToIssuer), shares: num(p.sharesToBeSold), value: num(p.aggregateMarketValue), saleDate: day(p.approxSaleDate) })).filter((p) => p.filed),
    buyValue90: sum("buy"), sellValue90: sum("sell"), buyers90: who("buy"), sellers90: who("sell"),
  };
}

// ---------- Short interest and float ----------
export interface ShortPoint { date: string; shares: number; daysToCover: number | null; avgVolume: number | null }
export interface Shorts { history: ShortPoint[]; float: number | null; floatPct: number | null; pctFloat: number | null; changePct: number | null }
/** Massive short interest (newest or oldest first) plus Massive free float. */
export function parseShorts(rows: J, float: J): Shorts {
  const byDate = new Map<string, ShortPoint>();
  for (const r of arr(rows?.results ?? rows)) {
    const d = day(r.settlement_date), s = num(r.short_interest);
    if (d && s != null) byDate.set(d, { date: d, shares: s, daysToCover: num(r.days_to_cover), avgVolume: num(r.avg_daily_volume) });
  }
  const history = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const f = arr(float?.results)[0];
  const free = num(f?.free_float), last = history.at(-1), prev = history.at(-2);
  return {
    history, float: free, floatPct: num(f?.free_float_percent),
    pctFloat: last && free ? (last.shares / free) * 100 : null,
    changePct: last && prev && prev.shares ? (last.shares / prev.shares - 1) * 100 : null,
  };
}

// ---------- Options (Tradytics) ----------
export interface OptionsView { date: string | null; iv30: number | null; ivRank: number | null; ivPercentile: number | null; expectedMovePct: number | null; expectedMoveExpiry: string | null; earningsMovePct: number | null; realized20: number | null }
export function parseVolatility(v: J): OptionsView {
  const d = v?.data ?? {};
  const em = d.expected_move ?? {}, er = d.earnings_move ?? {};
  return {
    date: day(d.date), iv30: num(d.atm_iv_30d) != null ? d.atm_iv_30d * 100 : null,
    ivRank: num(d.iv_rank) != null ? d.iv_rank * 100 : null, ivPercentile: num(d.iv_percentile) != null ? d.iv_percentile * 100 : null,
    expectedMovePct: num(em.move_pct), expectedMoveExpiry: day(em.expiry), earningsMovePct: num(er?.move_pct), realized20: num(d.realized_vol_20d) != null ? d.realized_vol_20d * 100 : null,
  };
}
export interface DarkLevel { price: number; notional: number; distancePct: number | null; share: number | null }
export function parseDarkLevels(v: J): { from: string | null; to: string | null; levels: DarkLevel[] } {
  return {
    from: day(v?.meta?.from), to: day(v?.meta?.to),
    levels: arr(v?.data).map((l) => ({ price: num(l.price)!, notional: num(l.notional_usd) ?? 0, distancePct: num(l.distance_pct), share: num(l.share) })).filter((l) => l.price != null),
  };
}
export interface FlowRow { symbol: string | null; sector: string | null; net: number; bullish: number; bearish: number; total: number; vsAverage: number | null; changePct: number | null }
export function parseFlowLeaders(v: J): { date: string | null; rows: FlowRow[] } {
  return {
    date: day(v?.meta?.date),
    rows: arr(v?.data).map((r) => ({ symbol: str(r.symbol), sector: str(r.sector), net: num(r.net_premium_usd) ?? 0, bullish: num(r.bullish_premium_usd) ?? 0, bearish: num(r.bearish_premium_usd) ?? 0,
      total: num(r.premium_usd) ?? 0, vsAverage: num(r.premium_vs_average), changePct: num(r.change_pct) })),
  };
}
export interface UnusualRow { symbol: string; type: "call" | "put"; strike: number | null; expiry: string | null; dte: number | null; premium: number; volToOi: number | null }
export function parseUnusual(v: J): { date: string | null; rows: UnusualRow[] } {
  return {
    date: day(v?.meta?.date),
    rows: arr(v?.data).filter((r) => str(r.symbol)).map((r) => ({ symbol: r.symbol, type: r.type === "put" ? "put" as const : "call" as const, strike: num(r.strike), expiry: day(r.expiry), dte: num(r.dte), premium: num(r.premium_usd) ?? 0, volToOi: num(r.volume_to_open_interest) })),
  };
}
export interface DarkDay { symbol: string; dark: number; close: number | null }
export function parseDarkDaily(v: J): { date: string | null; rows: DarkDay[] } {
  return { date: day(v?.meta?.date), rows: arr(v?.data).filter((r) => str(r.symbol)).map((r) => ({ symbol: r.symbol, dark: num(r.dark_notional_usd) ?? 0, close: num(r.close) })) };
}
export interface Gamma { date: string | null; spot: number | null; total: number | null; flip: number | null; callWall: number | null; putWall: number | null }
export function parseGamma(v: J): Gamma {
  const d = v?.data ?? {};
  return { date: day(d.date), spot: num(d.spot), total: num(d.total), flip: num(d.levels?.flip), callWall: num(d.levels?.call_wall), putWall: num(d.levels?.put_wall) };
}

// ---------- Analysts (Tradytics) ----------
export interface Analysts { rating: string | null; buy: number; hold: number; sell: number; targetLow: number | null; targetMedian: number | null; targetHigh: number | null; recent: { date: string; firm: string; action: string | null; grade: string | null }[] }
export function parseAnalysts(v: J): Analysts {
  const d = v?.data ?? {}, c = d.consensus ?? {}, t = d.price_target ?? {};
  return {
    rating: str(c.rating), buy: (num(c.strong_buy) ?? 0) + (num(c.buy) ?? 0), hold: num(c.hold) ?? 0, sell: (num(c.sell) ?? 0) + (num(c.strong_sell) ?? 0),
    targetLow: num(t.low), targetMedian: num(t.median), targetHigh: num(t.high),
    recent: arr(d.grades).map((g) => ({ date: day(g.date)!, firm: str(g.firm) ?? "?", action: str(g.action), grade: str(g.grade) })).filter((g) => g.date),
  };
}

// ---------- Earnings call (Equibles brief + tone) ----------
export interface GuideItem { metric: string; period: string | null; low: number | null; high: number | null; unit: string | null; change: string | null; quote: string | null }
export interface CallBrief { fiscalYear: number | null; fiscalQuarter: number | null; callDate: string | null; tldr: string | null; bullish: string[]; bearish: string[]; newBullish: string[]; newBearish: string[]; dropped: string[]; guidance: GuideItem[]; tone: number | null; hedging: number | null }
export function parseBrief(briefs: J, insights?: J): CallBrief | null {
  const b = arr(briefs?.data)[0];
  if (!b) return null;
  const ins = arr(insights?.data).find((i) => i.fiscalYear === b.fiscalYear && i.fiscalQuarter === b.fiscalQuarter) ?? arr(insights?.data)[0];
  const shift = b.narrativeShift ?? {};
  const items = arr(b.guidanceComparison?.issuedAtCall).flatMap((f) => arr(f.items));
  const strs = (v: unknown) => arr(v).filter((x) => typeof x === "string") as string[];
  return {
    fiscalYear: num(b.fiscalYear), fiscalQuarter: num(b.fiscalQuarter), callDate: day(b.callDate), tldr: str(b.tldr),
    bullish: strs(b.bullish), bearish: strs(b.bearish),
    newBullish: shift.derived === true && !arr(shift.noLongerRaised).length && strs(shift.newBullish).length === strs(b.bullish).length ? [] : strs(shift.newBullish),
    newBearish: shift.derived === true && !arr(shift.noLongerRaised).length && strs(shift.newBearish).length === strs(b.bearish).length ? [] : strs(shift.newBearish),
    dropped: strs(shift.noLongerRaised),
    guidance: items.map((i) => ({ metric: str(i.metric) ?? "?", period: str(i.period), low: num(i.low), high: num(i.high), unit: str(i.unit), change: str(i.changeVsPrior), quote: str(i.quote) })),
    tone: num(ins?.toneScore), hedging: num(ins?.hedgingScore),
  };
}

// ---------- Equibles screener → one sponsorship row per stock ----------
export interface SponsorRow {
  symbol: string; filer_count: number | null; filer_delta: number | null; inst_own_pct: number | null; conviction_pct: number | null; active_holder_change_pct: number | null;
  short_pct: number | null; days_to_cover: number | null; squeeze_score: number | null; insider_score: number | null; net_insider_buy: number | null; quarter_end: string | null; short_date: string | null;
}
export function parseScreener(v: J): { rows: SponsorRow[]; notFound: string[] } {
  const q = day(v?.vintages?.thirteenFQuarterEnd), si = day(v?.vintages?.shortInterestSettlementDate);
  return {
    rows: arr(v?.data).filter((r) => str(r.ticker)).map((r) => ({
      symbol: String(r.ticker).toUpperCase(), filer_count: num(r.filerCount), filer_delta: num(r.filerDelta), inst_own_pct: validOwnershipPercent(r.institutionalOwnershipPercent),
      conviction_pct: num(r.convictionSharePercent), active_holder_change_pct: num(r.activeHolderChangePercent), short_pct: num(r.shortInterestPercent),
      days_to_cover: num(r.daysToCover), squeeze_score: num(r.squeezeScore), insider_score: num(r.insiderSentimentScore), net_insider_buy: num(r.netInsiderBuy),
      quarter_end: q, short_date: si,
    })),
    notFound: arr(v?.notFound).map(String),
  };
}

// ---------- Whole-market lists (Equibles) ----------
export interface FundListRow { symbol: string; company: string | null; deltaValue: number | null; deltaShares: number | null; filers: number | null; deltaFilers: number | null }
export function parseFundList(v: J): { reportDate: string | null; rows: FundListRow[] } {
  return {
    reportDate: day(v?.reportDate),
    rows: arr(v?.data).filter((r) => str(r.ticker)).map((r) => ({ symbol: String(r.ticker).toUpperCase(), company: str(r.company), deltaValue: num(r.deltaValue), deltaShares: num(r.deltaShares), filers: num(r.filerCount), deltaFilers: num(r.deltaFilerCount) })),
  };
}
export interface ClusterRow { symbol: string; score: number | null; buyers: number | null; sellers: number | null; netBuy: number | null; cluster: boolean }
export function parseClusters(v: J): { windowDays: number | null; total: number | null; rows: ClusterRow[] } {
  return {
    windowDays: num(v?.windowDays), total: num(v?.meta?.total),
    rows: arr(v?.data).filter((r) => str(r.ticker)).map((r) => ({ symbol: String(r.ticker).toUpperCase(), score: num(r.score), buyers: num(r.distinctBuyers), sellers: num(r.distinctSellers), netBuy: num(r.netBuyValue), cluster: r.isClusterBuy === true })),
  };
}
export interface SqueezeRow { symbol: string; score: number | null; shortPct: number | null; daysToCover: number | null; siChangePct: number | null }
export function parseSqueeze(v: J): { date: string | null; rows: SqueezeRow[] } {
  return {
    date: day(v?.settlementDate),
    rows: arr(v?.data).filter((r) => str(r.ticker)).map((r) => ({ symbol: String(r.ticker).toUpperCase(), score: num(r.score), shortPct: num(r.shortInterestPercentOfShares), daysToCover: num(r.daysToCover), siChangePct: num(r.shortInterestChangePercent) })),
  };
}
export interface SectorFlow { sector: string; net: number; bought: number; sold: number }
export function parseSectorFlows(v: J): { reportDate: string | null; rows: SectorFlow[] } {
  return {
    reportDate: day(v?.reportDate),
    rows: arr(v?.total?.sectors).map((s) => ({ sector: str(s.name) ?? str(s.group) ?? "?", net: num(s.netValue) ?? 0, bought: num(s.boughtValue) ?? 0, sold: num(s.soldValue) ?? 0 })).sort((a, b) => b.net - a.net),
  };
}

// ---------- 8-K events (Massive) ----------
export interface FilingEvent { date: string; category: string; detail: string | null; text: string | null; url: string | null; form?: "8-K" | "6-K"; acceptedAt?: string; publicUpdate?: boolean; appearances?: IssuerAppearance[] }

export function filingIdentity(url?: string | null) {
  const accession = url?.match(/^https?:\/\/(?:www\.)?sec\.gov\/archives\/edgar\/data\/\d+\/(\d{18}|\d{10}-\d{2}-\d{6})(?:\/|\.txt\b)/i)?.[1];
  return accession ? accession.replace(/-/g, "") : url || undefined;
}
export function parseEvents(v: J, issuer?: { symbol: string; cik: number | null }): FilingEvent[] {
  return arr(v?.results).filter(r => !issuer || (issuer.cik != null ? Number(r.cik) === issuer.cik
    : arr(r.tickers).some(t => typeof t === "string" && t.toUpperCase() === issuer.symbol)))
    .map((r) => ({ date: day(r.filing_date)!, category: str(r.secondary_category) ?? str(r.primary_category) ?? "other", detail: str(r.tertiary_category), text: str(r.supporting_text), url: str(r.filing_url) })).filter((e) => e.date);
}

/** Filing rows from the issuer's own EDGAR submissions when structured disclosures are missing. */
export function submissionEvents(cik: number, recent: unknown, today: string, days = 400, maxRows = 12): FilingEvent[] {
  const data = recent as Record<string, unknown> | null | undefined;
  const minimum = new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0,10);
  const results: FilingEvent[] = [];
  for (let i = 0; i < arr(data?.form).length && results.length < maxRows; i++) {
    const form = arr(data?.form)[i];
    if (form !== "6-K" && form !== "8-K") continue;
    const date = day(arr(data?.filingDate)[i]);
    const accession = str(arr(data?.accessionNumber)[i]);
    const document = str(arr(data?.primaryDocument)[i]);
    if (!date || date < minimum || date > today || !accession || !/^\d{10}-\d{2}-\d{6}$/.test(accession)
      || !document || !/^[\w.-]+\.html?$/i.test(document)) continue;
    const items = new Set(String(arr(data?.items)[i] ?? "").split(",").map(s => s.trim()));
    const category = items.has("2.02") ? "earnings_and_performance" : items.has("2.01") ? "acquisition"
      : items.has("1.01") ? "material_agreements" : items.has("5.02") ? "executive_leadership" : "issuer_filing";
    const description = str(arr(data?.primaryDocDescription)[i]);
    const text = description && !/^(?:(?:form\s+)?[68]-k|current report|report of foreign private issuer)$/i.test(description) ? description : null;
    results.push({ date,form,category,detail:null,text,
      url:`https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replace(/-/g,"")}/${document}`,
      acceptedAt:str(arr(data?.acceptanceDateTime)[i]) ?? undefined,
      publicUpdate: items.has("7.01") || items.has("8.01") || undefined });
  }
  return results;
}

// ---------- IPOs (Massive) ----------
export interface IpoRow { symbol: string; name: string | null; listed: string; price: number | null; size: number | null; exchange: string | null }
/** Common-stock IPOs that have listed (SPAC units, rights and warrants left out). */
export function parseIpos(v: J): IpoRow[] {
  return arr(v?.results)
    .filter((r) => str(r.ticker) && day(r.listing_date) && (str(r.security_type) ?? "CS") === "CS" && !/withdrawn|postponed|rumor/i.test(str(r.ipo_status) ?? ""))
    .map((r) => ({ symbol: String(r.ticker).toUpperCase(), name: str(r.issuer_name), listed: day(r.listing_date)!, price: num(r.final_issue_price), size: num(r.total_offer_size), exchange: str(r.primary_exchange) }))
    .sort((a, b) => b.listed.localeCompare(a.listed));
}

// ---------- well-known funds (Tradytics disclosures) ----------
export interface FundMoveRow { symbol: string; weight: number | null; change: string | null; sharesChange: number | null }
export interface FamousFund {
  slug: string; name: string; manager: string | null; quarter: string | null; value: number | null; positions: number | null;
  cagr: number | null; cagrSpy: number | null; r1y: number | null; r3y: number | null; maxDd: number | null; years: number | null;
  top: FundMoveRow[]; buys: FundMoveRow[]; sells: FundMoveRow[];
}
const moves = (a: unknown): FundMoveRow[] => arr(a).filter((x) => str(x.symbol)).map((x) => ({ symbol: String(x.symbol).toUpperCase(), weight: num(x.weight), change: str(x.change), sharesChange: num(x.shares_change) }));
export function parseFamousFunds(v: J): FamousFund[] {
  return arr(v?.data).filter((f) => str(f.slug)).map((f) => ({
    slug: String(f.slug), name: str(f.name) ?? String(f.slug), manager: str(f.manager), quarter: day(f.quarter), value: num(f.value_usd), positions: num(f.positions),
    cagr: num(f.cagr), cagrSpy: num(f.cagr_spy), r1y: num(f.return_1y), r3y: num(f.return_3y), maxDd: num(f.max_drawdown), years: num(f.years),
    top: moves(f.top_holdings), buys: moves(f.top_buys), sells: moves(f.top_sells),
  }));
}

// ---------- today's movers explained (Tradytics insights) ----------
export interface MoverRow { symbol: string; name: string | null; title: string | null; summary: string | null; time: string | null }
export function parseMovers(v: J): MoverRow[] {
  return arr(v?.data).filter((r) => str(r.symbol)).map((r) => ({ symbol: String(r.symbol).toUpperCase(), name: str(r.name), title: str(r.title), summary: str(r.summary), time: str(r.time) }));
}
