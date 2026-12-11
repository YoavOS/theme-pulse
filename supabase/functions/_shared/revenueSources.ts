// Where a company's revenue comes from: quarterly segments / products / regions from its 10-Q and 10-K
// filings, with Equibles' yearly breakdown as names and as the fallback when filings have no such tables.
// Cached per ticker; rebuilt only when the company files a new 10-Q or 10-K.
import { breakdownLabels, equiblesCompany } from "./equiblesCompany.ts";
import { secRevenueSources } from "./secSegments.ts";
import type { RevenueSourcesResult, SourceAxis, SourceSeries } from "./revenueSourceTypes.ts";
export type { RevenueSourcesResult };
import { secTickerIdentity } from "./secFundamentals.ts";


const KIND = "revenue-sources-v4";

/** Equibles' yearly breakdown in the same shape (fallback when the filings don't tag the tables). */
function yearlyFromEquibles(breakdown: unknown): RevenueSourcesResult | null {
  const b = breakdown as Record<string, { periodEnds?: string[]; members?: { member: string; label: string; values: (number | null)[] }[] } | undefined> | null;
  if (!b) return null;
  const pick: [SourceAxis, string][] = [["segment", "segments"], ["product", "products"], ["region", "geographies"]];
  const ends = b.segments?.periodEnds ?? b.products?.periodEnds ?? b.geographies?.periodEnds ?? [];
  const quarters = ends.slice(-6);
  const axes: RevenueSourcesResult["axes"] = {};
  for (const [axis, key] of pick) {
    const part = b[key];
    if (!part?.members?.length || !part.periodEnds) continue;
    const series: SourceSeries[] = part.members.map((m) => ({ member: m.member, label: m.label,
      values: quarters.map((end) => { const i = part.periodEnds!.indexOf(end); return i >= 0 ? m.values[i] ?? null : null; }) }))
      .filter((s) => s.values.slice(-2).some((v) => v != null && v !== 0));
    if (series.length >= 2) axes[axis] = series.sort((x, y) => (y.values.at(-1) ?? 0) - (x.values.at(-1) ?? 0));
  }
  return Object.keys(axes).length ? { quarters, axes, filings: [], basis: "yearly", checkedAt: new Date().toISOString() } : null;
}

// deno-lint-ignore no-explicit-any
export async function revenueSources(db: any, symbol: string): Promise<RevenueSourcesResult | null> {
  const { data: row } = await db.from("portfolio_cache").select("data,fetched_at").eq("symbol", symbol).eq("kind", KIND).maybeSingle();
  const cached = row?.data as RevenueSourcesResult | null | undefined;
  if (row && Date.now() - Date.parse(row.fetched_at) < 20 * 3600_000) return cached ?? null;
  const save = async (data: RevenueSourcesResult | null) => {
    await db.from("portfolio_cache").upsert({ symbol, kind: KIND, data, fetched_at: new Date().toISOString() }, { onConflict: "symbol,kind" });
    return data;
  };
  const [identity, equibles] = await Promise.all([
    secTickerIdentity(symbol).catch(() => null),
    equiblesCompany(db, symbol, ["breakdown"], true).catch(() => null),
  ]);
  const breakdown = equibles?.data.breakdown;
  if (identity) {
    try {
      const got = await secRevenueSources(identity.cik, breakdownLabels(breakdown), cached?.basis === "quarterly" ? cached.latest : undefined);
      if (got === "unchanged") return save(cached!);
      if (got && Object.keys(got.axes).length) return save({ ...got, basis: "quarterly", checkedAt: new Date().toISOString() });
    } catch (e) {
      // SEC busy: keep an older copy rather than nothing
      if (cached) return cached;
      console.error("revenue sources", symbol, e instanceof Error ? e.message : e);
    }
  }
  return save(yearlyFromEquibles(breakdown));
}

/** Compact text for the AI: each source's last quarters with change vs a year earlier. */
export function revenueSourcesText(r: RevenueSourcesResult | null): string {
  if (!r) return "";
  const q = r.quarters;
  const fmt = (v: number | null) => v == null ? "—" : (Math.abs(v) >= 1e9 ? (v / 1e9).toFixed(2) + "B" : (v / 1e6).toFixed(0) + "M");
  const lines: string[] = [];
  const names: Record<SourceAxis, string> = { segment: "Business segments", product: "Products / services", region: "Regions" };
  for (const axis of ["segment", "product", "region"] as SourceAxis[]) {
    const series = r.axes[axis];
    if (!series) continue;
    lines.push(`${names[axis]} (${r.basis === "quarterly" ? "per quarter" : "per fiscal year"}, periods ${q.slice(-5).join(", ")}):`);
    for (const s of series.slice(0, 10)) {
      const v = s.values, n = v.length;
      const last = v[n - 1], prev = v[n - 2], yearAgo = r.basis === "quarterly" ? v[n - 5] : v[n - 2];
      const ch = (a: number | null | undefined, b: number | null | undefined) => a != null && b != null && b > 0 ? `${a >= b ? "+" : "−"}${Math.abs((a / b - 1) * 100).toFixed(1)}%` : "—";
      lines.push(`- ${s.label}: ${v.slice(-5).map(fmt).join(" → ")}; latest vs a year earlier ${ch(last, yearAgo)}${r.basis === "quarterly" ? `, vs previous quarter ${ch(last, prev)}` : ""}`);
    }
  }
  if (r.basis === "quarterly") lines.push("Segment figures can include sales between the company's own units, so they may add up to more than total revenue.");
  return lines.join("\n");
}
