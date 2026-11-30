import { BarChart3 } from "lucide-react";
import { openChart } from "@/lib/chart";

/** Small chart icon for lists whose ticker has no link. */
export function ChartButton({ symbol, className = "" }: { symbol: string; className?: string }) {
  return (
    <button type="button" title={`Chart ${symbol}`} aria-label={`Chart ${symbol}`}
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); openChart(symbol); }}
      className={`inline-flex items-center justify-center rounded p-0.5 text-muted-foreground opacity-70 transition hover:bg-muted hover:text-primary hover:opacity-100 ${className}`}>
      <BarChart3 size={12} />
    </button>
  );
}
