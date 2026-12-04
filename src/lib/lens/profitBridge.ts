/**
 * Why net profit can be ABOVE operating profit — and a check that it is explained wherever it shows.
 * Operating profit is what the core business earns. Below it come other income/expense (interest on cash,
 * investment gains, debt costs) and tax. Net profit beats operating profit only when those add profit:
 * more other income than costs, or a tax BENEFIT (the tax line adds money instead of taking it).
 * Both are outside the core business and often don't repeat.
 */
type Row = { revenue?: number | null; operating?: number | null; net?: number | null; pretax?: number | null; tax?: number | null };
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(Math.abs(n)).replace(/\.0(?=[KMBT]?$)/, "");

export interface Bridge { other: number | null; taxBenefit: number | null; unexplained: number | null }

/** null when net profit is not above operating profit (nothing to explain). */
export function profitBridge(r: Row | null | undefined): Bridge | null {
  if (!r || !num(r.operating) || !num(r.net)) return null;
  const scale = Math.max(Math.abs(r.revenue ?? 0), Math.abs(r.operating), Math.abs(r.net), 1);
  if (r.net - r.operating <= scale * 0.001) return null;
  const other = num(r.pretax) ? r.pretax - r.operating : null;
  const taxBenefit = num(r.tax) && r.tax < 0 ? -r.tax : null;
  const pretax = num(r.pretax) ? r.pretax : null;
  // what pretax and tax don't account for (minority interests, discontinued operations…)
  const unexplained = pretax != null && num(r.tax) ? r.net - (pretax - r.tax) : null;
  return { other, taxBenefit, unexplained: unexplained != null && Math.abs(unexplained) > scale * 0.002 ? unexplained : null };
}

/** One plain sentence, or null. `when` e.g. "Over the last 12 months" / "This quarter". */
export function profitBridgeText(r: Row | null | undefined, he: boolean, when: { en: string; he: string }): string | null {
  const b = profitBridge(r);
  if (!b) return null;
  const parts: string[] = [];
  if (b.other != null && b.other > 0) parts.push(he ? `${money(b.other)} של הכנסות אחרות (ריבית על מזומן, רווחי השקעות וכדומה)` : `${money(b.other)} of other income (interest on cash, investment gains and similar)`);
  if (b.taxBenefit != null) parts.push(he ? `הטבת מס של ${money(b.taxBenefit)} (שורת המס הוסיפה רווח במקום להוריד)` : `a tax benefit of ${money(b.taxBenefit)} (the tax line added profit instead of taking it)`);
  if (b.unexplained != null && b.unexplained > 0) parts.push(he ? `${money(b.unexplained)} מסעיפים נוספים מתחת לרווח התפעולי (למשל פעילות שהופסקה)` : `${money(b.unexplained)} from other items below operating profit (for example discontinued operations)`);
  const why = parts.length ? parts.join(he ? " ו" : " and ")
    : he ? "סעיפים מתחת לרווח התפעולי (ריבית, רווחי השקעות או הטבת מס)" : "items below operating profit (interest, investment gains or a tax benefit)";
  return he
    ? `${when.he}, הרווח הנקי גבוה מהרווח התפעולי. הסיבה: ${why}. אלה לא מגיעים מהעסק עצמו ולעיתים קרובות לא חוזרים — הרווח התפעולי מראה טוב יותר כמה העסק מרוויח.`
    : `${when.en}, net profit is above operating profit. The reason: ${why}. These don't come from the business itself and often don't repeat — operating profit shows better what the business earns.`;
}
