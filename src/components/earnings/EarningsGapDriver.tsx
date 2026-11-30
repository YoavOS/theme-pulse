import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { earningsEvidenceOptions, type EarningsAnalysisContext } from "@/lib/earningsAnalysis";

const labels = {
  outlook: ["Guidance", "תחזית"],
  product: ["Business update", "עדכון עסקי"],
  results: ["Earnings surprise", "הפתעה בדוחות"],
  news: ["News coverage", "סיקור חדשותי"],
} as const;

export function EarningsGapDriver({ ctx, eager, onDetails, lang = "en" }: {
  ctx: EarningsAnalysisContext; eager: boolean; onDetails: () => void; lang?: "en" | "he";
}) {
  const element = useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = useState(false);
  const evidence = useQuery({ ...earningsEvidenceOptions(ctx), enabled: eager || nearby });
  useEffect(() => {
    if (eager || nearby || !element.current) return;
    if (!("IntersectionObserver" in window)) {
      setNearby(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      setNearby(true);
      observer.disconnect();
    }, { rootMargin: "260px 0px" });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [eager, nearby]);

  const first = evidence.data?.drivers[0];
  const source = first && evidence.data?.evidence.find(item => item.id === first.id);
  const he = lang === "he";
  return <div ref={element} className="flex min-h-[132px] min-w-0 flex-col rounded-lg border border-primary/20 bg-primary/[0.055] px-4 py-3">
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="text-sm font-semibold tracking-tight text-foreground">{he ? "למה נוצר הפער?" : "Why it gapped"}</span>
        {source && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium leading-tight text-primary">
          {labels[source.type][he ? 1 : 0]}
        </span>}
      </div>
      <button type="button" onClick={onDetails} aria-label={(he ? "מקורות וניתוח AI עבור " : "Sources and AI analysis for ") + ctx.symbol}
        className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-xs font-medium text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary">
        {he ? "מקורות וניתוח AI" : "Sources & AI"}<ChevronRight size={12} className="rtl:rotate-180" />
      </button>
    </div>
    {source ? <>
      <p dir="auto" className="my-1.5 line-clamp-3 text-sm leading-relaxed text-foreground/90">{source.text.replace(/^•\s*/, "")}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-1.5 text-xs leading-tight text-muted-foreground">
        <span>{he ? "גורם אפשרי" : "Possible driver"}</span><span aria-hidden="true">·</span>
        {source.url
          ? <a className="inline-flex items-center gap-1 hover:text-primary hover:underline" href={source.url} target="_blank" rel="noreferrer">
            {source.label}<ExternalLink size={10} aria-hidden="true" />
          </a>
          : <span>{source.label}</span>}
      </div>
    </> : <p className="my-auto flex items-center gap-1.5 py-2 text-xs leading-snug text-muted-foreground">
      {evidence.isFetching && <Loader2 size={11} aria-hidden="true" className="shrink-0 animate-spin" />}
      {evidence.isError ? (he ? "טעינת המקורות נכשלה." : "Sources could not load.")
        : evidence.data ? (he ? "המקורות הזמינים לא מצביעים על גורם מסוים." : "Available sources don’t point to a specific driver.")
        : (he ? "בודקים דוחות וחדשות ממועד הפרסום…" : "Checking filings and dated coverage…")}
    </p>}
  </div>;
}
