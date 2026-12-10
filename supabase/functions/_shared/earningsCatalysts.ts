
import { SEC_UA } from "./secFundamentals.ts";
import { htmlToText } from "./filingText.ts";
import type { EpsPair, ReportedQuarter } from "./earningsFacts.ts";
import { parseReleaseQuarter, parseNativeReleaseComparison, releaseQuarterEnd, releaseDateline } from "./earningsRelease.ts";
import { parseForeignRelease } from "./foreignEarnings.ts";
import { nyNow } from "./usMarketDates.ts";
import { reactionSessions, earningsSession, sessionAt } from "./earningsTiming.ts";

export type Evidence = { id: string; type: "outlook" | "product" | "results" | "news" | "performance"; text: string; label: string; url?: string; published?: string };

const DAY = 86400_000;
export const dateOnly = (ts: number) => new Date(ts).toISOString().slice(0, 10);
export function earningsReactionDate(report: string, time: string | null) {
  return reactionSessions(report, earningsSession(time))?.reaction ?? null;
}
export function beforeReaction(timestamp: number, report: string, reaction: string) {
  if (!Number.isFinite(timestamp)) return false;
  const n = nyNow(new Date(timestamp));
  const earliest = dateOnly(Date.parse(report) - DAY);
  return n.date >= earliest && (n.date < reaction || (n.date === reaction && n.mins < 570));
}

function clean(html: string) {
  return htmlToText(html).replace(/\s+/g, " ").trim();
}

const outlook = /\b(?:outlook|guidance|forecast)\b|\b(?:expect(?:s|ed)?|anticipat(?:e[ds]?|ing)|project(?:s|ed)?)\b[^.!?]{0,70}\bto\s+(?:be|rise|fall|grow|decline|increase|decrease|reach|range|total|remain|come in)\b/i;
const guidanceRange = /\b(?:range|between)\b|\d[\d.,%]*\s*(?:[–—-]|\bto\b)\s*\$?\s*\d/i;
const changes = /\b(?:rais(?:e[ds]?|ing)|lower(?:s|ed|ing)?|updat(?:e[ds]?|ing)|increas(?:e[ds]?|ing)|cut(?:s|ting)?|reaffirm(?:s|ed|ing)?|maintain(?:s|ed|ing)?|introduc(?:e[ds]?|ing))\b/i;
const business = /\b(?:launch(?:ed|es|ing)?|introduc(?:ed|es|ing)|unveil(?:ed|s|ing)?|awarded|signed|won|acquired|approved)\b.{0,115}\b(?:product|platform|service|contract|agreement|drug|model|customer|partnership|acquisition|approval)\b|\bselected\b.{0,100}\b(?:preferred supplier|preferred bidder|as (?:a |the )?supplier)\b/i;
const period = /\b(?:quarter|fiscal|full.year|year|revenue|earnings|eps|sales|margin)\b/i;

export function releaseEvidence(html: string, source: { url: string; published: string }, performanceOnly = false): Evidence[] {
  const segments = html.slice(0, 2_500_000)
    .replace(/<(script|style|table|ix:header)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .split(/<\/(?:p|div|li|h[1-6])\s*>|<br\s*\/?>/gi).map(clean).filter(Boolean);
  const seen = new Set<string>();
  let inOutlook = false;
  const found: (Evidence & { priority: number })[] = [];
  for (const text of segments) {
    if (text.length < 80) {
      if (/\b(?:outlook|guidance)\s*:?$/i.test(text)) inOutlook = true;
      else if (/\b(?:conference call|financial results|about|forward.looking statements|non.gaap|contact|webcast|highlights|results|financial targets)\s*:?$/i.test(text)) inOutlook = false;
    }
    if (text.length < 35 || text.split(/\s+/).length < 7 || text.length > 1350 ||
      /forward.looking statements|safe harbor|no obligation to|actual results may differ|reconciliation|for additional information|inherent difficulty|ability to anticipate/i.test(text)) continue;
    const quantitative = /(?:\$\s*\d|\d\s*%|\d\s+(?:million|billion))/.test(text);
    const guidanceText = text.replace(/\b(?:prior|previous|earlier|original|initial)\s+(?:outlook|guidance|forecast|targets?)\b/gi, " ");
    const revised = /\b(?:rais(?:e[ds]?|ing)|lower(?:s|ed|ing)?|cut(?:s|ting)?|reaffirm(?:s|ed|ing)?|withdraw(?:s|ing)?)\b.{0,80}\b(?:outlook|guidance|targets?)\b/i.test(guidanceText);
    const forecast = quantitative && period.test(text);
    const quarterDriver = /\b(?:driven by|reflect(?:s|ed|ing)|contribut(?:ed|ing)|due to|attribut(?:able|ed) to|partly offset by|benefited from|affected by)\b/i.test(text)
      && /\b(?:revenue|sales|earnings|eps|income|margin|profit|expenses|demand)\b/i.test(text);
    const type = performanceOnly ? (quarterDriver && !outlook.test(guidanceText) && !inOutlook ? "performance" : null) : revised || (forecast && outlook.test(guidanceText)) ? "outlook"
      : business.test(text) ? "product"
      : inOutlook && forecast && guidanceRange.test(text) ? "outlook" : null;
    if (!type || seen.has(text)) continue;
    seen.add(text);
    found.push({ id: "filing-" + found.length, type, text: text.length > 460 ? text.slice(0, 457) + "…" : text,
      label: "SEC-filed earnings release", priority: Number(quantitative) * 8 + Number(revised) * 4 + Number(changes.test(text)) + Number(outlook.test(guidanceText)), ...source });
  }
  return (performanceOnly ? ["performance"] : ["outlook", "product"]).flatMap(type => found.filter(e => e.type === type)
    .sort((a, b) => b.priority - a.priority).slice(0, 2).map(({ priority: _priority, ...e }) => e));
}

async function secGet(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(5000) });
  if (r.ok) return r;
  await r.body?.cancel();
  return null;
}

export type { ReportedQuarter } from "./earningsFacts.ts";

/** Explicitly labeled pairs from the earnings release highlights. */
export function releaseEpsComparisons(text: string): EpsPair[] {
  const amount = "(-?\\d+(?:\\.\\d+)?)";
  const patterns: { expression: RegExp; basis: EpsPair["basis"]; unit: EpsPair["unit"]; currency: string }[] = [
    { expression: new RegExp("(?<!non[- ])\\bIFRS Diluted EPS was \\$" + amount + " compared (?:with|to) \\$" + amount, "i"), basis: "reported diluted", unit: "share", currency: "USD" },
    { expression: new RegExp("(?<!adjusted )\\bDiluted earnings per share was \\$" + amount + " vs\\. \\$" + amount, "i"), basis: "reported diluted", unit: "share", currency: "USD" },
    { expression: new RegExp("\\b(?:Non-IFRS )?Adjusted Diluted EPS was \\$" + amount + " compared (?:with|to) \\$" + amount, "i"), basis: "adjusted diluted", unit: "share", currency: "USD" },
    { expression: new RegExp("\\bGAAP EPS from Continuing Operations (?:increased|decreased) [\\d.]+\\s*(?:%|percent) to \\$" + amount + " per share compared to \\$" + amount + " per share", "i"), basis: "continuing operations", unit: "share", currency: "USD" },
    { expression: new RegExp("(?<!non[- ]GAAP )\\bDiluted net profit per American depositary share.{0,45}? was RMB" + amount + ".{0,170}? compared with RMB" + amount, "i"), basis: "reported diluted", unit: "ADS", currency: "CNY" },
  ];
  return patterns.flatMap(({expression, basis, unit, currency}) => {
    const m = text.match(expression);
    if (!m) return [];
    const current = Number(m[1]), prior = Number(m[2]);
    return Number.isFinite(current) && Number.isFinite(prior) ? [{current, prior, basis, unit, currency}] : [];
  });
}

export function releaseSalesComparison(text: string): ReportedQuarter["revenueComparison"] {
  const amount = "(\\d+(?:\\.\\d+)?)\\s*(millions?|billions?)";
  const quarter = "Q([1-4]) (20\\d{2})";
  const patterns = [
    { re:new RegExp("\\bAdjusted revenue \\(non-IFRS\\) was \\$" + amount + " vs\\. \\$" + amount, "i"), currency:"USD", basis:"adjusted" as const },
    { re:new RegExp("\\bNet sales for the 13-week fiscal quarter ended [A-Z][a-z]+ \\d{1,2}, 20\\d{2} (?:increased|decreased) [\\d.]+ percent to \\$" + amount + " from net sales of \\$" + amount + " for the prior year 13-week fiscal quarter", "i"), currency:"USD", basis:"reported" as const },
    { re:new RegExp("\\bTotal revenues(?: in the quarter)? were RMB" + amount + "(?: \\(US\\$.{1,45}?\\))?, compared with RMB" + amount + " in the same quarter of 20\\d{2}", "i"), currency:"CNY", basis:"reported" as const },
    { re:new RegExp("\\b" + quarter + " Sales (?:increased|decreased) \\$[\\d.]+ million \\([\\d.]+ percent\\) to \\$" + amount + " compared to \\$" + amount + " in " + quarter, "i"), currency:"USD", basis:"reported" as const, fiscal:true },
  ];
  const scaled = (number: string, units: string) => Number(number) * (/billion/i.test(units) ? 1e9 : 1e6);
  for (const {re,currency,basis,fiscal} of patterns) {
    const match = text.match(re);
    if (!match || (fiscal && (match[1] !== match[7] || Number(match[2]) - Number(match[8]) !== 1))) continue;
    const i = fiscal ? 3 : 1;
    return {current:scaled(match[i],match[i+1]), prior:scaled(match[i+2],match[i+3]), currency, basis, rounded:true};
  }
  return undefined;
}

// Trust an explicit publication timestamp in the release header, never a call time in the body.
export function releasePublication(html: string) {
  const opening = clean(html.slice(0, 15_000)).slice(0, 360);
  const matches = [...opening.matchAll(/\b([A-Z][a-z]{2,8}\.?\s+\d{1,2},\s+20\d{2})[\s,·–—-]+(?:at\s+)?(\d{1,2}):(\d{2})\s*(AM|PM)\s*(?:E[SD]?T|Eastern(?:\s+(?:Standard|Daylight))?\s+Time)\b/gi)];
  if (matches.length !== 1) return null;
  const [match, day, hour, minute, meridiem] = matches[0];
  const prefix = opening.slice(0, matches[0].index);
  // A date and time next to an announced call or other event is not release timing.
  if (/\b(?:webcast|conference call|will (?:be|host|hold|report)|scheduled for|event)\b/i.test(prefix)) return null;
  const parsed = Date.parse(day.replace(/\./g, "") + " UTC");
  if (!Number.isFinite(parsed) || +hour < 1 || +hour > 12 || +minute > 59) return null;
  return { date: dateOnly(parsed), mins: (+hour % 12 + (meridiem.toUpperCase() === "PM" ? 12 : 0)) * 60 + +minute };
}

type IssuerLink = { url: string; label: string };

function secureLink(value: unknown): URL | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const untrimmed = value.trim();
    const url = new URL(untrimmed.includes("://") ? untrimmed : "https://" + untrimmed);
    return url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function investorLinks(html: string, investorWebsite: unknown): IssuerLink[] {
  const hostMention = clean(html).match(/\b(?:https?:\/\/)?((?:investors?|ir)\.[a-z0-9-]+\.[a-z]{2,})\b/i)?.[1];
  const home = secureLink(investorWebsite) ?? secureLink(hostMention);
  if (!home) return [];
  const links = new Map<string, IssuerLink>([[home.href, { url: home.href, label: "Company investor relations" }]]);
  for (const anchor of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    if (!/^(?:https:\/\/|\/(?!\/))/i.test(anchor[1])) continue;
    const url = anchor[1].startsWith("/") ? secureLink(home.origin + anchor[1]) : secureLink(anchor[1]);
    if (!url || url.hostname !== home.hostname || links.has(url.href)) continue;
    const text = clean(anchor[2]);
    const label = /\b(?:presentation|slides)\b/i.test(text) ? "Earnings presentation"
      : /\b(?:webcast|conference call|replay)\b/i.test(text) ? "Company webcast"
      : /\btranscript\b/i.test(text) ? "Company transcript" : null;
    if (label) links.set(url.href, { url: url.href, label });
    if (links.size === 4) break;
  }
  return [...links.values()];
}

type FilingEvidence = {
  label: string; url: string; published: string; knownBefore: boolean; evidence: Evidence[];
  reported: ReportedQuarter | null;
  releaseDate?: string | null;
  performance?: Evidence[];
  reportHighlights?: Evidence[];
  issuerLinks: IssuerLink[];
};

export async function reportFiling(cik: number | null, report: string, reaction: string | null, recoverActuals = false, expectedQuarter?: string, includeHighlights = false) {
  if (!cik) return null;
  const submissions = await secGet("https://data.sec.gov/submissions/CIK" + String(cik).padStart(10, "0") + ".json");
  const issuer = await submissions?.json();
  const recent = issuer?.filings?.recent;
  if (!recent) return null;
  const earliest = expectedQuarter ? dateOnly(Date.parse(report) - 7 * DAY) : report;
  const latest = recoverActuals ? dateOnly(Date.parse(report) + DAY) : (reaction ?? report);
  const filings = (recent.form as string[]).flatMap((form, i) => {
    const filed: string = recent.filingDate?.[i] ?? "";
    const published: string = recent.acceptanceDateTime?.[i] ?? "";
    const accession: string = recent.accessionNumber?.[i] ?? "";
    if (filed < earliest || filed > (reaction && reaction > latest ? reaction : latest) || !/^\d{10}-\d{2}-\d{6}$/.test(accession)) return [];
    if (form !== "6-K" && !(form === "8-K" && /(?:^|,\s*)2\.02(?:,|$)/.test(recent.items?.[i] ?? ""))) return [];
    const knownBefore = reaction !== null && beforeReaction(Date.parse(published), report, reaction);
    const base = "https://www.sec.gov/Archives/edgar/data/" + cik + "/" + accession.replace(/-/g, "") + "/";
    return [{ filed, published, accession, base, knownBefore, form }];
  }).sort((a,b) => expectedQuarter ? Math.abs(Date.parse(a.filed)-Date.parse(report)) - Math.abs(Date.parse(b.filed)-Date.parse(report))
    : Number(b.knownBefore) - Number(a.knownBefore) || a.filed.localeCompare(b.filed)).slice(0, expectedQuarter ? 5 : 3);
  let fallback: FilingEvidence | null = null;
  let adjacentRelease: FilingEvidence | null = null;
  for (const f of filings) {
    const indexUrl = f.base + f.accession + "-index.htm";
    const html = await (await secGet(indexUrl))?.text() ?? "";
    const exhibits = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => m[1]);
    const releases = exhibits.filter(row => /\bEX-99(?:\.\d+)?\b/i.test(clean(row)));
    const specific = releases.filter(row => /(?:earnings press release|financial results|earnings release)/i.test(clean(row)));
    const generic = releases.filter(row => /(?:press release|news release)/i.test(clean(row)));
    const primary = releases.filter(row => /\bEX-99\.1\b/i.test(clean(row)));
    const candidates = specific.length === 1 ? specific : primary.length === 1 ? primary : generic;
    const name = candidates.length === 1 ? candidates[0].match(/href=["'](?:\/Archives\/edgar\/data\/\d+\/\d+\/)?([\w.-]+\.html?)["']/i)?.[1] : undefined;
    if (!name && f.form === "6-K") continue;
    const url = name ? f.base + name : indexUrl;
    const published = f.published || f.filed;
    const label = name ? "SEC-filed earnings release" : "SEC earnings filing";
    const doc: FilingEvidence = { label, url, published, knownBefore: f.knownBefore, evidence: [], reported: null, issuerLinks: investorLinks("", issuer?.investorWebsite) };
    if (!fallback && f.filed <= (reaction ?? report)) fallback = doc;
    if (!name || (!f.knownBefore && !recoverActuals)) continue;
    const release = await (await secGet(url))?.text() ?? "";
    if (!release) continue;
    doc.issuerLinks = investorLinks(release, issuer?.investorWebsite);
    const publication = releasePublication(release);
    const releaseDate = releaseDateline(release) ?? publication?.date ?? null;
    doc.releaseDate = releaseDate;
    const sameDate = releaseDate === null ? f.filed === report : releaseDate === report;
    const adjacent = releaseDate === latest && f.filed === latest && f.form === "8-K";
    if (sameDate || (recoverActuals && adjacent) || (expectedQuarter && releaseDate && releaseDate >= earliest && releaseDate <= latest)) {
      const foreign = f.form === "6-K" ? parseForeignRelease(release, { url, filed: f.filed }) : [];
      const statement = foreign.length ? null : parseReleaseQuarter(release, null, f.filed, f.form === "6-K");
      const quarter = foreign[0] ?? statement;
      const priorDilutedEPS = statement?.priorDilutedEPS ?? foreign[1]?.dilutedEPS ?? null;
      const headline = clean(release.slice(0, 150_000)).slice(0, 14000);
      const epsPairs = releaseEpsComparisons(headline);
      if (quarter?.dilutedEPS != null && priorDilutedEPS !== null && !epsPairs.some(pair => pair.basis === "reported diluted")) {
        epsPairs.unshift({current:quarter.dilutedEPS, prior:priorDilutedEPS, basis:"reported diluted", currency:"USD", unit:"share"});
      }
      const native = f.form === "6-K" ? parseNativeReleaseComparison(release, f.filed) : null;
      if (native && !epsPairs.some(pair => pair.basis === "reported diluted")) epsPairs.unshift(native.eps);
      const end = quarter?.end ?? native?.end ?? releaseQuarterEnd(headline, f.filed);
      const accepted = Number.isFinite(Date.parse(f.published)) ? nyNow(new Date(f.published)) : null;
      const session = publication && publication.date === releaseDate ? sessionAt(publication.date, publication.mins) : null;
      if (end && (!expectedQuarter || end === expectedQuarter)) doc.reported = {
        end, revenue: quarter?.revenue ?? null, dilutedEPS: quarter?.dilutedEPS ?? null, reportDate: releaseDate, url, filed: f.filed,
        priorRevenue: statement?.priorRevenue ?? foreign[1]?.revenue ?? null,
        priorDilutedEPS,
        verifiedBeforeOpen: releaseDate != null && accepted?.date === releaseDate && accepted.mins < 570,
        ...(session ? {verifiedSchedule: {session, sourceUrl:url}} : {}),
        epsPairs,
        statement,
        revenueComparison: native?.revenue ?? (quarter?.revenue == null ? releaseSalesComparison(headline) : undefined),
      };
    }
    if (doc.reported && (releaseDate === report || (expectedQuarter && releaseDate))) {
      doc.performance = releaseEvidence(release, {url,published}, true);
      if (includeHighlights) doc.reportHighlights = releaseEvidence(release,{url,published});
    }
    if (expectedQuarter) {
      if (doc.reported?.reportDate) return doc;
      continue;
    }
    doc.knownBefore = f.knownBefore && (releaseDate === null || sameDate);
    if (doc.knownBefore) doc.evidence = releaseEvidence(release, { url, published });
    if (adjacent && recoverActuals) {
      adjacentRelease ??= doc;
      continue;
    }
    if (doc.reported || (!recoverActuals && doc.knownBefore)) return doc;
    if (doc.knownBefore) fallback = doc;
  }
  return expectedQuarter ? null : adjacentRelease ?? fallback;
}

export async function reactionNews(symbol: string, company: string | null, report: string, reaction: string | null): Promise<Evidence[]> {
  const key = Deno.env.get("FINNHUB_API_KEY");
  if (!key || !reaction) return [];
  const query = new URLSearchParams({ symbol, from: dateOnly(Date.parse(report) - DAY), to: reaction, token: key });
  const res = await fetch("https://finnhub.io/api/v1/company-news?" + query, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) { await res.body?.cancel(); return []; }
  const rows = await res.json();
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u2018\u2019']/g, "").replace(/[^\w]+/g, " ").trim();
  const alias = words(company ?? "").replace(/\b(?:incorporated|inc|corporation|corp|limited|ltd|plc|group|holding|holdings|the)\b/g, "").replace(/\s+/g, " ").trim();
  const headlineMatches = (headline: string) => {
    const h = " " + words(headline) + " ";
    return h.includes(" " + words(symbol) + " ") || (alias.length >= 4 && h.includes(" " + alias + " "));
  };
  const related = /\b(?:earnings|results|outlook|guidance|revenue|quarter|product|contract|beat|miss|forecast|launch|approval)\b/i;
  return rows.filter(r => {
    const headline = clean(String(r.headline ?? ""));
    const k = headline.toLowerCase().replace(/[^\w]+/g, "");
    if (!headline || seen.has(k) || !related.test(headline) || !headlineMatches(headline) || !beforeReaction(Number(r.datetime) * 1000, report, reaction)) return false;
    try { if (new URL(r.url).protocol !== "https:") return false; } catch { return false; }
    seen.add(k);
    return true;
  }).sort((a, b) => b.datetime - a.datetime).slice(0, 4).map((r, i) => ({
    id: "news-" + i, type: "news", text: clean(String(r.headline)).slice(0, 200),
    url: r.url, label: String(r.source || "Company news").slice(0, 60), published: new Date(r.datetime * 1000).toISOString(),
  }));
}


export { releaseDateline } from "./earningsRelease.ts";
