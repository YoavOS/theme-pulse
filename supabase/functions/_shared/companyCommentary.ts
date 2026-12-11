// What the company itself said about its latest quarter and outlook, taken from the SEC-filed earnings
// release (8-K item 2.02 / 6-K exhibits 99.x, including CFO commentary), plus recent news headlines.
// Used by the Fundamentals lens results chat so it can answer "why" questions with the company's own words.
import { htmlToText } from "./filingText.ts";
import { SEC_UA } from "./secFundamentals.ts";

const DAY = 86400_000;
const clean = (html: string) => htmlToText(html).replace(/\s+/g, " ").trim();

const OUTLOOK = /\b(?:outlook|guidance|expects?|expected|expecting|anticipat\w*|forecast\w*|project(?:s|ed|ing)|next quarter|fourth.quarter|first.quarter|second.quarter|third.quarter|full.year|fiscal (?:year )?20\d\d)\b/i;
const DRIVER = /\b(?:driven by|due to|reflect(?:s|ed|ing)?|contribut(?:ed|ing)|attribut(?:able|ed) to|offset by|benefit(?:ed|ted)? from|affected by|impacted by|because|result of|seasonal\w*|demand|supply|constrain\w*|pricing|inventory|headwinds?|tailwinds?)\b/i;
const QUOTE = /\b(?:said|says|commented|added|stated)\b|[“"]/i;
const MONEY = /\b(?:revenue|sales|margin|earnings|eps|income|profit|cash flow|operating cash|free cash|capex|capital (?:spending|expenditures)|expenses|bookings|backlog)\b/i;
const NOISE = /forward.looking statements|safe harbor|no obligation to|actual results may differ|reconciliation|for additional information|non-gaap financial measures? (?:are|is|should)|webcast|conference call|investor relations|about (?:the )?company|www\.|copyright|all rights reserved/i;

/** Pick the sentences/paragraphs of an earnings release that explain results and outlook. Pure: testable. */
export function releaseCommentary(html: string, limit = 5000): string {
  const segments = html.slice(0, 2_500_000)
    .replace(/<(script|style|ix:header)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (table) => {
      // keep small outlook tables (guidance ranges), drop big financial statements
      const text = clean(table);
      return text.length < 900 && OUTLOOK.test(text) && /\$\s*\d|\d\s*%/.test(text) ? "</p>" + text + "</p>" : " ";
    })
    .split(/<\/(?:p|div|li|h[1-6]|td|tr)\s*>|<br\s*\/?>/gi).map(clean).filter(Boolean);
  let inOutlook = false;
  const picked: { text: string; score: number; order: number }[] = [];
  const seen = new Set<string>();
  segments.forEach((text, order) => {
    if (text.length < 80) {
      if (/\b(?:outlook|guidance|business outlook|financial outlook)\s*:?$/i.test(text)) inOutlook = true;
      else if (/\b(?:conference call|forward.looking statements|non.gaap|about\b|contacts?|webcast|financial (?:statements|tables))\s*:?$/i.test(text)) inOutlook = false;
    }
    if (text.length < 40 || text.split(/\s+/).length < 7 || NOISE.test(text) || seen.has(text)) return;
    const outlook = OUTLOOK.test(text) && (MONEY.test(text) || /\$\s*\d|\d\s*%/.test(text));
    const driver = DRIVER.test(text) && MONEY.test(text);
    const quote = QUOTE.test(text) && text.length > 90;
    if (!inOutlook && !outlook && !driver && !quote) return;
    seen.add(text);
    const score = (inOutlook ? 6 : 0) + (outlook ? 5 : 0) + (driver ? 4 : 0) + (quote ? 2 : 0) + (/\$\s*\d|\d\s*%/.test(text) ? 1 : 0);
    picked.push({ text: text.length > 700 ? text.slice(0, 697) + "…" : text, score, order });
  });
  // best passages first within the budget, then put back in document order so the text reads naturally
  const chosen: typeof picked = [];
  let used = 0;
  for (const p of [...picked].sort((a, b) => b.score - a.score || a.order - b.order)) {
    if (used + p.text.length > limit) continue;
    chosen.push(p); used += p.text.length + 3;
  }
  return chosen.sort((a, b) => a.order - b.order).map((p) => "- " + p.text).join("\n");
}

async function secText(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(6000) });
  if (r.ok) return r.text();
  await r.body?.cancel();
  return "";
}

export type ReleaseNotes = { filed: string; url: string; text: string };

/** The latest earnings release (within ~200 days) and its CFO commentary exhibit, reduced to the passages that explain. */
export async function latestReleaseNotes(cik: number): Promise<ReleaseNotes | null> {
  const subs = await secText("https://data.sec.gov/submissions/CIK" + String(cik).padStart(10, "0") + ".json");
  if (!subs) return null;
  const recent = JSON.parse(subs)?.filings?.recent;
  if (!recent?.form) return null;
  const cutoff = new Date(Date.now() - 200 * DAY).toISOString().slice(0, 10);
  for (let i = 0; i < recent.form.length; i++) {
    const form = recent.form[i], filed: string = recent.filingDate?.[i] ?? "", accession: string = recent.accessionNumber?.[i] ?? "";
    if (filed < cutoff) break;
    const earnings = form === "8-K" && /(?:^|,\s*)2\.02(?:,|$)/.test(recent.items?.[i] ?? "");
    if (!earnings && form !== "6-K") continue;
    if (!/^\d{10}-\d{2}-\d{6}$/.test(accession)) continue;
    const base = "https://www.sec.gov/Archives/edgar/data/" + cik + "/" + accession.replace(/-/g, "") + "/";
    const index = await secText(base + accession + "-index.htm");
    const rows = [...index.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]).filter((row) => /\bEX-99(?:\.\d+)?\b/i.test(clean(row)));
    const wanted = rows.filter((row) => /release|results|commentary|letter|supplement|presentation|outlook/i.test(clean(row)) || /\bEX-99\.1\b/i.test(clean(row)));
    const docs = wanted.map((row) => row.match(/href=["'](?:\/Archives\/edgar\/data\/\d+\/\d+\/)?([\w.-]+\.html?)["']/i)?.[1]).filter((d): d is string => !!d).slice(0, 3);
    if (!docs.length) continue;
    const texts = await Promise.all(docs.map((d) => secText(base + d).catch(() => "")));
    // a 6-K that isn't an earnings release has no outlook/driver passages; keep looking
    const text = texts.map((html) => releaseCommentary(html, Math.floor(5000 / docs.length))).filter(Boolean).join("\n");
    if (!text || (!earnings && !/\b(?:revenue|results|quarter)\b/i.test(text))) continue;
    return { filed, url: base + docs[0], text };
  }
  return null;
}

/** Up to 15 recent company headlines (Finnhub, last 30 days) with a short summary. */
export async function recentHeadlines(symbol: string): Promise<string> {
  // via globalThis so the front-end type check (which imports this file in tests) has no Deno dependency
  const key = (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno?.env.get("FINNHUB_API_KEY");
  if (!key) return "";
  const to = new Date().toISOString().slice(0, 10), from = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);
  const r = await fetch("https://finnhub.io/api/v1/company-news?" + new URLSearchParams({ symbol, from, to, token: key }), { signal: AbortSignal.timeout(6000) });
  if (!r.ok) { await r.body?.cancel(); return ""; }
  const rows = await r.json().catch(() => []);
  if (!Array.isArray(rows)) return "";
  const seen = new Set<string>();
  return rows.filter((n) => typeof n?.headline === "string" && n.headline.length > 20)
    .sort((a, b) => (b.datetime ?? 0) - (a.datetime ?? 0))
    .filter((n) => { const k = n.headline.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 15)
    .map((n) => `- ${new Date((n.datetime ?? 0) * 1000).toISOString().slice(0, 10)} · ${n.source ?? ""} · ${n.headline}${n.summary ? " — " + String(n.summary).replace(/\s+/g, " ").slice(0, 220) : ""}`)
    .join("\n");
}
