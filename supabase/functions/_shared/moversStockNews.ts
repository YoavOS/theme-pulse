import type { DriverBriefSource } from "./moversDriverBrief.ts";

export type StockNews = {
  drivers: { title: string; summary: string; match: "named" | "sector" }[];
  articles: DriverBriefSource[];
  companyArticles: DriverBriefSource[];
};

export type CatalystImpact = {
  exposure: "direct" | "indirect" | "unclear";
  connection: string;
  bull: string;
  bear: string;
  watch: string;
  sources: DriverBriefSource[];
};

const GENERIC = new Set(["and", "the", "other", "market", "trade", "service", "sector", "industry", "equipment", "material",
  "product", "general", "consumer", "technology", "stock", "compan", "concern", "growth", "risk"]);
const words = (text: string) => text.toLowerCase().match(/[a-z][a-z0-9]*/g) ?? [];
export function industryTerms(text: string) {
  return new Set(words(text).filter(word => word.length >= 4 || word === "oil" || word === "gas").map(word => word.replace(/s$/, ""))
    .filter(word => !GENERIC.has(word)));
}

interface DriverReference {
  title: string; summary: string; tickers: string[]; affects: string[];
}

export function matchStockDriver(driver: DriverReference, row: { symbol: string; industry?: string | null; sector: string | null; catalyst: string | null }) {
  if (driver.tickers.includes(row.symbol)) return "named";
  const title = words(driver.title).join(" ");
  const catalyst = words(row.catalyst ?? "").join(" ");
  if (title.length >= 14 && catalyst.includes(title)) return "sector";
  const classification = industryTerms([row.industry, row.sector].filter(Boolean).join(" "));
  const sectors = industryTerms(driver.affects.join(" "));
  return [...sectors].some(term => classification.has(term)) ? "sector" : null;
}

export const catalystImpactKey = (date: string, symbol: string, title: string) => `stock-catalyst-impact:v2:${date}:${symbol}:${title}`;

export function parseCatalystImpact(value: unknown, evidence: DriverBriefSource[]): CatalystImpact | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  const text = (key: string) => typeof data[key] === "string" ? data[key].trim() : "";
  const exposure = data.exposure === "direct" || data.exposure === "indirect" ? data.exposure : "unclear";
  const connection = text("connection"), bull = text("bull"), bear = text("bear"), watch = text("watch");
  if (data.insufficient === true || [connection,bull,bear,watch].some(value => !value || value.length > 1000)) return null;
  const ids = Array.isArray(data.sourceIds) ? data.sourceIds.filter(id => Number.isInteger(id)) : [];
  const sources = [...new Set<number>(ids)].flatMap(id => {
    const source = evidence[id-1];
    return source?.url?.startsWith("https://") ? [source] : [];
  });
  return sources.length ? { exposure, connection, bull, bear, watch, sources: sources.slice(0,6) } : null;
}

export const NEWS_TONES = ["positive", "negative", "mixed", "neutral", "unclear"] as const;
export type NewsTone = typeof NEWS_TONES[number];
export type ReportSentiment = { tone: NewsTone; reason: string };
export type StockNewsBrief = {
  confidence: "reported" | "possible" | "unclear";
  what: string;
  why: string;
  bull: string;
  bear: string;
  watch: string;
  sources: DriverBriefSource[];
  tones: Record<string, ReportSentiment>;
};

export const articleKey = (source: Pick<DriverBriefSource, "title" | "url">) => source.url || source.title;
export const stockDriverKey = (title: string) => `driver:${title}`;

export type BriefEvidence = {
  key: string;
  source?: DriverBriefSource;
  timing: "before cutoff" | "after cutoff" | "unknown timing" | "background";
  text: string;
};

export function parseStockNewsBrief(value: unknown, evidence: BriefEvidence[], base: StockNewsBrief): StockNewsBrief {
  if (!value || typeof value !== "object") return base;
  const data = value as Record<string, unknown>;
  const brief = { ...base, tones: { ...base.tones } };
  if (Array.isArray(data.tones)) for (const tone of data.tones) {
    if (!tone || !Number.isInteger(tone.id) || !NEWS_TONES.includes(tone.tone)) continue;
    const row = evidence[tone.id - 1];
    if (!row) continue;
    brief.tones[row.key] = { tone: tone.tone, reason: typeof tone.reason === "string" ? tone.reason.trim().slice(0, 230) : "" };
  }
  const paragraph = (key: string) => typeof data[key] === "string" ? data[key].trim().slice(0, 750) : "";
  const what = paragraph("what"), why = paragraph("why"), bull = paragraph("bull"), bear = paragraph("bear"), watch = paragraph("watch");
  if (![what, why, bull, bear, watch].every(Boolean)) return brief;
  const refs = Array.isArray(data.sourceIds) ? [...new Set<number>(data.sourceIds.filter(id => Number.isInteger(id)))]
    .flatMap(id => evidence[id - 1] ? [evidence[id - 1]] : []) : [];
  if (!refs.length) return brief;
  const sources = refs.flatMap(entry => entry.source?.url?.startsWith("https://") ? [entry.source] : []);
  const canLink = refs.some(entry => entry.timing === "before cutoff");
  // Follow-up coverage alone cannot support a causal or event-confirmed label.
  const confidence = !canLink ? "unclear" : data.confidence === "reported" && base.confidence === "reported"
    ? "reported" : data.confidence === "unclear" ? "unclear" : "possible";
  return { ...brief, confidence, what, why, bull, bear, watch, sources: sources.length ? sources.slice(0, 5) : base.sources };
}

export function comparableEarningsTone(earnings: { epsA: number | null; epsE: number | null; revA: number | null; revE: number | null }): ReportSentiment {
  const metrics = [
    { label: "EPS", actual: earnings.epsA, estimate: earnings.epsE },
    { label: "Revenue", actual: earnings.revA, estimate: earnings.revE },
  ].flatMap(({label, actual, estimate}) => {
    if (actual === null || estimate === null || !Number.isFinite(actual) || !Number.isFinite(estimate)) return [];
    const sign = Math.sign(actual - estimate);
    return [{ sign, text: `${label} ${sign > 0 ? "beat" : sign < 0 ? "missed" : "matched"} its estimate.` }];
  });
  const up = metrics.some(metric => metric.sign > 0), down = metrics.some(metric => metric.sign < 0);
  return {
    tone: !metrics.length ? "unclear" : up && down ? "mixed" : up ? "positive" : down ? "negative" : "neutral",
    reason: metrics.map(metric => metric.text).join(" ") || "No comparable consensus figures.",
  };
}
