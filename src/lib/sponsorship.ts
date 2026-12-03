/**
 * Fund sponsorship from 13F filings (Equibles screener, saved weekly in `sponsorship`):
 * how many funds hold a stock and how that count changed last quarter. Rising fund counts in a
 * leading stock is the "I" in CAN SLIM (institutional sponsorship increasing). Pure; tested.
 */
export interface Sponsor {
  symbol: string; filer_count: number | null; filer_delta: number | null; inst_own_pct: number | null;
  short_pct: number | null; days_to_cover: number | null; quarter_end: string | null; short_date: string | null;
}
export type FundTrend = "new" | "adding" | "steady" | "leaving";
export interface FundView { trend: FundTrend; pct: number | null; funds: number; delta: number; quarter: string | null }

/** Fewer funds than this a quarter earlier = a newly covered stock (IPO, spin-off): the % change means nothing. */
const NEW_BELOW = 20;

export function fundView(s: Sponsor | null | undefined): FundView | null {
  if (!s || s.filer_count == null || s.filer_delta == null) return null;
  const prev = s.filer_count - s.filer_delta;
  if (prev < NEW_BELOW) return { trend: "new", pct: null, funds: s.filer_count, delta: s.filer_delta, quarter: s.quarter_end };
  const pct = (s.filer_delta / prev) * 100;
  return { trend: pct >= 3 ? "adding" : pct <= -3 ? "leaving" : "steady", pct, funds: s.filer_count, delta: s.filer_delta, quarter: s.quarter_end };
}

const sign = (v: number, d = 0) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}`;
const qLabel = (iso: string | null) => { if (!iso) return ""; const m = Number(iso.slice(5, 7)); return `Q${Math.ceil(m / 3)}`; };

/** "funds +12% in Q3 (3,252 hold)" · "first funds: 741 took positions" · "short 14% of shares" */
export function sponsorPhrases(s: Sponsor | null | undefined): string[] {
  const out: string[] = [];
  const f = fundView(s);
  if (f) {
    if (f.trend === "new") out.push(`newly owned: ${f.funds.toLocaleString("en-US")} funds took positions`);
    else out.push(`funds ${sign(f.pct!, Math.abs(f.pct!) < 10 ? 1 : 0)}% in ${qLabel(f.quarter)} (${f.funds.toLocaleString("en-US")} hold)`);
  }
  if (s?.short_pct != null && s.short_pct >= 10) out.push(`short ${s.short_pct.toFixed(0)}% of shares${s.days_to_cover != null ? `, ${s.days_to_cover.toFixed(1)} days to cover` : ""}`);
  return out;
}

/** 0–100: where a stock's fund-count change ranks among all stocks with data (newly owned stocks rank high). */
export function sponsorScores(rows: Iterable<Sponsor>): Map<string, number> {
  const vals: { s: string; v: number }[] = [];
  for (const r of rows) {
    const f = fundView(r);
    if (!f) continue;
    vals.push({ s: r.symbol, v: f.trend === "new" ? 1e6 + f.funds : f.pct! });
  }
  vals.sort((a, b) => a.v - b.v);
  const out = new Map<string, number>();
  vals.forEach((x, i) => out.set(x.s, vals.length > 1 ? Math.round((i / (vals.length - 1)) * 100) : 50));
  return out;
}

/** How funds treated a group of stocks last quarter: "12 of 15 gained funds (median +4%)". */
export function groupFunds(symbols: string[], by: Map<string, Sponsor>) {
  const views = symbols.map((s) => fundView(by.get(s))).filter((v): v is FundView => !!v && v.trend !== "new");
  if (!views.length) return null;
  const pcts = views.map((v) => v.pct!).sort((a, b) => a - b);
  const median = pcts[Math.floor(pcts.length / 2)];
  const up = views.filter((v) => v.delta > 0).length;
  return { counted: views.length, up, median, text: `${up} of ${views.length} gained funds last quarter (median ${sign(median, 1)}%)` };
}
