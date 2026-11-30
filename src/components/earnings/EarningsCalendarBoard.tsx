
import { EarningsLogoPreview } from "./EarningsLogoPreview";
import type { QuarterReport } from "@/lib/quarterConsensus";
import { ChartButton } from "@/components/chart/ChartButton";

export type ReportSlot = "BMO" | "DMH" | "AMC" | null;
export interface CalendarCardRow extends QuarterReport {
  symbol: string; date: string; company: string | null; sector?: string | null; reportTime: ReportSlot; confirmed?:boolean;
  epsEstimate: number | null; epsActual: number | null; revenueEstimate: number | null; revenueActual: number | null;
}

const slots: { id: ReportSlot; label: string }[] = [
  { id: "BMO", label: "Before open" }, { id: "DMH", label: "During session" },
  { id: "AMC", label: "After close" }, { id: null, label: "Time unannounced" },
];
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeZone: "UTC" });
const cash = new Intl.NumberFormat("en-US", { notation: "compact", style: "currency", currency: "USD", maximumFractionDigits: 1 });

export default function EarningsCalendarBoard<T extends CalendarCardRow>({ rows, range, onReport }: {
  rows: T[]; range: { date: string; endDate: string }; onReport: (row: T) => void;
}) {
  const byDay = new Map<string, T[]>();
  for (const row of rows) {
    const list = byDay.get(row.date) ?? [];
    list.push(row);
    byDay.set(row.date, list);
  }
  // Keep all weekdays in view and show weekend dates when a provider actually returned reports.
  for (let ms = Date.parse(range.date); ms <= Date.parse(range.endDate); ms += 86400_000) {
    const date = new Date(ms), key = date.toISOString().slice(0, 10);
    if ((range.date === range.endDate || (date.getUTCDay() > 0 && date.getUTCDay() < 6)) && !byDay.has(key)) byDay.set(key, []);
  }
  const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));

  const singleDay = range.date === range.endDate;
  const weekdays: typeof days = [];
  const weekends: typeof days = [];
  for (const entry of days) {
    const dayOfWeek = new Date(entry[0]).getUTCDay();
    (singleDay || (dayOfWeek > 0 && dayOfWeek < 6) ? weekdays : weekends).push(entry);
  }

  const renderDay = ([date, dayRows]: (typeof days)[number], wide: boolean) => {
    const sectors = new Map<string, number>();
    for (const row of dayRows) if (row.sector) sectors.set(row.sector, (sectors.get(row.sector) ?? 0) + 1);
    const busiest = [...sectors].sort((a, b) => b[1] - a[1])[0];
    const day = new Date(date);
    return <section key={date} aria-label={fullDate.format(day)} className="min-w-0">
      <header className="mb-2 px-px">
        <h2 className="text-base font-semibold leading-6"><time dateTime={date}>{weekday.format(day)} {day.getUTCDate()}</time></h2>
        <p className="truncate text-xs leading-5 text-muted-foreground" title={busiest?.[0]}>
          {busiest ? busiest[0] + " · " + busiest[1] : dayRows.length ? dayRows.length + (dayRows.length === 1 ? " report" : " reports") : "No matching reports"}
        </p>
      </header>
      <div className="space-y-2.5">
        {slots.map(slot => {
          const entries = dayRows.filter(row => row.reportTime === slot.id);
          if (!entries.length) return null;
          return <div key={slot.label}>
            <h3 className="mb-1 px-px text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{slot.label} <span className="tabular-nums">{entries.length}</span></h3>
            <div className={wide ? "grid gap-1 sm:grid-cols-2 xl:grid-cols-3" : "space-y-1"}>
              {entries.map(row => {
                const reported = row.epsActual != null || row.revenueActual != null || row.verified?.reportDate === row.date;
                const eps = row.epsEstimate == null ? null : row.epsEstimate.toFixed(2);
                const sales = row.revenueEstimate == null ? null : cash.format(row.revenueEstimate);
                return <div key={row.symbol}
                  className="group relative flex min-w-0 items-center rounded-lg border border-border bg-muted/75 transition-colors hover:border-primary/45 hover:bg-muted focus-within:border-primary/45">
                  <div className="ml-2 flex shrink-0"><EarningsLogoPreview row={row}/></div>
                  <button onClick={() => onReport(row)} type="button" aria-label={row.symbol + " earnings details"}
                    className="grid min-h-10 min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1.5 rounded-lg py-1.5 pl-2 pr-5 text-start focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary">
                    <span className="max-w-[58px] truncate text-[13px] font-bold leading-none text-foreground" title={row.company ?? row.symbol}>{row.symbol}</span>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[10px] leading-tight text-muted-foreground"
                      title={[eps && "Estimated EPS " + eps, sales && "Estimated sales " + sales].filter(Boolean).join(" · ") || undefined}>
                      {eps !== null && <span className="min-w-0 truncate">Est. EPS {eps}</span>}
                      {sales !== null && <span className="min-w-0 truncate">Sales {sales}</span>}
                    </span>
                    <span className={reported ? "text-[10px] font-semibold text-emerald-400" : "text-[10px] font-medium text-muted-foreground"}>{reported ? "Reported" : row.confirmed ? "Confirmed" : "Scheduled"}</span>
                  </button>
                  <ChartButton symbol={row.symbol} className="absolute right-0.5 top-1/2 -translate-y-1/2 [@media(hover:hover)]:!opacity-0 [@media(hover:hover)]:group-hover:!opacity-100 [@media(hover:hover)]:focus-visible:!opacity-100" />
                </div>;
              })}
            </div>
          </div>;
        })}
      </div>
    </section>;
  };

  return <div className="px-3 pb-6 sm:px-5">
    <div className="overflow-x-auto pb-1" tabIndex={weekdays.length > 1 ? 0 : undefined} aria-label="Earnings calendar by day">
      <div className={singleDay ? "" : "grid grid-cols-[repeat(5,minmax(216px,1fr))] gap-2.5"}>
        {weekdays.map(entry => renderDay(entry, singleDay))}
      </div>
    </div>
    {!!weekends.length && <details className="mt-4 border-t border-border pt-3">
      <summary className="w-fit cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
        Weekend reports ({weekends.reduce((total, [, entries]) => total + entries.length, 0)})
      </summary>
      <div className="space-y-4 pt-3">{weekends.map(entry => renderDay(entry, true))}</div>
    </details>}
  </div>;
}
