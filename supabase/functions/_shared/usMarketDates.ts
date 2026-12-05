/** NYSE full-day closures (2026–2027). Beyond that only weekends are known. */
export const NYSE_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
const addDays = (iso: string, n: number) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
export const isTradingDay = (iso: string) => {
  const date = new Date(iso + "T12:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return false;
  const day = date.getUTCDay();
  return day !== 0 && day !== 6 && !NYSE_HOLIDAYS.has(iso);
};
export function prevTradingDay(iso: string) { let d = addDays(iso, -1); while (!isTradingDay(d)) d = addDays(d, -1); return d; }
export function nextTradingDay(iso: string) { let d = addDays(iso, 1); while (!isTradingDay(d)) d = addDays(d, 1); return d; }

/** New York date and minutes after midnight. */
const NY_DATE_PARTS = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function nyNow(now = new Date()) {
  const p = Object.fromEntries(NY_DATE_PARTS.formatToParts(now).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, mins: +p.hour * 60 + +p.minute };
}
const NYSE_EARLY_CLOSES = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);
export const marketCloseMinutes = (iso: string) => NYSE_EARLY_CLOSES.has(iso) ? 780 : 960;

export function marketOpen(now = new Date()) { const n = nyNow(now); return isTradingDay(n.date) && n.mins >= 570 && n.mins < marketCloseMinutes(n.date); }
