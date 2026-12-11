// Pure helpers for Equibles data (no Deno APIs, so the front end and its tests can import them).

type Side = { name?: string | null; ticker?: string | null };
export type Deal = {
  acquirer?: Side; target?: Side; announcementDate?: string; status?: string; dealType?: string; paymentForm?: string | null;
  cashPerShare?: number | null; exchangeRatio?: number | null; pricePerShare?: number | null; totalValue?: number | null; totalValueCurrency?: string | null;
  expectedClosing?: string | null; expectedClosingBy?: string | null; filings?: { form?: string; filedDate?: string; url?: string }[];
};

const money = (v: number | null | undefined, cur = "USD") => v == null ? "" : (cur === "USD" ? "$" : cur + " ") + (v >= 1e9 ? (v / 1e9).toFixed(1) + "B" : (v / 1e6).toFixed(0) + "M");

/** Deals (announced, not closed) where the stock is the target or the buyer. Pure. */
export function dealsFor(market: unknown, symbol: string): (Deal & { role: "target" | "acquirer" })[] {
  const list = ((market as { data?: Deal[] } | null)?.data ?? []);
  return list.flatMap((d): (Deal & { role: "target" | "acquirer" })[] => d.target?.ticker?.toUpperCase() === symbol ? [{ ...d, role: "target" }]
    : d.acquirer?.ticker?.toUpperCase() === symbol ? [{ ...d, role: "acquirer" }] : []);
}

/** One line describing a deal's terms, for a beginner. Pure. */
export function dealTerms(d: Deal): string {
  const per = d.cashPerShare != null ? `$${d.cashPerShare} cash per share` : d.pricePerShare != null ? `$${d.pricePerShare} per share`
    : d.exchangeRatio != null ? `${d.exchangeRatio} acquirer shares per share` : "";
  const total = d.totalValue ? `deal value ${money(d.totalValue, d.totalValueCurrency ?? "USD")}` : "";
  return [per, total].filter(Boolean).join(", ");
}


type Breakdown = { members?: { member: string; label: string; values: (number | null)[] }[]; periodEnds?: string[] } | null | undefined;
/** member QName → readable label, from Equibles' revenue breakdown (same XBRL member names as the filings). */
export function breakdownLabels(breakdown: unknown): Record<string, string> {
  const b = breakdown as { segments?: Breakdown; products?: Breakdown; geographies?: Breakdown } | null;
  const out: Record<string, string> = {};
  for (const part of [b?.segments, b?.products, b?.geographies]) for (const m of part?.members ?? []) if (m.member && m.label) out[m.member] = m.label;
  return out;
}

type Brief = { fiscalYear?: number; fiscalQuarter?: number; callDate?: string; tldr?: string; bullish?: string[]; bearish?: string[];
  narrativeShift?: string | null; quotes?: { text?: string; speakerName?: string; speakerRole?: string }[] };
type Insight = { fiscalYear?: number; fiscalQuarter?: number; toneScore?: number; hedgingScore?: number;
  themes?: { name?: string; tone?: string; mentionCount?: number; keywords?: string[] }[] };
/** The latest earnings-call brief and call themes as compact text for the AI. */
export function callBriefText(briefs: unknown, insights: unknown): string {
  const b = ((briefs as { data?: Brief[] } | null)?.data ?? [])[0];
  const ins = ((insights as { data?: Insight[] } | null)?.data ?? [])[0];
  const lines: string[] = [];
  if (b) {
    lines.push(`Earnings call for fiscal Q${b.fiscalQuarter} ${b.fiscalYear} (${String(b.callDate ?? "").slice(0, 10)}), summary by Equibles:`);
    if (b.tldr) lines.push("Summary: " + b.tldr);
    if (b.narrativeShift) lines.push("What changed in the story: " + b.narrativeShift);
    for (const x of (b.bullish ?? []).slice(0, 6)) lines.push("+ " + x);
    for (const x of (b.bearish ?? []).slice(0, 6)) lines.push("− " + x);
    for (const q of (b.quotes ?? []).slice(0, 4)) if (q.text) lines.push(`Quote (${q.speakerName ?? "?"}, ${q.speakerRole ?? ""}): "${q.text.slice(0, 400)}"`);
  }
  if (ins?.themes?.length) {
    lines.push(`Call themes (management tone ${ins.toneScore ?? "—"} on a scale from −100 cautious to +100 optimistic; hedging ${ins.hedgingScore ?? "—"} from 0 plain to 100 heavily hedged): ` +
      ins.themes.slice(0, 8).map((t) => `${t.name} [${t.tone}, ${t.mentionCount} mentions]`).join("; "));
  }
  return lines.join("\n");
}

/** Company KPIs, analysts' questions and recent press releases as compact text for the AI. */
export function companyExtrasText(kpis: unknown, questions: unknown, irNews: unknown): string {
  const lines: string[] = [];
  const k = ((kpis as { data?: { name?: string; isNonGaap?: boolean; yoYPercent?: number | null; points?: { periodLabel?: string; valueFormatted?: string; value?: number | null; isAnnual?: boolean }[] }[] } | null)?.data ?? []);
  if (k.length) {
    lines.push("COMPANY KPIs (as the company reports them; 'adjusted' = non-GAAP):");
    for (const x of k.slice(0, 14)) {
      const pts = (x.points ?? []).filter((p) => p.value != null && !p.isAnnual).slice(-4);
      if (!pts.length) continue;
      lines.push(`- ${x.name}${x.isNonGaap ? " (adjusted)" : ""}: ${pts.map((p) => `${p.periodLabel?.replace(/Three Months Ended /, "")} ${p.valueFormatted}`).join("; ")}${x.yoYPercent != null ? `; ${x.yoYPercent >= 0 ? "+" : "−"}${Math.abs(x.yoYPercent).toFixed(1)}% y/y` : ""}`);
    }
  }
  const q = ((questions as { data?: { analyst?: { name?: string }; firm?: { name?: string }; question?: string }[] } | null)?.data ?? []);
  if (q.length) {
    lines.push("ANALYSTS' QUESTIONS on the latest call (what they worried about):");
    for (const x of q.slice(0, 7)) lines.push(`- ${x.firm?.name ?? x.analyst?.name ?? "Analyst"}: ${String(x.question ?? "").replace(/\s+/g, " ").slice(0, 240)}`);
  }
  const n = ((irNews as { data?: { publishedAt?: string; title?: string }[] } | null)?.data ?? []);
  if (n.length) {
    lines.push("COMPANY PRESS RELEASES (newest first):");
    for (const x of n.slice(0, 8)) lines.push(`- ${String(x.publishedAt ?? "").slice(0, 10)} ${x.title}`);
  }
  return lines.join("\n");
}
