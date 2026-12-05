import type { NewsTone, ReportSentiment } from "../../../supabase/functions/_shared/moversStockNews";

const TONE: Record<NewsTone, string> = {
  positive: "bg-emerald-500/10 text-emerald-400", negative: "bg-rose-500/10 text-rose-400",
  mixed: "bg-amber-500/10 text-amber-300", neutral: "bg-muted text-foreground/75", unclear: "bg-muted text-muted-foreground",
};
export function ReportTone({ sentiment, checking = false }: { sentiment?: ReportSentiment; checking?: boolean }) {
  const tone = sentiment?.tone ?? "unclear";
  const label = tone[0].toUpperCase() + tone.slice(1);
  return <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[11px]">
    <span aria-label={checking && !sentiment ? "Checking report sentiment" : `Report sentiment: ${label}`}
      className={`rounded px-1.5 py-0.5 font-semibold ${TONE[tone]}`}>
      {checking && !sentiment ? "Checking…" : label}
    </span>
    {sentiment?.reason && <span className="text-muted-foreground">{sentiment.reason}</span>}
  </span>;
}
