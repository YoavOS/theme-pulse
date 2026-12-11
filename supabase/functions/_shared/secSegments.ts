// Revenue by business segment / product line / region, per quarter, read from the company's own
// 10-Q and 10-K filings (inline XBRL). Every US filer tags these tables, so this works for any company
// that files 10-Qs (foreign 20-F filers are not covered). Q4 is derived as full year minus nine months.
import { SEC_UA } from "./secFundamentals.ts";

import type { RevenueSources, SourceAxis, SourceSeries } from "./revenueSourceTypes.ts";
export type { RevenueSources, SourceAxis, SourceSeries };
const AXES: Record<string, SourceAxis> = {
  "us-gaap:StatementBusinessSegmentsAxis": "segment",
  "srt:ProductOrServiceAxis": "product",
  "srt:StatementGeographicalAxis": "region",
};
// a second dimension that only says "this is the operating segments' own figure"
const NEUTRAL = /^(?:srt|us-gaap):ConsolidationItemsAxis=(?:us-gaap|srt):OperatingSegmentsMember$/;
// reconciling lines that turn segment revenue into total revenue (sales between the company's own units etc.)
const RECONCILING = /^(?:srt|us-gaap):ConsolidationItemsAxis$/;
const RECONCILING_MEMBERS = /^(?:us-gaap|srt):(?:IntersegmentElimination|CorporateNonSegment|SegmentReconcilingItems|MaterialReconcilingItems)Member$/;
export const RECONCILING_LABELS: Record<string, string> = {
  IntersegmentElimination: "Sales between the company's own units (removed)",
  CorporateNonSegment: "Corporate and other",
  SegmentReconcilingItems: "Other reconciling items",
  MaterialReconcilingItems: "Other reconciling items",
};
const REVENUE = ["us-gaap:Revenues", "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax",
  "us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax", "us-gaap:SalesRevenueNet", "us-gaap:SalesRevenueGoodsNet"];

export type SegmentFact = { axis: SourceAxis; member: string; concept: string; start: string; end: string; value: number };

const DAY = 86400_000;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** All single-dimension revenue facts on the segment / product / region axes in one inline-XBRL document. Pure. */
export function parseSegmentFacts(html: string): SegmentFact[] {
  const contexts = new Map<string, { axis: SourceAxis; member: string; start: string; end: string }>();
  for (const m of html.matchAll(/<(?:[\w-]+:)?context\b[^>]*\bid=["']([^"']+)["'][^>]*>([\s\S]*?)<\/(?:[\w-]+:)?context>/gi)) {
    const body = m[2];
    if (/typedMember/i.test(body)) continue;
    const dims = [...body.matchAll(/<(?:[\w-]+:)?explicitMember\b[^>]*\bdimension=["']([^"']+)["'][^>]*>\s*([^<\s]+)\s*</gi)].map((d) => [d[1], d[2]]);
    const start = body.match(/<(?:[\w-]+:)?startDate>\s*([\d-]{10})/i)?.[1], end = body.match(/<(?:[\w-]+:)?endDate>\s*([\d-]{10})/i)?.[1];
    if (!start || !end) continue;
    if (dims.length === 1 && RECONCILING.test(dims[0][0]) && RECONCILING_MEMBERS.test(dims[0][1])) {
      contexts.set(m[1], { axis: "segment", member: dims[0][1], start, end });
      continue;
    }
    const target = dims.filter(([axis]) => AXES[axis]);
    if (target.length !== 1 || dims.some(([axis, member]) => !AXES[axis] && !NEUTRAL.test(axis + "=" + member))) continue;
    contexts.set(m[1], { axis: AXES[target[0][0]], member: target[0][1], start, end });
  }
  if (!contexts.size) return [];
  const facts: SegmentFact[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<ix:nonFraction\b([^>]*)>([\s\S]*?)<\/ix:nonFraction>/gi)) {
    const attrs = m[1];
    const concept = attrs.match(/\bname=["']([^"']+)["']/i)?.[1] ?? "";
    if (!REVENUE.includes(concept)) continue;
    const ctx = contexts.get(attrs.match(/\bcontextRef=["']([^"']+)["']/i)?.[1] ?? "");
    if (!ctx) continue;
    const format = attrs.match(/\bformat=["']([^"']+)["']/i)?.[1] ?? "";
    let text = m[2].replace(/<[^>]+>/g, "").replace(/&#160;|&nbsp;|\s/g, "");
    let value: number;
    if (/zero|fixed-zero/i.test(format) || /^[-–—]$/.test(text)) value = 0;
    else {
      if (/comma-?decimal|numcommadecimal/i.test(format)) text = text.replace(/\./g, "").replace(",", ".");
      else text = text.replace(/,/g, "");
      value = Number(text);
      if (!Number.isFinite(value)) continue;
    }
    value *= 10 ** Number(attrs.match(/\bscale=["'](-?\d+)["']/i)?.[1] ?? 0);
    if (/\bsign=["']-["']/i.test(attrs)) value = -value;
    const key = concept + "|" + ctx.axis + "|" + ctx.member + "|" + ctx.start + "|" + ctx.end;
    if (seen.has(key)) continue;
    seen.add(key);
    facts.push({ ...ctx, concept, value });
  }
  return facts;
}


/** "intc:ClientComputingGroupMember" → "Client Computing Group"; country:US → United States. */
export function memberLabel(member: string): string {
  const [prefix, name = member] = member.includes(":") ? member.split(":") : ["", member];
  const reconciling = RECONCILING_LABELS[name.replace(/Member$/, "")];
  if (reconciling && RECONCILING_MEMBERS.test(member)) return reconciling;
  if (prefix === "country" && /^[A-Z]{2}$/.test(name)) {
    try { return new Intl.DisplayNames(["en"], { type: "region" }).of(name) ?? name; } catch { return name; }
  }
  return name.replace(/Member$/, "").replace(/(Segment|Segments)$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/\s+/g, " ").trim()
    .replace(/^I ([A-Z][a-z]+)/, "i$1") || member; // "I Phone" → iPhone
}

/** "IPhone" → "iPhone", "Americas Segment" → "Americas". */
export const tidyLabel = (label: string) => label.replace(/\s+Segments?$/i, "").replace(/^I(Phone|Pad|Pod|Mac)\b/, "i$1");

/** Quarterly series per axis: 3-month facts, plus quarters derived from year-to-date differences (e.g. Q4 = year − 9 months). Pure. */
export function quarterlySources(facts: SegmentFact[], labels: Record<string, string> = {}, keep = 8): Omit<RevenueSources, "filings"> {
  const axes: RevenueSources["axes"] = {};
  const allQuarters = new Set<string>();
  const perAxis = new Map<SourceAxis, Map<string, Map<string, number>>>(); // axis → member → quarter end → value
  for (const axis of ["segment", "product", "region"] as SourceAxis[]) {
    const own = facts.filter((f) => f.axis === axis);
    if (!own.length) continue;
    // one revenue concept per axis: the one with the most facts (ties → us-gaap:Revenues first in REVENUE order)
    const counts = REVENUE.map((c) => own.filter((f) => f.concept === c).length);
    const concept = REVENUE[counts.indexOf(Math.max(...counts))];
    const members = new Map<string, Map<string, number>>();
    const byMember = new Map<string, SegmentFact[]>();
    for (const f of own) if (f.concept === concept) byMember.set(f.member, [...(byMember.get(f.member) ?? []), f]);
    for (const [member, list] of byMember) {
      const q = new Map<string, number>();
      for (const f of list) { const d = days(f.start, f.end); if (d >= 80 && d <= 100) q.set(f.end, f.value); }
      // derive missing quarters from two cumulative figures with the same start date
      for (const later of list) for (const earlier of list) {
        if (later.start !== earlier.start || later.end <= earlier.end) continue;
        const gap = days(earlier.end, later.end);
        if (gap < 80 || gap > 100 || q.has(later.end)) continue;
        if (days(earlier.start, earlier.end) < 80) continue;
        q.set(later.end, later.value - earlier.value);
      }
      if (q.size) members.set(member, q);
    }
    if (members.size < 2) continue;
    perAxis.set(axis, members);
    for (const m of members.values()) for (const end of m.keys()) allQuarters.add(end);
  }
  // quarter ends differ by a few days between filers' calendars; keep the newest `keep` distinct quarters
  const quarters = [...allQuarters].sort().filter((end, i, all) => i === all.length - 1 || days(end, all[i + 1]) > 20).slice(-keep);
  const near = (map: Map<string, number>, end: string) => {
    for (const [e, v] of map) if (Math.abs(days(e, end)) <= 20) return v;
    return null;
  };
  for (const [axis, members] of perAxis) {
    let series: SourceSeries[] = [...members].map(([member, m]) => ({ member, label: tidyLabel(labels[member] ?? memberLabel(member)), values: quarters.map((q) => near(m, q)) }))
      .filter((s) => s.values.some((v) => v != null && v !== 0));
    // drop subtotal members (e.g. "Intel Products" = Client + Data center) so nothing is counted twice
    const latest = quarters.map((_, i) => i).reverse().find((i) => series.filter((s) => s.values[i] != null).length >= 2);
    if (latest != null) {
      const v = (s: SourceSeries) => s.values[latest] ?? 0;
      const all = series;
      series = all.filter((s, i) => {
        const others = all.filter((_, j) => j !== i && v(all[j]) > 0 && v(all[j]) < v(s)).slice(0, 14);
        for (let mask = 1; mask < 1 << others.length; mask++) {
          if ((mask & (mask - 1)) === 0) continue; // a single member is not a breakdown
          let sum = 0;
          for (let k = 0; k < others.length; k++) if (mask & (1 << k)) sum += v(others[k]);
          if (Math.abs(sum - v(s)) <= Math.abs(v(s)) * 0.002) return false;
        }
        return true;
      });
    }
    // a renamed segment: an old name whose quarters exactly fill the new name's gaps, at a similar size, is the same business
    const current = series.filter((s) => s.values.slice(-2).some((x) => x != null));
    for (const now of current) {
      for (const old of series) {
        if (old === now || current.includes(old)) continue;
        const filled = old.values.map((v, i) => v != null && now.values[i] == null);
        // overlap is allowed only where the company restated the old figure under the new name (close values)
        const clash = old.values.some((v, i) => v != null && now.values[i] != null && !(Math.abs(v - now.values[i]!) <= Math.abs(now.values[i]!) * 0.15));
        if (!filled.some(Boolean) || clash) continue;
        const i = filled.indexOf(true), near = now.values.map((v, j) => v == null ? null : [Math.abs(j - i), v] as const).filter((x) => x).sort((a, b) => a![0] - b![0])[0];
        const ratio = near && old.values[i] ? Math.abs(old.values[i]! / near[1]) : 0;
        if (ratio < 0.65 || ratio > 1.5) continue;
        now.values = now.values.map((v, j) => v ?? old.values[j]);
        old.values = old.values.map(() => null);
      }
    }
    // only members still reported in the newest quarters (old segment names are history noise)
    series = series.filter((s) => s.values.slice(-2).some((x) => x != null));
    if (series.length >= 2) axes[axis] = series.sort((a, b) => (b.values.at(-1) ?? 0) - (a.values.at(-1) ?? 0));
  }
  return { quarters, axes };
}

async function secGet(url: string, ms = 12000) {
  const r = await fetch(url, { headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(ms) });
  if (r.ok) return r.text();
  await r.body?.cancel();
  throw new Error("SEC " + r.status);
}

/** Filings to read: every 10-Q after the latest 10-K, the 10-K itself, and the 10-Q before it (for Q4's nine months). */
export function pickFilings(recent: { form: string[]; filingDate: string[]; accessionNumber: string[]; primaryDocument: string[] }): number[] {
  // older 10-Qs after the 10-K: enough that, with their prior-year comparatives, about eight quarters are covered
  const out: number[] = [];
  let sawK = false, newer = 0, older = 0;
  for (let i = 0; i < recent.form.length && out.length < 7; i++) {
    const form = recent.form[i];
    if (form === "10-Q") {
      out.push(i);
      if (!sawK) newer++;
      else if (++older >= Math.max(1, 3 - newer)) break;
    } else if ((form === "10-K" || form === "10-KT") && !sawK) { out.push(i); sawK = true; }
  }
  return out;
}

/** `known` = the accession the cached copy was built from; when it is still the newest, returns "unchanged". */
export async function secRevenueSources(cik: number, labels: Record<string, string> = {}, known?: string): Promise<RevenueSources & { latest: string } | "unchanged" | null> {
  const subs = JSON.parse(await secGet("https://data.sec.gov/submissions/CIK" + String(cik).padStart(10, "0") + ".json"));
  const recent = subs?.filings?.recent;
  if (!recent?.form) return null;
  const picks = pickFilings(recent);
  if (!picks.length) return null;
  if (known && recent.accessionNumber[picks[0]] === known) return "unchanged";
  const docs = picks.map((i) => ({ form: recent.form[i], filed: recent.filingDate[i],
    url: "https://www.sec.gov/Archives/edgar/data/" + cik + "/" + String(recent.accessionNumber[i]).replace(/-/g, "") + "/" + recent.primaryDocument[i] }));
  const facts: SegmentFact[] = [];
  // newest first, two at a time (SEC asks for ≤10 requests/second); newer filings win on duplicate periods
  for (let i = 0; i < docs.length; i += 2) {
    const texts = await Promise.all(docs.slice(i, i + 2).map((d) => secGet(d.url, 20000).catch(() => "")));
    for (const text of texts) {
      for (const f of parseSegmentFacts(text)) {
        if (!facts.some((x) => x.axis === f.axis && x.member === f.member && x.concept === f.concept && x.start === f.start && x.end === f.end)) facts.push(f);
      }
    }
  }
  return { ...quarterlySources(facts, labels), filings: docs, latest: recent.accessionNumber[picks[0]] };
}
