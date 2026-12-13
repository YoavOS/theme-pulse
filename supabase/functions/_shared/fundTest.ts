// Backtest helper for the "funds + technicals" watchlist idea: for a batch of symbols, the technical state on
// each test date (rebuilt from saved daily bars) and the forward returns after it. Fund data is joined by the caller.

export type Bar = { d: string; c: number; h: number; l: number; v: number };
export type TechRow = {
  symbol: string; date: string;
  rsScore: number | null;       // IBD-style weighted 3/6/9/12-month return (ranked into 1–99 by the caller)
  aboveEmas: boolean;           // close above the 21 and 50 EMAs
  uptrend: boolean;             // 50 EMA above the 200 EMA
  offHigh: number | null;       // % below the 52-week high
  fwd21: number | null; fwd63: number | null; fwd126: number | null; // % return over the next 21 / 63 / 126 sessions
  avgVol: number | null;        // average daily volume over the quarter before the date
  upDownVol: number | null;     // up-day volume ÷ down-day volume over the 50 sessions before the date
  accDist: number | null;       // accumulation days − distribution days in the last 25 sessions (up/down on above-average volume)
  pocketPivot: boolean;         // in the last 10 sessions: an up day on volume above every down day's volume of the 10 before it
  tight: number | null;         // last 15 sessions' close range as % of price (low = tight)
  dryUp: number | null;         // last 10 sessions' average volume ÷ 50-session average (low = quiet)
  ext21: number | null;         // % above the 21 EMA (extension)
  rsLineHigh: boolean;          // stock ÷ SPY ratio at a 52-week high
  ret3m: number | null;         // prior 3-month return
  win20: number | null;         // within 63 sessions: 1 if the high reached +20% before the low hit −8%, 0 if −8% came first or neither
  win10: number | null;         // same with +10% / −5%
  stopOut: number | null;       // 1 if the low hit −8% within 63 sessions
  atrPct: number | null;        // 14-session average true range as % of price
  rMult: number | null;         // volatility-sized trade: stop = 1.5×ATR (4–12%), target = 3× the stop; +3 / −1 / or the 63-session result in R
};

const emaSeries = (closes: number[], n: number) => {
  const k = 2 / (n + 1), out: number[] = [];
  closes.forEach((c, i) => out.push(i ? c * k + out[i - 1] * (1 - k) : c));
  return out;
};
const ret = (a: number | undefined, b: number | undefined) => a && b ? (b / a - 1) * 100 : null;

/** Technical state on (or right after) each date, and what happened next. Pure. */
export function techAt(symbol: string, bars: Bar[], dates: string[], spy?: Map<string, number>): TechRow[] {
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
      fwd126: i + 126 < bars.length ? ret(c, closes[i + 126]) : null,
      avgVol: (() => { const v = bars.slice(i - 63, i).map((b) => b.v).filter((x) => x > 0); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; })(),
      upDownVol: (() => { let up = 0, down = 0; for (let k = i - 49; k <= i; k++) { if (closes[k] > closes[k - 1]) up += bars[k].v || 0; else if (closes[k] < closes[k - 1]) down += bars[k].v || 0; } return down ? up / down : null; })(),
      accDist: (() => {
        let n = 0;
        for (let k = i - 24; k <= i; k++) {
          const avg = bars.slice(k - 50, k).reduce((a, b) => a + (b.v || 0), 0) / 50;
          if (!avg || (bars[k].v || 0) <= avg) continue;
          if (closes[k] > closes[k - 1]) n++; else if (closes[k] < closes[k - 1]) n--;
        }
        return n;
      })(),
      pocketPivot: (() => {
        for (let k = i - 9; k <= i; k++) {
          if (closes[k] <= closes[k - 1]) continue;
          const downMax = Math.max(0, ...bars.slice(k - 10, k).filter((_, j) => closes[k - 10 + j] < closes[k - 11 + j]).map((b) => b.v || 0));
          if (downMax && (bars[k].v || 0) > downMax && closes[k] > e50[k]) return true;
        }
        return false;
      })(),
      tight: (() => { const w = closes.slice(i - 14, i + 1); return (Math.max(...w) - Math.min(...w)) / c * 100; })(),
      dryUp: (() => { const a = bars.slice(i - 9, i + 1).reduce((x, b) => x + (b.v || 0), 0) / 10, b50 = bars.slice(i - 49, i + 1).reduce((x, b) => x + (b.v || 0), 0) / 50; return b50 ? a / b50 : null; })(),
      ext21: (c / e21[i] - 1) * 100,
      rsLineHigh: (() => {
        if (!spy) return false;
        const ratio = (k: number) => { const sp = spy.get(bars[k].d); return sp ? closes[k] / sp : null; };
        const now = ratio(i); if (now == null) return false;
        let max = 0; for (let k = i - 251; k < i; k++) { const r = ratio(k); if (r != null && r > max) max = r; }
        return now >= max;
      })(),
      ret3m: r(63),
      ...(() => {
        // a trade from the close: which comes first within 63 sessions, the profit target or the stop? (a day touching both counts as the stop)
        const race = (up: number, down: number) => {
          if (i + 1 >= bars.length) return null;
          for (let k = i + 1; k <= Math.min(i + 63, bars.length - 1); k++) {
            if ((bars[k].l || bars[k].c) <= c * (1 - down / 100)) return 0;
            if ((bars[k].h || bars[k].c) >= c * (1 + up / 100)) return 1;
          }
          return i + 63 < bars.length ? 0 : null;
        };
        let stop: number | null = i + 63 < bars.length ? 0 : null;
        for (let k = i + 1; k <= Math.min(i + 63, bars.length - 1); k++) if ((bars[k].l || bars[k].c) <= c * 0.92) { stop = 1; break; }
        // volatility-sized trade
        let tr = 0; for (let k = i - 13; k <= i; k++) tr += Math.max(bars[k].h || bars[k].c, closes[k - 1]) - Math.min(bars[k].l || bars[k].c, closes[k - 1]);
        const atrPct = tr / 14 / c * 100;
        const risk = Math.min(12, Math.max(4, 1.5 * atrPct));
        let rMult: number | null = null;
        if (i + 1 < bars.length) {
          for (let k = i + 1; k <= Math.min(i + 63, bars.length - 1); k++) {
            if ((bars[k].l || bars[k].c) <= c * (1 - risk / 100)) { rMult = -1; break; }
            if ((bars[k].h || bars[k].c) >= c * (1 + 3 * risk / 100)) { rMult = 3; break; }
          }
          if (rMult == null && i + 63 < bars.length) rMult = (closes[i + 63] / c - 1) * 100 / risk;
        }
        return { win20: race(20, 8), win10: race(10, 5), stopOut: stop, atrPct, rMult };
      })(),
    }];
  });
}

// deno-lint-ignore no-explicit-any
export async function loadBars(db: any, symbol: string, from: string): Promise<Bar[]> {
  const out: Bar[] = [];
  for (let page = 0; page < 6; page++) {
    const { data, error } = await db.from("daily_bars").select("d,c,h,l,v").eq("symbol", symbol).gte("d", from).order("d").range(page * 1000, page * 1000 + 999);
    if (error || !data?.length) break;
    for (const b of data) if (typeof b.c === "number" && b.c > 0) out.push(b);
    if (data.length < 1000) break;
  }
  return out;
}
