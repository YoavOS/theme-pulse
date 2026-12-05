import type { SmartStock } from "@/lib/whoIsBehind";
import { adjacentFundQuarters, fundOwnership } from "../../supabase/functions/_shared/smartParse";

/**
 * The "I" and "S" of CAN SLIM, from data the app now has:
 *   I — institutional sponsorship: funds holding more of the company, more buying than selling, owned but not crowded.
 *   S — supply and demand: how many shares trade freely (float), is the company shrinking or growing its share
 *       count, and how much of the float is sold short.
 * Each check passes, fails, or is shown for information. Pure; tested.
 */
export type CheckStatus = "pass" | "fail" | "neutral";
export interface Check { key: string; group: "I" | "S"; label: string; status: CheckStatus; value: string; why: string }

const fmt = (v: number) => Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);

export function demandSupply(s: SmartStock | null, yearShares: (number | null)[]): Check[] {
  const out: Check[] = [];
  const o = s?.parts.owners?.data, sp = s?.sponsorship, sh = s?.parts.shorts?.data;
  // I1 — shares held by funds (falls back to the number of funds when share counts are missing)
  const q = o?.quarters ?? [], last = q.at(-1), prev = q.at(-2);
  const consecutive = !!last && !!prev && adjacentFundQuarters(prev.date,last.date);
  if (o?.sharesChangePct != null && consecutive) {
    const c = o.sharesChangePct, n = last?.funds != null && prev?.funds ? (last.funds / prev.funds - 1) * 100 : null;
    out.push({ key: "funds-shares", group: "I", label: "Funds reported more shares than a quarter ago", status: c >= 2 ? "pass" : c <= -2 ? "fail" : "neutral",
      value: `${c >= 0 ? "+" : "−"}${Math.abs(c).toFixed(1)}% shares held${n != null ? ` · funds ${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}%` : ""}`,
      why: "O'Neil looked for growing institutional sponsorship. What counts is how many shares funds hold together, not how many funds there are: many small new funds can hide big ones selling." });
  }
  const ch = consecutive && last?.funds != null && prev?.funds ? (last.funds / prev.funds - 1) * 100 : sp?.filer_count != null && sp.filer_delta != null && sp.filer_count - sp.filer_delta > 0 ? (sp.filer_delta / (sp.filer_count - sp.filer_delta)) * 100 : null;
  const funds = last?.funds ?? sp?.filer_count ?? null;
  if (ch != null && o?.sharesChangePct == null) out.push({ key: "funds-trend", group: "I", label: "More funds own it than a quarter ago", status: ch >= 2 ? "pass" : ch <= -3 ? "fail" : "neutral",
    value: `${ch >= 0 ? "+" : "−"}${Math.abs(ch).toFixed(1)}%${funds != null ? ` (${funds.toLocaleString("en-US")} funds)` : ""}`,
    why: "O'Neil looked for a rising number of institutional owners in recent quarters: big buyers are what push leaders higher." });
  // I2 — buyers vs sellers
  if (o?.totalBuyers != null && o.totalSellers != null && o.totalBuyers + o.totalSellers > 0) {
    const r = o.totalBuyers / Math.max(1, o.totalSellers);
    out.push({ key: "buyers", group: "I", label: "More funds added than cut", status: r >= 1.1 ? "pass" : r <= 0.8 ? "fail" : "neutral",
      value: `${o.totalBuyers.toLocaleString("en-US")} added · ${o.totalSellers.toLocaleString("en-US")} cut`, why: "Counts every fund that changed its position last quarter." });
  }
  // I3 — owned, not crowded
  const inst = fundOwnership(o,sp?.inst_own_pct);
  if (inst != null) out.push({ key: "owned", group: "I", label: "Owned by funds, but not crowded", status: inst >= 25 && inst <= 90 ? "pass" : inst < 10 ? "fail" : "neutral",
    value: `${Math.round(inst)}% of shares`, why: "Some sponsorship is needed; when nearly every share is already in funds there are few new buyers left, and selling by a few can weigh on it." });
  // S1 — float size (information)
  if (sh?.float != null) out.push({ key: "float", group: "S", label: "Shares that trade freely (float)", status: "neutral",
    value: `${fmt(sh.float)}${sh.floatPct != null ? ` (${sh.floatPct.toFixed(0)}% of all shares)` : ""}`,
    why: sh.float < 50e6 ? "A small float: fewer shares to absorb buying, so moves can be fast in both directions." : sh.float > 1e9 ? "A very large float: big moves need very heavy buying." : "A middle-sized float." });
  // S2 — share count trend (buybacks vs dilution), from the annual reports
  const ys = yearShares.filter((x): x is number => x != null && x > 0);
  if (ys.length >= 2) {
    const a = ys[ys.length - 2], b = ys[ys.length - 1], c3 = ys.length >= 4 ? ys[ys.length - 4] : null;
    const y1 = (b / a - 1) * 100, y3 = c3 ? (b / c3 - 1) * 100 : null;
    out.push({ key: "shares", group: "S", label: "Share count not growing", status: y1 <= 0.5 ? "pass" : y1 >= 4 ? "fail" : "neutral",
      value: `${y1 >= 0 ? "+" : "−"}${Math.abs(y1).toFixed(1)}% last year${y3 != null ? `, ${y3 >= 0 ? "+" : "−"}${Math.abs(y3).toFixed(0)}% over 3 years` : ""}`,
      why: "Buybacks shrink the supply of shares (good for each owner); issuing many new shares dilutes it." });
  }
  // S3 — short interest (information, and a warning when heavy)
  const sPct = sh?.pctFloat ?? sp?.short_pct ?? null;
  if (sPct != null) out.push({ key: "short", group: "S", label: "Short interest", status: sPct >= 20 ? "fail" : "neutral",
    value: `${sPct.toFixed(1)}% of float${sh?.history.at(-1)?.daysToCover != null ? `, ${sh!.history.at(-1)!.daysToCover!.toFixed(1)} days to cover` : sp?.days_to_cover != null ? `, ${sp.days_to_cover.toFixed(1)} days to cover` : ""}`,
    why: sPct >= 20 ? "Very heavily shorted: either fuel for a squeeze if it keeps rising, or a sign that informed sellers see trouble." : "Short sellers are a small part of the float." });
  return out;
}
