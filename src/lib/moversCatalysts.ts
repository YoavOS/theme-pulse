import { supabase } from "@/integrations/supabase/client";

export type MoverSession = "pre" | "regular" | "post";
export interface MoverRow {
  symbol: string; name: string | null; chg: number; price: number | null; marketCap: number | null; sector: string | null;
  sentiment: "Bullish" | "Bearish"; catalyst: string | null; sources: { title: string; url: string | null; source: string | null; time: string | null }[]; at: string;
}
export interface MoversDay { date: string; updatedAt: string | null; sessions: Record<MoverSession, MoverRow[]> }
export interface MoversReply { ok: boolean; day: MoversDay; days: string[]; today: string; live: MoverSession | null; note?: string | null; error?: string }

export async function moversGet(date?: string): Promise<MoversReply> {
  const { data, error } = await supabase.functions.invoke("movers-catalysts", { body: { action: "get", date } });
  if (error) throw new Error(error.message);
  return data as MoversReply;
}
export async function moversRefresh(minCap: number): Promise<MoversReply> {
  const { data, error } = await supabase.functions.invoke("movers-catalysts", { body: { action: "refresh", minCap } });
  if (error) throw new Error(error.message);
  return data as MoversReply;
}

/** "{+$293.6 million}" → a positive figure, "{-$22 billion}" → a negative one; the rest is plain text. */
export function catalystParts(text: string): { text: string; tone: "pos" | "neg" | null }[] {
  const out: { text: string; tone: "pos" | "neg" | null }[] = [];
  let last = 0;
  for (const m of text.matchAll(/\{([+-])([^{}]{1,60})\}/g)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), tone: null });
    out.push({ text: m[2], tone: m[1] === "+" ? "pos" : "neg" });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), tone: null });
  return out;
}

/** All sessions together: each stock once, from the latest session it moved in. */
export function allSessions(day: MoversDay): (MoverRow & { session: MoverSession })[] {
  const by = new Map<string, MoverRow & { session: MoverSession }>();
  for (const s of ["pre", "regular", "post"] as MoverSession[]) for (const r of day.sessions[s] ?? []) by.set(r.symbol, { ...r, session: s });
  return [...by.values()];
}
