import type { ConceptCard, LensPayload, Metric } from "@/lib/lens/types";
import { comparisonQuarter, isNumber, latestQuarterSummary } from "@/lib/lens/quarterly";
import { ltr } from "@/lib/lens/i18n";

/**
 * The rest of "For SYMBOL": (1) company lines for terms that have no ready-made metric — built from the
 * company's statements, valuation inputs, life-cycle stage and industry data in the Lens payload — and
 * (2) "How to use it" — one plain sentence per term on how to treat the number when reading this company.
 * Returns null when the data isn't there (never a guess).
 */
type ById = Map<string, { m: Metric; c: ConceptCard }>;
const pct = (n: number, d = 1) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(d)}%`;
const p0 = (n: number) => `${Math.abs(n) < 10 ? n.toFixed(1) : n.toFixed(0)}%`;

export function extraNote(id: string, p: LensPayload, byId: ById, lang: "en" | "he"): string[] | null {
  const he = lang === "he";
  const L = (s: string) => (he ? ltr(s) : s);
  const S = he ? ltr(p.symbol) : p.symbol;
  const cur = p.reportingCurrency ?? "USD";
  const fmt = new Intl.NumberFormat("en-US", { style: "currency", currency: cur, notation: "compact", maximumFractionDigits: 1 });
  const M = (n: number) => L(fmt.format(n));
  const rows = p.statements ?? [];
  const ttm = rows.find((r) => r.kind === "ttm") ?? null;
  const q = latestQuarterSummary(rows), last = q.latest;
  const rev = ttm && isNumber(ttm.revenue) && ttm.revenue > 0 ? ttm.revenue : null;
  const v = p.valuation, dm = p.damodaran && p.damodaran.match !== "market" ? p.damodaran : null;
  const share = (x: number | null | undefined) => (rev && isNumber(x) ? (x / rev) * 100 : null);
  const t = (en: string, h: string) => (he ? h : en);
  const metric = (mid: string) => byId.get(mid)?.m ?? null;

  switch (id) {
    case "gross_profit": {
      if (!ttm || !isNumber(ttm.gross) || !rev) return null;
      return [t(`Over the last 12 months ${S} kept ${M(ttm.gross)} after the direct cost of what it sold — about $${p0(share(ttm.gross)!).replace("%", "")} of every $100 of revenue.`,
        `ב-12 החודשים האחרונים נשארו ל-${S} ${M(ttm.gross)} אחרי העלות הישירה של מה שנמכר — כ-${L("$" + p0(share(ttm.gross)!).replace("%", ""))} מכל ${L("$100")} הכנסות.`)];
    }
    case "sga": {
      const x = share(ttm?.sga);
      if (x == null) return null;
      return [t(`${S} spent ${M(ttm!.sga!)} on selling, general and admin over 12 months — ${p0(x)} of revenue.`, `${S} הוציאה ${M(ttm!.sga!)} על מכירה, שיווק והנהלה ב-12 חודשים — ${L(p0(x))} מההכנסות.`)];
    }
    case "ebitda": case "dna": return null;
    case "tax_rate": case "income_tax": {
      const rate = isNumber(v?.taxRate) ? v!.taxRate * 100 : ttm && isNumber(ttm.tax) && isNumber(ttm.pretax) && ttm.pretax > 0 ? (ttm.tax / ttm.pretax) * 100 : null;
      if (rate == null) return null;
      return [t(`${S}'s effective tax rate is about ${p0(rate)} of pre-tax profit${rate < 12 ? " — low, so check whether credits or one-offs are holding it down" : rate > 30 ? " — high; part of it may be one-off" : ""}.`,
        `שיעור המס האפקטיבי של ${S} הוא כ-${L(p0(rate))} מהרווח לפני מס${rate < 12 ? " — נמוך, כדאי לבדוק אם זיכויים או אירועים חד-פעמיים מורידים אותו" : rate > 30 ? " — גבוה; ייתכן שחלקו חד-פעמי" : ""}.`)];
    }
    case "pretax": {
      if (!ttm || !isNumber(ttm.pretax)) return null;
      return [t(`${S}'s profit before tax over 12 months: ${M(ttm.pretax)}${isNumber(ttm.operating) ? ` (operating profit ${M(ttm.operating)}; the gap is interest and other income)` : ""}.`,
        `הרווח לפני מס של ${S} ב-12 חודשים: ${M(ttm.pretax)}${isNumber(ttm.operating) ? ` (רווח תפעולי ${M(ttm.operating)}; הפער הוא ריבית והכנסות אחרות)` : ""}.`)];
    }
    case "other_income": case "interest_expense": {
      if (!ttm || !isNumber(ttm.pretax) || !isNumber(ttm.operating)) return null;
      const gap = ttm.pretax - ttm.operating;
      return [t(`Between operating profit and pre-tax profit, ${S} ${gap >= 0 ? "added" : "lost"} ${M(Math.abs(gap))} over 12 months (interest, investment gains, other items).`,
        `בין הרווח התפעולי לרווח לפני מס, ${S} ${gap >= 0 ? "הוסיפה" : "איבדה"} ${M(Math.abs(gap))} ב-12 חודשים (ריבית, רווחי השקעות וסעיפים אחרים).`)];
    }
    case "ocf": {
      if (!ttm || !isNumber(ttm.ocf)) return null;
      const conv = isNumber(ttm.net) && ttm.net > 0 ? (ttm.ocf / ttm.net) * 100 : null;
      return [t(`${S} brought in ${M(ttm.ocf)} of cash from its operations over 12 months${conv != null ? ` — ${p0(conv)} of its net profit${conv < 80 ? ", so part of the profit hasn't turned into cash yet" : ""}` : ""}.`,
        `${S} הכניסה ${M(ttm.ocf)} מזומן מהפעילות ב-12 חודשים${conv != null ? ` — ${L(p0(conv))} מהרווח הנקי${conv < 80 ? ", כלומר חלק מהרווח עדיין לא הפך למזומן" : ""}` : ""}.`)];
    }
    case "net_capex": {
      const x = share(ttm?.capex);
      if (x == null) return null;
      return [t(`${S} spent ${M(Math.abs(ttm!.capex!))} on equipment and buildings over 12 months — ${p0(Math.abs(x))} of revenue.`, `${S} הוציאה ${M(Math.abs(ttm!.capex!))} על ציוד ומבנים ב-12 חודשים — ${L(p0(Math.abs(x)))} מההכנסות.`)];
    }
    case "invested_capital": {
      const sc = metric("sales_to_capital")?.value;
      if (!rev || !isNumber(sc) || sc <= 0) return null;
      return [t(`${S} runs its business on roughly ${M(rev / sc)} of invested capital (12-month revenue ÷ sales-to-capital of ${sc.toFixed(1)}).`, `${S} מפעילה את העסק עם הון מושקע של כ-${M(rev / sc)} (הכנסות 12 חודשים ÷ מכירות להון של ${L(sc.toFixed(1))}).`)];
    }
    case "nopat": {
      if (!ttm || !isNumber(ttm.operating)) return null;
      const rate = isNumber(v?.taxRate) ? v!.taxRate : 0.21;
      return [t(`${S}'s operating profit after tax is about ${M(ttm.operating * (1 - rate))} over 12 months (operating profit ${M(ttm.operating)} at a ${p0(rate * 100)} tax rate).`, `הרווח התפעולי אחרי מס של ${S} הוא כ-${M(ttm.operating * (1 - rate))} ב-12 חודשים (רווח תפעולי ${M(ttm.operating)} בשיעור מס ${L(p0(rate * 100))}).`)];
    }
    case "debt": case "net_debt": {
      if (!v || !isNumber(v.debt)) return null;
      return [t(`${S} owes ${M(v.debt)} and holds ${isNumber(v.cash) ? M(v.cash) : "an unknown amount of"} cash${isNumber(v.cash) ? ` — ${v.debt > v.cash ? `net debt of ${M(v.debt - v.cash)}` : `more cash than debt (${M(v.cash - v.debt)} net cash)`}` : ""}.`,
        `${S} חייבת ${M(v.debt)} ומחזיקה ${isNumber(v.cash) ? M(v.cash) : "סכום לא ידוע של"} מזומן${isNumber(v.cash) ? ` — ${v.debt > v.cash ? `חוב נטו של ${M(v.debt - v.cash)}` : `יותר מזומן מחוב (${M(v.cash - v.debt)} מזומן נטו)`}` : ""}.`)];
    }
    case "cash_balance": {
      if (!v || !isNumber(v.cash)) return null;
      return [t(`${S} holds about ${M(v.cash)} in cash and short-term investments.`, `ל-${S} יש כ-${M(v.cash)} במזומן ובהשקעות קצרות.`)];
    }
    case "ev": {
      if (!v || !isNumber(v.marketCap)) return null;
      const ev = v.marketCap + (v.debt ?? 0) - (v.cash ?? 0);
      return [t(`${S}'s enterprise value is about ${M(ev)}: market value ${M(v.marketCap)} plus debt ${M(v.debt ?? 0)} minus cash ${M(v.cash ?? 0)}.`, `שווי הפעילות של ${S} הוא כ-${M(ev)}: שווי שוק ${M(v.marketCap)} ועוד חוב ${M(v.debt ?? 0)} פחות מזומן ${M(v.cash ?? 0)}.`)];
    }
    case "cost_of_capital": case "hurdle": {
      const c = isNumber(v?.costOfCapital) ? v!.costOfCapital : null;
      if (c == null) return null;
      const roic = metric("roic")?.value;
      return [t(`For ${S}'s industry the cost of capital is about ${p0(c)} a year${isNumber(roic) ? `; its return on capital is ${p0(roic)}, so it ${roic > c ? "earns more than its capital costs — growth adds value" : "earns less than its capital costs — growth alone won't add value"}` : ""}.`,
        `בענף של ${S} עלות ההון היא כ-${L(p0(c))} בשנה${isNumber(roic) ? `; התשואה על ההון שלה ${L(p0(roic))}, כלומר היא ${roic > c ? "מרוויחה יותר ממה שההון עולה — צמיחה מוסיפה ערך" : "מרוויחה פחות ממה שההון עולה — צמיחה לבדה לא תוסיף ערך"}` : ""}.`)];
    }
    case "cost_of_equity": case "beta": {
      if (!dm) return null;
      return [t(`Damodaran's ${dm.name} industry (${dm.asOf}): beta ${dm.beta}, cost of equity ${dm.costOfEquity}. Investors in ${S} expect at least about that return a year for its risk.`,
        `ענף ${dm.name} אצל דמודרן (${L(dm.asOf)}): בטא ${L(dm.beta)}, עלות הון עצמי ${L(dm.costOfEquity)}. משקיעים ב-${S} מצפים לפחות לתשואה כזאת בשנה בגלל הסיכון.`)];
    }
    case "money_losing": {
      if (!dm?.pctMoneyLosing) return null;
      return [t(`In ${S}'s industry (${dm.name}) ${dm.pctMoneyLosing} of companies lose money.`, `בענף של ${S} (${dm.name}) ${L(dm.pctMoneyLosing)} מהחברות מפסידות כסף.`)];
    }
    case "damodaran_industry": case "damodaran": {
      if (!dm) return null;
      return [t(`${S} is compared with Damodaran's "${dm.name}" industry (${dm.n} firms, ${dm.asOf}).`, `${S} מושווית לענף "${dm.name}" של דמודרן (${L(String(dm.n))} חברות, ${L(dm.asOf)}).`)];
    }
    case "peers": case "median": {
      const c = p.classification;
      if (!c?.subIndustry && !c?.industry) return null;
      return [t(`${S}'s peers here are other ${c.subIndustry ?? c.industry} companies in the app; "median" is the middle company of that group.`, `החברות הדומות ל-${S} כאן הן חברות ${c.subIndustry ?? c.industry} אחרות באפליקציה; "חציון" הוא החברה האמצעית בקבוצה.`)];
    }
    case "life_cycle": case "acting_age": case "startup": case "young_growth": case "high_growth": case "mature_growth": case "mature_stable": case "decline": {
      const lc = p.lifeCycle;
      if (!lc?.label) return null;
      return [t(`${S} reads as ${lc.label}${lc.leaning && lc.leaning !== lc.stage ? ` (leaning ${lc.leaning.replace("_", " ")})` : ""}.`, `${S} נראית בשלב ${lc.label}${lc.leaning && lc.leaning !== lc.stage ? ` (נוטה ל-${lc.leaning.replace("_", " ")})` : ""}.`),
        ...(lc.pricing ? [lc.pricing] : [])];
    }
    case "multiples": {
      const mp = p.marketPricing;
      if (!mp) return null;
      const parts = [isNumber(mp.pe) ? `P/E ${mp.pe.toFixed(1)}` : null, isNumber(mp.ps) ? `P/S ${mp.ps.toFixed(1)}` : null, isNumber(mp.pb) ? `P/B ${mp.pb.toFixed(1)}` : null].filter(Boolean).join(" · ");
      return parts ? [t(`${S} trades at ${parts}.`, `${S} נסחרת במכפילים ${L(parts)}.`)] : null;
    }
    case "ttm": {
      if (!ttm || !rev) return null;
      return [t(`${S}'s last 12 months end ${ttm.end}: revenue ${M(rev)}${isNumber(ttm.net) ? `, net profit ${M(ttm.net)}` : ""}.`, `12 החודשים האחרונים של ${S} מסתיימים ב-${L(ttm.end)}: הכנסות ${M(rev)}${isNumber(ttm.net) ? `, רווח נקי ${M(ttm.net)}` : ""}.`)];
    }
    case "cagr": {
      const c = metric("rev_cagr_3y")?.value;
      if (!isNumber(c)) return null;
      return [t(`${S}'s revenue grew about ${p0(c)} a year over the last 3 years (compounded).`, `ההכנסות של ${S} צמחו בכ-${L(p0(c))} בשנה ב-3 השנים האחרונות (בריבית דריבית).`)];
    }
    case "percentage_points": {
      const m = metric("op_margin_change")?.value, om = metric("op_margin")?.value;
      if (!isNumber(m) || !isNumber(om)) return null;
      return [t(`Example from ${S}: its operating margin is ${p0(om)}, ${m >= 0 ? "up" : "down"} ${Math.abs(m).toFixed(1)} percentage points in a year — that's a change of the % itself, not ${Math.abs(m).toFixed(1)}% of it.`,
        `דוגמה מ-${S}: השולי התפעולי ${L(p0(om))}, ${m >= 0 ? "עלה" : "ירד"} ב-${L(Math.abs(m).toFixed(1))} נקודות אחוז בשנה — שינוי של האחוז עצמו, לא ${L(Math.abs(m).toFixed(1) + "%")} ממנו.`)];
    }
    case "per100": {
      if (!ttm || !rev || !isNumber(ttm.net)) return null;
      return [t(`For ${S}: of every $100 of revenue, about $${((ttm.net / rev) * 100).toFixed(1)} ended as net profit over 12 months.`, `ב-${S}: מכל ${L("$100")} הכנסות נשארו כ-${L("$" + ((ttm.net / rev) * 100).toFixed(1))} כרווח נקי ב-12 חודשים.`)];
    }
    case "operating_leverage": {
      const i = q.rows.length - 1, prior = i >= 4 ? comparisonQuarter(q.rows, i, 4) : null;
      if (!last || !prior || !isNumber(last.revenue) || !isNumber(prior.revenue) || !isNumber(last.operating) || !isNumber(prior.operating) || prior.revenue <= 0 || prior.operating <= 0) return null;
      const rg = (last.revenue / prior.revenue - 1) * 100, og = (last.operating / prior.operating - 1) * 100;
      return [t(`${S}, latest quarter vs a year earlier: revenue ${pct(rg)}, operating profit ${pct(og)} — ${og > rg ? "profit grew faster than sales (leverage is working)" : "profit grew slower than sales (costs are rising faster)"}.`,
        `${S}, הרבעון האחרון מול אשתקד: הכנסות ${L(pct(rg))}, רווח תפעולי ${L(pct(og))} — ${og > rg ? "הרווח צמח מהר מהמכירות (המינוף התפעולי עובד)" : "הרווח צמח לאט מהמכירות (העלויות עולות מהר יותר)"}.`)];
    }
    case "earnings_release": case "fiscal_period": {
      if (!last) return null;
      return [t(`${S}'s latest reported quarter ended ${last.end}${last.filed ? ` (filed ${last.filed})` : ""}.`, `הרבעון המדווח האחרון של ${S} הסתיים ב-${L(last.end)}${last.filed ? ` (הוגש ב-${L(last.filed)})` : ""}.`)];
    }
    case "income_statement": {
      if (!ttm || !rev) return null;
      return [t(`${S}, last 12 months: revenue ${M(rev)}${isNumber(ttm.gross) ? ` → gross profit ${M(ttm.gross)}` : ""}${isNumber(ttm.operating) ? ` → operating profit ${M(ttm.operating)}` : ""}${isNumber(ttm.net) ? ` → net profit ${M(ttm.net)}` : ""}.`,
        `${S}, 12 חודשים אחרונים: הכנסות ${M(rev)}${isNumber(ttm.gross) ? ` ← רווח גולמי ${M(ttm.gross)}` : ""}${isNumber(ttm.operating) ? ` ← רווח תפעולי ${M(ttm.operating)}` : ""}${isNumber(ttm.net) ? ` ← רווח נקי ${M(ttm.net)}` : ""}.`)];
    }
    case "cash_flow_statement": {
      if (!ttm || !isNumber(ttm.ocf)) return null;
      return [t(`${S}, last 12 months: cash from operations ${M(ttm.ocf)}${isNumber(ttm.capex) ? `, minus investment in equipment ${M(Math.abs(ttm.capex))} = free cash flow ${M(ttm.ocf - Math.abs(ttm.capex))}` : ""}.`,
        `${S}, 12 חודשים אחרונים: מזומן מפעילות ${M(ttm.ocf)}${isNumber(ttm.capex) ? `, פחות השקעה בציוד ${M(Math.abs(ttm.capex))} = תזרים חופשי ${M(ttm.ocf - Math.abs(ttm.capex))}` : ""}.`)];
    }
    default: return null;
  }
}

/** How to treat the number — one sentence per term, said about this company. */
const USE: Record<string, [string, string]> = {
  eps: ["Watch the trend and compare EPS growth with net profit growth: if EPS grows slower, new shares are diluting {S}; faster usually means buybacks. Analysts' 'beat/miss' is about adjusted EPS, which can differ from this filed number.",
    "לעקוב אחרי המגמה ולהשוות את צמיחת הרווח למניה לצמיחת הרווח הנקי: אם הרווח למניה צומח לאט יותר, מניות חדשות מדללות את {S}; מהר יותר — בדרך כלל רכישה עצמית. ה'הכה/החטיא' של האנליסטים מתייחס לרווח המתואם, שיכול להיות שונה מהמספר המדווח כאן."],
  net_income: ["Trust it more when operating profit and cash flow move the same way; one-off gains or tax items can make {S}'s net profit look better or worse than the business.",
    "לתת בו יותר אמון כשהרווח התפעולי והתזרים זזים באותו כיוון; רווחים חד-פעמיים או סעיפי מס יכולים לגרום לרווח הנקי של {S} להיראות טוב או רע מהעסק עצמו."],
  operating_income: ["This is the cleanest view of how {S}'s business earns — watch whether it grows faster than revenue.", "זו התמונה הנקייה ביותר של כמה העסק של {S} מרוויח — לבדוק אם הוא צומח מהר יותר מההכנסות."],
  revenue: ["The engine: for a momentum stock you want {S}'s revenue growth steady or speeding up; a slowdown often comes before the stock cools.", "המנוע: במניית מומנטום רוצים שצמיחת ההכנסות של {S} תהיה יציבה או מאיצה; האטה מגיעה לעיתים קרובות לפני שהמניה מתקררת."],
  rev_growth: ["The engine: for a momentum stock you want {S}'s revenue growth steady or speeding up; a slowdown often comes before the stock cools.", "המנוע: במניית מומנטום רוצים שצמיחת ההכנסות של {S} תהיה יציבה או מאיצה; האטה מגיעה לעיתים קרובות לפני שהמניה מתקררת."],
  acceleration: ["Acceleration is what the market rewards most; two quarters of slowing growth at {S} is a yellow flag even if growth is still high.", "האצה היא מה שהשוק מתגמל יותר מכול; שני רבעונים של האטה ב-{S} הם דגל צהוב גם אם הצמיחה עדיין גבוהה."],
  gross_margin: ["Look at the direction more than the level: a rising gross margin means {S} is gaining pricing power or scale; a falling one, competition or cost pressure.", "להסתכל על הכיוון יותר מעל הרמה: שולי גולמי עולים אומרים ש-{S} צוברת כוח תמחור או יתרון לגודל; יורדים — תחרות או לחץ עלויות."],
  operating_margin: ["Compare it with the industry and watch the trend: margin expansion at {S} is often what drives the biggest stock moves.", "להשוות לענף ולעקוב אחרי המגמה: התרחבות שוליים ב-{S} היא לעיתים קרובות מה שמניע את התנועות הגדולות במניה."],
  net_margin: ["Read it with operating margin — if net margin is unusually high, check for one-offs below operating profit.", "לקרוא יחד עם השולי התפעולי — אם השולי הנקי גבוה באופן חריג, לבדוק סעיפים חד-פעמיים מתחת לרווח התפעולי."],
  roic: ["The quality test: {S} creates value only while this stays above its cost of capital; a high and stable ROIC usually means a real competitive edge.", "מבחן האיכות: {S} יוצרת ערך רק כל עוד זה גבוה מעלות ההון; ROIC גבוה ויציב בדרך כלל מעיד על יתרון תחרותי אמיתי."],
  roe: ["Check debt before trusting it: a high ROE at {S} can come from borrowing rather than a better business.", "לבדוק את החוב לפני שסומכים עליו: ROE גבוה ב-{S} יכול לנבוע מהלוואות ולא מעסק טוב יותר."],
  fcf: ["Cash is the reality check: if {S} reports profits but little free cash flow, find out where the cash goes.", "המזומן הוא בדיקת המציאות: אם {S} מדווחת על רווחים אבל תזרים חופשי קטן, לברר לאן הכסף הולך."],
  fcf_margin: ["Cash is the reality check: if {S} reports profits but little free cash flow, find out where the cash goes.", "המזומן הוא בדיקת המציאות: אם {S} מדווחת על רווחים אבל תזרים חופשי קטן, לברר לאן הכסף הולך."],
  share_count: ["Rising share count quietly shrinks each share's slice of {S}; for a growth company a few % a year is common, double digits is heavy.", "עלייה במספר המניות מקטינה בשקט את חלקה של כל מניה ב-{S}; בחברת צמיחה כמה אחוזים בשנה זה נפוץ, דו-ספרתי זה כבד."],
  dilution: ["Rising share count quietly shrinks each share's slice of {S}; for a growth company a few % a year is common, double digits is heavy.", "עלייה במספר המניות מקטינה בשקט את חלקה של כל מניה ב-{S}; בחברת צמיחה כמה אחוזים בשנה זה נפוץ, דו-ספרתי זה כבד."],
  debt_to_ebitda: ["Below ~2 is comfortable, above ~4 makes {S} sensitive to a bad year or higher rates.", "מתחת ל-2 בערך זה נוח, מעל 4 בערך הופך את {S} לרגישה לשנה רעה או לריבית גבוהה."],
  interest_coverage: ["Below ~3 means {S}'s interest bill eats a big part of its profit — a risk if profits dip.", "מתחת ל-3 בערך אומר שהריבית אוכלת חלק גדול מהרווח של {S} — סיכון אם הרווח יורד."],
  pe: ["A P/E only means something next to growth: a high P/E at {S} needs fast earnings growth to hold up; compare it with peers and its own history.", "מכפיל רווח אומר משהו רק לצד הצמיחה: מכפיל גבוה ב-{S} צריך צמיחת רווח מהירה כדי להחזיק; להשוות לחברות דומות ולהיסטוריה שלה."],
  ps: ["Useful when profits are small or negative; a high P/S at {S} is a bet that margins will grow — check that they are.", "שימושי כשהרווח קטן או שלילי; מכפיל מכירות גבוה ב-{S} הוא הימור שהשוליים יגדלו — לבדוק שזה אכן קורה."],
  sbc: ["Stock pay is a real cost even though it isn't cash: subtract it from {S}'s free cash flow to see what shareholders really keep.", "תגמול במניות הוא עלות אמיתית גם אם אינו מזומן: להפחית אותו מהתזרים החופשי של {S} כדי לראות מה באמת נשאר לבעלי המניות."],
  excess_return: ["Positive means {S}'s growth adds value; negative means growing faster would destroy value until returns improve.", "חיובי אומר שהצמיחה של {S} מוסיפה ערך; שלילי אומר שצמיחה מהירה יותר תשמיד ערך עד שהתשואות ישתפרו."],
  sales_to_capital: ["Higher means {S} needs less money to grow; compare with the industry to see if growth is cheap or expensive for it.", "גבוה יותר אומר ש-{S} צריכה פחות כסף כדי לצמוח; להשוות לענף כדי לראות אם הצמיחה זולה או יקרה עבורה."],
  reinvestment_rate: ["Reinvestment drives future growth — but only pays off if {S}'s return on capital beats its cost of capital.", "ההשקעה מחדש מניעה את הצמיחה העתידית — אבל משתלמת רק אם התשואה על ההון של {S} גבוהה מעלות ההון."],
  cost_of_capital: ["It's the bar: compare {S}'s return on capital with it — above the bar, growth adds value.", "זה הרף: להשוות אליו את התשואה על ההון של {S} — מעל הרף, צמיחה מוסיפה ערך."],
  life_cycle: ["Judge {S} by its stage: young companies by growth and margins starting to show, mature ones by margins, cash and returns to shareholders.", "לשפוט את {S} לפי השלב שלה: חברות צעירות לפי צמיחה ושוליים שמתחילים להופיע, בוגרות לפי שוליים, מזומן והחזר לבעלי המניות."],
  ocf: ["Compare it with net profit every quarter: when {S}'s cash keeps lagging its profit, the profit is less reliable.", "להשוות לרווח הנקי בכל רבעון: כשהמזומן של {S} מפגר שוב ושוב אחרי הרווח, הרווח פחות אמין."],
  tax_rate: ["A sudden drop in {S}'s tax rate lifts net profit without the business improving — use operating profit to judge the trend.", "ירידה פתאומית בשיעור המס של {S} מגדילה את הרווח הנקי בלי שהעסק השתפר — לשפוט את המגמה לפי הרווח התפעולי."],
  operating_leverage: ["When profit grows faster than sales, each new dollar of {S}'s revenue is more profitable — a strong sign for a growth stock.", "כשהרווח צומח מהר מהמכירות, כל דולר הכנסה חדש של {S} רווחי יותר — סימן חזק במניית צמיחה."],
  net_debt: ["Net cash gives {S} room to invest through a downturn; heavy net debt makes it fragile.", "מזומן נטו נותן ל-{S} מרווח להשקיע גם בתקופה קשה; חוב נטו כבד הופך אותה לפגיעה."],
  debt: ["Net cash gives {S} room to invest through a downturn; heavy net debt makes it fragile.", "מזומן נטו נותן ל-{S} מרווח להשקיע גם בתקופה קשה; חוב נטו כבד הופך אותה לפגיעה."],
  gross_profit: ["Watch whether it grows at least as fast as revenue — if not, {S} is selling more at worse terms.", "לבדוק שהוא צומח לפחות כמו ההכנסות — אם לא, {S} מוכרת יותר בתנאים גרועים יותר."],
};

export function treatLine(id: string, p: LensPayload, lang: "en" | "he"): string | null {
  const u = USE[id];
  if (!u) return null;
  const S = lang === "he" ? ltr(p.symbol) : p.symbol;
  return (lang === "he" ? "איך להשתמש בזה: " : "How to use it: ") + u[lang === "he" ? 1 : 0].split("{S}").join(S);
}
