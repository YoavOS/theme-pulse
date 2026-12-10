import { ExternalLink, Loader2 } from "lucide-react";
import type { FutureEvent } from "../../../supabase/functions/_shared/futureEvents";

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const when = (e: FutureEvent) => (e.end ? `${DAY.format(new Date(e.date))} – ${DAY.format(new Date(e.end))}` : `${e.exact ? "" : "about "}${DAY.format(new Date(e.date))}`);

/** Upcoming company events for the Earnings panel: date, what, the sentence it came from and its source. */
export function UpcomingList({ events, loading, note }: { events: FutureEvent[]; loading: boolean; note?: string | null }) {
  return (
    <section className="space-y-1.5">
      <h3 className="flex items-center gap-2 text-sm font-semibold">Upcoming events {loading && <Loader2 size={12} className="animate-spin text-muted-foreground" />}</h3>
      {note && <p role="status" className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200/90">{note}</p>}
      {events.length === 0 ? <p className="text-xs text-muted-foreground">{loading ? "Searching the company's announcements…" : "No dated events found besides the next earnings."}</p>
        : <ul className="space-y-1.5">{events.map((e, i) => (
          <li key={i} className="rounded-md border border-border/70 px-2 py-1.5">
            <p className="flex items-baseline justify-between gap-2"><b className="text-[12px]">{e.title}</b><span className="shrink-0 font-mono text-[11px] text-sky-300">{when(e)}</span></p>
            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">“{e.quote}”</p>
            <p className="mt-0.5 text-[10.5px] text-muted-foreground">{e.kind}{e.kind === "Lock-up expiry" ? " · estimate" : ""} · {e.url ? <a href={e.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">{e.source}<ExternalLink size={9} /></a> : e.source}{e.found ? ` · ${e.found}` : ""}</p>
          </li>))}</ul>}
    </section>
  );
}
