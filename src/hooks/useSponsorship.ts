import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Sponsor } from "@/lib/sponsorship";

/** Fund and short numbers per stock (table `sponsorship`, filled weekly by Fill missing data). One shared copy, 10-minute refresh. */
const TTL = 10 * 60_000;
let shared: { at: number; map: Map<string, Sponsor> } | null = null;
let inflight: Promise<Map<string, Sponsor>> | null = null;

async function fetchAll(): Promise<Map<string, Sponsor>> {
  const out = new Map<string, Sponsor>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("sponsorship" as never)
      .select("symbol, filer_count, filer_delta, inst_own_pct, short_pct, days_to_cover, quarter_end, short_date").range(from, from + 999);
    if (error) return out; // table not installed yet
    const page = (data ?? []) as unknown as Sponsor[];
    for (const r of page) if (r.filer_count != null || r.short_pct != null) out.set(r.symbol.toUpperCase(), r);
    if (page.length < 1000) break;
  }
  return out;
}

export function useSponsorship(enabled = true): Map<string, Sponsor> {
  const [map, setMap] = useState<Map<string, Sponsor>>(() => shared?.map ?? new Map());
  useEffect(() => {
    if (!enabled) return;
    if (shared && Date.now() - shared.at < TTL) { setMap(shared.map); return; }
    let alive = true;
    inflight = inflight ?? fetchAll().then((m) => { shared = { at: Date.now(), map: m }; return m; }).finally(() => { inflight = null; });
    inflight.then((m) => { if (alive) setMap(m); }).catch(() => {});
    return () => { alive = false; };
  }, [enabled]);
  return map;
}
