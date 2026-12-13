// Backtest helper for the "funds + technicals" watchlist idea: for a batch of symbols, the technical state on
// each test date (rebuilt from saved daily bars) and the forward returns after it. Fund data is joined by the caller.

export type Bar = { d: string; c: number; h: number; v: number };
export type TechRow = {
  symbol: string; date: string;
  rsScore: number | null;       // IBD-style weighted 3/6/9/12-month return (ranked into 1–99 by the caller)
  aboveEmas: boolean;           // close above the 21 and 50 EMAs
  uptrend: boolean;             // 50 EMA above the 200 EMA
  offHigh: number | null;       // % below the 52-week high
  fwd21: number | null; fwd63: number | null; // % return over the next 21 / 63 sessions
  avgVol: number | null;        // average daily volume over the quarter before the date
  upDownVol: number | null;     // up-day volume ÷ down-day volume over the 50 sessions before the date
};

const emaSeries = (closes: number[], n: number) => {
  const k = 2 / (n + 1), out: number[] = [];
  closes.forEach((c, i) => out.push(i ? c * k + out[i - 1] * (1 - k) : c));
  return out;
};
const ret = (a: number | undefined, b: number | undefined) => a && b ? (b / a - 1) * 100 : null;

/** Technical state on (or right after) each date, and what happened next. Pure. */
export function techAt(symbol: string, bars: Bar[], dates: string[]): TechRow[] {
  if (bars.length < 260) return [];
  const closes = bars.map((b) => b.c);
  const e21 = emaSeries(closes, 21), e50 = emaSeries(closes, 50), e200 = emaSeries(closes, 200);
  return dates.flatMap((date) => {
    const i = bars.findIndex((b) => b.d >= date);
    if (i < 252 || Date.parse(bars[i].d) - Date.parse(date) > 6 * 86400_000) return [];
    const c = closes[i];
    const r = (n: number) => ret(closes[i - n], c);
    const parts = [r(63), r(126), r(189), r(252)];
    const rsScore = parts.every((x) => x != null) ? 0.4 * parts[0]! + 0.2 * parts[1]! + 0.2 * parts[2]! + 0.2 * parts[3]! : null;
    const high = Math.max(...bars.slice(i - 251, i + 1).map((b) => b.h || b.c));
    return [{
      symbol, date: bars[i].d, rsScore,
      aboveEmas: c > e21[i] && c > e50[i], uptrend: e50[i] > e200[i], offHigh: high ? (1 - c / high) * 100 : null,
      fwd21: i + 21 < bars.length ? ret(c, closes[i + 21]) : null,
      fwd63: i + 63 < bars.length ? ret(c, closes[i + 63]) : null,
      avgVol: (() => { const v = bars.slice(i - 63, i).map((b) => b.v).filter((x) => x > 0); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; })(),
      upDownVol: (() => { let up = 0, down = 0; for (let k = i - 49; k <= i; k++) { if (closes[k] > closes[k - 1]) up += bars[k].v || 0; else if (closes[k] < closes[k - 1]) down += bars[k].v || 0; } return down ? up / down : null; })(),
    }];
  });
}

// deno-lint-ignore no-explicit-any
export async function loadBars(db: any, symbol: string, from: string): Promise<Bar[]> {
  const out: Bar[] = [];
  for (let page = 0; page < 6; page++) {
    const { data, error } = await db.from("daily_bars").select("d,c,h,v").eq("symbol", symbol).gte("d", from).order("d").range(page * 1000, page * 1000 + 999);
    if (error || !data?.length) break;
    for (const b of data) if (typeof b.c === "number" && b.c > 0) out.push(b);
    if (data.length < 1000) break;
  }
  return out;
}
