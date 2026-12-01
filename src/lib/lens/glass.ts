import { STAGE_SHORT, type LensPayload, type Metric } from "@/lib/lens/types";
import { isNumber } from "@/lib/lens/quarterly";
import { valuationFacts } from "@/lib/lens/tabStories";

/**
 * "Half full or half empty" — the same facts, read by an optimist and by a pessimist.
 * Damodaran's point (narrative and numbers; his 2014 back-and-forth with Bill Gurley on Uber):
 * two people can look at identical numbers and tell different stories, and the value follows the story.
 * Each fact here carries both readings in the app's own words, which side the number leans to
 * (by fixed, stated rules), and the evidence that would settle it. Pure; tested in glass.test.ts.
 */

export type Lean = "full" | "empty" | "balanced";
export interface GlassFact {
  key: string; title: string; figure: string; compare: string | null;
  full: string; empty: string; settle: string; lean: Lean; why: string; weight: number;
}
export interface Glass { facts: GlassFact[]; level: number; fullCount: number; emptyCount: number; balancedCount: number; verdict: string }

const metric = (p: LensPayload, id: string): Metric | null => [...p.cards, ...p.foundations].flatMap((c) => c.metrics).find((m) => m.id === id) ?? null;
const val = (p: LensPayload, id: string) => { const m = metric(p, id); return m && isNumber(m.value) && !/^n\/[am]$/i.test(m.display) ? (m.value as number) : null; };
const disp = (p: LensPayload, id: string) => metric(p, id)?.display ?? "—";
const bench = (p: LensPayload, id: string) => metric(p, id)?.bench ?? null;
const pct = (n: number, d = 0) => `${n < 0 ? "−" : ""}${Math.abs(n).toFixed(d)}%`;

export function glass(p: LensPayload, he = false): Glass {
  const t = (en: string, h: string) => (he ? h : en);
  const facts: GlassFact[] = [];
  const add = (f: GlassFact) => facts.push(f);
  const name = p.symbol;
  const coc = (() => { const v = p.valuation?.costOfCapital ?? (p.damodaran?.costOfCapital ? parseFloat(p.damodaran.costOfCapital) : NaN); return Number.isFinite(v) ? (v as number) : null; })();
  const g = val(p, "rev_growth_ttm"), c3 = val(p, "rev_cagr_3y");

  // 1 · Growth
  if (g != null) {
    const lean: Lean = g < 0 ? "empty" : c3 != null && c3 > 10 && g < c3 * 0.6 ? "empty" : g >= 10 && (c3 == null || g >= c3 * 0.8) ? "full" : "balanced";
    add({ key: "growth", weight: 1, lean, title: t("Growth", "צמיחה"), figure: disp(p, "rev_growth_ttm"),
      compare: c3 != null ? t(`3-year average ${disp(p, "rev_cagr_3y")} a year`, `ממוצע 3 שנים ${disp(p, "rev_cagr_3y")} בשנה`) : null,
      full: g >= 0 ? t(`Revenue grew ${disp(p, "rev_growth_ttm")} in the last 12 months. Customers keep coming, and a bigger business has more to build on.`, `ההכנסות צמחו ${disp(p, "rev_growth_ttm")} ב־12 החודשים האחרונים. לקוחות ממשיכים להגיע, ולעסק גדול יותר יש יותר על מה לבנות.`)
        : t(`Revenue fell ${pct(Math.abs(g), 1)}, but a dip can be a cycle, not a trend — the optimist sees a base to recover from.`, `ההכנסות ירדו ${pct(Math.abs(g), 1)}, אבל ירידה יכולה להיות מחזור ולא מגמה — האופטימיסט רואה בסיס להתאוששות.`),
      empty: c3 != null && g < c3 ? t(`Growth (${disp(p, "rev_growth_ttm")}) is already below the 3-year pace (${disp(p, "rev_cagr_3y")}). Growth gets harder as a company gets bigger, and slowdowns rarely reverse on their own.`, `הצמיחה (${disp(p, "rev_growth_ttm")}) כבר נמוכה מהקצב של 3 השנים (${disp(p, "rev_cagr_3y")}). ככל שחברה גדלה קשה יותר לצמוח, והאטות רק לעיתים רחוקות מתהפכות מעצמן.`)
        : t("Every year of fast growth makes the next one harder to repeat; the bigger the base, the more new revenue each point of growth needs.", "כל שנה של צמיחה מהירה מקשה לחזור עליה; ככל שהבסיס גדל, כל נקודת צמיחה דורשת יותר הכנסות חדשות."),
      settle: t("Watch growth against the same quarter a year earlier over the next two or three reports (the quarterly charts on the Company story).", "עוקבים אחרי הצמיחה מול אותו רבעון בשנה הקודמת בשניים־שלושה הדוחות הבאים (הגרפים הרבעוניים בסיפור החברה)."),
      why: t("Leans full at 10%+ growth that keeps up with the 3-year pace; empty if revenue shrinks or growth falls well below that pace.", "נוטה למלאה בצמיחה של 10%+ שעומדת בקצב של 3 השנים; לריקה אם ההכנסות מתכווצות או שהצמיחה נופלת הרבה מתחת לקצב.") });
  }

  // 2 · Margins
  const om = val(p, "op_margin"), omc = val(p, "op_margin_change"), ob = bench(p, "op_margin");
  if (om != null && !p.financial) {
    const lean: Lean = om < 0 || (omc != null && omc < -2) ? "empty" : (ob?.position === "above" || om > 20) && (omc == null || omc >= 0) ? "full" : "balanced";
    add({ key: "margins", weight: 1, lean, title: t("Margins", "מרווחים"), figure: disp(p, "op_margin"),
      compare: ob ? t(`industry ${ob.display}${omc != null ? ` · ${disp(p, "op_margin_change")} vs 2 years ago` : ""}`, `ענף ${ob.display}${omc != null ? ` · ${disp(p, "op_margin_change")} מול לפני שנתיים` : ""}`) : null,
      full: om >= 0 ? t(`It keeps ${disp(p, "op_margin")} of revenue as operating profit${ob ? ` (industry ${ob.display})` : ""}. Fat margins are a sign of pricing power.`, `היא שומרת ${disp(p, "op_margin")} מההכנסות כרווח תפעולי${ob ? ` (ענף ${ob.display})` : ""}. מרווחים גבוהים הם סימן לכוח תמחור.`)
        : t("It loses money on operations today, but costs that are fixed don't grow with revenue — at scale, margins could turn quickly.", "היום היא מפסידה מהפעילות, אבל עלויות קבועות לא גדלות עם ההכנסות — בהיקף גדול יותר המרווחים יכולים להתהפך מהר."),
      empty: om >= 0 ? t(`High margins attract competitors, and margins tend to drift back toward the industry's${ob ? ` (${ob.display})` : ""}. The question is how long they hold.`, `מרווחים גבוהים מושכים מתחרים, ומרווחים נוטים לחזור לכיוון הענף${ob ? ` (${ob.display})` : ""}. השאלה היא כמה זמן הם יחזיקו.`)
        : t("A business that loses money on every sale needs a believable path to profit — 'we'll make it up at scale' is a hope until the numbers show it.", "עסק שמפסיד על כל מכירה צריך דרך אמינה לרווח — 'נרוויח בהיקף גדול' היא תקווה עד שהמספרים מראים אותה."),
      settle: t("Watch the operating margin quarter by quarter: rising with revenue supports the full glass, sliding toward the industry supports the empty one.", "עוקבים אחרי המרווח התפעולי רבעון אחרי רבעון: עלייה עם ההכנסות תומכת בכוס המלאה, ירידה לכיוון הענף בריקה."),
      why: t("Leans full when above the industry (or above 20%) and not shrinking; empty on losses or a drop of 2+ points.", "נוטה למלאה מעל הענף (או מעל 20%) כשהמרווח לא מתכווץ; לריקה בהפסד או בירידה של 2+ נקודות.") });
  }

  // 3 · Returns on capital (banks: return on equity)
  const roic = p.financial ? val(p, "roe") : val(p, "roic");
  const hurdle = p.financial ? (p.damodaran?.costOfEquity ? parseFloat(p.damodaran.costOfEquity) : null) : coc;
  if (roic != null) {
    const gap = hurdle != null ? roic - hurdle : null;
    const lean: Lean = gap == null ? "balanced" : gap > 2 ? "full" : gap < -2 ? "empty" : "balanced";
    const label = p.financial ? t("return on equity", "תשואה על ההון העצמי") : t("return on invested capital", "תשואה על ההון המושקע");
    add({ key: "returns", weight: 1.5, lean, title: t("Returns on capital", "תשואה על ההון"), figure: pct(roic, 1),
      compare: hurdle != null ? t(`cost of ${p.financial ? "equity" : "capital"} about ${pct(hurdle, 1)}`, `עלות ה${p.financial ? "הון העצמי" : "הון"} כ־${pct(hurdle, 1)}`) : null,
      full: gap != null && gap > 0 ? t(`It earns ${pct(roic, 1)} ${label} against about ${pct(hurdle!, 1)} that its money costs. Every dollar it reinvests creates value — a lasting gap like this is what a moat looks like in numbers.`, `היא מרוויחה ${pct(roic, 1)} ${label} מול כ־${pct(hurdle!, 1)} שהכסף שלה עולה. כל דולר שמושקע מחדש יוצר ערך — פער עקבי כזה הוא איך שחפיר נראה במספרים.`)
        : t(`Returns are below the cost of capital today, but they can rise as the business matures and stops spending ahead of growth.`, `התשואה מתחת לעלות ההון היום, אבל היא יכולה לעלות כשהעסק מתבגר ומפסיק להוציא לפני הצמיחה.`),
      empty: gap != null && gap > 0 ? t("Excess returns rarely last: competitors pile in and pull them down toward the cost of capital. The question isn't whether, but how fast.", "תשואות עודפות לעיתים רחוקות מחזיקות: מתחרים נכנסים ומושכים אותן כלפי מטה לעלות ההון. השאלה היא לא אם, אלא כמה מהר.")
        : t(`Earning ${pct(roic, 1)} on money that costs ${hurdle != null ? pct(hurdle, 1) : "more"} means growth destroys value — the faster it grows on these terms, the worse.`, `להרוויח ${pct(roic, 1)} על כסף שעולה ${hurdle != null ? pct(hurdle, 1) : "יותר"} פירושו שצמיחה הורסת ערך — ככל שהיא צומחת מהר יותר בתנאים האלה, גרוע יותר.`),
      settle: t("Watch the trend in returns over several years (Evidence tab): holding up through a slowdown is the real test of a moat.", "עוקבים אחרי מגמת התשואה לאורך כמה שנים (לשונית הראיות): החזקה דרך האטה היא המבחן האמיתי לחפיר."),
      why: t("Leans full when returns beat the cost of capital by 2+ points, empty when they trail it by 2+.", "נוטה למלאה כשהתשואה עולה על עלות ההון ב־2+ נקודות, לריקה כשהיא נמוכה ממנה ב־2+.") });
  }

  // 4 · Reinvestment
  const rr = val(p, "reinvestment_rate");
  if (rr != null && !p.financial) {
    const ex = val(p, "excess_return");
    const lean: Lean = rr > 20 && ex != null && ex > 0 ? "full" : rr > 20 && ex != null && ex < 0 ? "empty" : g != null && g > 20 && rr < 10 ? "empty" : "balanced";
    add({ key: "reinvest", weight: 1, lean, title: t("Reinvestment", "השקעה חוזרת"), figure: disp(p, "reinvestment_rate"),
      compare: val(p, "sales_to_capital") != null ? t(`${disp(p, "sales_to_capital")} of revenue per $1 of capital`, `${disp(p, "sales_to_capital")} הכנסות לכל $1 הון`) : null,
      full: t(`It puts ${disp(p, "reinvestment_rate")} of its after-tax operating profit back into the business. Reinvestment is what pays for future growth.`, `היא מחזירה לעסק ${disp(p, "reinvestment_rate")} מהרווח התפעולי אחרי מס. השקעה חוזרת היא מה שמממן צמיחה עתידית.`),
      empty: ex != null && ex < 0 ? t("Pouring money into a business that earns less than its cost of capital makes it bigger, not more valuable.", "להזרים כסף לעסק שמרוויח פחות מעלות ההון שלו עושה אותו גדול יותר, לא שווה יותר.")
        : t("Money reinvested isn't paid to owners — and big spending plans can outrun the opportunities that justify them.", "כסף שמושקע מחדש לא מגיע לבעלים — ותוכניות הוצאה גדולות יכולות לעקוף את ההזדמנויות שמצדיקות אותן."),
      settle: t("Growth should follow reinvestment: compare the reinvestment rate × return on capital with the growth that actually arrives.", "צמיחה צריכה לבוא אחרי השקעה: משווים שיעור השקעה חוזרת × תשואה על ההון לצמיחה שמגיעה בפועל."),
      why: t("Leans full when it reinvests 20%+ at returns above the cost of capital; empty when it reinvests at returns below it, or grows fast while barely reinvesting.", "נוטה למלאה בהשקעה חוזרת של 20%+ בתשואה מעל עלות ההון; לריקה בהשקעה בתשואה מתחתיה, או בצמיחה מהירה כמעט בלי השקעה.") });
  }

  // 5 · Cash
  const fm = val(p, "fcf_margin");
  if (fm != null && !p.financial) {
    const lean: Lean = fm > 10 ? "full" : fm < 0 ? "empty" : "balanced";
    add({ key: "cash", weight: 1, lean, title: t("Cash", "מזומן"), figure: disp(p, "fcf_margin"), compare: t(`free cash flow ${disp(p, "fcf")}`, `תזרים מזומנים חופשי ${disp(p, "fcf")}`),
      full: fm >= 0 ? t(`It turns ${disp(p, "fcf_margin")} of revenue into free cash — it funds itself and doesn't depend on markets being open.`, `היא הופכת ${disp(p, "fcf_margin")} מההכנסות לתזרים חופשי — היא מממנת את עצמה ולא תלויה בשווקים פתוחים.`)
        : t("Burning cash can be the price of growing fast; the optimist reads it as investment that will pay back.", "שריפת מזומנים יכולה להיות המחיר של צמיחה מהירה; האופטימיסט קורא אותה כהשקעה שתחזיר את עצמה."),
      empty: fm >= 0 ? t("Profits in cash today can hide underinvestment — or be flattered by paying staff in shares instead of cash.", "רווחים במזומן היום יכולים להסתיר השקעה חסרה — או להיראות טוב יותר כי משלמים לעובדים במניות במקום במזומן.")
        : t(`Free cash flow is ${disp(p, "fcf")}: the gap has to be filled by savings, debt or new shares, and the market sets the terms.`, `התזרים החופשי הוא ${disp(p, "fcf")}: את הפער צריך למלא מחסכונות, חוב או מניות חדשות, והשוק קובע את התנאים.`),
      settle: t("Watch operating cash flow against net profit: profits that don't turn into cash are the first warning.", "עוקבים אחרי המזומן מפעילות מול הרווח הנקי: רווחים שלא הופכים למזומן הם האזהרה הראשונה."),
      why: t("Leans full above a 10% free-cash-flow margin, empty below zero.", "נוטה למלאה מעל מרווח תזרים חופשי של 10%, לריקה מתחת לאפס.") });
  }

  // 6 · Debt
  const dtc = val(p, "debt_to_capital"), cov = val(p, "interest_coverage");
  if ((dtc != null || cov != null) && !p.financial) {
    const lean: Lean = (dtc != null && dtc > 50) || (cov != null && cov < 3) ? "empty" : (dtc != null && dtc < 20) || (cov != null && cov > 8) ? "full" : "balanced";
    add({ key: "debt", weight: 0.75, lean, title: t("Debt", "חוב"), figure: dtc != null ? disp(p, "debt_to_capital") : disp(p, "interest_coverage"),
      compare: cov != null && dtc != null ? t(`interest covered ${disp(p, "interest_coverage")}`, `כיסוי ריבית ${disp(p, "interest_coverage")}`) : null,
      full: t("Little debt means a bad year is survivable and there's room to borrow for an opportunity.", "מעט חוב פירושו ששנה רעה ניתנת לשרידה ויש מקום ללוות להזדמנות."),
      empty: (dtc != null && dtc > 50) || (cov != null && cov < 3) ? t("Heavy debt turns a slowdown into a crisis: interest is due whether or not the business does well.", "חוב כבד הופך האטה למשבר: הריבית משולמת בין אם העסק מצליח ובין אם לא.")
        : t("Very little debt can also mean money left on the table — a mature business that never borrows pays more for its capital than it needs to.", "מעט מאוד חוב יכול גם להיות כסף שנשאר על השולחן — עסק בוגר שלא לווה אף פעם משלם על ההון שלו יותר ממה שצריך."),
      settle: t("Watch interest coverage if profits dip: below about 3× is where lenders start to worry.", "עוקבים אחרי כיסוי הריבית אם הרווחים יורדים: מתחת לכ־3× המלווים מתחילים לדאוג."),
      why: t("Leans full below 20% debt-to-capital or above 8× interest cover; empty above 50% or below 3×.", "נוטה למלאה מתחת ל־20% חוב להון או מעל כיסוי ריבית של 8×; לריקה מעל 50% או מתחת ל־3×.") });
  }

  // 7 · Owners' slice (dilution)
  const sc = val(p, "share_change"), sbc = val(p, "sbc_intensity");
  if (sc != null) {
    const lean: Lean = sc > 2 || (sbc != null && sbc > 8) ? "empty" : sc < -0.5 ? "full" : "balanced";
    add({ key: "owners", weight: 0.75, lean, title: t("Your slice", "החלק שלך"), figure: disp(p, "share_change"),
      compare: sbc != null ? t(`stock-based compensation ${disp(p, "sbc_intensity")} of revenue`, `תגמול במניות ${disp(p, "sbc_intensity")} מההכנסות`) : null,
      full: sc < 0 ? t(`The share count shrank ${disp(p, "share_change")} a year: each remaining share owns a bigger piece.`, `מספר המניות ירד ${disp(p, "share_change")} בשנה: כל מניה שנשארה מחזיקה חלק גדול יותר.`)
        : t("Paying people in shares keeps cash in the business and ties staff to the owners' success.", "תשלום לעובדים במניות שומר מזומן בעסק וקושר את העובדים להצלחת הבעלים."),
      empty: sc > 0 ? t(`The share count grows ${disp(p, "share_change")} a year: profits are split across more shares, so the business must grow faster just to stand still per share.`, `מספר המניות גדל ${disp(p, "share_change")} בשנה: הרווחים מתחלקים על יותר מניות, ולכן העסק צריך לצמוח מהר יותר רק כדי לעמוד במקום למניה.`)
        : t("Buybacks only help if the price paid is below value — buying back expensive shares hands money to the sellers.", "רכישות חוזרות עוזרות רק אם המחיר נמוך מהשווי — קנייה של מניות יקרות מעבירה כסף למוכרים."),
      settle: t("Compare growth per share with growth overall: if per-share numbers lag, dilution is eating the gains.", "משווים צמיחה למניה לצמיחה הכוללת: אם המספרים למניה מפגרים, הדילול אוכל את הרווחים."),
      why: t("Leans full when the share count falls; empty when it grows 2%+ a year or stock-based compensation tops 8% of revenue.", "נוטה למלאה כשמספר המניות יורד; לריקה כשהוא גדל 2%+ בשנה או שהתגמול במניות עולה על 8% מההכנסות.") });
  }

  // 8 · The price
  const f = valuationFacts(p);
  const im = f.scenarios.find((x) => x.id === "cautious")?.implied;
  const need = !p.financial && im?.kind === "ok" ? im.growth : null;
  if (need != null || (p.financial && f.pb != null)) {
    let lean: Lean = "balanced";
    if (need != null && c3 != null) lean = need > c3 * 1.2 && need > 3 ? "empty" : need < c3 * 0.8 ? "full" : "balanced";
    if (p.financial && f.pb != null && f.justifiedPb != null) lean = f.pb > f.justifiedPb * 1.15 ? "empty" : f.pb < f.justifiedPb * 0.85 ? "full" : "balanced";
    add({ key: "price", weight: 1.5, lean, title: t("The price", "המחיר"),
      figure: need != null ? t(`${pct(need)} a year`, `${pct(need)} בשנה`) : `${f.pb!.toFixed(1)}×`,
      compare: need != null ? (c3 != null ? t(`delivered ${disp(p, "rev_cagr_3y")} a year (3 yrs)`, `סיפקה ${disp(p, "rev_cagr_3y")} בשנה (3 שנים)`) : null) : f.justifiedPb != null ? t(`justified about ${f.justifiedPb.toFixed(1)}× book`, `מוצדק כ־פי ${f.justifiedPb.toFixed(1)} מההון`) : null,
      full: need != null ? t(`At today's margins the price needs about ${pct(need)} revenue growth a year for five years${c3 != null && need < c3 ? ` — less than the ${disp(p, "rev_cagr_3y")} it has been delivering` : ""}.`, `במרווחים של היום המחיר דורש כ־${pct(need)} צמיחה בהכנסות בשנה לחמש שנים${c3 != null && need < c3 ? ` — פחות מה־${disp(p, "rev_cagr_3y")} שהיא סיפקה` : ""}.`)
        : t(`The market pays ${f.pb!.toFixed(1)}× book value; if returns hold, that may be fair or cheap.`, `השוק משלם פי ${f.pb!.toFixed(1)} מההון בספרים; אם התשואות יחזיקו, זה יכול להיות הוגן או זול.`),
      empty: need != null ? t("A price is a bet on the future, not a reward for the past — the growth it needs has to keep coming even as the company gets bigger.", "מחיר הוא הימור על העתיד, לא פרס על העבר — הצמיחה שהוא דורש צריכה להמשיך להגיע גם כשהחברה גדלה.")
        : t("If returns on equity fade toward the cost of equity, the premium to book disappears.", "אם התשואה על ההון העצמי דועכת לעלות ההון, הפרמיה על ההון בספרים נעלמת."),
      settle: t("Compare the growth the price needs (Valuation tab) with the growth the next reports deliver.", "משווים את הצמיחה שהמחיר דורש (לשונית הערכת השווי) לצמיחה שהדוחות הבאים יספקו."),
      why: t("Leans full when the price asks for less growth than the last three years delivered (−20%+), empty when it asks for 20%+ more. Good company ≠ good investment: this is the row that separates them.", "נוטה למלאה כשהמחיר דורש פחות צמיחה ממה שסופקה ב־3 השנים (20%+ פחות), לריקה כשהוא דורש 20%+ יותר. חברה טובה ≠ השקעה טובה: זו השורה שמפרידה ביניהן.") });
  }

  // 9 · Where it is in life (never leans: both readings are always true)
  const stage = p.lifeCycle?.stage;
  if (stage) {
    const young = /start|young|high_growth/.test(stage), old = /decline|mature_stable/.test(stage);
    add({ key: "stage", weight: 0, lean: "balanced", title: t("Its age", "הגיל שלה"), figure: he ? ({ startup: "סטארט־אפ", young_growth: "צמיחה צעירה", high_growth: "צמיחה גבוהה", mature_growth: "צמיחה בוגרת", mature_stable: "בוגרת ויציבה", decline: "דעיכה" } as Record<string, string>)[stage] ?? stage : STAGE_SHORT[stage] ?? stage, compare: null,
      full: young ? t("Young companies have the longest runway: most of their value is still ahead.", "לחברות צעירות יש את המסלול הארוך ביותר: רוב הערך שלהן עדיין לפניהן.")
        : old ? t("Mature companies throw off cash and can return it to owners — steady beats exciting.", "חברות בוגרות מייצרות מזומן ויכולות להחזיר אותו לבעלים — יציב עדיף על מרגש.")
        : t("In the middle of the life cycle, growth and profits can both be strong at once.", "באמצע מחזור החיים, צמיחה ורווחיות יכולות להיות חזקות בבת אחת."),
      empty: young ? t("Most young companies never make it to maturity; the story has to survive many years of execution.", "רוב החברות הצעירות לא מגיעות לבגרות; הסיפור צריך לשרוד שנים רבות של ביצוע.")
        : old ? t("Mature companies that chase growth with big acquisitions often destroy value — the risk is not acting its age.", "חברות בוגרות שרודפות אחרי צמיחה ברכישות גדולות הורסות לעיתים קרובות ערך — הסיכון הוא לא להתנהג לפי הגיל.")
        : t("Growth eventually slows; the risk is a company that keeps spending as if it were still young.", "הצמיחה מאטה בסוף; הסיכון הוא חברה שממשיכה להוציא כאילו היא עדיין צעירה."),
      settle: t("Check that its spending, borrowing and payouts fit its stage (Learn tab, life cycle).", "בודקים שההוצאות, החוב והחלוקה לבעלים מתאימים לשלב שלה (לשונית הלמידה, מחזור החיים)."),
      why: t("Doesn't lean: both readings of a company's age are always true. It sets which risks matter most.", "לא נוטה: שתי הקריאות של גיל החברה תמיד נכונות. היא קובעת אילו סיכונים חשובים יותר.") });
  }

  const scored = facts.filter((x) => x.weight > 0);
  const total = scored.reduce((s, x) => s + x.weight, 0);
  const level = total ? scored.reduce((s, x) => s + x.weight * (x.lean === "full" ? 1 : x.lean === "balanced" ? 0.5 : 0), 0) / total : 0.5;
  const fullCount = scored.filter((x) => x.lean === "full").length, emptyCount = scored.filter((x) => x.lean === "empty").length;
  const verdict = level >= 0.65 ? t(`The numbers lean half full for ${name}: most facts favour the optimist's story. The pessimist's points are still the ones to watch.`, `המספרים נוטים לחצי מלאה אצל ${name}: רוב העובדות תומכות בסיפור של האופטימיסט. הנקודות של הפסימיסט הן עדיין אלה שעוקבים אחריהן.`)
    : level <= 0.35 ? t(`The numbers lean half empty for ${name}: most facts favour the pessimist's story. The optimist needs evidence that things are turning.`, `המספרים נוטים לחצי ריקה אצל ${name}: רוב העובדות תומכות בסיפור של הפסימיסט. האופטימיסט צריך ראיות שהמצב מתהפך.`)
    : t(`For ${name} the numbers are genuinely mixed: both stories fit the facts, and the next few reports will decide which one wins.`, `אצל ${name} המספרים באמת מעורבים: שני הסיפורים מתאימים לעובדות, והדוחות הבאים יכריעו מי מנצח.`);
  return { facts, level, fullCount, emptyCount, balancedCount: scored.length - fullCount - emptyCount, verdict };
}
