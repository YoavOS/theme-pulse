import { decodeHtmlEntities, htmlToText } from "./filingText.ts";
import { datesIn } from "./futureEvents.ts";

export const appearanceKind = "Webcast / presentation" as const;
export const appearanceHint = /\b(?:webcasts?|fireside chats?|(?:investor|analyst|company|corporate|oral|poster|clinical|data) presentations?|investor days?|capital markets days?|(?:healthcare|health care|medical|investor|biotech|oncology) conferences?|congress|symposium)\b/i;

export interface IssuerAppearance {
  date: string;
  title: string;
  quote: string;
  source: string;
  url: string;
  recorded?: boolean;
  webcastUrl?: string;
}

const monthDate = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sept?\.?|Oct\.?|Nov\.?|Dec\.?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,\s*20\d{2}|\s+20\d{2})?/gi;
const namedVenue = /\b(?:at|during)\s+(?:the\s+)?([^;!?]{3,105}?\b(?:conference|congress|symposium|summit|scientific sessions|annual meeting))\b/gi;
const conferenceHeading = /(?:^|[•;])\s*([^•;:!?]{3,100}?\b(?:conference|congress|symposium|summit|scientific sessions|annual meeting))(?=\s*(?:[:•]|\bFormat:))/gi;
const schedule = /\b(?:will|to (?:participate|present|host|provide|deliver|speak)|scheduled|participat(?:e|es|ed|ing)|present(?:s|ed|ing)?|host(?:s|ed|ing)?|deliver(?:s|ed|ing)?|fireside chat|webcast)\b/i;
const timed = /^\s*(?:,?\s*(?:(?:at|time:)\s*)?)?\d{1,2}:\d{2}\s*(?:[ap]\.?m\.?)?/i;

export function extractIssuerAppearances(text: string, source: Omit<IssuerAppearance, "date" | "title" | "quote" | "recorded">, published: string): IssuerAppearance[] {
  if (!appearanceHint.test(text)) return [];
  const clean = text.replace(/\b(\d+)\s+(st|nd|rd|th)\b/gi,"$1$2").replace(/\s+/g," ");
  const found: IssuerAppearance[] = [];
  let previousDate = 0;
  for (const match of clean.matchAll(monthDate)) {
    const start = match.index!;
    const prefix = clean.slice(Math.max(previousDate,start - 200),start);
    const suffix = clean.slice(start + match[0].length,start + match[0].length + 60);
    previousDate = start + match[0].length;
    const venue = [...prefix.matchAll(namedVenue),...prefix.matchAll(conferenceHeading)]
      .sort((a,b) => a.index! - b.index!).at(-1)?.[1];
    const hint = [...prefix.matchAll(new RegExp(appearanceHint.source,"gi"))].at(-1);
    const datedClause = /\b(?:on|today,|date:)\s*(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,\s*)?$/i.test(prefix);
    const dateFirst = /(?:^|[•;])\s*$/.test(prefix) && timed.test(suffix);
    const afterDate = dateFirst ? clean.slice(previousDate,previousDate + 190).split(/[•;]/,1)[0] : "";
    const laterVenue = dateFirst && schedule.test(afterDate) ? [...afterDate.matchAll(namedVenue)][0]?.[1] : undefined;
    if (!(datedClause && (hint || venue) && schedule.test(prefix)) && !laterVenue) continue;
    if (/^\s*(?:[–—-]|to\s+\w)/i.test(suffix)) continue; // a conference date range is not the company's session
    const explicit = datesIn(match[0],published).find(date => date.exact)?.date;
    if (!explicit || Math.abs(Date.parse(explicit) - Date.parse(published)) > 180 * 864e5) continue;
    const title = laterVenue?.trim() || venue?.trim() || hint![0].trim();
    const time = timed.exec(suffix)?.[0].trim();
    const zone = time ? suffix.slice(suffix.indexOf(time) + time.length).match(/^\s*(ET|EST|EDT|PT|PST|PDT|GMT|UTC|CET|CEST)\b/i)?.[0] ?? "" : "";
    const excerptStart = Math.max(0,(venue ? prefix.toLowerCase().lastIndexOf(venue.toLowerCase()) : (hint?.index ?? 0)) - 35);
    const excerpt = laterVenue ? "" : prefix.slice(excerptStart).trim().replace(excerptStart ? /^\S*\s+/ : /^$/,"");
    found.push({ ...source,date:explicit,title:title[0].toUpperCase() + title.slice(1),
      quote:(excerpt + " " + match[0] + (time ? " " + time + zone : "")).replace(/\s+([,;])/g,"$1").trim() });
  }
  if (found.length === 1 && /^(?:fireside chat|(?:company|investor|corporate) presentation|webcast)$/i.test(found[0].title)) {
    const announcedVenue = /\bto participate (?:at|in)\s+(?:the\s+)?([^:;!?]{3,105}?\b(?:conference|congress|symposium|summit))\b/i.exec(clean.slice(0,500))?.[1];
    if (announcedVenue) found[0].title = announcedVenue;
  }
  return mergeAppearances(found);
}

const appearanceKey = (event: IssuerAppearance) => event.date + "|" + event.title.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();

export function mergeAppearances(...lists: (readonly IssuerAppearance[])[]): IssuerAppearance[] {
  const events = new Map<string, IssuerAppearance>();
  for (const event of lists.flat()) {
    const key = appearanceKey(event);
    const previous = events.get(key);
    if (!previous || (event.recorded && !previous.recorded) ||
        (event.recorded === previous.recorded && event.webcastUrl && !previous.webcastUrl)) events.set(key,event);
  }
  return [...events.values()].sort((a,b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

/** Read unambiguous EX-99.1 announcement links on foreign 6-K covers. */
export function eventReleaseExhibit(html: string): string | null {
  const candidates = new Set<string>();
  for (const [,href,label] of html.matchAll(/<a\b[^>]*\bhref=["']([\w.-]+\.html?)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    if (/^(?:ex|exhibit)[._-]?99(?:[._-]?0?1)?\.html?$/i.test(href) &&
        /\b(?:news|press) (?:release|announcement)\b/i.test(htmlToText(label))) candidates.add(href);
  }
  return candidates.size === 1 ? [...candidates][0] : null;
}

/** A release with one session and one webcast link can safely pair the two. */
export function releaseWebcastLink(html: string): string | undefined {
  const candidates = new Set<string>();
  for (const [,href,label] of html.matchAll(/<a\b[^>]*\bhref=["'](https:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    if (!/\b(?:webcast|live fireside chat|listen live|webcast replay)\b/i.test(htmlToText(label))) continue;
    try {
      const url = new URL(decodeHtmlEntities(href));
      if (!url.username && !url.password && url.hostname.includes(".")) candidates.add(url.href);
    } catch { /* Invalid link. */ }
  }
  return candidates.size === 1 ? [...candidates][0] : undefined;
}
