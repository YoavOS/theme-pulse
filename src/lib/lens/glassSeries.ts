import type { LensPayload, Metric, Stage } from "@/lib/lens/types";
import { isNumber } from "@/lib/lens/quarterly";
import { valuationFacts } from "@/lib/lens/tabStories";

/**
 * The picture behind each "Half full · Half empty" fact, built from the company's own history:
 * quarterly statements (last 12 quarters, SEC) and the yearly track record (ROIC, margin, capital
 * turnover — up to 10 years). Pure; tested in glassSeries.test.ts.
 */
export interface Pt { label: string; value: number | null; line?: number | null }
export interface Ref { value: number; label: string }
export type FactChart =
  | { kind: "bars"; points: Pt[]; unit: "money" | "shares"; lineUnit?: "pct"; barLabel: string; lineLabel?: string; caption: string }
  | { kind: "line"; points: Pt[]; unit: "pct" | "x" | "shares"; ref?: Ref | null; shadeVsRef?: boolean; caption: string }
  | { kind: "gauge"; value: number; display: string; max: number; marks: Ref[]; goodLow: boolean; caption: string }
  | { kind: "compare"; bars: { label: string; value: number; display: string; role: "bet" | "record" }[]; caption: string }
  | { kind: "stages"; current: Stage; caption: string };
export interface YearPoint { end: string; primary: number | null; spread: number | null; margin: number | null; turnover: number | null }

const metric = (p: LensPayload, id: string): Metric | null => [...p.cards, ...p.foundations].flatMap((c) => c.metrics).find((m) => m.id === id) ?? null;
const val = (p: LensPayload, id: string) => { const m = metric(p, id); return m && isNumber(m.value) && !/^n\/[am]$/i.test(m.display) ? (m.value as number) : null; };
const qLabel = (end: string) => `${end.slice(2, 4)}-${end.slice(5, 7)}`;
const ratio = (a: number | null | undefined, b: number | null | undefined) => (isNumber(a) && isNumber(b) && b !== 0 ? (a / b) * 100 : null);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Fiscal-year label with its month ("Jan 26"): years ending in early January would otherwise repeat. */
const yr = (end: string) => `${MON[+end.slice(5, 7) - 1]} ${end.slice(2, 4)}`;

export function factChart(p: LensPayload, key: string, years: YearPoint[] | null, hurdle: number | null, he = false): FactChart | null {
  const t = (en: string, h: string) => (he ? h : en);
  const q = (p.statements ?? []).filter((s) => s.kind === "quarter").sort((a, b) => a.end.localeCompare(b.end));
  const ys = (years ?? []).filter((y) => y.end).sort((a, b) => a.end.localeCompare(b.end));
  switch (key) {
    case "growth": {
      const pts = q.map((s, i) => ({ label: qLabel(s.end), value: s.revenue ?? null, line: i >= 4 ? ratio((s.revenue ?? 0) - (q[i - 4].revenue ?? 0), q[i - 4].revenue) : null })).slice(-8);
      return pts.filter((x) => x.value != null).length >= 3 ? { kind: "bars", points: pts, unit: "money", lineUnit: "pct", barLabel: t("Revenue each quarter", "הכנסות בכל רבעון"), lineLabel: t("Growth vs the same quarter a year earlier", "צמיחה מול אותו רבעון בשנה הקודמת"), caption: t("Is growth holding up, speeding up or fading?", "האם הצמיחה מחזיקה, מאיצה או דועכת?") } : null;
    }
    case "margins": {
      const pts = q.map((s) => ({ label: qLabel(s.end), value: ratio(s.operating, s.revenue) }));
      const b = metric(p, "op_margin")?.bench;
      const bv = b ? parseFloat(b.display.replace(/[^\d.\-−]/g, "").replace("−", "-")) : NaN; // benchmark carries a display string only
      const ref = b && Number.isFinite(bv) ? { value: bv, label: t(`industry ${b.display}`, `ענף ${b.display}`) } : null;
      return pts.filter((x) => x.value != null).length >= 3 ? { kind: "line", points: pts, unit: "pct", ref, caption: t("Operating margin each quarter, against the industry.", "המרווח התפעולי בכל רבעון, מול הענף.") } : null;
    }
    case "returns": {
      // draw the same cost of capital the fact's text uses (the Lens's), the track record's only as a fallback
      const lensCoc = p.financial ? (p.damodaran?.costOfEquity ? parseFloat(p.damodaran.costOfEquity) : NaN) : p.valuation?.costOfCapital ?? (p.damodaran?.costOfCapital ? parseFloat(p.damodaran.costOfCapital) : NaN);
      if (Number.isFinite(lensCoc)) hurdle = lensCoc as number;
      if (ys.filter((y) => y.primary != null).length >= 3) {
        const pts = ys.map((y) => ({ label: yr(y.end), value: y.primary }));
        return { kind: "line", points: pts, unit: "pct", shadeVsRef: true, ref: hurdle != null ? { value: hurdle, label: t(`cost of capital ${hurdle.toFixed(1)}%`, `עלות ההון ${hurdle.toFixed(1)}%`) } : null,
          caption: t("Return on capital each year against what the capital costs — the shaded gap is value created (or destroyed).", "התשואה על ההון בכל שנה מול מה שההון עולה — הפער המוצלל הוא ערך שנוצר (או נהרס).") };
      }
      return null;
    }
    case "reinvest": {
      if (ys.filter((y) => y.turnover != null).length >= 3) {
        return { kind: "line", points: ys.map((y) => ({ label: yr(y.end), value: y.turnover })), unit: "x",
          caption: t("Revenue per $1 of capital each year: rising means growth gets cheaper to fund.", "הכנסות לכל $1 הון בכל שנה: עלייה פירושה שהצמיחה זולה יותר למימון.") };
      }
      const pts = q.map((s) => ({ label: qLabel(s.end), value: ratio((s.capex ?? 0) + (s.rnd ?? 0), s.revenue) }));
      return pts.filter((x) => x.value != null).length >= 3 ? { kind: "line", points: pts, unit: "pct", caption: t("Spending on equipment and R&D as a share of revenue, each quarter.", "הוצאות על ציוד ומו\"פ כחלק מההכנסות, בכל רבעון.") } : null;
    }
    case "cash": {
      const pts = q.map((s) => { const f = isNumber(s.ocf) && isNumber(s.capex) ? s.ocf - Math.abs(s.capex) : null; return { label: qLabel(s.end), value: f, line: ratio(f, s.revenue) }; });
      return pts.filter((x) => x.value != null).length >= 3 ? { kind: "bars", points: pts.slice(-8), unit: "money", lineUnit: "pct", barLabel: t("Free cash flow each quarter", "תזרים מזומנים חופשי בכל רבעון"), lineLabel: t("as % of revenue", "כאחוז מההכנסות"), caption: t("Cash left after investment — steady or lumpy, rising or falling?", "המזומן שנשאר אחרי ההשקעות — יציב או קופצני, עולה או יורד?") } : null;
    }
    case "debt": {
      const d = val(p, "debt_to_capital");
      return d != null ? { kind: "gauge", value: d, display: metric(p, "debt_to_capital")!.display, max: Math.max(100, d), goodLow: true,
        marks: [{ value: 20, label: "20%" }, { value: 50, label: "50%" }], caption: t("Debt as a share of all capital. Below 20% leans full, above 50% leans empty.", "חוב כחלק מכל ההון. מתחת ל־20% נוטה למלאה, מעל 50% לריקה.") } : null;
    }
    case "owners": {
      const pts = q.map((s) => ({ label: qLabel(s.end), value: s.shares ?? null }));
      return pts.filter((x) => x.value != null).length >= 3 ? { kind: "line", points: pts, unit: "shares", caption: t("Diluted shares each quarter: up means each share owns less.", "מניות בדילול בכל רבעון: עלייה פירושה שכל מניה מחזיקה פחות.") } : null;
    }
    case "price": {
      const f = valuationFacts(p);
      if (p.financial && f.pb != null && f.justifiedPb != null) return { kind: "compare", caption: t("What the market pays for book value vs what the returns would justify.", "מה השוק משלם על ההון בספרים מול מה שהתשואות מצדיקות."),
        bars: [{ label: t("Price / book", "מחיר להון"), value: f.pb, display: `${f.pb.toFixed(1)}×`, role: "bet" }, { label: t("Justified by returns", "מוצדק לפי התשואה"), value: f.justifiedPb, display: `${f.justifiedPb.toFixed(1)}×`, role: "record" }] };
      const im = f.scenarios.find((x) => x.id === "cautious")?.implied;
      if (im?.kind !== "ok") return null;
      const bars: { label: string; value: number; display: string; role: "bet" | "record" }[] = [{ label: t("The price needs (5 yrs)", "המחיר דורש (5 שנים)"), value: im.growth, display: `${im.growth.toFixed(0)}%`, role: "bet" }];
      const c3 = val(p, "rev_cagr_3y"), g = val(p, "rev_growth_ttm");
      if (c3 != null) bars.push({ label: t("Delivered, last 3 yrs", "סופק, 3 שנים"), value: c3, display: metric(p, "rev_cagr_3y")!.display, role: "record" });
      if (g != null) bars.push({ label: t("Delivered, last 12 mo", "סופק, 12 חודשים"), value: g, display: metric(p, "rev_growth_ttm")!.display, role: "record" });
      return { kind: "compare", bars, caption: t("Revenue growth a year: what the price bets on against what the company has delivered.", "צמיחה בהכנסות בשנה: על מה המחיר מהמר מול מה שהחברה סיפקה.") };
    }
    case "stage":
      return p.lifeCycle?.stage ? { kind: "stages", current: p.lifeCycle.stage, caption: t("Where it sits in the corporate life cycle.", "איפה היא נמצאת במחזור החיים של חברה.") } : null;
  }
  return null;
}
