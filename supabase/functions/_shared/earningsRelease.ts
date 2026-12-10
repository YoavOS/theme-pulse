import type { EpsPair } from "./earningsFacts.ts";
import { decodeHtmlEntities, htmlToText } from "./filingText.ts";
import { SEC_UA } from "./secFundamentals.ts";

type CashAmounts = {ocf?:number;capex?:number;sbc?:number};
type CumulativeCash = CashAmounts & {months:6|9};
export interface EarningsRelease {
  filed: string;
  reportDate?: string | null;
  url: string;
  quarter: { end: string; revenue: number; operatingIncome: number | null; netIncome: number; priorRevenue: number | null; dilutedEPS?: number | null; priorDilutedEPS?: number | null; cost?: number; gross?: number; rnd?: number; sga?: number; tax?: number; ocf?: number; capex?: number; sbc?: number; cashYtd?: CumulativeCash; cashDerived?: (keyof CashAmounts)[] } | null;
}

const day = 86400000;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const monthDate = /^[A-Za-z]+ \d{1,2}, \d{4}$/;

// Quarterly results commonly arrive a few weeks after the next period ends.
export function reportingWindow(asOf: string | null, now = Date.now()) {
  return !!asOf && now - Date.parse(asOf) >= 90 * day;
}

function plain(html: string) {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function tableRows(table: string) {
  return Array.from(table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi), row =>
    Array.from(row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi), cell => plain(cell[1])).filter(Boolean)).filter(row => row.length > 0);
}

function values(row: string[], count: number, units: number, percentages: number) {
  const text = row.slice(1).join(" ").replace(/\$\s*/g, "")
    .replace(/\(\s*([\d,.]+)\s*\)/g, "-$1");
  const percent = /(?:^-?|\s-?)[\d,.]+\s*%/g;
  if ((text.match(percent) ?? []).length !== percentages) return null;
  const cells = text.replace(percent, " ").trim().split(/\s+/);
  if (cells.length !== count) return null;
  return cells.map(cell => {
    if (!/^-?\d[\d,]*(?:\.\d+)?$/.test(cell)) return null;
    const value = Number(cell.replace(/,/g, "")) * units;
    return Number.isFinite(value) ? value : null;
  });
}

const quarterHeading = /^(?:for the )?(?:(?:three|3) months|quarter|(?:thirteen|13) weeks) ended\b/i;


// Accept comparable quarterly columns in a reported income statement.
export function parseReleaseQuarter(html: string, asOf: string | null, filed: string, requireExplicitUsd = false): EarningsRelease["quarter"] {
  const candidates: {quarter:NonNullable<EarningsRelease["quarter"]>; primary:boolean}[] = [];
  const cashFlows = new Map<string,CashAmounts[]>();
  const cumulativeCash = new Map<string,CumulativeCash[]>();
  for (const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = tableRows(table[1]);
    const statementTitle = plain(html.slice(Math.max(0, table.index! - 2600), table.index)).slice(-240);
    const ytd = parseCumulativeCash(rows,statementTitle,requireExplicitUsd);
    if (ytd) cumulativeCash.set(ytd.end,[...(cumulativeCash.get(ytd.end) ?? []),ytd.cash]);
    const fiscalQuarter = /^third quarter of fiscal$/i;
    const heading = rows.findIndex(row => row.some(cell => quarterHeading.test(cell) || fiscalQuarter.test(cell)));
    if (heading < 0 || heading > 8) continue;
    const fiscal = fiscalQuarter.test(rows[heading][0]);
    const periods = rows[heading].filter(cell => /\bended\b/i.test(cell));
    const slot = fiscal ? 0 : periods.findIndex(cell => quarterHeading.test(cell));
    if (slot < 0) continue;
    const header = rows.slice(heading, heading + 4);
    const rowWithDates = header.find(row => row.some(cell => monthDate.test(cell)));
    const years = header.slice(1).find(row => row.length >= 2 && row.every(cell => /^20\d{2}$/.test(cell)));
    const split = fiscal ? null : periods[slot].replace(quarterHeading, "").match(/^\s*([a-z]+ \d{1,2}),?$/i)?.[1]
      ?? header.slice(1).find(row => row.every(cell => /^[a-z]+ \d{1,2},?$/i.test(cell)))?.[slot]?.replace(/,$/, "");
    const narratedEnd = fiscal ? releaseQuarterEnd(plain(html.slice(0, 120_000)).slice(0, 10000), filed) : null;
    const dates = rowWithDates?.filter(cell => monthDate.test(cell)) ?? (split && years ? years.map(year => split + ", " + year) : []);
    if (fiscal && !(narratedEnd && years?.length === 4 && Number(years[0]) - Number(years[1]) === 1 &&
      years[0] === years[2] && years[1] === years[3])) continue;
    if (!fiscal && (dates.length < 2 || (periods.length > 1 && dates.length !== periods.length * 2))) continue;
    const offset = slot * 2;
    const count = fiscal ? years!.length : dates.length;
    const quarterIndexes = Array.from({length: !fiscal && periods.length === 1 ? count : 2}, (_, i) => i + offset);
    const current = fiscal ? Date.parse(narratedEnd!) : Math.max(...quarterIndexes.map(i => Date.parse(dates[i] + " UTC")));
    const currentIndex = fiscal ? 0 : quarterIndexes.find(i => Date.parse(dates[i] + " UTC") === current);
    const priors = fiscal ? [1] : quarterIndexes.filter(i => {
      const lag = (current - Date.parse(dates[i] + " UTC")) / day;
      return lag >= 350 && lag <= 380;
    });
    if (currentIndex === undefined || priors.length !== 1) continue;
    const priorIndex = priors[0];
    const percentages = rowWithDates?.filter(cell => /^(?:%|percent) change$/i.test(cell)).length ?? 0;
    const headingText = rows.slice(0, heading + 3).flat().join(" ");
    const explicitUsd = (statementTitle.slice(-250) + " " + headingText).match(/(?:dollars|usd)\s+in\s+(millions|thousands)\b|\b(millions|thousands)\s+of\s+(?:u\.?s\.? dollars|usd)\b/i)
      ?? headingText.match(/\$\s+in\s+(millions|thousands)\b/i);
    const titleBlock = statementTitle.slice(-210) + " " + rows.slice(0, heading).flat().join(" ");
    const incomeTitle = /consolidated\s+(?:condensed\s+)?statements? of (?:operations|(?:comprehensive )?income|earnings)\b/i;
    const statementScale = titleBlock.match(new RegExp(incomeTitle.source+".{0,100}?\\bin (millions|thousands)\\b","i"));
    const cashFlowScale = titleBlock.match(/consolidated\s+(?:condensed\s+)?statements? of cash flows?\b.{0,120}?\bin (millions|thousands)\b/i);
    const hasDollarSales = rows.slice(heading + 1, heading + 18).some(row => row.slice(1).some(cell => /^\$/.test(cell)));
    const scale = explicitUsd?.[1] ?? explicitUsd?.[2] ?? (!requireExplicitUsd && hasDollarSales ? (cashFlowScale?.[1] ?? statementScale?.[1]) : null);
    if (!scale) continue;
    const units = /millions/i.test(scale) ? 1e6 : 1e3;
    const periodGap = asOf ? (current - Date.parse(asOf)) / day : null;
    const releaseGap = (Date.parse(filed) - current) / day;
    if (!((periodGap === null || (periodGap >= 75 && periodGap <= 105)) && releaseGap >= 0 && releaseGap <= 100)) continue;
    const end = new Date(current).toISOString().slice(0, 10);
    const compare = (row: string[], factor: number) => {
      const series = values(row, count, factor, percentages);
      return series ? [series[currentIndex], series[priorIndex]] : null;
    };
    const find = (label: RegExp, factor = units) => {
      const matching = rows.filter(row => label.test(row[0] ?? ""));
      const pairs = matching.map(row => compare(row, factor)).filter(Boolean);
      return pairs.length && pairs.every(pair => pair![0] === pairs[0]![0] && pair![1] === pairs[0]![1]) ? pairs[0] : null;
    };
    if (cashFlowScale) {
      const ocf = find(/^net cash (?:provided by|used in|provided by \(used in\)|used in \(provided by\)) operating activities$/i)?.[0];
      const property = find(/^(?:purchases? of|additions? to|payments to acquire) property,? plant(?:,? and| &) equipment$/i)?.[0];
      const sbc = find(/^(?:share|stock)[- ]based compensation(?: expense)?$/i)?.[0];
      if (ocf != null || property != null || sbc != null) {
        const series = cashFlows.get(end) ?? [];
        // a missing capex stays missing (not 0)
        series.push({ocf:ocf ?? undefined, capex:property == null ? undefined : Math.abs(property), sbc:sbc ?? undefined});
        cashFlows.set(end, series);
      }
      continue;
    }
    const revenue = find(/^total (?:net )?revenues?$/i) ?? find(/^(?:net )?revenues?$/i)
      ?? find(/^total (?:net )?sales$/i) ?? find(/^net sales$/i);
    const net = find(/^net (?:\(loss\) income|(?:income|loss|earnings)(?: \((?:loss|income)\))?)$/i)
      ?? find(/^net (?:income|loss) attributable to common shareholders$/i)
      ?? find(/^net (?:income|loss) for the period$/i)
      ?? find(/^net (?:income|loss|earnings)(?: \(loss\))? attributable to (?:.+? (?:inc\.|corp\.|group)|(?:class [a-z] )?common (?:stock|share)holders)$/i);
    const operating = find(/^(?:income from operations|operating (?:income|loss|profit))(?: \(loss\))?$/i);
    const explicitEps = find(/^net (?:income|loss) per share attributable to common (?:share|stock)holders, diluted$/i, 1)
      ?? find(/^(?:diluted (?:net )?(?:earnings|income|loss)(?: \((?:earnings|income|loss)\))? per (?:common )?share|(?:net )?(?:\(loss\) income|(?:earnings|income|loss)(?: \((?:earnings|income|loss)\))?) per (?:common )?share\s*[,—–: -]+\s*diluted)(?: attributable to common (?:share|stock)holders)?$/i, 1);
    const epsHead = rows.findIndex(row => /^(?:(?:net )?(?:earnings|income|loss) per (?:common )?share|per share amounts|\(?(?:loss|income)\)? (?:income )?per share of class [a-z] common stock)\s*:?$/i.test(row[0] ?? ""));
    const epsRow = epsHead < 0 ? undefined : rows.slice(epsHead + 1, epsHead + 4).find(row => /^diluted$/i.test(row[0] ?? ""));
    const eps = explicitEps ?? (epsRow ? compare(epsRow, 1) : null);
    const cost = find(/^cost of (?:net )?(?:revenues?|sales|goods sold|merchandise sold)$/i)?.[0];
    const expenseSign = (cost ?? 0) < 0 ? -1 : 1;
    const expense = (label: RegExp) => {
      const value = find(label)?.[0];
      return value == null ? undefined : expenseSign * value;
    };
    const selling = expense(/^sales and marketing(?: expenses?)?$/i);
    const admin = expense(/^general and administrative(?: expenses?)?$/i);
    const expenses = {
      cost: cost == null ? undefined : expenseSign * cost,
      gross: find(/^gross (?:profit|income)$/i)?.[0],
      rnd: expense(/^research (?:and|&) development(?: (?:expenses?|costs?))?$/i),
      sga: expense(/^(?:selling|sales),? general,? (?:and|&) administrative(?: expenses?)?$/i)
        ?? (selling !== undefined && admin !== undefined ? selling + admin : undefined),
      tax: expense(/^(?:provision for income taxes|income tax expense|\(benefit\) provision for income taxes|income tax benefit)$/i),
    };
    if (revenue?.[0] != null && net?.[0] != null) {
      candidates.push({primary:incomeTitle.test(titleBlock), quarter:{
        end, revenue: revenue[0], priorRevenue: revenue[1], netIncome: net[0], operatingIncome: operating?.[0] ?? null,
        ...Object.fromEntries(Object.entries(expenses).filter(([, v]) => v != null)),
        ...(eps?.[0] == null ? {} : { dilutedEPS: eps[0], priorDilutedEPS: eps[1] }),
      }});
    }
  }
  const primary = candidates.filter(candidate => candidate.primary);
  const chosen = primary.length === 1 ? primary[0] : candidates.length === 1 ? candidates[0] : null;
  if (!chosen) return null;
  const cash = cashFlows.get(chosen.quarter.end);
  const ytd = cumulativeCash.get(chosen.quarter.end);
  return {...chosen.quarter,...(cash?.length === 1 ? cash[0] : {}),
    ...(ytd?.length === 1 ? {cashYtd:ytd[0]} : {})};
}

function parseCumulativeCash(rows:string[][],title:string,requireExplicitUsd:boolean) {
  const heading = rows.findIndex(row=>row.some(cell=>/^(?:six|6|nine|9) months ended$/i.test(cell)));
  if (heading < 0 || heading > 8 || rows[heading].length !== 1 ||
    !/consolidated\s+(?:condensed\s+)?statements? of cash flows?\b/i.test(title + " " + rows.slice(0,heading).flat().join(" "))) return null;
  const dates = rows.slice(heading+1,heading+4).find(row=>row.filter(cell=>monthDate.test(cell)).length===2)
    ?.filter(cell=>monthDate.test(cell)).map(value=>Date.parse(value+" UTC"));
  if (!dates || !dates.every(Number.isFinite) || (dates[0]-dates[1])/day<350 || (dates[0]-dates[1])/day>380) return null;
  const headingText = title+" "+rows.slice(0,heading+4).flat().join(" ");
  const units = headingText.match(/(?:u\.?s\.? dollars|usd)\s+in\s+(millions|thousands)\b/i)
    ?? (requireExplicitUsd ? null : headingText.match(/\bdollars\s+in\s+(millions|thousands)\b/i));
  if (!units) return null;
  const factor = /^million/i.test(units[1]) ? 1e6 : 1e3;
  const exact = (pattern:RegExp) => {
    const matches = rows.filter(row=>pattern.test(row[0])).map(row=>values(row,2,factor,0)).filter(Boolean);
    return matches.length===1 ? matches[0]?.[0] ?? undefined : undefined;
  };
  const ocf = exact(/^net cash (?:provided by|used in|provided by \(used in\)|used in \(provided by\)) operating activities$/i);
  const capex = exact(/^(?:purchases? of|additions? to|payments to acquire|acquisition of) property(?:,? plant)?,? (?:and|&) equipment$/i);
  const sbc = exact(/^(?:share|stock)[- ]based compensation(?: expense)?$/i);
  if (ocf == null && capex == null && sbc == null) return null;
  return {end:new Date(dates[0]).toISOString().slice(0,10),cash:{months:/^(?:nine|9)/i.test(rows[heading][0]) ? 9 as const : 6 as const,
    ocf,capex:capex==null ? undefined : Math.abs(capex),sbc}};
}

export function releaseQuarterEnd(text: string, filed: string): string | null {
  const candidates = [...text.matchAll(/\b(?:quarter(?: (?:of )?fiscal(?: year)? 20\d{2}(?:,? which)?| and (?:full )?(?:fiscal )?year)?|(?:three|3)(?: and (?:nine|9))? months|(?:three|3)[- ]and[- ](?:nine|9)[- ]month periods|(?:three|3)[- ]month period) ended ([a-z]+\.? \d{1,2},? 20\d{2})\b/gi)]
    .map(match => Date.parse(match[1].replace(/\./g, "") + " UTC"))
    .filter(time => (Date.parse(filed) - time) / day >= 0 && (Date.parse(filed) - time) / day <= 100);
  const [first] = candidates;
  return first ? new Date(first).toISOString().slice(0, 10) : null;
}
/** Reports with parallel RMB and convenience USD columns. Use RMB on both
 * sides and the issuer's separately labeled ADS row. */
export function parseNativeReleaseComparison(html: string, filed: string) {
  const results: {end:string; eps:EpsPair; revenue?:{current:number;prior:number;currency:string}}[] = [];
  const salesByEnd = new Map<string, {current:number;prior:number;currency:string}[]>();
  for (const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const prefix = plain(html.slice(Math.max(0, table.index! - 2300), table.index)).slice(-260);
    if (!/consolidated statements? of (?:operations|(?:comprehensive )?income)/i.test(prefix) || /reconciliation/i.test(prefix)) continue;
    const scale = /\bmillions\b/i.test(prefix) ? 1e6 : /\bthousands\b/i.test(prefix) ? 1e3 : null;
    const rows = tableRows(table[1]);
    if (!scale || !quarterHeading.test(rows[0]?.[0] ?? "")) continue;
    const currencies = rows[2] ?? [];
    if (!currencies.length || currencies.some(c => !/^(?:RMB|USD|US\$)$/i.test(c))) continue;
    const native = currencies.flatMap((c, i) => /^RMB$/i.test(c) ? [i] : []);
    const header = rows[1] ?? [];
    if (header.length !== native.length || !header.length) continue;
    const month = rows[0][0].replace(quarterHeading, "").replace(/,$/, "").trim();
    const dates = header.map(value => monthDate.test(value) ? value : /^20\d{2}$/.test(value) ? month + ", " + value : "");
    const days = dates.map(date => date ? Date.parse(date + " UTC") : NaN);
    const end = Math.max(...days);
    const lag = (Date.parse(filed) - end) / day;
    if (!(lag >= 0 && lag <= 100)) continue;
    // The quarterly group is first. A duplicated end date marks the beginning of YTD.
    const repeated = days.findIndex((date, i) => days.indexOf(date) !== i);
    const quarterDays = repeated < 0 ? days : days.slice(0, repeated);
    const cur = quarterDays.indexOf(end), old = quarterDays.findIndex(date => (end - date) / day >= 350 && (end - date) / day <= 380);
    if (cur < 0 || old < 0 || quarterDays.filter(date => (end - date) / day >= 350 && (end - date) / day <= 380).length !== 1) continue;
    const read = (row: string[], units: number) => {
      const all = values(row, currencies.length, units, 0);
      return all?.[native[cur]] != null && all?.[native[old]] != null ? {current:all[native[cur]]!, prior:all[native[old]]!, currency:"CNY"} : null;
    };
    const quarterEnd = new Date(end).toISOString().slice(0, 10);
    const salesRow = rows.find(row => /^(?:total |net )revenues?$/i.test(row[0]));
    const sales = salesRow ? read(salesRow, scale) : null;
    if (sales) salesByEnd.set(quarterEnd, [...(salesByEnd.get(quarterEnd) ?? []), sales]);
    const ads = rows.findIndex(row => /^(?:loss|earnings|net profit|net income) per (?:ADS|American depositary share)\b/i.test(row[0]));
    const diluted = ads < 0 ? undefined : rows.slice(ads + 1, ads + 4).find(row => /^(?:[-–]\s*)?diluted$/i.test(row[0]));
    const eps = diluted ? read(diluted, 1) : null;
    if (!eps) continue;
    results.push({end:quarterEnd, eps:{...eps,basis:"reported diluted",unit:"ADS"}, revenue:sales ?? undefined});
  }
  if (results.length !== 1) return null;
  const [result] = results;
  const sales = salesByEnd.get(result.end);
  return {...result, revenue:result.revenue ?? (sales?.length === 1 ? sales[0] : undefined)};
}

type RecentFilings = Record<string, string[]>;

export function findEarningsFiling(cik: string | number, recent: RecentFilings, asOf: string, lastFiled: string | null) {
  const index = recent.form?.findIndex((form, i) => {
    const filed = recent.filingDate?.[i] ?? "";
    return form === "8-K" && recent.items?.[i]?.split(",").some(item => item.trim() === "2.02")
      && datePattern.test(filed) && filed > (lastFiled ?? asOf) && Date.parse(filed) - Date.parse(asOf) >= 75 * day;
  });
  if (index == null || index < 0) return null;
  const filed = recent.filingDate[index];
  const accession = recent.accessionNumber?.[index] ?? "";
  const document = recent.primaryDocument?.[index] ?? "";
  if (!/^\d{10}-\d{2}-\d{6}$/.test(accession) || !/^[\w.-]+\.html?$/i.test(document)) return null;
  const base = "https://www.sec.gov/Archives/edgar/data/" + Number(cik) + "/" + accession.replace(/-/g, "") + "/";
  return { filed, url: base + document };
}

export function earningsReleaseExhibit(html: string) {
  const candidates = new Set<string>();
  for (const match of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
    const [number, description] = tableRows(match[0])[0] ?? [];
    if (!/^(?:99|99\.1|99\.01)$/.test(number ?? "") || !/(?:press|earnings|news) release/i.test(description ?? "")) continue;
    for (const link of match[0].matchAll(/<a\b[^>]*\bhref=["']([\w.-]+\.html?)["']/gi)) candidates.add(link[1]);
  }
  return candidates.size === 1 ? [...candidates][0] : null;
}

export async function readEarningsRelease(source: { filed: string; url: string }, asOf: string): Promise<EarningsRelease> {
  const filing = { ...source, quarter: null };
  const read = async (url: string) => {
    const r = await fetch(url, { headers: { "User-Agent": SEC_UA }, signal: AbortSignal.timeout(5000) });
    if (r.ok) return r.text();
    await r.body?.cancel();
    return "";
  };
  try {
    const html = await read(filing.url);
    const exhibit = earningsReleaseExhibit(html);
    if (!exhibit) return filing;
    const url = new URL(exhibit, source.url).href;
    const document = await read(url);
    return { filed: source.filed, url, quarter: parseReleaseQuarter(document, asOf, source.filed), reportDate:releaseDateline(document) };
  } catch {
    return filing;
  }
}


export function releaseDateline(html: string): string | null {
  const opening = htmlToText(html.slice(0,15_000)).replace(/\s+/g," ").trim().slice(0,900);
  const dateline = opening.match(/(?:[—–―-]\s*(?:\((?:BUSINESS WIRE|GLOBE NEWSWIRE|PR NEWSWIRE)\)\s*[—–―-]\s*)?|\(\s*)([A-Z][a-z]{2,8}\.?\s+\d{1,2},\s+20\d{2})\s*\)?\s*(?:[—–―-]|\()/i);
  const wire = opening.match(/\b([A-Z][a-z]{2,8}\.?\s+\d{1,2},\s+20\d{2})\s*(?:\/(?:PRNewswire|GLOBE NEWSWIRE)\/|\((?:GLOBE NEWSWIRE|BUSINESS WIRE)\))\s*[—–―-]/i);
  const issuerDate = opening.match(/\b[A-Z][A-Za-z .,'-]+(?:,| \/)\s*([A-Z][a-z]{2,8}\.? \d{1,2}, 20\d{2})\s*[—–―-]+\s*.{0,200}\b(?:reports?|announced|issues?)\b/i);
  const numeric = opening.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\s+[A-Z][A-Z .,'-]{2,48}\s*[—–―-]+\s*\((?:BUSINESS WIRE|GLOBE NEWSWIRE|PR NEWSWIRE)\)/);
  const date = dateline?.[1] ?? wire?.[1] ?? issuerDate?.[1];
  if (!date && numeric) {
    const iso = `${numeric[3]}-${numeric[1].padStart(2,"0")}-${numeric[2].padStart(2,"0")}`;
    const time = Date.parse(iso);
    if (Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === iso) return iso;
  }
  const time = date ? Date.parse(date.replace(/\./g, "") + " UTC") : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0,10) : null;
}

