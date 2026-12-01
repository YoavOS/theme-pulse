import { useEffect, useMemo, useState } from "react";
import type { LensPayload } from "@/lib/lens/types";
import { glass, type GlassFact, type Lean } from "@/lib/lens/glass";
import { Panel, SectionHead } from "./LensUI";
import { AutoTerms } from "./Term";
import { useT } from "./TabHeroes";
import { factChart, type FactChart } from "@/lib/lens/glassSeries";
import { FactChartView } from "./GlassCharts";
import { useProvenOne } from "@/hooks/useProvenStrength";

const FULL = "hsl(199 85% 62%)", EMPTY = "hsl(30 90% 60%)";
const VOTE_KEY = (s: string) => `glass-votes:${s}`;

/** A glass of water, filled to `level` (0–1). `mine` draws a second, dashed waterline. */
function Glass({ level, mine, size = 150 }: { level: number; mine?: number | null; size?: number }) {
  const top = 20, bottom = 180, h = bottom - top;
  const wy = bottom - h * Math.max(0.03, Math.min(1, level));
  const my = mine == null ? null : bottom - h * Math.max(0.03, Math.min(1, mine));
  const left = (y: number) => 30 + ((y - top) / h) * 12, right = (y: number) => 130 - ((y - top) / h) * 12;
  return (
    <svg viewBox="0 0 160 200" width={size} height={size * 1.25} role="img" aria-label={`Glass ${Math.round(level * 100)}% full`}>
      <defs><clipPath id="glass-in"><path d={`M30 ${top} L130 ${top} L118 ${bottom} L42 ${bottom} Z`} /></clipPath></defs>
      <g clipPath="url(#glass-in)">
        <rect x="0" y={wy} width="160" height={bottom - wy} fill={FULL} opacity=".35" style={{ transition: "y .6s ease, height .6s ease" }} />
        <path d={`M0 ${wy} Q 40 ${wy - 4} 80 ${wy} T 160 ${wy}`} stroke={FULL} strokeWidth="2.5" fill="none" style={{ transition: "d .6s ease" }} />
      </g>
      {my != null && <line x1={left(my)} x2={right(my)} y1={my} y2={my} stroke="hsl(var(--foreground))" strokeWidth="2" strokeDasharray="5 4" />}
      <path d={`M30 ${top} L42 ${bottom} L118 ${bottom} L130 ${top}`} fill="none" stroke="hsl(var(--foreground))" strokeOpacity=".7" strokeWidth="3" strokeLinejoin="round" />
      <line x1={left(top + h / 2) - 4} x2={left(top + h / 2) + 6} y1={top + h / 2} y2={top + h / 2} stroke="hsl(var(--muted-foreground))" />
      <text x="80" y="196" textAnchor="middle" fontSize="13" fill="hsl(var(--muted-foreground))">{Math.round(level * 100)}%</text>
    </svg>
  );
}

const leanTone: Record<Lean, string> = { full: FULL, empty: EMPTY, balanced: "hsl(var(--muted-foreground))" };

function FactCard({ f, vote, onVote, chart }: { f: GlassFact; vote: Lean | null; onVote: (v: Lean | null) => void; chart: FactChart | null }) {
  const { t, he } = useT();
  const leanLabel = { full: t("Leans half full", "נוטה לחצי מלאה"), empty: t("Leans half empty", "נוטה לחצי ריקה"), balanced: f.weight ? t("Balanced", "מאוזן") : t("Context", "הקשר") }[f.lean];
  const side = (which: "full" | "empty") => {
    const on = vote === which, c = which === "full" ? FULL : EMPTY;
    return (
      <button onClick={() => onVote(on ? null : which)} aria-pressed={on}
        className={`group rounded-lg border p-3 text-start transition-colors ${on ? "ring-1" : "hover:bg-muted/30"}`}
        style={{ borderColor: on ? c : "hsl(var(--border))", background: on ? `color-mix(in srgb, ${c} 10%, transparent)` : undefined, ["--tw-ring-color" as string]: c }}>
        <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide" style={{ color: c }}>
          {which === "full" ? "● " + t("Half full", "חצי מלאה") : "○ " + t("Half empty", "חצי ריקה")}
          <span className="ms-auto text-[10px] font-normal normal-case text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">{on ? t("your pick — click to clear", "הבחירה שלך — לחיצה לביטול") : t("I find this more convincing", "זה משכנע אותי יותר")}</span>
        </p>
        <p className="text-sm leading-relaxed"><AutoTerms text={which === "full" ? f.full : f.empty} /></p>
      </button>
    );
  };
  return (
    <section className="rounded-xl border border-border bg-card/40 p-4">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold"><AutoTerms text={f.title} /></h3>
        <span className="font-mono text-lg">{f.figure}</span>
        {f.compare && <span className="text-xs text-muted-foreground"><AutoTerms text={f.compare} /></span>}
        <span className="ms-auto rounded-full border px-2 py-0.5 text-[11px]" style={{ color: leanTone[f.lean], borderColor: leanTone[f.lean] }} title={f.why}>{leanLabel}</span>
      </div>
      <div className={chart ? "grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" : ""}>
        {chart && <FactChartView c={chart} he={he} />}
        <div className={`grid gap-2 ${chart ? "content-start" : "md:grid-cols-2"}`}>{side("full")}{side("empty")}</div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground"><span className="font-semibold text-foreground/80">{t("What would settle it: ", "מה יכריע: ")}</span><AutoTerms text={f.settle} /></p>
    </section>
  );
}

/** "Half full · Half empty" — the same facts read by an optimist and a pessimist (Damodaran: narrative and numbers). */
export default function GlassView({ p }: { p: LensPayload }) {
  const { he, t } = useT();
  const g = useMemo(() => glass(p, he), [p, he]);
  // ten years of returns, margins and capital turnover (the same record as the Company story's track record)
  const proven = useProvenOne(p.symbol);
  const years = proven.row?.series ?? null, hurdle = proven.row?.hurdle ?? null;
  const charts = useMemo(() => Object.fromEntries(g.facts.map((f) => [f.key, factChart(p, f.key, years, hurdle, he)])), [g, p, years, hurdle, he]);
  const [votes, setVotes] = useState<Record<string, Lean>>({});
  useEffect(() => { try { setVotes(JSON.parse(localStorage.getItem(VOTE_KEY(p.symbol)) ?? "{}")); } catch { setVotes({}); } }, [p.symbol]);
  const vote = (key: string, v: Lean | null) => setVotes((cur) => {
    const next = { ...cur }; if (v) next[key] = v; else delete next[key];
    try { localStorage.setItem(VOTE_KEY(p.symbol), JSON.stringify(next)); } catch { /* per-browser only */ }
    return next;
  });
  const scored = g.facts.filter((f) => f.weight > 0);
  const voted = scored.filter((f) => votes[f.key]);
  const mine = voted.length ? voted.reduce((s, f) => s + f.weight * (votes[f.key] === "full" ? 1 : 0), 0) / voted.reduce((s, f) => s + f.weight, 0) : null;
  const disagree = voted.filter((f) => f.lean !== "balanced" && votes[f.key] !== f.lean);

  if (!g.facts.length) return <p className="py-10 text-sm text-muted-foreground">{t("Not enough numbers in the filings to build both stories for this company.", "אין מספיק מספרים בדוחות כדי לבנות את שני הסיפורים לחברה הזו.")}</p>;

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-2xl border border-border bg-card/40">
        <div className="grid items-center gap-6 p-5 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">{t("Half full · Half empty", "חצי מלאה · חצי ריקה")}</p>
            <h2 className="text-2xl font-semibold leading-tight">{t(`Same numbers, two stories: ${p.company ?? p.symbol}`, `אותם מספרים, שני סיפורים: ${p.company ?? p.symbol}`)}</h2>
            <p className="text-[15px] leading-relaxed"><AutoTerms text={g.verdict} /></p>
            <p className="text-sm leading-relaxed text-muted-foreground"><AutoTerms text={t(
              "An optimist and a pessimist can read the very same facts and reach very different values. Damodaran's lesson is that a value is a story backed by numbers: neither reading is 'right' by default. Your job is to test each story against the evidence — and to notice which one you want to believe.",
              "אופטימיסט ופסימיסט יכולים לקרוא בדיוק את אותן עובדות ולהגיע לשווי שונה מאוד. השיעור של דמודרן הוא ששווי הוא סיפור שמגובה במספרים: אף קריאה לא 'נכונה' מראש. התפקיד שלך הוא לבחון כל סיפור מול הראיות — ולשים לב באיזה מהם את/ה רוצה להאמין.")} /></p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <span style={{ color: FULL }}>● {g.fullCount} {t("lean half full", "נוטות לחצי מלאה")}</span>
              <span style={{ color: EMPTY }}>○ {g.emptyCount} {t("lean half empty", "נוטות לחצי ריקה")}</span>
              <span className="text-muted-foreground">{g.balancedCount} {t("balanced", "מאוזנות")}</span>
            </div>
          </div>
          <div className="flex items-end gap-6 justify-self-center">
            <figure className="text-center"><Glass level={g.level} /><figcaption className="text-xs text-muted-foreground">{t("What the numbers say", "מה המספרים אומרים")}</figcaption></figure>
            <figure className="text-center"><Glass level={mine ?? 0.5} mine={mine} size={110} /><figcaption className="text-xs text-muted-foreground">{mine == null ? t("Your glass — pick a side below", "הכוס שלך — בוחרים צד למטה") : t(`Your glass · ${voted.length} of ${scored.length} picked`, `הכוס שלך · ${voted.length} מתוך ${scored.length}`)}</figcaption></figure>
          </div>
        </div>
        {disagree.length > 0 && <p className="border-t border-border/70 bg-muted/20 px-5 py-2 text-xs"><AutoTerms text={t(
          `You side against the numbers on ${disagree.map((f) => f.title.toLowerCase()).join(", ")}. That's allowed — but it's where your story needs the most evidence.`,
          `בחרת נגד המספרים ב: ${disagree.map((f) => f.title).join(", ")}. זה לגיטימי — אבל שם הסיפור שלך צריך הכי הרבה ראיות.`)} /></p>}
      </section>

      <SectionHead title={t("Fact by fact", "עובדה אחרי עובדה")} subtitle={t("Each fact with its history on the left and both readings beside it. The badge shows which way the number leans (hover it for the rule); click the reading you find more convincing to fill your own glass.", "כל עובדה עם ההיסטוריה שלה ושתי הקריאות לידה. התג מראה לאן המספר נוטה (מעבירים עליו את העכבר לכלל); לוחצים על הקריאה המשכנעת יותר כדי למלא את הכוס שלך.")} />
      <div className="space-y-3">{g.facts.map((f) => <FactCard key={f.key} f={f} chart={charts[f.key] ?? null} vote={votes[f.key] ?? null} onVote={(v) => vote(f.key, v)} />)}</div>

      <SectionHead title={t("Test the optimist's story: possible, plausible, probable", "בוחנים את הסיפור האופטימי: אפשרי, סביר, צפוי")} subtitle={t("Damodaran's three questions for any story — the higher the bar, the more evidence it needs.", "שלוש השאלות של דמודרן לכל סיפור — ככל שהרף גבוה יותר, נדרשות יותר ראיות.")} />
      <div className="grid gap-4 md:grid-cols-3">
        {[
          [t("Possible", "אפשרי"), t("Could it happen at all? Most optimistic stories pass — a big market, a better product. Passing this test says almost nothing.", "האם זה יכול לקרות בכלל? רוב הסיפורים האופטימיים עוברים — שוק גדול, מוצר טוב יותר. לעבור את המבחן הזה כמעט לא אומר כלום.")],
          [t("Plausible", "סביר"), t("Does the company have what it takes — the margins, the returns on capital, the cash — shown in the facts above? Look for full-leaning rows on margins, returns and cash.", "האם יש לחברה את מה שצריך — המרווחים, התשואה על ההון, המזומן — שמופיעים בעובדות למעלה? מחפשים שורות שנוטות למלאה במרווחים, בתשואה ובמזומן.")],
          [t("Probable", "צפוי"), t("Is it already happening in the numbers, quarter after quarter? Only a probable story should be priced in — check the price row against the growth actually delivered.", "האם זה כבר קורה במספרים, רבעון אחרי רבעון? רק סיפור צפוי צריך להיות מתומחר — בודקים את שורת המחיר מול הצמיחה שסופקה בפועל.")],
        ].map(([h, body], i) => <Panel key={i} title={`${i + 1} · ${h}`}><p className="text-sm leading-relaxed"><AutoTerms text={body} /></p></Panel>)}
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        {t("The leaning rules are fixed and shown on each badge; they read the company's filings and the industry's cost of capital, not opinions. Damodaran doesn't use a glass himself — it's this app's picture of his idea that the same numbers support different stories. Read the originals: ", "כללי הנטייה קבועים ומוצגים על כל תג; הם קוראים את הדוחות של החברה ואת עלות ההון של הענף, לא דעות. דמודרן עצמו לא משתמש בכוס — זו התמונה של האפליקציה לרעיון שלו שאותם מספרים תומכים בסיפורים שונים. המקורות: ")}
        <a className="underline underline-offset-2 hover:text-primary" href="https://aswathdamodaran.blogspot.com/2014/07/possible-plausible-and-probable-big.html" target="_blank" rel="noreferrer">{t("Possible, Plausible and Probable (Damodaran, 2014)", "אפשרי, סביר וצפוי (דמודרן, 2014)")}</a>{" · "}
        <a className="underline underline-offset-2 hover:text-primary" href="https://abovethecrowd.com/2014/07/11/how-to-miss-by-a-mile-an-alternative-look-at-ubers-potential-market-size/" target="_blank" rel="noreferrer">{t("Bill Gurley's opposite reading of the same company (2014)", "הקריאה ההפוכה של ביל גרלי לאותה חברה (2014)")}</a>{" · "}
        <a className="underline underline-offset-2 hover:text-primary" href="https://pages.stern.nyu.edu/~adamodar/pdfiles/eqnotes/narrativeandnumbers.pdf" target="_blank" rel="noreferrer">{t("Narrative and Numbers (notes)", "סיפור ומספרים (הערות)")}</a>
      </p>
    </div>
  );
}
