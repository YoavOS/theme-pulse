import type { Facts, SecFact } from "./secFundamentals.ts";

type Filing = { cik: number; end: string; accession: string; filed: string; form: string; url: string };
type Fact = { name: string; context: string; value: number; rounding: number };
type Row = { label: string; facts: Fact[] };
type Period = { start: string; dimensional: boolean };
const day = 86_400_000;
const span = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / day;
const annual = (days: number) => days >= 350 && days <= 380;
const quarter = (days: number) => days >= 75 && days <= 105;
const revenueTags = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"];
const costTags = ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"];
const netTags = ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"];

const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/\s+/g, " ").trim();
const attr = (html: string, name: string) => html.match(new RegExp("\\b" + name + '="([^"]*)"', "i"))?.[1] ?? "";
const ixFacts = (html: string): Fact[] => [...html.matchAll(/<ix:nonfraction\b([^>]*)>([\s\S]*?)<\/ix:nonfraction>/gi)].flatMap(([, attrs, text]) => {
  const name = attr(attrs, "name");
  if (attr(attrs, "unitRef").toLowerCase() !== "usd" || !name) return [];
  const digits = attr(attrs, "format").endsWith(":fixed-zero") ? "0" : plain(text).replace(/,/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(digits)) return [];
  const value = Number(digits) * 10 ** Number(attr(attrs, "scale") || 0) * (attr(attrs, "sign") === "-" ? -1 : 1);
  return Number.isFinite(value) ? [{ name: name.replace(/^us-gaap:/, ""), context: attr(attrs, "contextRef"), value, rounding:10 ** Number(attr(attrs, "scale") || 0) }] : [];
});

export function filingAt(cik: number, recent: Record<string, string[]>, form: "10-K" | "10-Q", occurrence=0): Filing | null {
  const i = recent.form?.flatMap((f,i) => f === form ? [i] : [])[occurrence] ?? -1;
  const [end, accession, filed, doc] = ["reportDate", "accessionNumber", "filingDate", "primaryDocument"].map(key => recent[key]?.[i] ?? "");
  if (!/^\d{10}-\d{2}-\d{6}$/.test(accession) || !/^[\w.-]+\.html?$/i.test(doc) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(end) || !/^\d{4}-\d{2}-\d{2}$/.test(filed)) return null;
  return { cik, end, accession, filed, form, url: "https://www.sec.gov/Archives/edgar/data/" + cik + "/" + accession.replace(/-/g, "") + "/" + doc };
}

export function hasAnnualTimingConflict(gaap: Facts | undefined, filing?: Filing) {
  return revenueTags.some(tag => (gaap?.[tag]?.units?.USD ?? []).some(f =>
    f.start && f.form === "10-K" && f.fp === "FY" && f.accn && quarter(span(f.start, f.end)) &&
    (!filing || (f.end === filing.end && f.accn === filing.accession)) &&
    !(gaap?.[tag]?.units?.USD ?? []).some(other => other.end === f.end && other.start && annual(span(other.start, other.end)))));
}

/** Use only the face statement, an exact entity, and a fully tagged like-period column. */
export function reconcileFaceStatement(gaap: Facts, filing: Filing, html: string, allowComponents: boolean, cumulative = false, primaryHtml?: string) {
  const contexts = primaryHtml && !/<(?:xbrli:)?context\b/i.test(html) ? primaryHtml : html;
  const periods = new Map<string, Period>();
  for (const [, attrs, xml] of contexts.matchAll(/<(?:xbrli:)?context\b([^>]*)>([\s\S]*?)<\/(?:xbrli:)?context>/gi)) {
    const get = (tag: string) => xml.match(new RegExp("<(?:xbrli:)?" + tag + "\\b[^>]*>([^<]*)<", "i"))?.[1] ?? "";
    const entity = Number(get("identifier"));
    const start = get("startDate"), end = get("endDate");
    if (entity === filing.cik && end === filing.end && start) {
      periods.set(attr(attrs, "id"), { start, dimensional: /<(?:\w+:)?(?:segment|scenario)\b/i.test(xml) });
    }
  }
  const isFY = filing.form === "10-K";
  const reportingSpan = isFY ? annual : cumulative ? (days:number) => days >= 255 && days <= 290 : quarter;
  const fits = (fact: Fact, dimensional = false) => {
    const period = periods.get(fact.context);
    return period && period.dimensional === dimensional && reportingSpan(span(period.start, filing.end));
  };
  const find = (rows: Row[], pattern: RegExp, tags: string[], accept: (f: Fact) => boolean) => {
    const found = rows.filter(row => pattern.test(row.label)).flatMap(row => row.facts.filter(f => tags.includes(f.name) && accept(f)));
    return found.length && found.every(f => f.value === found[0].value && f.context === found[0].context) ? found[0] : undefined;
  };
  for (const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const title = plain(html.slice(Math.max(0, table.index! - 2700), table.index)).slice(-280);
    if (!/\b(?:condensed\s+)?consolidated\s+(?:condensed\s+)?statements?\s+of\s+(?:operations|income|earnings)\b|\bconsolidated income statements?\b/i.test(title)) continue;
    const rows = [...table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(([, row]) => ({
      label: plain(row.match(/<td\b[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? ""),
      facts: ixFacts(row),
    }));
    const net = find(rows, /^net (?:income|loss|earnings)\b(?!.*per.*share)/i, netTags, f => !!fits(f));
    const pretax = find(rows, /^(?:income|earnings|loss) before (?:income )?tax(?:es)?$/i,
      ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest"], f => !!fits(f));
    if (!(net || pretax)) continue;
    const base = (pretax ?? net)!;
    const period = periods.get(base.context)!;
    const matched = new Set<string>();
    const write = (name: string, val: number, replace?: SecFact) => {
      const unit = (gaap[name] ??= {}).units ??= {};
      const values = unit.USD ??= [];
      if (replace) {
        const fixed = { ...replace, start: period.start };
        delete fixed.frame;
        unit.USD = values.map(f => f === replace ? fixed : f);
      } else if (!values.some(f => f.end === filing.end && f.start && reportingSpan(span(f.start, f.end)))) {
        values.push({ start: period.start, end: filing.end, val, form: filing.form, filed: filing.filed, accn: filing.accession, fp: isFY ? "FY" : undefined });
      } else return;
      matched.add(name);
    };
    if (isFY && /\b(?:Fiscal Year|Years Ended)\b/i.test(plain([...table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].slice(0, 6).map(row => row[1]).join(" ")))) {
      // Only retime an identical aggregate amount from this exact 10-K.
      const wrong = (f: Fact) => {
        const p = periods.get(f.context);
        return !!p && !p.dimensional && quarter(span(p.start, filing.end));
      };
      for (const [label, tags] of [
        [/^total (?:net )?(?:revenues?|sales)$/i, revenueTags],
        [/^total cost of (?:net )?(?:revenues?|sales)$/i, costTags],
      ] as const) {
        const fact = find(rows, label, tags, wrong);
        if (!fact) continue;
        const bad = gaap[fact.name]?.units?.USD?.find(f => f.accn === filing.accession &&
          f.end === filing.end && f.start === periods.get(fact.context)?.start && f.val === fact.value);
        if (bad) write(fact.name, fact.value, bad);
      }
    }
    if (allowComponents) {
      // The face statement can report two separate top lines. Add only this
      // explicitly bounded Homebuilding / Financial Services presentation.
      const home = rows.findIndex(row => /^homebuilding:$/i.test(row.label));
      const finance = rows.findIndex(row => /^financial services:$/i.test(row.label));
      if (home >= 0 && finance > home) {
        const homeRows = rows.slice(home + 1, finance);
        const financeRows = rows.slice(finance + 1, finance + 3);
        const homeRev = find(homeRows, /^total closing revenue$/i, revenueTags, f => !!fits(f, true));
        const financeRev = find(financeRows, /^revenue$/i, revenueTags, f => !!fits(f, true));
        const homeCost = find(homeRows, /^total cost of closings$/i, costTags, f => f.context === homeRev?.context);
        const financeCost = find(financeRows, /^expense$/i, costTags, f => f.context === financeRev?.context);
        const hasOtherRevenue = rows.some((row, i) => (i <= home || i > finance + 2) &&
          row.facts.some(f => revenueTags.includes(f.name) && (fits(f) || fits(f, true))));
        if (homeRev && financeRev && homeRev.context !== financeRev.context && !hasOtherRevenue) {
          write(revenueTags[0], homeRev.value + financeRev.value);
          if (homeCost && financeCost) write(costTags[0], homeCost.value + financeCost.value);
        }
      }
    }
    const same = (f: Fact) => f.context === base.context;
    if (isFY && allowComponents) {
      const totalRevenue = find(rows, /^total (?:net )?(?:revenues?|sales)$/i, revenueTags, same)
        ?? find(rows, /^(?:net sales|revenues?)$/i, revenueTags, same);
      const categories: Array<[Fact | undefined, string[]]> = [
        [totalRevenue, revenueTags],
        [find(rows, /^(?:total )?cost of (?:products sold|goods sold|revenues?|sales)$/i, costTags, same), costTags],
        [find(rows, /^gross (?:profit|income)$/i, ["GrossProfit"], same), ["GrossProfit"]],
        [find(rows, /^net (?:income|earnings|loss)(?: attributable to .+)?$/i, ["NetIncomeLoss"], same), netTags],
      ];
      for (const [fact, tags] of categories) {
        if (fact && !tags.some(tag => (gaap[tag]?.units?.USD ?? []).some(other =>
          other.end === filing.end && other.start && annual(span(other.start, other.end))))) write(fact.name,fact.value);
      }
    }
    const gross = find(rows, /^gross (?:profit|income)$/i, ["GrossProfit"], same);
    const reportedOperating = find(rows, /^(?:income from operations|operating (?:income|profit|loss))$/i, ["OperatingIncomeLoss"], same);
    if (reportedOperating) write("OperatingIncomeLoss", reportedOperating.value);
    if (!reportedOperating && gross && pretax && allowComponents) {
      // Build a subtotal only if every monetary line between gross profit and
      // pretax profit can be classified and the reconciliation closes.
      const expense = new Set(["SellingGeneralAndAdministrativeExpense", "SellingAndMarketingExpense", "GeneralAndAdministrativeExpense",
        "AdvertisingExpense", "ResearchAndDevelopmentExpense", "RestructuringCharges", "AssetImpairmentCharges"]);
      const financing = new Map([["InterestExpense", -1], ["InterestExpenseNonoperating", -1], ["InvestmentIncomeInterest", 1],
        ["OtherNonoperatingIncomeExpense", 1]]);
      const grossIndex = rows.findIndex(row => row.facts.includes(gross));
      const pretaxIndex = rows.findIndex(row => row.facts.includes(pretax));
      const bridge = rows.slice(grossIndex + 1, pretaxIndex).flatMap(row => row.facts.filter(same).map(f =>
        /:OtherExpenseIncomeNet$/.test(f.name) && /^other \(income\) expense, net$/i.test(row.label)
          ? {...f, name:"OtherNonoperatingIncomeExpense", value:-f.value} : f));
      const ops = bridge.filter(f => expense.has(f.name));
      const other = bridge.filter(f => financing.has(f.name));
      if (ops.length && other.length && bridge.slice(0,ops.length).every(f=>expense.has(f.name)) && ops.length + other.length === bridge.length &&
        new Set(bridge.map(f => f.name)).size === bridge.length) {
        const operating = gross.value - ops.reduce((sum,f) => sum + f.value,0);
        const afterFinancing = operating + other.reduce((sum,f) => sum + f.value * financing.get(f.name)!,0);
        const rounding = Math.max(gross.rounding, pretax.rounding, ...bridge.map(f => f.rounding));
        if (Math.abs(afterFinancing - pretax.value) <= rounding) write("OperatingIncomeLoss", operating);
      }
    }
    if (allowComponents && !isFY && !cumulative) {
      const at = rows.findIndex(row => /^restaurant operating costs \(exclusive of depreciation and amortization shown separately below\):?$/i.test(row.label));
      const costRows = rows.slice(at + 1, at + 5);
      const labels = [/^food, beverage and packaging$/i,/^labor$/i,/^occupancy$/i,/^other operating costs$/i];
      if (at >= 0 && costRows.length === 4 && costRows.every((row,i) => labels[i].test(row.label))) {
        const costs = costRows.map(row => row.facts.filter(same));
        const sales = find(rows, /^total revenue$/i, revenueTags, same);
        if (sales && sales.value > 0 && costs.every(lines => lines.length === 1 && lines[0].value >= 0)) {
          write("RestaurantLevelOperatingCosts", costs.reduce((total, lines) => total + lines[0].value, 0));
        }
      }
    }
    if (matched.size) return matched;
  }
  return new Set<string>();
}

function financialExhibit(html: string, filing: Filing) {
  // Some annual reports explicitly incorporate their consolidated statements by reference.
  if (filing.form !== "10-K") return null;
  const text = plain(html);
  if (!/financial statements and supplementary data.{0,160}exhibit 99\.1.{0,50}incorporated/i.test(text)) return null;
  const links = [...html.matchAll(/<a\b[^>]*href="([\w.-]+\.html?)"[^>]*>([\s\S]*?)<\/a>/gi)]
    .filter(link => /consolidated financial statements/i.test(plain(link[2])));
  const paths = [...new Set(links.map(link => link[1]))];
  return paths.length === 1 ? new URL(paths[0], filing.url).href : null;
}

export async function repairFinancialFacts(
  json: { facts?: Record<string, Facts> }, cik: number, userAgent: string, recent?: Record<string, string[]>, recoverComponents = false, checkRestaurantCosts = false,
) {
  const gaap = json.facts?.["us-gaap"];
  if (!gaap || (!recent && !recoverComponents && !hasAnnualTimingConflict(gaap))) return [];
  if (!recent) {
    const response = await fetch("https://data.sec.gov/submissions/CIK" + String(cik).padStart(10, "0") + ".json", {
      headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(5500),
    });
    if (!response.ok) { await response.body?.cancel(); return []; }
    recent = (await response.json()).filings?.recent;
  }
  if (!recent) return [];
  const filingTasks = (["10-K", "10-Q"] as const).flatMap(form => {
    const filing = filingAt(cik, recent, form);
    if (!filing) return [];
    const hasFact = (tags: string[]) => tags.some(tag => (gaap[tag]?.units?.USD ?? []).some(f =>
      f.end === filing.end && f.start && (form === "10-K" ? annual : quarter)(span(f.start, f.end))));
    const needsOperating = hasFact(["GrossProfit"]) && !hasFact(["OperatingIncomeLoss"]);
    const needsRestaurant = form === "10-Q" && checkRestaurantCosts && !hasFact(["GrossProfit"]);
    return (form === "10-K" && hasAnnualTimingConflict(gaap, filing)) || (recoverComponents && (!hasFact(revenueTags) || needsOperating || needsRestaurant)) ? [filing] : [];
  });
  const latestQuarter = filingTasks.find(filing => filing.form === "10-Q");
  const checked: Array<Filing & { tags:string[] }> = [];
  for (const filing of filingTasks) {
    const response = await fetch(filing.url, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(6500) }).catch(() => null);
    if (!response?.ok) { await response?.body?.cancel(); continue; }
    const html = await response.text();
    let source = filing;
    let tags = reconcileFaceStatement(gaap, source, html, recoverComponents);
    const exhibitUrl = recoverComponents && !tags.size ? financialExhibit(html, filing) : null;
    if (exhibitUrl) {
      const exhibit = await fetch(exhibitUrl, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(6500) }).catch(() => null);
      if (exhibit?.ok) {
        source = { ...filing, url:exhibitUrl };
        tags = reconcileFaceStatement(gaap, source, await exhibit.text(), true, false, html);
      } else await exhibit?.body?.cancel();
    }
    if (recoverComponents && filing.form === "10-Q" && (tags.size || filing !== latestQuarter)) {
      // Nine-month statements allow fiscal Q4 to be calculated from the matching full year.
      for (const tag of reconcileFaceStatement(gaap, filing, html, true, true)) tags.add(tag);
    }
    if (!tags.size) continue;
    checked.push({ ...source, tags: [...tags] });
    if (filing === latestQuarter && (tags.has("OperatingIncomeLoss") || (tags.has(revenueTags[0]) && tags.has(costTags[0])))) {
      // A repeatable income statement presentation can also fill nearby quarters.
      for (const offset of [1, 2, 3]) {
        const prior = filingAt(cik, recent, "10-Q", offset);
        if (prior) filingTasks.push(prior);
      }
    }
  }
  return checked;
}

