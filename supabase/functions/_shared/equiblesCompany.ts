// Equibles company data (free plan, 100 requests/day for the whole app, shared via takeApi("equibles")):
// revenue breakdown (segments / products / regions), company KPIs, earnings-call briefs and call insights.
// Each part is cached per ticker in portfolio_cache so a stock costs at most one request per part per few days.
import { takeApi } from "./apiBudget.ts";

export type EquiblesPart = "breakdown" | "kpis" | "briefs" | "insights";
const PATH: Record<EquiblesPart, [string, Record<string, string>]> = {
  breakdown: ["revenue-breakdown", {}],
  kpis: ["kpis", {}],
  briefs: ["earnings-briefs", { limit: "2" }],
  insights: ["call-insights", { limit: "2" }],
};
const TTL_DAYS: Record<EquiblesPart, number> = { breakdown: 5, kpis: 5, briefs: 3, insights: 3 };
const KIND = (part: EquiblesPart) => "equibles-" + part + "-v1";

let pausedUntil = 0;

async function equiblesGet(symbol: string, part: EquiblesPart, background: boolean): Promise<{ ok: true; data: unknown } | { ok: false; status: number }> {
  const key = Deno.env.get("EQUIBLES_API_KEY");
  if (!key) return { ok: false, status: 0 };
  if (Date.now() < pausedUntil) return { ok: false, status: 429 };
  if (!(await takeApi("equibles", background))) return { ok: false, status: 429 };
  const [path, params] = PATH[part];
  const url = new URL("https://api.equibles.com/v1/stocks/" + encodeURIComponent(symbol) + "/" + path);
  url.search = new URLSearchParams(params).toString();
  const r = await fetch(url, { headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(8000), redirect: "error" }).catch(() => null);
  if (!r) return { ok: false, status: 0 };
  if (!r.ok) {
    if (r.status === 429) pausedUntil = Date.now() + 60_000;
    if (r.status === 401 || r.status === 403) pausedUntil = Date.now() + 3600_000;
    await r.body?.cancel();
    return { ok: false, status: r.status };
  }
  return { ok: true, data: await r.json().catch(() => null) };
}

/**
 * Cached Equibles parts for one ticker. A 404 (company not covered) is cached too, as `null`,
 * so the app doesn't spend its daily allowance asking again.
 */
// deno-lint-ignore no-explicit-any
export async function equiblesCompany(db: any, symbol: string, parts: EquiblesPart[], background = false) {
  const kinds = parts.map(KIND);
  const { data: rows } = await db.from("portfolio_cache").select("kind,data,fetched_at").eq("symbol", symbol).in("kind", kinds);
  const out: Partial<Record<EquiblesPart, unknown>> = {};
  const status: Partial<Record<EquiblesPart, string>> = {};
  await Promise.all(parts.map(async (part) => {
    const row = (rows ?? []).find((r: { kind: string }) => r.kind === KIND(part));
    const fresh = row && Date.now() - Date.parse(row.fetched_at) < TTL_DAYS[part] * 86400_000;
    if (fresh) { out[part] = row.data?.value ?? null; status[part] = "cached"; return; }
    const got = await equiblesGet(symbol, part, background);
    if (got.ok || got.status === 404) {
      const value = got.ok ? got.data : null;
      await db.from("portfolio_cache").upsert({ symbol, kind: KIND(part), data: { value }, fetched_at: new Date().toISOString() }, { onConflict: "symbol,kind" });
      out[part] = value; status[part] = got.ok ? "fresh" : "not covered";
      return;
    }
    // provider busy / no key: fall back to an older copy if there is one
    out[part] = row?.data?.value ?? null;
    status[part] = got.status === 0 ? "no key or offline" : got.status === 429 ? "daily limit" : "error " + got.status;
  }));
  return { data: out, status };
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
    lines.push(`Call themes (tone score ${ins.toneScore ?? "—"}/100, hedging ${ins.hedgingScore ?? "—"}/100): ` +
      ins.themes.slice(0, 8).map((t) => `${t.name} [${t.tone}, ${t.mentionCount} mentions]`).join("; "));
  }
  return lines.join("\n");
}
