import { useState } from "react";
import { Loader2, Send, Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { supabase } from "@/integrations/supabase/client";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { StatementPeriod } from "../../../supabase/functions/_shared/financialStatements";
import { chartQuarters, quarterSurprise, type QuarterReport } from "@/lib/quarterConsensus";
import type { EarningsAnalysisContext } from "@/lib/earningsAnalysis";

type Msg = { role: "user" | "assistant"; content: string; sources?: { label: string; url: string }[] };
// explicit sign + word: small models misread a bare "15.9%" as a drop
const g = (a: number | null | undefined, b: number | null | undefined) => {
  if (a == null || b == null || !(b > 0)) return "—";
  const pct = (a / b - 1) * 100;
  return `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}% (${pct > 0.05 ? "UP" : pct < -0.05 ? "DOWN" : "flat"})`;
};
const n = (v: number | null | undefined) => v == null ? "—" : Math.abs(v) >= 1000 ? String(Math.round(v)) : String(Math.round(v * 1000) / 1000);

/** The numbers the AI may use: the last 9 quarters per metric, with growth and estimates already worked out. */
export function resultsFacts(periods: StatementPeriod[], reports: QuarterReport[] = []): string {
  const q = periods.filter((p) => p.kind === "quarter").sort((a, b) => a.end.localeCompare(b.end));
  const hist = new Map(chartQuarters(periods, reports).map((h) => [h.id, h.report]));
  // One line per metric (oldest → newest) with the latest changes worked out. A wide table made small models
  // read the wrong column (e.g. net profit's growth reported as operating profit's).
  const recent = q.slice(-9);
  const money = (v: number | null | undefined) => v == null ? "—" : `${v < 0 ? "−" : ""}$${Math.abs(v) >= 1e9 ? (Math.abs(v) / 1e9).toFixed(2) + "B" : (Math.abs(v) / 1e6).toFixed(1) + "M"}`;
  const eps = (v: number | null | undefined) => v == null ? "—" : `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(2)}`;
  const metric = (name: string, get: (p: StatementPeriod) => number | null | undefined, fmt: (v: number | null | undefined) => string, next: string) => {
    if (!recent.some((p) => get(p) != null)) return `${name}: not reported.`;
    const last = recent[recent.length - 1], i = q.indexOf(last);
    return `${name} (quarters oldest → newest): ${recent.map((p) => `${p.end.slice(0, 7)} ${fmt(get(p))}`).join(" · ")}. `
      + `Latest ${last.end}: ${g(get(last), q[i - 1] ? get(q[i - 1]) : null)} vs previous quarter, ${g(get(last), q[i - 4] ? get(q[i - 4]) : null)} vs a year earlier. Next quarter: ${next}`;
  };
  const noForecast = "no analyst estimate exists; if the company gave guidance for it (or for the margin), it is in the EARNINGS CALL and TRANSCRIPT sections.";
  const providerRows = recent.map((p) => ({ p, rs: quarterSurprise("revenue", hist.get(p.id)), es: quarterSurprise("dilutedEPS", hist.get(p.id)) }));
  const rows = [
    metric("Revenue", (p) => p.revenue, money, "see NEXT QUARTER above."),
    metric("Gross profit", (p) => p.gross, money, noForecast),
    metric("Operating profit", (p) => p.operating, money, noForecast),
    metric("Pre-tax profit", (p) => p.pretax, money, noForecast),
    metric("Income tax (negative = tax benefit)", (p) => p.tax, money, noForecast),
    metric("Net profit", (p) => p.net, money, noForecast),
    metric("Operating cash flow", (p) => p.ocf, money, noForecast),
    metric("Capital spending", (p) => p.capex, money, noForecast),
    metric("Diluted EPS as filed (GAAP)", (p) => p.dilutedEPS, eps, "analysts estimate the ADJUSTED EPS instead; see NEXT QUARTER above."),
    providerRows.some((r) => r.es?.estimate != null || r.es?.actual != null)
      ? `Adjusted EPS (data provider): ${providerRows.map(({ p, es }) => `${p.end.slice(0, 7)} estimate ${eps(es?.estimate)} / actual ${eps(es?.actual)}`).join(" · ")}.` : "",
    providerRows.some((r) => r.rs?.estimate != null)
      ? `Revenue vs analyst estimate: ${providerRows.map(({ p, rs }) => `${p.end.slice(0, 7)} estimate ${money(rs?.estimate)} / actual ${money(rs?.actual ?? p.revenue)}`).join(" · ")}.` : "",
  ].filter(Boolean);
  const ttm = periods.find((p) => p.kind === "ttm");
  // The quarter that hasn't been reported yet: what analysts expect, compared with the right quarters
  const last = q[q.length - 1], yearAgo = q[q.length - 4];
  const adjusted = (p: StatementPeriod | undefined) => p ? quarterSurprise("dilutedEPS", hist.get(p.id))?.actual ?? null : null;
  const pending = reports.filter((r) => !r.fiscalOnly && r.consensus && r.consensus.revenue.actual == null && r.consensus.eps.actual == null
    && (r.consensus.revenue.estimate != null || r.consensus.eps.estimate != null) && (!last || r.date > last.end))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 2);
  const next = pending.map((r) => {
    const rev = r.consensus!.revenue.estimate, eps = r.consensus!.eps.estimate;
    return `NEXT QUARTER (not reported yet; report expected ${r.date}${r.periodEnd ? `, quarter ending ${r.periodEnd}` : ""}; source ${r.consensus!.source}): `
      + `analyst revenue estimate ${n(rev)} = ${g(rev, last?.revenue)} vs the last reported quarter (${last?.end ?? "—"}: ${n(last?.revenue)}) and ${g(rev, yearAgo?.revenue)} vs the same quarter a year earlier (${yearAgo?.end ?? "—"}: ${n(yearAgo?.revenue)}); `
      + `analyst EPS estimate (adjusted) ${n(eps)} vs ${n(adjusted(last))} last quarter and ${n(adjusted(yearAgo))} a year earlier (provider adjusted actuals).`;
  });
  const later = reports.flatMap((r) => r.forecast && (!last || r.forecast.end > last.end) ? [r.forecast] : [])
    .sort((a, b) => a.end.localeCompare(b.end)).filter((f, i, all) => all.findIndex((x) => x.end.slice(0, 7) === f.end.slice(0, 7)) === i).slice(0, 4)
    .map((f) => `${f.end}: revenue ${n(f.values.revenue)}, EPS ${n(f.values.eps)} (${f.source})`);
  return [
    last ? `Latest REPORTED quarter: ${last.end}.` : "",
    ...(next.length ? next : ["NEXT QUARTER: no analyst estimate available."]),
    later.length ? "Later quarter analyst forecasts: " + later.join("; ") : "",
    "Analyst estimates exist only for revenue and adjusted EPS. Gross, operating and net profit and cash flow have no analyst estimate; the company's own guidance, if any, is in the EARNINGS CALL section. The app's \"filing baseline\" (median of the 4 previous quarters) is a yardstick for reported quarters only, never a forecast.",
    "",
    "REPORTED QUARTERS, one line per metric:",
    ...rows,
    ttm ? `Last 12 months: revenue ${money(ttm.revenue)}, operating profit ${money(ttm.operating)}, pre-tax ${money(ttm.pretax)}, tax ${money(ttm.tax)}, net profit ${money(ttm.net)}, operating cash flow ${money(ttm.ocf)}` : "",
  ].join("\n");
}

export function ResultsChat({ symbol, periods, reports, explain, onDeepAnalysis, he }: {
  symbol: string; periods: StatementPeriod[]; reports?: QuarterReport[]; he: boolean;
  explain: Omit<EarningsAnalysisContext, "symbol"> | null; onDeepAnalysis: (ctx: Omit<EarningsAnalysisContext, "symbol">) => void;
}) {
  const t = (en: string, h: string) => (he ? h : en);
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ideas = he
    ? ["למה הרווח הנקי שונה מהרווח התפעולי?", "האם הצמיחה בהכנסות מאיצה או מאטה?", "איך התוצאות האחרונות ביחס לצפי?", "האם הרווח הופך למזומן?"]
    : ["Why is net profit different from operating profit?", "Is revenue growth speeding up or slowing down?", "How did the latest results compare with what was expected?", "Is profit turning into cash?"];
  const ask = async (text: string) => {
    const q = text.trim(); if (!q || busy) return;
    const next = [...msgs, { role: "user" as const, content: q }];
    setMsgs(next); setInput(""); setBusy(true); setErr(null);
    try {
      const { data, error } = await supabase.functions.invoke("lens-results-chat", { body: { symbol, lang: he ? "he" : "en", facts: resultsFacts(periods, reports), messages: next } });
      if (error) throw new Error(error.message);
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
      const reply = data as { reply?: string; sources?: { label: string; url: string }[] };
      setMsgs([...next, { role: "assistant", content: reply?.reply || t("No answer came back.", "לא התקבלה תשובה."), sources: reply?.sources }]);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return <>
    <button type="button" onClick={() => setOpen(true)}
      className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs text-primary hover:bg-primary/20">
      <Sparkles size={13} aria-hidden="true" />{t("Ask AI about these results", "שאלו את הבינה המלאכותית על התוצאות")}
    </button>
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side={he ? "left" : "right"} className="flex w-full flex-col gap-3 sm:max-w-md" dir={he ? "rtl" : "ltr"}>
        <SheetHeader><SheetTitle className="flex items-center gap-2"><Sparkles size={16} className="text-primary" />{symbol} · {t("Ask about the results", "שאלות על התוצאות")}</SheetTitle></SheetHeader>
        <p className="text-xs text-muted-foreground">{t("Answers use the quarterly figures on this tab, revenue by business unit, the latest earnings call and release, and recent news (free AI). It explains; it doesn't give buy or sell advice.", "התשובות מבוססות על הנתונים הרבעוניים שבלשונית, ההכנסות לפי יחידה עסקית, שיחת הוועידה והודעת התוצאות האחרונות וחדשות אחרונות (בינה מלאכותית חינמית). ההסבר אינו המלצה לקנייה או מכירה.")}</p>
        {explain && <button type="button" onClick={() => { setOpen(false); onDeepAnalysis(explain); }}
          className="rounded-md border border-border px-2.5 py-1.5 text-start text-xs hover:border-primary/50">
          <b>{t("Deep analysis of the latest report", "ניתוח מעמיק של הדוח האחרון")}</b> · <bdi>{explain.reportDate}</bdi>
          <span className="block text-muted-foreground">{t("What drove the result and how the stock reacted, with sources.", "מה הניע את התוצאה ואיך המניה הגיבה, עם מקורות.")}</span>
        </button>}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto text-sm">
          {!msgs.length && <div className="flex flex-wrap gap-1.5">{ideas.map((i) => <button key={i} type="button" onClick={() => ask(i)} className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground hover:border-primary/50 hover:text-foreground">{i}</button>)}</div>}
          {msgs.map((m, i) => <div key={i} className={m.role === "user" ? "ms-8 rounded-lg bg-primary/15 px-3 py-2" : "me-4 rounded-lg bg-muted/40 px-3 py-2 leading-relaxed [&_li]:ms-4 [&_li]:list-disc [&_p]:mb-1.5"}>
            {m.role === "user" ? m.content : <><ReactMarkdown>{m.content}</ReactMarkdown>
              {m.sources?.map((src) => <a key={src.url} href={src.url} target="_blank" rel="noreferrer" className="mt-1 block text-[11px] text-primary hover:underline">{t("Source", "מקור")}: {src.label}</a>)}</>}</div>)}
          {busy && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 size={13} className="animate-spin" />{t("Thinking…", "התשובה בהכנה…")}</p>}
          {err && <p className="text-xs text-destructive">{err}</p>}
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(input); }}>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={t("Ask about revenue, profit, cash, EPS…", "שאלה על הכנסות, רווח, מזומן, רווח למניה…")}
            className="min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-sm" />
          <button type="submit" disabled={busy || !input.trim()} className="rounded-md bg-primary px-2.5 text-primary-foreground disabled:opacity-50" aria-label={t("Send", "שליחה")}><Send size={14} /></button>
        </form>
      </SheetContent>
    </Sheet>
  </>;
}
