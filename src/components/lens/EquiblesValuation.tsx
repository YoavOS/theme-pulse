// Valuation tab additions from Equibles: price-to-sales / price-to-book / P/E history (each quarter since
// about 2017, against the stock's own 5-year median), and share buybacks (programs and money spent per year).
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { equiblesGap, useEquibles, type MultiplePoint } from "@/lib/equibles";
import { Panel, SectionHead } from "./LensUI";
import { useT } from "./TabHeroes";

type Key = "priceToSales" | "priceToBook" | "peRatio";
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const usd = (v: number | null | undefined) => v == null ? "—" : Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : `$${(v / 1e6).toFixed(0)}M`;

/** Current multiple vs its own last-5-years median and where it ranks. Pure. */
export function multipleContext(points: MultiplePoint[], key: Key) {
  const series = points.filter((pt) => typeof pt[key] === "number" && pt[key]! > 0).map((pt) => ({ at: pt.asOf, v: pt[key] as number }));
  if (series.length < 4) return null;
  const last = series.at(-1)!, five = series.slice(-20).map((x) => x.v);
  const med = median(five)!;
  const rank = five.filter((v) => v < last.v).length / five.length;
  return { series, last, median: med, rank };
}

export function EquiblesValuation({ symbol }: { symbol: string }) {
  const { he, t } = useT();
  const q = useEquibles(symbol, ["multiples", "buybacks"]);
  return <>
    <section className="space-y-3">
      <SectionHead id="val-history" title={t("Is it expensive compared with its own past?", "האם היא יקרה ביחס לעבר שלה?")}
        subtitle={t("Each quarter's multiple since about 2017. The dashed line is the stock's own 5-year median.", "המכפיל בכל רבעון מאז 2017 בערך. הקו המקווקו הוא החציון של המניה עצמה ב־5 השנים האחרונות.")} />
      {q.isLoading ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={14} className="animate-spin" />{t("Loading…", "טוען…")}</p>
        : q.data?.data?.multiples?.points?.length ? <MultipleHistory points={q.data.data.multiples.points} />
        : <Panel><p className="text-sm text-muted-foreground">{equiblesGap(q.data?.status?.multiples, he)}</p></Panel>}
    </section>
    <section className="space-y-3">
      <SectionHead id="val-buybacks" title={t("Buybacks: the company buying its own shares", "רכישה עצמית: החברה קונה את המניות שלה")}
        subtitle={t("Buying back shares returns cash to owners and leaves fewer shares, so each remaining share owns more of the profit.", "רכישה עצמית מחזירה מזומן לבעלים ומשאירה פחות מניות, כך שכל מניה שנשארת מחזיקה חלק גדול יותר מהרווח.")} />
      {q.isLoading ? null : <Buybacks q={q.data} />}
    </section>
  </>;
}

function MultipleHistory({ points }: { points: MultiplePoint[] }) {
  const { t } = useT();
  const options: [Key, string][] = [["priceToSales", t("Price / sales", "מחיר / מכירות")], ["priceToBook", t("Price / book", "מחיר / הון")], ["peRatio", "P/E"]];
  const available = options.filter(([k]) => multipleContext(points, k));
  const [pick, setPick] = useState<Key | null>(null);
  const key = pick && available.some(([k]) => k === pick) ? pick : available[0]?.[0];
  const c = key ? multipleContext(points, key) : null;
  if (!c || !key) return <Panel><p className="text-sm text-muted-foreground">{t("Not enough history for this company.", "אין מספיק היסטוריה לחברה הזו.")}</p></Panel>;
  const W = 640, H = 170, vals = c.series.map((x) => x.v);
  const hi = Math.max(...vals, c.median) * 1.08, lo = Math.min(0, ...vals);
  const x = (i: number) => 40 + (i / Math.max(1, c.series.length - 1)) * (W - 60);
  const y = (v: number) => 10 + (1 - (v - lo) / (hi - lo)) * (H - 30);
  const path = c.series.map((pt, i) => `${i ? "L" : "M"} ${x(i).toFixed(1)} ${y(pt.v).toFixed(1)}`).join(" ");
  const label = available.find(([k]) => k === key)![1];
  const vs = c.last.v / c.median - 1;
  const years = [...new Set(c.series.map((pt) => pt.at.slice(0, 4)))];
  return <Panel>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm"><span className="font-mono text-lg">{c.last.v.toFixed(1)}×</span> <span className="text-muted-foreground">{label} · {c.last.at}</span></p>
      <div className="flex gap-1" role="group">{available.map(([k, l]) => <button key={k} type="button" aria-pressed={k === key} onClick={() => setPick(k)}
        className={`rounded-md border px-2 py-1 text-xs ${k === key ? "border-primary/60 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}>{l}</button>)}</div>
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label={label} direction="ltr">
      <line x1={40} x2={W - 20} y1={y(c.median)} y2={y(c.median)} stroke="currentColor" strokeDasharray="4 4" opacity={0.5} />
      <text x={W - 20} y={y(c.median) - 4} textAnchor="end" fontSize={9} fill="currentColor" opacity={0.7}>{t("5-yr median", "חציון 5 שנים")} {c.median.toFixed(1)}×</text>
      <path d={path} fill="none" stroke="hsl(var(--primary))" strokeWidth={2} />
      <circle cx={x(c.series.length - 1)} cy={y(c.last.v)} r={4} fill="hsl(var(--primary))" />
      {years.filter((_, i) => i % Math.ceil(years.length / 8) === 0).map((yr) => {
        const i = c.series.findIndex((pt) => pt.at.startsWith(yr));
        return <text key={yr} x={x(i)} y={H - 4} fontSize={9} textAnchor="middle" fill="currentColor" opacity={0.6}>{yr}</text>;
      })}
      {[lo, (lo + hi) / 2, hi].map((v) => <text key={v} x={34} y={y(v) + 4} fontSize={9} textAnchor="end" fill="currentColor" opacity={0.6}>{v.toFixed(0)}</text>)}
    </svg>
    <p className="mt-1 text-sm text-muted-foreground">
      {t(`Now ${Math.abs(vs * 100).toFixed(0)}% ${vs >= 0 ? "above" : "below"} its 5-year median; higher than ${(c.rank * 100).toFixed(0)}% of the last ${Math.min(20, c.series.length)} quarters.`,
        `כרגע ${Math.abs(vs * 100).toFixed(0)}% ${vs >= 0 ? "מעל חציון" : "מתחת לחציון"} 5 השנים; גבוה מ־${(c.rank * 100).toFixed(0)}% מ־${Math.min(20, c.series.length)} הרבעונים האחרונים.`)}
      {" "}{t("A higher multiple means investors pay more for each dollar of sales or book value — usually because they expect faster growth.", "מכפיל גבוה יותר אומר שמשקיעים משלמים יותר על כל דולר של מכירות או הון — בדרך כלל כי הם מצפים לצמיחה מהירה יותר.")}</p>
  </Panel>;
}

function Buybacks({ q }: { q: ReturnType<typeof useEquibles>["data"] }) {
  const { he, t } = useT();
  const b = q?.data?.buybacks;
  const years = (b?.annualHistory ?? []).filter((y) => y.dollarsRepurchased != null).slice(0, 6).reverse();
  const program = b?.programs?.[0];
  if (!b || (!years.length && !program)) return <Panel><p className="text-sm text-muted-foreground">{b ? t("No buybacks reported.", "לא דווחו רכישות עצמיות.") : equiblesGap(q?.status?.buybacks, he)}</p></Panel>;
  const max = Math.max(1, ...years.map((y) => y.dollarsRepurchased ?? 0));
  return <Panel>
    {program && <p className="text-sm">
      {program.authorizedAmount != null ? t(`Current program: ${usd(program.authorizedAmount)} approved on ${program.announcedDate}`, `התוכנית הנוכחית: ${usd(program.authorizedAmount)} אושרו ב־${program.announcedDate}`)
        : program.authorizedShares != null ? t(`Current program: ${(program.authorizedShares / 1e6).toFixed(1)}M shares approved on ${program.announcedDate}`, `התוכנית הנוכחית: ${(program.authorizedShares / 1e6).toFixed(1)} מיליון מניות אושרו ב־${program.announcedDate}`) : ""}
      {program.remainingAmount != null && t(`, ${usd(program.remainingAmount)} left (as of ${program.remainingAsOf}).`, `, נותרו ${usd(program.remainingAmount)} (נכון ל־${program.remainingAsOf}).`)}
    </p>}
    {years.length > 0 && <div className="mt-3 space-y-1.5">{years.map((y) => <div key={y.periodEnd} className="flex items-center gap-2 text-xs" dir="ltr">
      <span className="w-16 text-muted-foreground">FY {y.periodEnd.slice(0, 4)}</span>
      <div className="h-3 rounded bg-primary/70" style={{ width: `${Math.max(2, (y.dollarsRepurchased! / max) * 60)}%` }} />
      <span className="font-mono">{usd(y.dollarsRepurchased)}</span>
      {y.sharesRepurchased != null && <span className="text-muted-foreground">{(y.sharesRepurchased / 1e6).toFixed(0)}M {t("shares", "מניות")}{(y.reportedAveragePrice ?? y.impliedAveragePrice) != null ? ` @ ~$${(y.reportedAveragePrice ?? y.impliedAveragePrice)!.toFixed(0)}` : ""}</span>}
    </div>)}</div>}
    <p className="mt-2 text-xs text-muted-foreground">{t("Money spent on buybacks per fiscal year, from the company's filings (Equibles). The average price is cash spent ÷ shares bought.", "הסכום שהוצא על רכישה עצמית בכל שנת כספים, מדוחות החברה (Equibles). המחיר הממוצע = המזומן שהוצא ÷ המניות שנקנו.")}</p>
  </Panel>;
}
