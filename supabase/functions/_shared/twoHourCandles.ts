import { isTradingDay, marketCloseMinutes, nyNow } from "./usMarketDates.ts";

export type Price = { t: number; o: number; h: number; l: number; c: number; v: number };
export type Bars = { d: string[]; o: number[]; h: number[]; l: number[]; c: number[]; v: number[] };

export function regularTwoHour(prices: Price[]): Bars {
  const out: Bars = { d:[],o:[],h:[],l:[],c:[],v:[] };
  let lastTime = -1;
  const sessions = new Map<string, boolean>();
  for (const price of [...prices].sort((a,b) => a.t - b.t)) {
    if (![price.t,price.o,price.h,price.l,price.c,price.v].every(Number.isFinite) || price.t === lastTime) continue;
    lastTime = price.t;
    const {date,mins} = nyNow(new Date(price.t));
    if (!sessions.has(date)) sessions.set(date,isTradingDay(date));
    if (!sessions.get(date) || mins < 570 || mins >= marketCloseMinutes(date)) continue;
    const open = price.t - ((mins - 570) % 120) * 60_000;
    const key = new Date(open).toISOString();
    const i = out.d.length - 1;
    if (out.d[i] === key) {
      out.h[i] = Math.max(out.h[i],price.h);
      out.l[i] = Math.min(out.l[i],price.l);
      out.c[i] = price.c;
      out.v[i] += price.v;
    } else {
      out.d.push(key); out.o.push(price.o); out.h.push(price.h); out.l.push(price.l); out.c.push(price.c); out.v.push(price.v);
    }
  }
  return out;
}

