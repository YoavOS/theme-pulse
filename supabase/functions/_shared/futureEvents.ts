// Upcoming company events read from the company's own words (news summaries, press-release headlines,
// filing text): FDA decision dates, advisory committees, expected trial data, earnings dates, shareholder
// votes, investor days, deal closings. Only dates after today; each keeps the sentence it came from.

export type FutureKind = "Earnings" | "FDA decision" | "FDA meeting" | "Trial data" | "Shareholder vote" | "Investor day" | "Webcast / presentation" | "Deal closing" | "Lock-up expiry" | "Other";
export interface FutureEvent {
  /** First day of the event (or of the window, when only a quarter/half/month is known). */
  date: string;
  /** Last day of the window when the date is not exact. */
  end?: string;
  kind: FutureKind;
  title: string;
  /** The sentence the date was read from. */
  quote: string;
  source: string;
  url?: string;
  /** When the source was published. */
  found?: string;
  exact: boolean;
}

/** Words that make an item worth keeping for upcoming dates (used to trim news feeds). */
export const futureHint = /\b(?:pdufa|target action date|advisory committee|adcom|topline|top-line|readout|expected|anticipated|on track|scheduled|will (?:report|announce|host|hold|present|release)|to (?:report|announce|host|hold|release)|special meeting|annual meeting|investor day|analyst day|capital markets day|expected to close)\b/i;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const exactRe = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,\\s*|\\s+)?((?:19|20)\\d{2})?\\b`, "gi");
const monthOnlyRe = new RegExp(`\\b(?:in|by|during|late|early|mid|end of)\\s+(?:${MONTH})\\s+((?:19|20)\\d{2})\\b`, "gi");
const quarterRe = /\b(?:(first|second|third|fourth|1st|2nd|3rd|4th)\s+(quarter|half)|q([1-4])|([12])h|h([12]))\s*(?:of\s+)?(?:calendar\s+|fiscal\s+|fy\s*)?'?((?:20)?\d{2})\b/gi;
const yearPartRe = /\b(early|mid|middle of|late|end of|year[- ]end|by the end of|before the end of)\s*(?:-\s*)?((?:20)\d{2})\b/gi;

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const year4 = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
const ORD: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4 };

/** Dates (exact days, months, quarters, halves, "late 2027") mentioned in one sentence. */
export function datesIn(sentence: string, published: string): { date: string; end?: string; exact: boolean }[] {
  const out: { date: string; end?: string; exact: boolean }[] = [];
  const pub = Date.parse(`${published}T00:00:00Z`);
  for (const m of sentence.matchAll(exactRe)) {
    const mon = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, d = Number(m[2]);
    if (!mon || d < 1 || d > 31) continue;
    // "the quarter ended September 30" is a period end, not an event
    if (/\b(?:ended|ending|ends|as of|through|period|quarter)\s*$/i.test(sentence.slice(0, m.index).trimEnd().slice(-20))) continue;
    let y = m[3] ? Number(m[3]) : new Date(pub).getUTCFullYear();
    // no year: the next time that day comes after the article, and only within about half a year of it
    if (!m[3] && Date.parse(`${iso(y, mon, Math.min(d, lastDay(y, mon)))}T00:00:00Z`) < pub - 864e5) y++;
    if (d > lastDay(y, mon)) continue;
    if (!m[3] && Date.parse(`${iso(y, mon, d)}T00:00:00Z`) - pub > 200 * 864e5) continue;
    out.push({ date: iso(y, mon, d), exact: true });
  }
  for (const m of sentence.matchAll(monthOnlyRe)) {
    const mon = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, y = Number(m[2]);
    if (mon && !out.some((x) => x.date.startsWith(iso(y, mon, 1).slice(0, 7)))) out.push({ date: iso(y, mon, 1), end: iso(y, mon, lastDay(y, mon)), exact: false });
  }
  for (const m of sentence.matchAll(quarterRe)) {
    const y = year4(m[6]);
    if (y < 2000 || y > 2100) continue;
    let from: number, to: number;
    if (m[3]) { from = (Number(m[3]) - 1) * 3 + 1; to = from + 2; }
    else if (m[4] || m[5]) { const h = Number(m[4] ?? m[5]); from = h === 1 ? 1 : 7; to = from + 5; }
    else { const n = ORD[m[1].toLowerCase()]; if (m[2].toLowerCase() === "half") { if (n > 2) continue; from = n === 1 ? 1 : 7; to = from + 5; } else { from = (n - 1) * 3 + 1; to = from + 2; } }
    out.push({ date: iso(y, from, 1), end: iso(y, to, lastDay(y, to)), exact: false });
  }
  for (const m of sentence.matchAll(yearPartRe)) {
    const y = Number(m[2]), w = m[1].toLowerCase();
    const [from, to] = /early/.test(w) ? [1, 4] : /mid|middle/.test(w) ? [5, 8] : [9, 12];
    out.push({ date: iso(y, from, 1), end: iso(y, to, lastDay(y, to)), exact: false });
  }
  return out;
}

const KINDS: [FutureKind, RegExp][] = [
  ["FDA decision", /\b(?:pdufa|target action date|(?:fda|regulatory) (?:decision|action)|action date)\b/i],
  ["FDA meeting", /\b(?:advisory committee|adcom)\b/i],
  ["Trial data", /\b(?:topline|top-line|readout|interim (?:data|analysis|results)|(?:trial|study|phase [123i]+)\b.{0,80}\b(?:data|results))\b/i],
  ["Earnings", /\b(?:(?:report|release|announce)s?\b.{0,90}\b(?:quarter|q[1-4]|full[- ]year|fiscal|annual)\b.{0,40}\b(?:results|earnings)|earnings (?:release|call|date)|(?:results|earnings) (?:conference )?call)\b/i],
  ["Shareholder vote", /\b(?:special (?:general )?meeting|annual (?:general )?meeting|extraordinary general meeting|shareholders? (?:will )?vote|stockholders? (?:will )?vote)\b/i],
  ["Investor day", /\b(?:investor day|analyst day|capital markets day|investor event)\b/i],
  ["Deal closing", /\b(?:expected|anticipated|scheduled) to (?:close|complete|be completed)\b/i],
];
/** Talk about the past or about another subject: skip. */
const pastTense = /\b(?:was|were|had been|reported|announced|approved|completed|closed|held on)\b.{0,30}$/i;

function sentences(text: string) {
  return text.replace(/\s+/g, " ").split(/(?<=[.;!?])\s+(?=[A-Z(“"])/).map((s) => s.trim()).filter((s) => s.length >= 20 && s.length <= 600);
}

export interface FutureSource { text: string; title: string; source: string; url?: string; published: string }

/** Upcoming events from news items and filings. `today` is New York's date. */
export function futureEvents(items: FutureSource[], today: string, horizonDays = 500): FutureEvent[] {
  const last = new Date(Date.parse(`${today}T00:00:00Z`) + horizonDays * 864e5).toISOString().slice(0, 10);
  const found: FutureEvent[] = [];
  for (const item of items) {
    for (const s of sentences(`${item.title}. ${item.text}`)) {
      if (!futureHint.test(s) && !KINDS.some(([, re]) => re.test(s))) continue;
      const kind = KINDS.find(([, re]) => re.test(s))?.[0];
      if (!kind) continue;
      for (const d of datesIn(s, item.published)) {
        // "fourth quarter 2026 results" names the period reported, not when: those need an exact day
        if (!d.exact && (kind === "Earnings" || kind === "Shareholder vote")) continue;
        const end = d.end ?? d.date;
        if (end <= today || d.date > last) continue;
        // "results ... on November 3" when the article itself is from after November 3: not upcoming
        if (d.exact && d.date < item.published) continue;
        const before = s.slice(0, Math.max(0, s.search(/\d/)));
        if (pastTense.test(before) && !/\b(?:expect|anticipat|plan|schedul|will|set for|assigned|target)/i.test(s)) continue;
        found.push({ date: d.date < today && d.end ? today : d.date, end: d.end, kind, title: titleFor(kind, s, item.title), quote: s.slice(0, 300), source: item.source, url: item.url, found: item.published, exact: d.exact });
      }
    }
  }
  // one event per kind and date: the most recent source wins (dates move), exact beats a window
  const best = new Map<string, FutureEvent>();
  for (const e of found.sort((a, b) => (a.found ?? "").localeCompare(b.found ?? ""))) {
    const key = e.exact ? `${e.kind}|${e.date}` : `${e.kind}|${e.date}|${e.end}`;
    best.set(key, e);
  }
  let out = [...best.values()];
  // a window that holds an exact date of the same kind adds nothing
  out = out.filter((e) => e.exact || !out.some((x) => x.exact && x.kind === e.kind && x.date >= e.date && x.date <= (e.end ?? e.date)));
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
}

const NOT_NAME = /^(?:bla|nda|snda|sbla|maa|ind|fda|supplemental|biologics|new|application|marketing|priority|accelerated|its|their|approval|review|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|the|its|our|this|patients|approval|treatment|q[1-4]|\d)/i;
function titleFor(kind: FutureKind, s: string, headline = "") {
  const name = (t: string) => [...t.matchAll(/\b(?:for|of)\s+([A-Z][\w-]{2,}(?:\s*\([\w-]+\))?)/g)].map((m) => m[1]).find((n) => !NOT_NAME.test(n));
  const drug = name(headline) ?? name(s);
  switch (kind) {
    case "FDA decision": return drug ? `FDA decision on ${drug}` : "FDA decision date";
    case "FDA meeting": return "FDA advisory committee";
    case "Trial data": return "Expected trial data";
    case "Earnings": return "Earnings report";
    case "Shareholder vote": return "Shareholder meeting / vote";
    case "Investor day": return "Investor day";
    case "Deal closing": return "Deal expected to close";
    default: return "Scheduled event";
  }
}

/** IPO lock-up: insiders can usually sell 180 days after the first trading day (an estimate — terms vary). */
export function lockupEvent(firstTradingDay: string, today: string): FutureEvent | null {
  const d = new Date(Date.parse(`${firstTradingDay}T00:00:00Z`) + 180 * 864e5).toISOString().slice(0, 10);
  if (d <= today) return null;
  return { date: d, kind: "Lock-up expiry", title: "IPO lock-up may end", quote: `First trading day ${firstTradingDay} + 180 days, the most common lock-up term. The actual term is in the IPO prospectus.`, source: "Estimate", exact: false };
}
