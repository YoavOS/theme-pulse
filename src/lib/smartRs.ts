import { supabase } from "@/integrations/supabase/client";
import { rsRatings } from "@/lib/industryLeaders";
import type { RsInfo } from "@/lib/smartMoney";

/** RS rating, company, industry, price and 1-month return for every stock in the RS universe (one shared copy, 10 minutes). */
let cache: { at: number; p: Promise<Map<string, RsInfo>> } | null = null;
export function loadRs(): Promise<Map<string, RsInfo>> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.p;
  cache = { at: Date.now(), p: loadRsNow() };
  return cache.p;
}
async function loadRsNow(): Promise<Map<string, RsInfo>> {
  const rows: { symbol: string; company_name: string | null; sector: string | null; rs_overall: number | null; current_price: number | null; return_1m: number | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("qualified_rs_universe").select("symbol, company_name, sector, rs_overall, current_price, return_1m").range(from, from + 999);
    if (error || !data?.length) break;
    rows.push(...(data as typeof rows));
    if (data.length < 1000) break;
  }
  const rating = rsRatings(rows.map((r) => ({ symbol: r.symbol, sector: r.sector, rsOverall: r.rs_overall })));
  return new Map(rows.map((r) => [r.symbol.toUpperCase(), { rating: rating.get(r.symbol.toUpperCase()) ?? null, company: r.company_name, industry: r.sector, price: r.current_price != null ? Number(r.current_price) : null, r1m: r.return_1m != null ? Number(r.return_1m) : null }]));
}
