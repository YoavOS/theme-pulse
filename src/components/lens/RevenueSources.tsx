// "Where the revenue comes from": business segments / products / regions flowing into total revenue for the
// period picked in the flow map, each with its change vs a year earlier. Data: the company's 10-Q/10-K tables
// (portfolio-live action "revenue-sources"), or Equibles' yearly breakdown when the filings have none.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { StatementPeriod } from "../../../supabase/functions/_shared/financialStatements";
import type { RevenueSourcesResult, SourceAxis, SourceSeries } from "../../../supabase/functions/_shared/revenueSourceTypes";

const DAY = 86400_000;
const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= 20 * DAY;

export function revenueSourcesOptions(symbol: string) {
  return {
    queryKey: ["revenue-sources", symbol],
    staleTime: 6 * 3600_000,
    retry: 1,
    queryFn: async (): Promise<RevenueSourcesResult | null> => {
      const { data, error } = await supabase.functions.invoke("portfolio-live", { body: { action: "revenue-sources", symbol } });
      if (error) throw error;
      return (data as { sources?: RevenueSourcesResult | null })?.sources ?? null;
    },
  };
}

type Item = { member: string; label: string; value: number; prior: number | null; prevQuarter?: number | null; history: (number | null)[] };

/** Amount of each source for the picked period (a quarter, or 12 months = 4 quarters), and the same span a year earlier. Pure. */
export function sourcesForPeriod(r: RevenueSourcesResult, axis: SourceAxis, row: Pick<StatementPeriod, "end" | "kind">):
  { items: Item[]; compare: "year" | "quarter" | null; span: string } | null {
  const series = r.axes[axis];
  if (!series) return null;
  const at = r.quarters.findIndex((q) => near(q, row.end));
  const yearly = r.basis === "yearly";
  // yearly data: the newest fiscal year that ended on or before this period
  const idx = yearly ? r.quarters.map((q, i) => [q, i] as const).filter(([q]) => Date.parse(q) <= Date.parse(row.end) + 20 * DAY).at(-1)?.[1] ?? -1 : at;
  if (idx < 0) return null;
  const n = !yearly && row.kind === "ttm" ? 4 : 1;
  const sum = (s: SourceSeries, end: number) => {
    if (end - n + 1 < 0) return null;
    const part = s.values.slice(end - n + 1, end + 1);
    return part.length === n && part.every((v) => v != null) ? part.reduce((a, b) => a! + b!, 0)! : null;
  };
  const back = yearly ? 1 : n === 4 ? 4 : 4;
  let compare: "year" | "quarter" | null = idx - back >= 0 ? "year" : null;
  if (!compare && !yearly && n === 1 && idx >= 1) compare = "quarter";
  const items = series.flatMap((s) => {
    const value = sum(s, idx);
    if (value == null || value === 0) return [];
    const prior = compare === "year" ? sum(s, idx - back) : compare === "quarter" ? sum(s, idx - 1) : null;
    const prevQuarter = !yearly && n === 1 && compare === "year" && idx >= 1 ? s.values[idx - 1] : null;
    return [{ member: s.member, label: s.label, value, prior, prevQuarter, history: s.values.slice(Math.max(0, idx - 4), idx + 1) }];
  });
  return items.length >= 2 ? { items, compare, span: yearly ? r.quarters[idx] : r.quarters[idx] } : null;
}

const AXIS_LABEL: Record<SourceAxis, [string, string]> = { segment: ["Business units", "יחידות עסקיות"], product: ["Products", "מוצרים"], region: ["Regions", "אזורים"] };

export function RevenueSources({ symbol, row, he, money, revenue }: {
  symbol: string; row: StatementPeriod; he: boolean; money: (v: number | null) => string; revenue: number | null;
}) {
  const t = (en: string, h: string) => he ? h : en;
  const q = useQuery({ ...revenueSourcesOptions(symbol), enabled: !!symbol });
  const axes = (["segment", "product", "region"] as SourceAxis[]).filter((a) => q.data?.axes[a]);
  const [axisPick, setAxis] = useState<SourceAxis | null>(null);
  const axis = axisPick && axes.includes(axisPick) ? axisPick : axes[0];
  const view = useMemo(() => q.data && axis ? sourcesForPeriod(q.data, axis, row) : null, [q.data, axis, row]);
  const [hover, setHover] = useState<string | null>(null);

  if (q.isLoading) return <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 size={13} className="animate-spin" />{t("Reading where the revenue comes from (company filings)…", "קריאת מקורות ההכנסה מדוחות החברה…")}</p>;
  if (!q.data || !axes.length) return null;

  const yearly = q.data.basis === "yearly";
  const head = <div className="flex flex-wrap items-center justify-between gap-2">
    <div>
      <h3 className="font-semibold">{t("Where the revenue comes from", "מאיפה מגיעות ההכנסות")}</h3>
      <p className="text-xs text-muted-foreground">{yearly
        ? t("Fiscal-year figures (this company's filings have no quarterly breakdown)", "נתונים שנתיים (בדוחות החברה אין פילוח רבעוני)")
        : row.kind === "ttm" ? t("12 months, from the company's 10-Q and 10-K filings", "12 חודשים, מהדוחות הרבעוניים והשנתיים של החברה")
        : t("This quarter, from the company's 10-Q and 10-K filings", "הרבעון הזה, מהדוחות הרבעוניים והשנתיים של החברה")}</p>
    </div>
    {axes.length > 1 && <div className="flex gap-1" role="group" aria-label={t("Split revenue by", "פילוח ההכנסות לפי")}>
      {axes.map((a) => <button key={a} type="button" aria-pressed={a === axis} onClick={() => setAxis(a)}
        className={`rounded-md border px-2 py-1 text-xs ${a === axis ? "border-primary/60 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}>
        {t(...AXIS_LABEL[a])}</button>)}
    </div>}
  </div>;

  if (!view) return <div className="mt-4 rounded-xl border border-border/70 p-4">{head}
    <p className="mt-2 text-xs text-muted-foreground">{t("No breakdown was reported for this period. Pick another period above.", "לא דווח פילוח לתקופה הזו. אפשר לבחור תקופה אחרת למעלה.")}</p></div>;

  // positive sources flow into revenue; negative lines (sales between the company's own units) are listed under it
  const positive = view.items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const negative = view.items.filter((i) => i.value < 0);
  const shown = positive.length > 8 ? [...positive.slice(0, 7), {
    member: "__other", label: t("Other", "אחר"), value: positive.slice(7).reduce((s, i) => s + i.value, 0),
    prior: positive.slice(7).every((i) => i.prior != null) ? positive.slice(7).reduce((s, i) => s + i.prior!, 0) : null, history: [] as (number | null)[],
  }] : positive;
  const total = shown.reduce((s, i) => s + i.value, 0);
  const scale = 230 / total;
  const slot = (h: number) => Math.max(h, 44);
  let y = 10, ry = 10 + Math.max(0, (shown.reduce((s, i) => s + slot(i.value * scale) + 8, 0) - 8 - total * scale) / 2);
  const rows = shown.map((item, k) => {
    const h = Math.max(item.value * scale, 2), s = slot(h);
    const top = y + (s - h) / 2;
    const out = { item, top, h, labelY: y + s / 2, ry, color: `hsl(var(--primary) / ${Math.max(0.35, 0.95 - k * 0.09)})` };
    y += s + 8; ry += h;
    return out;
  });
  const height = Math.max(y, ry + 10) + 4;
  const growth = (i: Item) => i.prior != null && i.prior > 0 ? (i.value / i.prior - 1) * 100 : null;
  const compareText = view.compare === "year" ? (yearly ? t("vs previous year", "מול השנה הקודמת") : t("vs a year earlier", "מול שנה קודם"))
    : view.compare === "quarter" ? t("vs previous quarter", "מול הרבעון הקודם") : "";
  const summed = total + negative.reduce((s, i) => s + i.value, 0);
  // the negative lines turn the units' total into reported revenue (checked against the statements)
  const reconciles = negative.length > 0 && revenue != null && Math.abs(summed - revenue) <= Math.abs(revenue) * 0.01;
  const pct = (x: number) => (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(1) + "%";

  return <div className="mt-4 rounded-xl border border-border/70 p-4">
    {head}
    <div className="mt-3 overflow-x-auto">
      <svg viewBox={`0 0 1020 ${height}`} className="mx-auto block min-w-[540px] w-full" role="img" direction="ltr"
        aria-label={t("Revenue sources flowing into total revenue", "מקורות ההכנסה הזורמים לסך ההכנסות")}>
        {rows.map(({ item, top, h, labelY, ry: rTop, color }) => {
          const g = growth(item), on = hover === item.member, dim = hover && !on;
          const x1 = 452, x2 = 770, bend = (x1 + x2) / 2;
          const ribbon = `M ${x1} ${top} C ${bend} ${top}, ${bend} ${rTop}, ${x2} ${rTop} L ${x2} ${rTop + h} C ${bend} ${rTop + h}, ${bend} ${top + h}, ${x1} ${top + h} Z`;
          const history = item.history.filter((v) => v != null).map((v) => money(v)).join(" → ");
          return <g key={item.member} onMouseEnter={() => setHover(item.member)} onMouseLeave={() => setHover(null)} opacity={dim ? 0.45 : 1}>
            <title>{item.label + (history ? "\n" + t("Last quarters: ", "רבעונים אחרונים: ") + history : "")}</title>
            <path d={ribbon} fill={color} opacity={on ? 0.55 : 0.28} />
            <rect x={440} y={top} width={12} height={h} rx={2} fill={color} />
            <text x={428} y={labelY - 4} textAnchor="end" fill="currentColor" fontSize={15} fontWeight={500}>{item.label.length > 38 ? item.label.slice(0, 37) + "…" : item.label}</text>
            <text x={428} y={labelY + 15} textAnchor="end" fontSize={14}>
              <tspan fill="currentColor" opacity={0.85}>{money(item.value)}</tspan>
              <tspan fill="currentColor" opacity={0.55}>{"  " + (item.value / total * 100).toFixed(0) + "%"}</tspan>
              {g != null && <tspan fill={g >= 0 ? "hsl(var(--up))" : "hsl(var(--down))"} fontWeight={600}>{"  " + (g >= 0 ? "+" : "−") + Math.abs(g).toFixed(1) + "%"}</tspan>}
              {item.prevQuarter != null && item.prevQuarter > 0 && <tspan fill="currentColor" opacity={0.55} fontSize={12}>{"  " + pct(item.value / item.prevQuarter - 1) + " " + t("q/q", "רבעוני")}</tspan>}
            </text>
          </g>;
        })}
        {(() => {
          // right side: total revenue, and (when units sell to each other) the internal sales that are removed
          const top = rows[0]?.ry ?? 10, removed = reconciles ? Math.abs(summed - total) : 0;
          const keep = (total - removed) * scale, cut = removed * scale;
          return <g>
            <rect x={770} y={top} width={14} height={keep} rx={3} fill="hsl(var(--primary))" />
            <text x={796} y={top + keep / 2 - 4} fill="currentColor" fontSize={15} fontWeight={600}>{t("Revenue", "הכנסות")}</text>
            <text x={796} y={top + keep / 2 + 16} fill="hsl(var(--primary))" fontSize={15}>{money(total - removed)}</text>
            {cut > 0 && <g>
              <rect x={770} y={top + keep + 2} width={14} height={Math.max(cut - 2, 2)} rx={3} fill="hsl(var(--down))" opacity={0.75} />
              <text x={796} y={top + keep + cut / 2} fill="currentColor" fontSize={13}>{t("Internal sales removed", "מכירות פנימיות שנוכו")}</text>
              <text x={796} y={top + keep + cut / 2 + 17} fill="hsl(var(--down))" fontSize={13}>−{money(removed)}</text>
            </g>}
          </g>;
        })()}
      </svg>
    </div>
    {negative.length > 0 && !reconciles && negative.map((i) => <p key={i.member} className="mt-1 text-xs text-muted-foreground">
      <span className="font-mono" dir="ltr">−{money(Math.abs(i.value))}</span> {i.label}</p>)}
    <p className="mt-1 text-xs text-muted-foreground">{compareText && t(`Bold % = change ${compareText} (pink = decline)${view.items.some((i) => i.prevQuarter != null) ? "; small grey % = change vs the previous quarter" : ""}. `,
      `% מודגש = שינוי ${compareText} (ורוד = ירידה)${view.items.some((i) => i.prevQuarter != null) ? "; % אפור קטן = שינוי מול הרבעון הקודם" : ""}. `)}
      {negative.length ? t("The units also sell to each other (one unit supplies another); those internal sales are removed to get revenue. ", "היחידות גם מוכרות זו לזו (יחידה אחת מספקת לאחרת); המכירות הפנימיות מנוכות כדי להגיע להכנסות. ") : ""}
      {t("Hover a source for its recent quarters.", "העבירו עכבר על מקור כדי לראות רבעונים אחרונים.")}</p>
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">{t("Quarter by quarter", "רבעון אחר רבעון")}</summary>
      <SourcesTable r={q.data} axis={axis} money={money} he={he} />
    </details>
  </div>;
}

function SourcesTable({ r, axis, money, he }: { r: RevenueSourcesResult; axis: SourceAxis; money: (v: number | null) => string; he: boolean }) {
  const series = r.axes[axis] ?? [];
  const cols = r.quarters.map((q, i) => [q, i] as const).slice(-6);
  return <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[520px] text-xs" dir="ltr">
    <thead><tr className="text-muted-foreground"><th className="py-1 text-start font-normal">{he ? "מקור" : "Source"}</th>
      {cols.map(([q]) => <th key={q} className="px-2 py-1 text-end font-normal">{q.slice(0, 7)}</th>)}</tr></thead>
    <tbody>{series.map((s) => <tr key={s.member} className="border-t border-border/50">
      <td className="py-1 pe-2">{s.label}</td>
      {cols.map(([q, i]) => {
        const v = s.values[i], back = r.basis === "yearly" ? 1 : 4, p = i - back >= 0 ? s.values[i - back] : null;
        const g = v != null && p != null && p > 0 && v > 0 ? (v / p - 1) * 100 : null;
        return <td key={q} className="px-2 py-1 text-end font-mono">{money(v)}
          {g != null && <span className="block" style={{ color: g >= 0 ? "hsl(var(--up))" : "hsl(var(--down))" }}>{g >= 0 ? "+" : "−"}{Math.abs(g).toFixed(1)}%</span>}</td>;
      })}
    </tr>)}</tbody>
  </table>
  <p className="mt-1 text-muted-foreground">{he ? "האחוז מתחת לכל סכום: שינוי מול אותה תקופה שנה קודם." : "The % under each amount: change vs the same period a year earlier."}</p></div>;
}
