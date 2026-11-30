import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";

type MacroData = {
  asOf?: string; status: "ok" | "partial" | "key-required" | "invalid-date" | "unavailable";
  rows: { id: string; label: string; date: string; value: number }[];
};

export function MacroVintagePanel() {
  const today = new Date().toISOString().slice(0, 10);
  const [asOf, setAsOf] = useState(today);
  const [data, setData] = useState<MacroData | null>(null);
  const [loading, setLoading] = useState(false);
  return <section className="rounded-lg border border-border bg-card p-4" aria-labelledby="macro-vintage-title">
    <h3 id="macro-vintage-title" className="text-sm font-semibold">Economic data as of a past date</h3>
    <p className="mt-1 text-xs text-muted-foreground">See which monthly readings had been published by that date. CPI is the annual change.</p>
    <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async event => {
      event.preventDefault();
      setLoading(true);
      try {
        const { data: snapshot, error } = await supabase.functions.invoke<MacroData>("market-sentiment", { body: { macroAsOf: asOf } });
        setData(error || !snapshot ? { status: "unavailable", rows: [] } : snapshot);
      } catch {
        setData({ status: "unavailable", rows: [] });
      } finally {
        setLoading(false);
      }
    }}>
      <label className="grid gap-1 text-xs text-muted-foreground">
        As-of date
        <input type="date" min="1960-01-01" max={today} value={asOf} required disabled={loading}
          className="rounded-md border border-border bg-background px-2 py-1.5 text-foreground" onChange={event => { setAsOf(event.target.value); setData(null); }} />
      </label>
      <button disabled={loading} className="rounded-md border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary disabled:opacity-50">
        {loading ? "Loading…" : "Load snapshot"}
      </button>
    </form>
    {!!data?.rows.length && <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
      {data.rows.map(row => <div key={row.id} className="rounded-md border border-border bg-muted/25 p-2.5">
        <dt className="text-xs text-muted-foreground">{row.label}</dt><dd className="font-mono text-base font-semibold">{row.value.toFixed(2)}%</dd>
        <dd className="text-[11px] text-muted-foreground">Observation month · {row.date.slice(0, 7)}</dd>
      </div>)}
    </dl>}
    {data && data.status !== "ok" && <p role="status" className="mt-2 text-xs text-amber-400">
      {data.status === "key-required" ? "ALFRED requires a FRED API key configured on the server."
        : data.status === "invalid-date" ? "Choose a valid date."
        : data.status === "partial" ? "Some indicators were unavailable for this date."
        : "No archived readings could be loaded for this date."}
    </p>}
    <a href="https://alfred.stlouisfed.org/" target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-primary hover:underline">ALFRED source</a>
  </section>;
}
