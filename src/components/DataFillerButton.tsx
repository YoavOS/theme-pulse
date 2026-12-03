import { useEffect, useState, useSyncExternalStore } from "react";
import { DatabaseZap, Loader2, Play, Square, X } from "lucide-react";
import { getFillState, loadFillPlan, startFilling, stopFilling, subscribeFill, type FillGaps, type FillUsage } from "@/lib/dataFiller";

/**
 * Small button in the bottom-left corner of every page: "Fill missing data".
 * Click to open the panel, Start to let it work through the gaps while the app is open.
 */
const ROWS: { key: keyof FillGaps; label: string; hint: string }[] = [
  { key: "nextEarnings", label: "Next earnings date", hint: "from the Finnhub and Tradytics calendars, then Finnhub company by company" },
  { key: "lastEarnings", label: "Last earnings date", hint: "read together with the next date" },
  { key: "industry", label: "Industry", hint: "the classifier (FMP, Yahoo, Finnhub, then AI)" },
  { key: "stage", label: "Stage", hint: "weekly prices (Yahoo)" },
  { key: "longRecord", label: "10-year track record", hint: "SEC filings (free, no allowance)" },
  { key: "prices", label: "Daily prices behind", hint: "Yahoo, with Massive's whole-market days as backup" },
  { key: "marketSessions", label: "Whole-market days not saved", hint: "Massive: one request per trading day" },
  { key: "sponsorship", label: "Fund and short numbers", hint: "Equibles: 200 stocks per request, once a week" },
  { key: "smartLists", label: "Smart-money lists due", hint: "Equibles 13F and insiders, Tradytics flow and dark pool, Massive short volume" },
  { key: "shortInterest", label: "Short interest out of date", hint: "Massive: the whole market, twice a month" },
];
const PROVIDERS: { key: string; name: string }[] = [
  { key: "finnhub", name: "Finnhub" }, { key: "fmp", name: "FMP" }, { key: "tradytics", name: "Tradytics" }, { key: "massive", name: "Massive" },
];

function allowance(u: FillUsage | undefined) {
  if (!u) return "—";
  const l = u.limit;
  return l.day != null
    ? `${u.today} of ${l.day} today (background stops at ${l.bgDay})`
    : `${u.minute} of ${l.minute} this minute (background ≤ ${l.bgMinute}) · ${u.today} today`;
}
const ago = (t: number) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`; };

export default function DataFillerButton() {
  const s = useSyncExternalStore(subscribeFill, getFillState, getFillState);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    if (!s.running) loadFillPlan();
    const t = window.setInterval(() => { if (!getFillState().running) loadFillPlan(); }, 30_000);
    return () => window.clearInterval(t);
  }, [open, s.running]);

  const g = s.plan?.gaps;
  const filled = (k: keyof FillGaps) => (s.start && g ? Math.max(0, Number(s.start[k] ?? 0) - Number(g[k] ?? 0)) : 0);
  const totalMissing = g ? ROWS.reduce((n, r) => n + Number(g[r.key] ?? 0), 0) : null;

  return (
    <div className="fixed bottom-4 left-4 z-40 print:hidden">
      {open && (
        <div className="mb-2 w-[min(26rem,calc(100vw-2rem))] rounded-xl border border-border bg-popover p-3.5 text-popover-foreground shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[14px] font-semibold">Fill missing data</div>
              <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
                Works through what's missing across the app, a little at a time, while the app is open. It only uses the background share of each data source's allowance, so the screens you open keep working.
              </p>
            </div>
            <button onClick={() => setOpen(false)} className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="Close"><X size={14} /></button>
          </div>

          <div className="mt-3 flex items-center gap-2">
            {s.running
              ? <button onClick={stopFilling} disabled={s.stopping} className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-background px-3 py-1.5 text-[12.5px] font-medium hover:bg-muted disabled:opacity-60">
                  <Square size={12} /> {s.stopping ? "Stopping after this step…" : "Stop"}
                </button>
              : <button onClick={() => startFilling()} className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-primary px-3 py-1.5 text-[12.5px] font-medium text-primary-foreground hover:opacity-90">
                  <Play size={12} /> {s.phase === "done" || s.phase === "stopped" ? "Run again" : "Start"}
                </button>}
            <span className="text-[11.5px] text-muted-foreground">
              {s.running && s.current ? <><Loader2 size={11} className="me-1 inline animate-spin" />{s.current.label}</>
                : s.phase === "done" ? "Everything that can be filled right now is filled."
                : s.phase === "stopped" ? "Stopped."
                : totalMissing != null ? `${totalMissing.toLocaleString()} gaps across ${g!.universe.toLocaleString()} stocks` : "Checking…"}
            </span>
          </div>
          {s.error && <p className="mt-2 rounded-md bg-destructive/10 px-2 py-1.5 text-[11.5px] text-destructive">{s.error}</p>}

          {g && (
            <table className="mt-3 w-full text-[12px]">
              <thead><tr className="text-[10.5px] uppercase tracking-wide text-muted-foreground"><th className="pb-1 text-start font-medium">What</th><th className="pb-1 text-end font-medium">Missing</th><th className="pb-1 text-end font-medium">This run</th></tr></thead>
              <tbody>
                {ROWS.map((r) => (
                  <tr key={r.key} className="border-t border-border/50" title={r.hint}>
                    <td className="py-1">{r.label}</td>
                    <td className="py-1 text-end font-mono">{Number(g[r.key] ?? 0).toLocaleString()}</td>
                    <td className={`py-1 text-end font-mono ${filled(r.key) ? "text-emerald-500" : "text-muted-foreground"}`}>{filled(r.key) ? `+${filled(r.key)}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {g && g.noAnnualFilings > 0 && (
            <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">{g.noAnnualFilings} companies have no yearly filings at the SEC yet (new listings or some foreign companies), so no track record can be built for them.</p>
          )}

          {s.log.length > 0 && (
            <div className="mt-3 max-h-36 space-y-1 overflow-y-auto border-t border-border/50 pt-2">
              {s.log.slice(0, 8).map((l, i) => (
                <div key={i} className="text-[11px] leading-snug">
                  <span className={l.ok ? "text-foreground" : "text-destructive"}>{l.label}</span>
                  <span className="text-muted-foreground"> — {l.text} · {ago(l.at)}</span>
                </div>
              ))}
            </div>
          )}

          {s.plan && (
            <details className="mt-2 border-t border-border/50 pt-2 text-[11px] text-muted-foreground">
              <summary className="cursor-pointer select-none">Data source allowances</summary>
              <div className="mt-1 space-y-0.5">
                {PROVIDERS.map((p) => (
                  <div key={p.key} className="flex justify-between gap-2">
                    <span>{p.name}{s.plan!.sources[p.key] === false ? " (no key)" : ""}</span>
                    <span className="text-end font-mono">{allowance(s.plan!.usage[p.key])}</span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
      <button onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium shadow-md transition-colors ${s.running ? "border-primary/60 bg-primary/10 text-primary" : "border-border bg-card text-foreground hover:bg-muted"}`}
        title="Fill missing data across the app">
        {s.running ? <Loader2 size={13} className="animate-spin" /> : <DatabaseZap size={13} />}
        {s.running ? "Filling data…" : "Fill missing data"}
      </button>
    </div>
  );
}
