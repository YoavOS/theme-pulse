// The Fundamentals "Earnings call" tab: what management said on the latest call (summary, positives and
// negatives, quotes, the guidance it gave and how the last guidance turned out), what analysts asked,
// the call's tone, which topics are new / recurring / dropped over the last calls, and the company's own KPIs.
// Data: Equibles (free plan), loaded only when this tab opens and cached on the server for days.
import { useState } from "react";
import { Loader2 } from "lucide-react";
import type { LensPayload } from "@/lib/lens/types";
import { equiblesGap, useEquibles, type Brief, type GuidanceItem, type Kpi, type Question, type ThemeHistory, type Transcript } from "@/lib/equibles";
import { Panel, SectionHead } from "./LensUI";
import { useT } from "./TabHeroes";
import { AutoTerms } from "./Term";

const UP = "hsl(var(--up))", DOWN = "hsl(var(--down))";

function fmtValue(v: number | null | undefined, unit = "") {
  if (v == null) return "—";
  if (/percent/i.test(unit)) return `${v}%`;
  if (/share/i.test(unit)) return `$${v.toFixed(2)}`;
  if (/usd/i.test(unit)) return Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(0)}M` : `$${v}`;
  return String(v);
}
const range = (g: { low?: number | null; high?: number | null; unit?: string }) =>
  g.low != null && g.high != null && g.low !== g.high ? `${fmtValue(g.low, g.unit)} – ${fmtValue(g.high, g.unit)}` : fmtValue(g.low ?? g.high, g.unit);

export default function EarningsCallView({ p }: { p: LensPayload }) {
  const { he, t } = useT();
  const q = useEquibles(p.symbol, ["briefs", "insights", "themes", "questions", "kpis", "transcript"]);
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={14} className="animate-spin" />{t("Reading the latest earnings call…", "קריאת שיחת הוועידה האחרונה…")}</p>;
  if (q.isError || !q.data?.data) return <Panel><p className="text-sm text-muted-foreground">{t("The earnings-call data couldn't be loaded right now.", "לא ניתן היה לטעון כעת את נתוני שיחת הוועידה.")}</p></Panel>;
  const { data } = q.data, status = q.data.status ?? {};
  const brief = data.briefs?.data?.[0];
  const insight = data.insights?.data?.[0];
  const questions = data.questions?.data ?? [];
  const kpis = (data.kpis?.data ?? []).filter((k) => (k.points ?? []).some((pt) => pt.value != null));
  return (
    <div className="space-y-4">
      <section className="space-y-3">
        <SectionHead id="call-brief" title={brief ? t(`What management said · Q${brief.fiscalQuarter} ${brief.fiscalYear} call`, `מה ההנהלה אמרה · שיחת רבעון ${brief.fiscalQuarter} ${brief.fiscalYear}`) : t("What management said", "מה ההנהלה אמרה")}
          subtitle={brief ? t(`Earnings call on ${brief.callDate.slice(0, 10)}, summarized by Equibles from the transcript.`, `שיחת הוועידה מ־${brief.callDate.slice(0, 10)}, בסיכום של Equibles מתוך התמליל.`) : undefined} />
        {!brief ? <Panel><p className="text-sm text-muted-foreground">{equiblesGap(status.briefs, he)}</p></Panel> : <>
          <Panel>
            {brief.tldr && <p className="text-[15px] leading-relaxed">{brief.tldr}</p>}
            {brief.narrativeShift && <p className="mt-3 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm"><span className="font-medium text-primary">{t("What changed in the story: ", "מה השתנה בסיפור: ")}</span>{brief.narrativeShift}</p>}
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <PointList title={t("Positives", "חיובי")} color={UP} items={brief.bullish ?? []} />
              <PointList title={t("Concerns", "מדאיג")} color={DOWN} items={brief.bearish ?? []} />
            </div>
          </Panel>
          {(brief.quotes?.length ?? 0) > 0 && <Panel eyebrow={t("In their own words", "במילים שלהם")}>
            <div className="space-y-3">{brief.quotes!.slice(0, 4).map((x, i) => <blockquote key={i} className="border-s-2 border-primary/50 ps-3 text-sm leading-relaxed" dir="ltr">
              “{x.text}”<footer className="mt-1 text-xs text-muted-foreground">— {x.speakerName}{x.speakerRole ? `, ${x.speakerRole}` : ""}</footer></blockquote>)}</div>
          </Panel>}
          <Guidance brief={brief} />
        </>}
      </section>

      <section className="space-y-3">
        <SectionHead id="call-questions" title={t("What analysts asked", "מה האנליסטים שאלו")}
          subtitle={t("The questions on the call show what worries or excites the people who follow the company most closely.", "השאלות בשיחה מראות מה מדאיג או מלהיב את מי שעוקבים אחרי החברה הכי מקרוב.")} />
        {questions.length ? <Panel><ol className="space-y-3">{questions.map((x) => <QuestionRow key={x.number} q={x} answer={answerOf(x, data.transcript)} />)}</ol></Panel>
          : <Panel><p className="text-sm text-muted-foreground">{status.questions === "no call" || !brief ? t("No call transcript on file.", "אין תמליל שיחה.") : equiblesGap(status.questions, he)}</p></Panel>}
      </section>

      <section className="space-y-3">
        <SectionHead id="call-topics" title={t("Topics over time", "נושאים לאורך זמן")}
          subtitle={t("What management talked about on each call: a dot means the topic came up, bigger = more mentions, color = tone.", "על מה ההנהלה דיברה בכל שיחה: נקודה = הנושא עלה, גדולה יותר = יותר אזכורים, צבע = טון.")} />
        {insight && <Panel>
          <div className="flex flex-wrap gap-6 text-sm">
            <Score label={t("Tone of the latest call", "הטון בשיחה האחרונה")} value={insight.toneScore} scale="−100…100" hint={t("−100 = very cautious · 0 = neutral · +100 = very optimistic", "‎−100 = זהיר מאוד · 0 = ניטרלי · ‎+100 = אופטימי מאוד")} />
            <Score label={t("Hedging", "הסתייגויות")} value={insight.hedgingScore} scale="0…100" hint={t("How guarded the wording was (\"may\", \"uncertain\"): 0 = plain, 100 = heavily hedged", "כמה הניסוח היה מסויג (\"ייתכן\", \"לא ודאי\"): 0 = ישיר, 100 = מסויג מאוד")} />
          </div>
          {(insight.toneEvidence?.length ?? 0) > 0 && <ul className="mt-3 space-y-1 text-xs text-muted-foreground" dir="ltr">{insight.toneEvidence!.slice(0, 4).map((x, i) => <li key={i}>“{x}”</li>)}</ul>}
        </Panel>}
        {data.themes?.themes?.length ? <TopicGrid h={data.themes} /> : <Panel><p className="text-sm text-muted-foreground">{equiblesGap(status.themes, he)}</p></Panel>}
      </section>

      <section className="space-y-3">
        <SectionHead id="call-kpis" title={t("The company's own numbers", "המספרים של החברה עצמה")}
          subtitle={t("Figures the company highlights in its releases and calls (KPIs). \"Adjusted\" = the company's own measure, not standard accounting.", "נתונים שהחברה מדגישה בהודעות ובשיחות (KPI). \"מתואם\" = מדד של החברה, לא חשבונאות סטנדרטית.")} />
        {kpis.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{kpis.slice(0, 18).map((k) => <KpiCard key={k.name} k={k} />)}</div>
          : <Panel><p className="text-sm text-muted-foreground">{data.kpis?.note ?? equiblesGap(status.kpis, he)}</p></Panel>}
      </section>
      <p className="text-xs text-muted-foreground"><AutoTerms text={t("Source: Equibles (earnings-call transcripts, releases and SEC filings). Summaries are machine-made; the quotes are the exact words.", "מקור: Equibles (תמלילי שיחות, הודעות ודוחות SEC). הסיכומים ממוחשבים; הציטוטים הם המילים המדויקות.")} /></p>
    </div>
  );
}

function PointList({ title, color, items }: { title: string; color: string; items: string[] }) {
  if (!items.length) return null;
  return <div><p className="mb-2 text-sm font-medium" style={{ color }}>{title}</p>
    <ul className="space-y-2 text-sm leading-relaxed">{items.map((x, i) => <li key={i} className="flex gap-2"><span aria-hidden style={{ color }}>•</span><span dir="ltr">{x}</span></li>)}</ul></div>;
}

function Guidance({ brief }: { brief: Brief }) {
  const { t } = useT();
  const issued = (brief.guidanceComparison?.issuedAtCall ?? []).flatMap((g) => g.items ?? []);
  const checked = (brief.guidanceComparison?.reportedVsCompanyGuidance ?? []).map((r) => r.item);
  if (!issued.length && !checked.length) return null;
  const verdict = (g: GuidanceItem) => g.actualVerdict === "above" ? [t("beat the range", "מעל הטווח"), UP] : g.actualVerdict === "below" ? [t("missed the range", "מתחת לטווח"), DOWN]
    : g.actualVerdict === "within" ? [t("inside the range", "בתוך הטווח"), "currentColor"] : null;
  return <Panel eyebrow={t("Guidance", "תחזית החברה")}>
    {issued.length > 0 && <>
      <p className="text-sm font-medium">{t("What the company now expects", "מה החברה צופה עכשיו")}</p>
      <table className="mt-2 w-full text-sm" dir="ltr"><tbody>{issued.slice(0, 10).map((g, i) => <tr key={i} className="border-t border-border/50" title={g.quote}>
        <td className="py-1.5 pe-3">{g.metric}{g.basis ? <span className="text-xs text-muted-foreground"> · {g.basis === "Non-GAAP" ? "adjusted" : g.basis}</span> : null}</td>
        <td className="py-1.5 pe-3 text-xs text-muted-foreground">{g.period}</td>
        <td className="py-1.5 text-end font-mono">{range(g)}</td>
        <td className="py-1.5 ps-3 text-xs text-muted-foreground">{g.priorGuidanceRange ? `${t("was", "היה")} ${range({ ...g.priorGuidanceRange, unit: g.unit })}` : g.changeVsPrior ?? ""}</td>
      </tr>)}</tbody></table>
    </>}
    {checked.length > 0 && <>
      <p className="mt-4 text-sm font-medium">{t("How the previous guidance turned out", "איך התחזית הקודמת התממשה")}</p>
      <table className="mt-2 w-full text-sm" dir="ltr"><tbody>{checked.slice(0, 8).map((g, i) => {
        const v = verdict(g);
        return <tr key={i} className="border-t border-border/50" title={g.quote}>
          <td className="py-1.5 pe-3">{g.metric}{g.basis ? <span className="text-xs text-muted-foreground"> · {g.basis === "Non-GAAP" ? "adjusted" : g.basis}</span> : null}</td>
          <td className="py-1.5 pe-3 font-mono text-xs text-muted-foreground">{t("guided", "תחזית")} {range(g)}</td>
          <td className="py-1.5 text-end font-mono">{fmtValue(g.actual, g.unit)}</td>
          <td className="py-1.5 ps-3 text-xs" style={{ color: v?.[1] }}>{v?.[0] ?? ""}</td>
        </tr>;
      })}</tbody></table>
    </>}
    <p className="mt-2 text-xs text-muted-foreground">{t("Hover a row for the exact sentence it comes from.", "העבירו עכבר על שורה כדי לראות את המשפט המדויק.")}</p>
  </Panel>;
}

/** Management's reply to one analyst question: the non-analyst turns inside that exchange of the transcript. */
function answerOf(q: Question, transcript: Transcript | null | undefined): { who: string; text: string } | null {
  const turns = transcript?.data ?? [];
  if (q.startTurnIndex == null || !turns.length) return null;
  const end = Math.min(turns.length - 1, q.endTurnIndex ?? q.startTurnIndex + 4);
  const replies = turns.slice(q.startTurnIndex + 1, end + 1).filter((t) => t.text && !/analyst|operator/i.test(`${t.speakerRole ?? ""} ${t.speakerName ?? ""}`));
  if (!replies.length) return null;
  return { who: [...new Set(replies.map((t) => t.speakerRole || t.speakerName).filter(Boolean))].join(", "), text: replies.map((t) => t.text!.replace(/\s+/g, " ").trim()).join(" ") };
}

function QuestionRow({ q, answer }: { q: Question; answer: { who: string; text: string } | null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [openA, setOpenA] = useState(false);
  const text = q.question.replace(/\s+/g, " ").trim();
  const long = text.length > 260;
  return <li className="text-sm">
    <p className="text-xs text-muted-foreground">{q.analyst?.name ?? t("Analyst", "אנליסט")}{q.firm?.name ? ` · ${q.firm.name}` : ""}
      {q.answerers?.length ? ` → ${t("answered by", "התשובה:")} ${q.answerers.map((a) => a.role || a.name).filter(Boolean).join(", ")}` : ""}</p>
    <p className="mt-0.5 leading-relaxed" dir="ltr">{open || !long ? text : text.slice(0, 260) + "…"}
      {long && <button type="button" onClick={() => setOpen(!open)} className="ms-1 text-xs text-primary hover:underline">{open ? t("less", "פחות") : t("more", "עוד")}</button>}</p>
    {answer && <p className="mt-1 border-s-2 border-primary/40 ps-2 text-[13px] leading-relaxed text-muted-foreground" dir="ltr">
      <span className="font-medium text-foreground">{answer.who}: </span>{openA || answer.text.length <= 320 ? answer.text : answer.text.slice(0, 320) + "…"}
      {answer.text.length > 320 && <button type="button" onClick={() => setOpenA(!openA)} className="ms-1 text-xs text-primary hover:underline">{openA ? t("less", "פחות") : t("full answer", "התשובה המלאה")}</button>}</p>}
  </li>;
}

function Score({ label, value, hint, scale }: { label: string; value?: number | null; hint: string; scale: string }) {
  return <div title={hint}><p className="text-xs text-muted-foreground">{label}</p><p className="font-mono text-lg" dir="ltr">{value == null ? "—" : value > 0 && scale.startsWith("−") ? `+${value}` : value}<span className="ms-1 text-xs text-muted-foreground">({scale})</span></p>
    <p className="text-[11px] text-muted-foreground">{hint}</p></div>;
}

/** Rows = topics, columns = the last calls. Current topics first, then dropped ones. */
function TopicGrid({ h }: { h: ThemeHistory }) {
  const { t } = useT();
  const order = { new: 0, recurring: 1, unknown: 2, dropped: 3 } as const;
  const themes = [...h.themes].sort((a, b) => order[a.status] - order[b.status]).slice(0, 16);
  const max = Math.max(1, ...themes.flatMap((x) => x.entries.map((e) => e.mentionCount ?? 0)));
  const toneColor = (tone: string | null) => tone === "positive" ? UP : tone === "risk" || tone === "negative" ? DOWN : "hsl(var(--muted-foreground))";
  const word = { new: t("new", "חדש"), recurring: t("recurring", "חוזר"), dropped: t("dropped", "נעלם"), unknown: "" } as const;
  return <Panel><div className="overflow-x-auto"><table className="w-full min-w-[620px] text-xs" dir="ltr">
    <thead><tr className="text-muted-foreground"><th className="py-1 text-start font-normal">{t("Topic", "נושא")}</th>
      {h.calls.map((c) => <th key={`${c.fiscalYear}${c.fiscalQuarter}`} className="px-1 py-1 text-center font-normal">Q{c.fiscalQuarter} '{String(c.fiscalYear).slice(2)}</th>)}</tr></thead>
    <tbody>{themes.map((x) => <tr key={x.name} className="border-t border-border/40">
      <td className="py-1.5 pe-2"><span className={x.status === "dropped" ? "text-muted-foreground" : ""}>{x.name}</span>
        {word[x.status] && <span className="ms-1.5 text-[11px] text-muted-foreground">· {word[x.status]}</span>}</td>
      {h.calls.map((c) => {
        const e = x.entries.find((en) => en.fiscalYear === c.fiscalYear && en.fiscalQuarter === c.fiscalQuarter);
        const n = e?.mentionCount ?? 0, r = n ? 3 + 7 * Math.sqrt(n / max) : 0;
        return <td key={`${c.fiscalYear}${c.fiscalQuarter}`} className="px-1 py-1 text-center" title={n ? `${n} mentions · ${e?.tone ?? ""}` : ""}>
          {n ? <svg width={22} height={22} className="mx-auto" aria-hidden><circle cx={11} cy={11} r={r} fill={toneColor(e?.tone ?? null)} opacity={0.8} /></svg> : <span className="text-muted-foreground/40">·</span>}</td>;
      })}
    </tr>)}</tbody></table></div>
    <p className="mt-2 text-xs text-muted-foreground">{t("Blue = positive, pink = a risk, grey = neutral. Topic names are written fresh for each call, so a renamed topic can show as new.", "כחול = חיובי, ורוד = סיכון, אפור = ניטרלי. שמות הנושאים נכתבים מחדש בכל שיחה, ולכן נושא ששמו השתנה יכול להופיע כחדש.")}</p>
  </Panel>;
}

function KpiCard({ k }: { k: Kpi }) {
  const { t } = useT();
  const quarterly = (k.points ?? []).filter((pt) => pt.value != null && !pt.isAnnual);
  const pts = (quarterly.length >= 2 ? quarterly : (k.points ?? []).filter((pt) => pt.value != null)).slice(-8);
  const vals = pts.map((pt) => pt.value!);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const path = vals.map((v, i) => `${i ? "L" : "M"} ${(i / Math.max(1, vals.length - 1)) * 120} ${28 - ((v - lo) / span) * 24}`).join(" ");
  const last = pts.at(-1);
  return <div className="rounded-xl border border-border/70 bg-card/40 p-3" title={last?.sourceQuote}>
    <p className="line-clamp-2 text-xs text-muted-foreground" dir="ltr">{k.name}{k.isNonGaap ? ` · ${t("adjusted", "מתואם")}` : ""}</p>
    <div className="mt-1 flex items-end justify-between gap-2">
      <div><p className="font-mono text-lg" dir="ltr">{last?.valueFormatted ?? k.latestValueFormatted ?? "—"}</p>
        <p className="text-[11px] text-muted-foreground" dir="ltr">{last?.periodLabel ?? k.latestPeriodText}
          {k.yoYPercent != null && <span style={{ color: k.yoYPercent >= 0 ? UP : DOWN }}> · {k.yoYPercent >= 0 ? "+" : "−"}{Math.abs(k.yoYPercent).toFixed(1)}% {t("y/y", "שנתי")}</span>}</p></div>
      {vals.length >= 2 && <svg width={120} height={30} aria-hidden><path d={path} fill="none" stroke="hsl(var(--primary))" strokeWidth={1.6} /></svg>}
    </div>
    {pts.length >= 2 && <p className="mt-1 truncate text-[11px] text-muted-foreground" dir="ltr">{pts.map((pt) => pt.periodLabel.replace(/Three Months Ended /, "")).slice(-4).join(" · ")}</p>}
  </div>;
}
