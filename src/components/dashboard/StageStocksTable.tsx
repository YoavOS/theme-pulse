import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import RsRatingBadge, { computeRsRatings } from "@/components/rs/RsRatingBadge";
import { EarningsCompanyLogo } from "@/components/earnings/EarningsCompanyLogo";

/**
 * The stocks of one stage with their logo, today's return and RS ratings by period (1–99, ranked across the
 * whole RS universe, like RS Alpha). Click a column header to sort by it; click again to flip the order.
 */
const PERIODS = [
  { key: "rs_1d", label: "1D", long: "1 day" },
  { key: "rs_1w", label: "1W", long: "1 week" },
  { key: "rs_1m", label: "1M", long: "1 month" },
  { key: "rs_3m", label: "3M", long: "3 months" },
  { key: "rs_6m", label: "6M", long: "6 months" },
  { key: "rs_overall", label: "Overall", long: "overall (1M 50%, 3M 30%, 6M 20%)" },
] as const;
type PeriodKey = (typeof PERIODS)[number]["key"];
export interface RsEntry { ratings: Partial<Record<PeriodKey, number | null>>; raw: Partial<Record<PeriodKey, number | null>> }

/** RS ratings for every stock in the universe, by period (loaded once, when a stage list first opens). */
async function loadRatings(): Promise<Map<string, RsEntry>> {
  const PAGE = 1000, rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from("qualified_rs_universe")
      .select("symbol, rs_1d, rs_1w, rs_1m, rs_3m, rs_6m, rs_overall").range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data?.length) break;
    rows.push(...(data as Record<string, unknown>[]));
    if (data.length < PAGE) break;
  }
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : v != null && Number.isFinite(Number(v)) ? Number(v) : null);
  const ranked = Object.fromEntries(PERIODS.map((p) => [p.key, computeRsRatings(rows.map((r) => num(r[p.key])))])) as Record<PeriodKey, (number | null)[]>;
  const out = new Map<string, RsEntry>();
  rows.forEach((r, i) => out.set(String(r.symbol), {
    ratings: Object.fromEntries(PERIODS.map((p) => [p.key, ranked[p.key][i]])),
    raw: Object.fromEntries(PERIODS.map((p) => [p.key, num(r[p.key])])),
  }));
  return out;
}
export const useRsRatings = (enabled: boolean) =>
  useQuery({ queryKey: ["stage-rs-ratings"], queryFn: loadRatings, enabled, staleTime: 30 * 60_000, refetchOnWindowFocus: false });

type SortKey = "symbol" | "change" | PeriodKey;
interface Stock { symbol: string; name?: string | null; change: number | null }

const percent = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
const tone = (v: number | null) => (v && Math.abs(v) >= 0.005 ? (v > 0 ? "text-gain-medium" : "text-loss-medium") : "text-muted-foreground");

export function StageStocksTable({ stocks, onOpen }: { stocks: Stock[]; onOpen: (s: Stock) => void }) {
  const rs = useRsRatings(stocks.length > 0);
  const [sort, setSort] = useState<{ key: SortKey; dir: "desc" | "asc" }>({ key: "change", dir: "desc" });
  const value = (s: Stock, k: SortKey): number | string | null =>
    k === "symbol" ? s.symbol : k === "change" ? s.change : rs.data?.get(s.symbol)?.ratings[k] ?? null;
  const rows = useMemo(() => [...stocks].sort((a, b) => {
    const x = value(a, sort.key), y = value(b, sort.key);
    if (x == null && y == null) return a.symbol.localeCompare(b.symbol);
    if (x == null) return 1; // no value: always last
    if (y == null) return -1;
    const c = typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number);
    return (sort.dir === "asc" ? c : -c) || a.symbol.localeCompare(b.symbol);
  }), [stocks, sort, rs.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const click = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key, dir: key === "symbol" ? "asc" : "desc" }));
  const Head = ({ k, children, title, right = true }: { k: SortKey; children: React.ReactNode; title?: string; right?: boolean }) => (
    <th aria-sort={sort.key === k ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={`px-1.5 py-2 font-medium ${right ? "text-right" : "text-left"}`}>
      <button type="button" onClick={() => click(k)} title={title} className={`inline-flex items-center gap-0.5 hover:text-foreground ${sort.key === k ? "text-foreground" : ""}`}>
        {children}{sort.key === k && (sort.dir === "asc" ? <ArrowUp size={10} /> : <ArrowDown size={10} />)}
      </button>
    </th>
  );
  return (
    <table className="w-full text-xs">
      <thead className="sticky top-0 z-[1] bg-background text-muted-foreground">
        <tr>
          <Head k="symbol" right={false}>Stock</Head>
          <Head k="change" title="Today's regular-session return">Day</Head>
          {PERIODS.map((p) => <Head key={p.key} k={p.key} title={`RS rating over ${p.long}: 1–99, its return vs SPY ranked across the RS universe`}>{p.label}</Head>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((s) => {
          const e = rs.data?.get(s.symbol);
          return (
            <tr key={s.symbol} className="border-t border-border/60 hover:bg-muted/40">
              <td className="px-1.5 py-1.5">
                <button type="button" onClick={() => onOpen(s)} className="flex max-w-full items-center gap-2 text-left hover:text-primary">
                  <EarningsCompanyLogo symbol={s.symbol} />
                  <span className="min-w-0">
                    <strong className="font-mono">{s.symbol}</strong>
                    {s.name && <span className="block max-w-[150px] truncate text-[10.5px] text-muted-foreground">{s.name}</span>}
                  </span>
                </button>
              </td>
              <td className={`whitespace-nowrap px-1.5 py-1.5 text-right font-mono ${tone(s.change)}`}>{s.change == null ? "—" : percent(s.change)}</td>
              {PERIODS.map((p) => (
                <td key={p.key} className="px-1.5 py-1.5 text-right" title={e?.raw[p.key] != null ? `${p.label}: ${e.raw[p.key]! >= 0 ? "+" : ""}${e.raw[p.key]!.toFixed(1)} pts vs SPY` : undefined}>
                  {rs.isLoading ? <span className="text-muted-foreground">…</span> : <RsRatingBadge rating={e?.ratings[p.key] ?? null} />}
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
