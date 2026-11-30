import { useState, type PointerEvent } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";

type Band = "high" | "neutral" | "low";
type Report = { date: string; exposure: number; band: Band; percentile: number | null; change: number | null };
type ReturnStats = { n: number; median: number | null; up: number | null };
export type NaaimData = {
  source: "public" | "partner"; reports: Report[]; latest: Report; age: number; eligible: boolean; score: number;
  backtest: { band: Band; five: ReturnStats; twenty: ReturnStats }[];
};

const palette = { high: "#f27985", neutral: "#6495fb", low: "#42c6a0" };
const exposureName = { high: "High exposure", neutral: "Neutral", low: "Low exposure" };
const biasName = { high: "Caution", neutral: "Neutral", low: "Supportive" };
const explanation = {
  high: "Managers are near the upper end of their recent exposure range. That suggests crowded positioning.",
  low: "Managers are near the lower end of their recent exposure range. That can be supportive if positioning recovers.",
  neutral: "Exposure is in the middle of its recent range.",
};
// The public feed is ~3 months old, so its reading is described in the past tense.
const explanationThen = {
  high: "On that date managers were near the upper end of their recent exposure range (crowded positioning).",
  low: "On that date managers were near the lower end of their recent exposure range.",
  neutral: "On that date exposure was in the middle of its recent range.",
};
const ageText = (days: number) => days < 14 ? `${Math.round(days)} days ago` : days < 70 ? `${Math.round(days / 7)} weeks ago` : `about ${Math.round(days / 30.4)} months ago`;
const signed = (value: number, decimals = 1) => (value > 0 ? "+" : "") + value.toFixed(decimals);
const sourceUrl = "https://naaim.org/programs/naaim-exposure-index/";

export function NaaimPanel({ data }: { data?: NaaimData | null }) {
  const [tab, setTab] = useState<"overview" | "backtest">("overview");
  return <section aria-labelledby="naaim-title" className="rounded-xl border border-border bg-card p-4 sm:p-5">
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 id="naaim-title" className="text-lg font-semibold tracking-tight">NAAIM Exposure Index</h3>
        <p className="text-xs text-muted-foreground">Weekly US equity exposure reported by active managers</p>
      </div>
      <a href={sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded text-xs text-primary hover:underline">
        NAAIM <ExternalLink size={12} aria-hidden="true" />
      </a>
    </header>
    {data ? <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="group" aria-label="NAAIM view" className="flex gap-1">
          {(["overview", "backtest"] as const).map(view => <button key={view} type="button" aria-pressed={tab === view}
            onClick={() => setTab(view)} className={"rounded-md border px-3 py-1.5 text-xs font-semibold " +
              (tab === view ? "border-primary/40 bg-primary/15 text-primary" : "border-border bg-muted text-muted-foreground hover:text-foreground")}>
            {view === "overview" ? "Overview" : "Backtest"}
          </button>)}
        </div>
        <span className="text-xs text-muted-foreground">{data.reports.length} reports in view</span>
        <span className={"rounded-md px-2 py-1 text-[11px] font-medium " + (data.eligible ? "bg-primary/10 text-primary" : "bg-amber-500/10 text-amber-400")}>
          {data.source === "public" ? "Public feed · 3-month delay" : data.age > 10 ? "Licensed feed · stale" : "Licensed feed"}
        </span>
      </div>
      {tab === "overview" ? <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.35fr)]">
        <div className="grid gap-3">
          <div className="rounded-lg border border-border bg-muted/30 p-4">
            <p className="text-xs text-muted-foreground">Latest report · <time dateTime={data.latest.date}>{data.latest.date}</time>{data.age > 10 && <span className="text-amber-300/90"> · {ageText(data.age)}</span>}</p>
            <dl className="mt-3 grid grid-cols-2 gap-3">
              <div><dt className="text-xs text-muted-foreground">Exposure index</dt>
                <dd className="mt-1 font-mono text-2xl font-semibold" style={{ color: palette[data.latest.band] }}>{data.latest.exposure.toFixed(1)}%</dd>
                {data.latest.exposure > 100 && <dd className="mt-0.5 text-[11px] text-muted-foreground">Above 100% = managers on average used leverage (the scale runs −200% to +200%).</dd>}</div>
              <div><dt className="text-xs text-muted-foreground">Contrarian bias</dt>
                <dd className="mt-1 text-lg font-semibold" style={{ color: palette[data.latest.band] }}>{data.latest.percentile === null ? "Insufficient history" : biasName[data.latest.band]}</dd></div>
            </dl>
            {data.latest.percentile !== null && <p className="mt-3 text-sm leading-relaxed text-foreground/85">{(data.age > 10 ? explanationThen : explanation)[data.latest.band]}</p>}
            <p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
              {data.score ? "Market Flag · " + signed(data.score, 0) + " factor score at 0.5 weight."
                : data.eligible ? "Market Flag · neutral reading, zero impact."
                : "Market Flag · excluded from the live score."}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-4">
            <h4 className="text-sm font-semibold">Exposure context</h4>
            <dl className="mt-2 grid grid-cols-2 gap-3">
              <div><dt className="text-xs text-muted-foreground">Percentile</dt><dd className="mt-1 font-mono text-base font-semibold">
                {data.latest.percentile === null ? "—" : data.latest.percentile + "%"}
              </dd></div>
              <div><dt className="text-xs text-muted-foreground">Change vs. prior week</dt><dd className="mt-1 font-mono text-base font-semibold">
                {data.latest.change === null ? "—" : signed(data.latest.change) + " pp"}
              </dd></div>
            </dl>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Compared with up to 52 prior reports. The bottom and top 10% count as extremes. Exposure can be below 0% or above 100%.</p>
          </div>
        </div>
        <History key={data.latest.date} reports={data.reports} />
      </div> : <div className="rounded-lg border border-border bg-muted/30 p-4">
        <h4 className="text-sm font-semibold">SPY price returns after exposure readings</h4>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[28rem] text-xs">
            <thead><tr className="text-start text-muted-foreground">
              <th className="pb-2 text-start font-medium" scope="col">Exposure</th>
              <th className="pb-2 text-end font-medium" scope="col">Next 5 sessions</th>
              <th className="pb-2 text-end font-medium" scope="col">Next 20 sessions</th>
            </tr></thead>
            <tbody>{data.backtest.map(row => <tr key={row.band} className="border-t border-border">
              <th scope="row" className="py-2 text-start font-medium" style={{ color: palette[row.band] }}>{exposureName[row.band]}</th>
              {[row.five, row.twenty].map((stat, i) => <td key={i} className="py-2 text-end">
                {stat.median === null ? <span className="text-muted-foreground">No completed samples</span> : <>
                  <span className="font-mono font-medium">{signed(stat.median)}% median</span>
                  <span className="ms-2 text-muted-foreground">{stat.up}% positive · n={stat.n}</span>
                </>}
              </td>)}
            </tr>)}</tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">Uses available SPY history. Each reading is ranked using earlier reports only. Entry uses the first SPY close at least two calendar days after the survey, assuming timely access. Returns exclude dividends and can overlap.</p>
      </div>}
    </> : <p className="rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">Exposure data is unavailable. Market Flag excludes this signal from the live score.</p>}
  </section>;
}

function History({ reports }: { reports: Report[] }) {
  const [selected, setSelected] = useState(reports.length - 1);
  const report = reports[selected];
  const min = Math.min(...reports.map(p => p.exposure)), max = Math.max(...reports.map(p => p.exposure));
  const pad = Math.max(2, (max - min) * 0.09);
  const x = (i: number) => reports.length === 1 ? 260 : 10 + i * 500 / (reports.length - 1);
  const y = (v: number) => 168 - (v - min + pad) / (max - min + 2 * pad) * 160;
  function selectAt(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const position = ((event.clientX - rect.left) / rect.width * 520 - 10) / 500;
    setSelected(Math.max(0, Math.min(reports.length - 1, Math.round(position * (reports.length - 1)))));
  }
  return <div className="rounded-lg border border-border bg-muted/30 p-4">
    <div className="flex items-baseline justify-between gap-2">
      <h4 className="text-sm font-semibold">Report history</h4>
      <span className="font-mono text-xs text-muted-foreground">{min.toFixed(1)}% to {max.toFixed(1)}%</span>
    </div>
    <svg viewBox="0 0 520 180" preserveAspectRatio="none" className="mt-3 h-40 w-full touch-pan-y cursor-crosshair sm:h-48"
      role="img" aria-label="NAAIM weekly exposure. Use the Previous report and Next report buttons to change the selected reading."
      onPointerDown={selectAt} onPointerMove={selectAt}>
      {[24, 84, 144].map(level => <line key={level} x1={10} y1={level} x2={510} y2={level} stroke="hsl(var(--border))" />)}
      {reports.slice(1).map((point, i) => <line key={point.date}
        x1={x(i)} y1={y(reports[i].exposure)} x2={x(i + 1)} y2={y(point.exposure)}
        stroke={palette[point.band]} strokeWidth={2.5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
      <line x1={x(selected)} y1={8} x2={x(selected)} y2={170} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 5" />
      <circle cx={x(selected)} cy={y(report.exposure)} r={4} fill={palette[report.band]} />
    </svg>
    <div className="flex justify-between font-mono text-[11px] text-muted-foreground"><span>{reports[0].date}</span><span>{reports[reports.length - 1].date}</span></div>
    <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-border bg-card px-1.5 py-1">
      <button type="button" aria-label="Previous report" disabled={selected === 0} onClick={() => setSelected(i => i - 1)}
        className="rounded p-1.5 hover:bg-muted disabled:opacity-30"><ChevronLeft size={15} /></button>
      <div className="flex items-center gap-2 text-xs"><time dateTime={report.date} className="font-mono">{report.date}</time>
        <strong style={{ color: palette[report.band] }}>{report.exposure.toFixed(1)}%</strong></div>
      <button type="button" aria-label="Next report" disabled={selected === reports.length - 1} onClick={() => setSelected(i => i + 1)}
        className="rounded p-1.5 hover:bg-muted disabled:opacity-30"><ChevronRight size={15} /></button>
    </div>
    <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      {(["high", "neutral", "low"] as const).map(band => <span key={band} className="inline-flex items-center gap-1.5">
        <span className="size-2 rounded-full" style={{ background: palette[band] }} />{exposureName[band]}
      </span>)}
    </div>
  </div>;
}
