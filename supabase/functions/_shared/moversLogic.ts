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

/** Regular return is measured from the prior close. Post return is from today's close. */
export function afterHoursContext(regularMove: number | null | undefined, postMove: number) {
  const regular = num(regularMove), post = num(postMove);
  if (regular == null || post == null || regular <= -100 || post <= -100) return null;
  const net = regular + post * (1 + regular / 100);
  const opposing = regular * post < 0;
  let label: string | null = null;
  if (Math.abs(regular) >= 3 && post !== 0) {
    label = !opposing ? post > 0 ? "Extends gain" : "Extends loss"
      : Math.abs(net) < 0.1 ? "Back near flat"
      : Math.sign(net) === Math.sign(post) ? net > 0 ? "Reversed up" : "Reversed down"
      : post > 0 ? "Partial rebound" : "Rally fades";
  }
  return { regular,post,net,label,opposing,offsetPct:opposing ? Math.min(100,Math.abs((net - regular) / regular) * 100) : null };
}


export type Bar = { d: string; c: number };
export interface ReportDay { date: string; hour: "BMO" | "AMC" | "DMH" | null }

/** The trading day the market reacted to a report: the report day if before the open, else the next day.
 *  Unknown timing: whichever of the two days the reporting stock moved more on. */
export function reactionIndex(bars: Bar[], r: ReportDay): number | null {
  const i = bars.findIndex((b) => b.d >= r.date);
  if (i < 1) return null;
  const onDay = bars[i].d === r.date ? i : null;
  if (r.hour === "BMO" || r.hour === "DMH") return onDay;
  if (r.hour === "AMC") return onDay != null && onDay + 1 < bars.length ? onDay + 1 : bars[i].d > r.date ? i : null;
  if (onDay == null) return i;
  if (onDay + 1 >= bars.length) return onDay;
  const a = Math.abs(bars[onDay].c / bars[onDay - 1].c - 1), b = Math.abs(bars[onDay + 1].c / bars[onDay].c - 1);
  return b > a ? onDay + 1 : onDay;
}

/** Return from the close before `d` to `days` sessions after it (0 = the reaction day itself), in %. */
export function pathFrom(bars: Bar[], d: string, days: number): number[] | null {
  const i = bars.findIndex((b) => b.d === d);
  if (i < 1) return null;
  const base = bars[i - 1].c, out: number[] = [];
  for (let k = 0; k <= days && i + k < bars.length; k++) out.push((bars[i + k].c / base - 1) * 100);
  return out.length ? out : null;
}

export interface PeerEvidence { reports: number; sameWay: number; avgSameWay: number | null; dots: ("+" | "-")[] }
/** How a peer moved on the reporting stock's reaction days: same direction or not, and its average move
 *  measured in the reporting stock's direction (+ = moved with it). */
export function peerEvidence(mainBars: Bar[], peerBars: Bar[], reports: ReportDay[]): PeerEvidence {
  const peerBy = new Map(peerBars.map((b, i) => [b.d, i]));
  const dots: ("+" | "-")[] = []; const moves: number[] = [];
  for (const r of reports) {
    const ri = reactionIndex(mainBars, r);
    if (ri == null) continue;
    const day = mainBars[ri].d, main = mainBars[ri].c / mainBars[ri - 1].c - 1;
    const pi = peerBy.get(day);
    if (pi == null || pi < 1 || peerBars[pi - 1].d !== mainBars[ri - 1].d) continue;
    const peer = peerBars[pi].c / peerBars[pi - 1].c - 1;
    if (main === 0) continue;
    const signed = Math.sign(main) * peer * 100;
    dots.push(signed >= 0 ? "+" : "-"); moves.push(signed);
  }
  return { reports: dots.length, sameWay: dots.filter((d) => d === "+").length, avgSameWay: moves.length ? Math.round(moves.reduce((a, b) => a + b, 0) / moves.length * 100) / 100 : null, dots };
}
