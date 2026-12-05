import { adjacentFundQuarters, fundOwnership, type Analysts, type CallBrief, type FilingEvent, type Insiders, type OptionsView, type Owners, type Shorts, type DarkLevel } from "../../supabase/functions/_shared/smartParse";

/**
 * "Who's behind it" — turns the smart-money parts of one stock into a few plain sentences:
 * what funds, insiders, short sellers, options traders, the dark pool and analysts are doing,
 * each with the numbers behind it. Pure, so it is tested in whoIsBehind.test.ts.
 */
export type Tone = "up" | "down" | "watch" | "flat";
export interface Finding { area: "funds" | "insiders" | "shorts" | "options" | "dark" | "analysts" | "call" | "events"; tone: Tone; short: string; text: string; asOf: string | null }
export interface SmartPart<T> { data: T; fetchedAt: string; stale?: boolean }
export interface SponsorshipRow {
  symbol: string; filer_count: number | null; filer_delta: number | null; inst_own_pct: number | null; short_pct: number | null; days_to_cover: number | null;
  insider_score: number | null; net_insider_buy: number | null; quarter_end: string | null; short_date: string | null;
}
export interface SmartStock {
  ok: boolean; symbol: string;
  parts: {
    owners?: SmartPart<Owners> | null; insiders?: SmartPart<Insiders> | null; shorts?: SmartPart<Shorts> | null;
    options?: SmartPart<{ vol: OptionsView | null; dark: { from: string | null; to: string | null; levels: DarkLevel[] } | null }> | null;
    analysts?: SmartPart<Analysts> | null; brief?: SmartPart<CallBrief | { none: true }> | null; events?: SmartPart<FilingEvent[]> | null;
  };
  sponsorship: SponsorshipRow | null;
  shortLatest: { settlement_date: string; short_interest: number; days_to_cover: number | null } | null;
  keys?: Record<string, boolean>;
}

const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
export const money = (v: number) => { const a = Math.abs(v); return (v < 0 ? "−" : "") + (a >= 1e9 ? `$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `$${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `$${Math.round(a / 1e3)}K` : `$${Math.round(a)}`); };
const pct = (v: number, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`;
export const shortDate = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");
const human = (s: string) => s.replace(/_/g, " ").replace(/\band\b/g, "&");

function funds(o: Owners | null | undefined, sp: SponsorshipRow | null): Finding | null {
  const q = o?.quarters ?? [];
  const last = q.at(-1), prev = q.at(-2), first = q.length >= 3 ? q[0] : null;
  if (last?.funds != null && prev?.funds && adjacentFundQuarters(prev.date,last.date)) {
    const cnt = (last.funds / prev.funds - 1) * 100;
    const held = o!.sharesChangePct ?? (last.shares != null && prev.shares ? (last.shares / prev.shares - 1) * 100 : null);
    const heldYr = first?.shares && last.shares != null ? (last.shares / first.shares - 1) * 100 : null;
    const b = o!.totalBuyers, s = o!.totalSellers;
    const basis = held ?? cnt;
    const tone: Tone = basis >= 1.5 && (held != null || b == null || s == null || b >= s) ? "up" : basis <= -1.5 ? "down" : "flat";
    const heldTxt = held != null ? `Funds together held ${Math.abs(held).toFixed(1)}% ${held >= 0 ? "more" : "fewer"} shares than the quarter before${heldYr != null ? ` (${Math.abs(heldYr) < 0.5 ? "about the same as" : `${pct(heldYr, 0)} vs`} ${q.length - 1} quarters ago)` : ""}. ` : "";
    const countTxt = ` The number of funds holding it: ${n0(last.funds)} (${pct(cnt)}).${b != null && s != null && b + s > 0 ? ` ${n0(b)} added shares and ${n0(s)} cut or sold out.` : ""}`;
    const diverge = held != null && Math.sign(held) !== Math.sign(cnt) && Math.abs(held) >= 1 && Math.abs(cnt) >= 1
      ? ` ${cnt > 0 ? "More funds reported positions while aggregate shares fell" : "Fewer funds reported positions while aggregate shares rose"}.` : "";
    return {
      area: "funds", tone, asOf: last.date,
      short: held == null ? (tone === "up" ? "more funds reported positions" : tone === "down" ? "fewer funds reported positions" : "filer count steady")
        : tone === "up" ? "funds reported more shares" : tone === "down" ? "funds reported fewer shares" : "reported fund shares steady",
      text: `${heldTxt}${countTxt.trimStart()}${diverge} (Fund reports arrive up to 45 days after the quarter ends.)`,
    };
  }
  if (last?.funds != null) return { area:"funds", tone:"flat", asOf:last.date, short:"latest reported fund count",
    text:`${n0(last.funds)} funds reported holding shares for the latest available quarter. Quarter-over-quarter change requires filings from two consecutive quarters.` };
  if (sp?.filer_count != null && sp.filer_delta != null) {
    const inst = fundOwnership(null,sp.inst_own_pct);
    const ch = sp.filer_count - sp.filer_delta > 0 ? (sp.filer_delta / (sp.filer_count - sp.filer_delta)) * 100 : null;
    const tone: Tone = ch != null && ch > 2 ? "up" : ch != null && ch < -2 ? "down" : "flat";
    return { area: "funds", tone, asOf: sp.quarter_end, short: tone === "up" ? "more funds own it" : tone === "down" ? "fewer funds own it" : "fund count steady",
      text: `${inst != null ? `Reported institutional holdings were about ${Math.round(inst)}% of shares outstanding. ` : ""}${n0(sp.filer_count)} funds held it on ${shortDate(sp.quarter_end)}, ${sp.filer_delta >= 0 ? "+" : "−"}${n0(Math.abs(sp.filer_delta))} vs the quarter before${ch != null ? ` (${pct(ch)})` : ""}. Open the stock's details for how many shares they hold together.` };
  }
  return null;
}

/** A sale this big a part of someone's holding is worth noticing; smaller ones are usually diversification or taxes. */
export const BIG_PART = 10;
const ofHolding = (p: number | null) => (p == null ? "" : p < 1 ? "under 1% of their shares" : `${p.toFixed(0)}% of their shares`);

function insiders(i: Insiders | null | undefined, today: string): Finding | null {
  if (!i) return null;
  const since = new Date(Date.parse(today) - 90 * 864e5).toISOString().slice(0, 10);
  const recent = i.trades.filter((t) => t.date >= since);
  const sells = recent.filter((t) => t.side === "sell"), buys = recent.filter((t) => t.side === "buy");
  const people = i.people90 ?? [];
  const notices = i.proposed.filter((p) => p.filed >= new Date(Date.parse(today) - 30 * 864e5).toISOString().slice(0, 10));
  const parts: string[] = [];
  const buyers = people.filter((p) => p.side === "buy"), sellers = people.filter((p) => p.side === "sell");
  if (buys.length) {
    const top = buyers[0];
    parts.push(`${i.buyers90} insider${i.buyers90 === 1 ? "" : "s"} bought ${money(i.buyValue90)} with their own money in the last 90 days${top ? ` — ${top.name}${top.role ? ` (${top.role})` : ""} ${money(top.value)}${top.pctOfHolding != null ? `, adding ${top.pctOfHolding.toFixed(0)}% to their shares` : ""}` : ""}.`);
  }
  // sales judged by how much of each seller's holding they sold, and whether it was pre-planned
  const bigUnplanned = sellers.filter((p) => p.plannedShare < 0.5 && (p.pctOfHolding ?? 0) >= BIG_PART);
  const bigPlanned = sellers.filter((p) => p.plannedShare >= 0.5 && (p.pctOfHolding ?? 0) >= BIG_PART);
  if (sells.length) {
    const lines = sellers.slice(0, 3).map((p) => `${p.name}${p.role ? ` (${p.role})` : ""} ${money(p.value)}${p.pctOfHolding != null ? `, ${ofHolding(p.pctOfHolding)}` : ""}${p.plannedShare >= 0.5 ? ", planned ahead" : ""}`);
    const known = sellers.filter((p) => p.pctOfHolding != null);
    const summary = !known.length ? "" : bigUnplanned.length ? ` ${bigUnplanned.length === 1 ? "One" : bigUnplanned.length} sold ${BIG_PART}%+ of their shares outside a pre-set plan — that's the kind of sale worth noticing.`
      : bigPlanned.length ? ` The larger sales were planned months ahead (10b5-1), so they say little about the outlook.` : ` Each sale was a small part of the seller's holding — routine selling (taxes, diversifying), not a clear warning.`;
    parts.push(`${i.sellers90} insider${i.sellers90 === 1 ? "" : "s"} sold ${money(i.sellValue90)} in the last 90 days: ${lines.join("; ")}${sellers.length > 3 ? "; …" : ""}.${summary}`);
  }
  if (notices.length) parts.push(`${notices.length} notice${notices.length === 1 ? "" : "s"} of planned sales filed in the last 30 days${notices[0].value ? ` (largest ${money(Math.max(...notices.map((p) => p.value ?? 0)))})` : ""}.`);
  if (!parts.length) return { area: "insiders", tone: "flat", asOf: today, short: "insiders quiet", text: "No open-market insider buying or selling in the last 90 days." };
  // without holdings (older saved data) fall back to dollars
  const planned = sells.filter((t) => t.plan).reduce((s, t) => s + (t.value ?? 0), 0), unplannedSell = i.sellValue90 - planned;
  const sellWorry = people.length ? bigUnplanned.length > 0 : unplannedSell > 0;
  const tone: Tone = buys.length && (!sellWorry || i.buyValue90 >= unplannedSell) ? "up" : sellWorry && !buys.length ? "down" : "flat";
  return {
    area: "insiders", tone, asOf: recent[0]?.date ?? today,
    short: tone === "up" ? (i.buyers90 >= 2 ? "several insiders buying" : "an insider is buying") : tone === "down" ? "an insider sold a big part" : buys.length ? "insiders both buying and selling" : sells.length ? "insider sales are small or planned" : "insiders quiet",
    text: parts.join(" "),
  };
}

function shorts(s: Shorts | null | undefined, sp: SponsorshipRow | null, latest: SmartStock["shortLatest"]): Finding | null {
  const last = s?.history.at(-1);
  if (last) {
    const pf = s!.pctFloat, ch = s!.changePct, dtc = last.daysToCover;
    const high = (pf ?? 0) >= 15 || (dtc ?? 0) >= 7;
    const tone: Tone = high ? "watch" : ch != null && ch <= -10 ? "up" : ch != null && ch >= 20 ? "down" : "flat";
    const what = high ? " That is a lot: if the price keeps rising, short sellers buying back can add fuel; if it falls, they are being proven right." : "";
    return {
      area: "shorts", tone, asOf: last.date,
      short: high ? "heavily shorted" : tone === "up" ? "shorts covering" : tone === "down" ? "shorts adding" : pf != null && pf < 3 ? "few shorts" : "normal short interest",
      text: `${n0(last.shares)} shares sold short on ${shortDate(last.date)}${pf != null ? ` — ${pf.toFixed(1)}% of the shares that trade freely` : ""}${dtc != null ? `, ${dtc.toFixed(1)} days of normal volume to buy them back` : ""}${ch != null ? `; ${pct(ch, 0)} since the count two weeks before` : ""}.${what}`,
    };
  }
  if (sp?.short_pct != null) return { area: "shorts", tone: sp.short_pct >= 15 ? "watch" : "flat", asOf: sp.short_date, short: sp.short_pct >= 15 ? "heavily shorted" : "normal short interest", text: `${sp.short_pct.toFixed(1)}% of the shares sold short on ${shortDate(sp.short_date)}${sp.days_to_cover != null ? `, ${sp.days_to_cover.toFixed(1)} days to cover` : ""}.` };
  if (latest) return { area: "shorts", tone: "flat", asOf: latest.settlement_date, short: "short interest", text: `${n0(latest.short_interest)} shares sold short on ${shortDate(latest.settlement_date)}${latest.days_to_cover != null ? `, ${latest.days_to_cover.toFixed(1)} days to cover` : ""}.` };
  return null;
}

function options(v: OptionsView | null | undefined): Finding | null {
  if (!v || v.expectedMovePct == null) return null;
  const rank = v.ivRank;
  const cheap = rank != null && rank < 25, rich = rank != null && rank > 75;
  return {
    area: "options", tone: rich ? "watch" : "flat", asOf: v.date,
    short: rich ? "options pricing a big move" : cheap ? "options calm" : "options normal",
    text: `Options price a move of about ±${v.expectedMovePct.toFixed(1)}%${v.expectedMoveExpiry ? ` by ${shortDate(v.expectedMoveExpiry)}` : ""}.${v.earningsMovePct != null ? ` Around the next report they price ±${v.earningsMovePct.toFixed(1)}%.` : ""}${rank != null ? ` Option prices are ${rich ? "high" : cheap ? "low" : "in the middle"} compared with their own past year (IV rank ${Math.round(rank)} of 100)${rich ? " — traders expect something" : ""}.` : ""}${v.realized20 != null && v.iv30 != null && Math.abs(v.realized20 - v.iv30) > v.iv30 * 0.25 ? ` Lately the stock has swung ${v.realized20 > v.iv30 ? "more" : "less"} than options expect (${Math.round(v.realized20)}% vs ${Math.round(v.iv30)}% yearly volatility).` : ""}`,
  };
}

function dark(d: { from: string | null; to: string | null; levels: DarkLevel[] } | null | undefined, price: number | null): Finding | null {
  const top = d?.levels?.slice().sort((a, b) => b.notional - a.notional)[0];
  if (!top) return null;
  const dist = price ? (top.price / price - 1) * 100 : top.distancePct;
  const where = dist == null ? "" : Math.abs(dist) < 1 ? " — right at the current price" : ` — ${Math.abs(dist).toFixed(1)}% ${dist > 0 ? "above" : "below"} the current price`;
  return {
    area: "dark", tone: "flat", asOf: d!.to,
    short: `big off-exchange volume at ${top.price.toFixed(2)}`,
    text: `The most off-exchange (dark pool) money in the last few weeks changed hands near ${top.price.toFixed(2)}${where}: ${money(top.notional)}${top.share != null ? `, ${Math.round(top.share * 100)}% of all of it` : ""}. Large players often defend or sell into such prices, so they tend to act as support or resistance.`,
  };
}

function analysts(a: Analysts | null | undefined, price: number | null, today: string): Finding | null {
  if (!a || a.buy + a.hold + a.sell === 0) return null;
  const tot = a.buy + a.hold + a.sell;
  const up = a.targetMedian != null && price ? (a.targetMedian / price - 1) * 100 : null;
  const month = new Date(Date.parse(today) - 30 * 864e5).toISOString().slice(0, 10);
  const recent = a.recent.filter((g) => g.date >= month);
  const ups = recent.filter((g) => /up/i.test(g.action ?? "")).length, downs = recent.filter((g) => /down/i.test(g.action ?? "")).length;
  return {
    area: "analysts", tone: ups > downs ? "up" : downs > ups ? "down" : "flat", asOf: recent[0]?.date ?? null,
    short: ups > downs ? "analysts upgrading" : downs > ups ? "analysts downgrading" : `${Math.round((a.buy / tot) * 100)}% of analysts positive`,
    text: `${tot} analysts: ${a.buy} positive, ${a.hold} neutral, ${a.sell} negative.${a.targetMedian != null ? ` Their middle price target is ${a.targetMedian.toFixed(2)}${up != null ? ` (${pct(up, 0)} from here)` : ""}.` : ""}${recent.length ? ` In the last 30 days: ${ups} upgrade${ups === 1 ? "" : "s"}, ${downs} downgrade${downs === 1 ? "" : "s"}, ${recent.length - ups - downs} kept their view.` : ""} Analysts tend to follow the price more than lead it.`,
  };
}

function call(b: CallBrief | { none: true } | null | undefined): Finding | null {
  if (!b || "none" in b || !b.tldr) return null;
  const tone: Tone = b.tone != null && b.tone >= 60 ? "up" : b.tone != null && b.tone < 40 ? "down" : "flat";
  return {
    area: "call", tone, asOf: b.callDate,
    short: tone === "up" ? "confident last call" : tone === "down" ? "cautious last call" : "last call mixed",
    text: `Last earnings call${b.fiscalQuarter ? ` (Q${b.fiscalQuarter} ${b.fiscalYear})` : ""}: ${b.tldr}${b.tone != null ? ` Management sounded ${tone === "up" ? "confident" : tone === "down" ? "cautious" : "balanced"} (tone ${Math.round(b.tone)} of 100${b.hedging != null ? `, hedging ${Math.round(b.hedging)}` : ""}).` : ""}`,
  };
}

const QUIET = /financial_statements|exhibits|other/i;
function events(e: FilingEvent[] | null | undefined, today: string): Finding | null {
  const month = new Date(Date.parse(today) - 30 * 864e5).toISOString().slice(0, 10);
  const recent = (e ?? []).filter((x) => x.date >= month && !QUIET.test(x.category));
  if (!recent.length) return null;
  const kinds = [...new Set(recent.map((x) => human(x.detail ?? x.category)))].slice(0, 4);
  return { area: "events", tone: "flat", asOf: recent[0].date, short: `${recent.length} company filing${recent.length === 1 ? "" : "s"} this month`, text: `Official company filings in the last 30 days: ${kinds.join(", ")}.` };
}

/** Every finding that has data, most decision-relevant first. */
export function findings(s: SmartStock | null, price: number | null, today = new Date().toISOString().slice(0, 10)): Finding[] {
  if (!s) return [];
  const p = s.parts;
  const opt = p.options?.data;
  return [
    funds(p.owners?.data, s.sponsorship),
    insiders(p.insiders?.data, today),
    shorts(p.shorts?.data, s.sponsorship, s.shortLatest),
    options(opt?.vol),
    dark(opt?.dark, price),
    analysts(p.analysts?.data, price, today),
    call(p.brief?.data),
    events(p.events?.data, today),
  ].filter((f): f is Finding => !!f);
}

/** One sentence across all of it: "Funds are adding, an insider is buying, few shorts." */
export function headline(f: Finding[]): string | null {
  const key = f.filter((x) => ["funds", "insiders", "shorts", "options"].includes(x.area));
  if (!key.length) return null;
  const s = key.map((x) => x.short).join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1) + ".";
}
