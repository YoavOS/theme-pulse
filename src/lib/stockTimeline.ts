import type { Bars, PastReport } from "@/lib/portfolio/engine";
import type { SmartStock } from "@/lib/whoIsBehind";

/**
 * One stock's story in time order: earnings and how the stock reacted, insider buys and sells,
 * planned sales, fund counts each quarter, analyst changes, company announcements (8-K) and
 * big swings in short interest — each with how the stock has done since. Pure; tested.
 */
export type EventKind = "earnings" | "insider" | "funds" | "analyst" | "filing" | "shorts";
export interface TimelineEvent { date: string; kind: EventKind; tone: "up" | "down" | "flat"; title: string; detail?: string; since: number | null; url?: string | null }

const money = (v: number) => { const a = Math.abs(v); return (a >= 1e9 ? `$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `$${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `$${Math.round(a / 1e3)}K` : `$${Math.round(a)}`); };
const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`);

/** % change from the close on or after `date` to the last close. */
export function sinceDate(bars: Bars | null, date: string): number | null {
  if (!bars?.c.length) return null;
  const i = bars.d.findIndex((d) => d >= date);
  if (i < 0) return null;
  return (bars.c[bars.c.length - 1] / bars.c[i] - 1) * 100;
}

export function buildTimeline(s: SmartStock | null, reports: PastReport[], bars: Bars | null, today: string, months = 12): TimelineEvent[] {
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - months * 30.5 * 864e5).toISOString().slice(0, 10);
  const ev: TimelineEvent[] = [];
  const add = (e: Omit<TimelineEvent, "since">) => { if (e.date >= from && e.date <= today) ev.push({ ...e, since: sinceDate(bars, e.date) }); };

  for (const r of reports) {
    const beat = r.epsSurprisePct, move = r.gapPct ?? r.dayPct;
    add({ date: r.reactionDate ?? r.date, kind: "earnings", tone: move == null ? "flat" : move > 0 ? "up" : "down",
      title: `Earnings: EPS ${beat == null ? "reported" : beat >= 0 ? `beat by ${beat.toFixed(0)}%` : `missed by ${Math.abs(beat).toFixed(0)}%`}${r.revSurprisePct != null ? `, sales ${r.revSurprisePct >= 0 ? "beat" : "missed"} by ${Math.abs(r.revSurprisePct).toFixed(1)}%` : ""}`,
      detail: move != null ? `the stock gapped ${pct(r.gapPct)} and closed the day ${pct(r.dayPct)}` : undefined });
  }
  const p = s?.parts;
  // insider trades, one line per person, day and side
  const g = new Map<string, { date: string; name: string; role: string | null; side: "buy" | "sell"; value: number; plan: boolean; n: number; pct: number | null }>();
  for (const t of p?.insiders?.data.trades ?? []) {
    const k = `${t.date}|${t.name}|${t.side}`, x = g.get(k) ?? { date: t.date, name: t.name, role: t.role, side: t.side, value: 0, plan: true, n: 0, pct: null };
    x.value += t.value ?? 0; x.plan = x.plan && t.plan; x.n++;
    if (t.posPct != null) x.pct = (x.pct ?? 0) + t.posPct;
    g.set(k, x);
  }
  for (const x of g.values()) add({ date: x.date, kind: "insider", tone: x.side === "buy" ? "up" : x.plan ? "flat" : "down",
    title: `${x.name}${x.role ? ` (${x.role})` : ""} ${x.side === "buy" ? "bought" : "sold"} ${money(x.value)}${x.pct != null ? ` — ${x.pct < 1 ? "under 1" : Math.round(x.pct)}% ${x.side === "buy" ? "added to" : "of"} their shares` : ""}`, detail: x.side === "sell" ? (x.plan ? "a sale planned months ahead (10b5-1)" : "not a pre-planned sale") : "with their own money, on the open market" });
  for (const x of p?.insiders?.data.proposed ?? []) add({ date: x.filed, kind: "insider", tone: "flat", title: `${x.name} filed to sell${x.value ? ` about ${money(x.value)}` : ""}`, detail: "notice of a planned sale (Form 144)" });
  // fund counts by quarter (reported up to 45 days later; dated by the quarter end)
  const q = p?.owners?.data.quarters ?? [];
  q.forEach((x, i) => {
    if (!i || x.funds == null || q[i - 1].funds == null) return;
    const ch = (x.funds / q[i - 1].funds! - 1) * 100;
    add({ date: x.date, kind: "funds", tone: ch >= 2 ? "up" : ch <= -2 ? "down" : "flat", title: `${x.funds.toLocaleString("en-US")} funds held it at the quarter's end (${pct(ch)})`, detail: "from 13F filings, published up to 45 days later" });
  });
  for (const a of p?.analysts?.data.recent ?? []) {
    const act = (a.action ?? "").toLowerCase();
    if (!/up|down|init/.test(act)) continue;
    add({ date: a.date, kind: "analyst", tone: /up/.test(act) ? "up" : /down/.test(act) ? "down" : "flat", title: `${a.firm} ${/up/.test(act) ? "upgraded" : /down/.test(act) ? "downgraded" : "started covering"}${a.grade ? ` to ${a.grade}` : ""}` });
  }
  for (const e of p?.events?.data ?? []) {
    if (/financial_statements|exhibits/i.test(e.category)) continue;
    add({ date: e.date, kind: "filing", tone: "flat", title: (e.detail ?? e.category).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), detail: e.text ? e.text.slice(0, 180) + (e.text.length > 180 ? "…" : "") : undefined, url: e.url });
  }
  const h = p?.shorts?.data.history ?? [];
  h.forEach((x, i) => {
    if (!i) return;
    const ch = (x.shares / h[i - 1].shares - 1) * 100;
    if (Math.abs(ch) < 20) return;
    add({ date: x.date, kind: "shorts", tone: ch > 0 ? "down" : "up", title: `Short interest ${ch > 0 ? "jumped" : "fell"} ${Math.abs(ch).toFixed(0)}%`, detail: `${x.shares.toLocaleString("en-US")} shares short${x.daysToCover != null ? `, ${x.daysToCover.toFixed(1)} days to cover` : ""}` });
  });
  return ev.sort((a, b) => b.date.localeCompare(a.date));
}
