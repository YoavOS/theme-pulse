/** Top movers & catalysts: which session a time is in, and the move per session from one quote. */
export type Session = "pre" | "regular" | "post";
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function sessionNow(mins: number): Session | null {
  if (mins >= 240 && mins < 570) return "pre";
  if (mins >= 570 && mins < 960) return "regular";
  if (mins >= 960 && mins < 1200) return "post";
  return null;
}

/** The move per session from one quote (Tradytics /stocks/quotes row). */
export function sessionMoves(q: Record<string, unknown>): Partial<Record<Session, number>> {
  const s = String(q.session ?? ""), price = num(q.price), prev = num(q.previous_close), close = num(q.regular_close), chg = num(q.change_pct), gap = num(q.gap_pct);
  const out: Partial<Record<Session, number>> = {};
  if (s === "premarket") { if (chg != null) out.pre = chg; else if (price && prev) out.pre = (price / prev - 1) * 100; return out; }
  if (gap != null) out.pre = gap;
  if (s === "regular") { if (chg != null) out.regular = chg; return out; }
  if (close && prev) out.regular = (close / prev - 1) * 100;
  if (s === "after_hours" && price && close) out.post = (price / close - 1) * 100;
  return out;
}

