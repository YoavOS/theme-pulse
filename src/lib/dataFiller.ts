import { supabase } from "@/integrations/supabase/client";

/**
 * "Fill missing data" — runs in this browser tab while the app is open. It asks the backend
 * (data-filler) what is missing and what to do next, runs that one step, and asks again.
 * Each step uses only the background share of every provider's allowance, so screens you open
 * keep working. A step that fills nothing twice in a row is set aside until the next run.
 */
export interface FillGaps {
  universe: number; nextEarnings: number; nextEarningsReady: number; lastEarnings: number; lastEarningsReady: number;
  industry: number; industryReady: number; stage: number; stageReady: number;
  longRecord: number; longRecordReady: number; noAnnualFilings: number;
  prices: number; pricesReady: number; marketSessions: number;
  smartLists?: number; sponsorship?: number; sponsorshipReady?: number; shortInterest?: number;
}
export interface FillTask { id: string; fn: string; body: Record<string, unknown>; label: string }
export interface FillUsage { today: number; minute: number; limit: { minute?: number; bgMinute?: number; day?: number; bgDay?: number } }
export interface FillPlan {
  ok: boolean; error?: string; setupNeeded?: boolean; today: string; lastSession: string; gaps: FillGaps;
  usage: Record<string, FillUsage>; tasks: FillTask[]; bulkAt: string | null; sources: Record<string, boolean>;
}
export interface FillLog { at: number; label: string; text: string; ok: boolean }
export interface FillState {
  running: boolean; stopping: boolean; phase: "idle" | "working" | "done" | "stopped" | "error";
  current: FillTask | null; plan: FillPlan | null; start: FillGaps | null; log: FillLog[]; error: string | null; startedAt: number | null;
}

/** Which count each step shrinks (to see whether it moved). "Ready" counts drop also when a company
 *  was checked and had nothing yet — it then waits a few days before being asked again. */
export const TASK_GAP: Record<string, keyof FillGaps> = {
  "earnings-bulk": "nextEarnings", "earnings-each": "nextEarningsReady", "last-sec": "lastEarningsReady", sessions: "marketSessions",
  prices: "pricesReady", industry: "industryReady", stages: "stageReady", "long-record": "longRecordReady",
  "smart-lists": "smartLists", sponsorship: "sponsorshipReady", "short-interest": "shortInterest",
};

let state: FillState = { running: false, stopping: false, phase: "idle", current: null, plan: null, start: null, log: [], error: null, startedAt: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<FillState>) => { state = { ...state, ...patch }; listeners.forEach((f) => f()); };
export const getFillState = () => state;
export const subscribeFill = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call<T>(fn: string, body: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    // the response body usually says why (e.g. setup not finished)
    const ctx = (error as { context?: Response }).context;
    const detail = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) : null;
    throw Object.assign(new Error(detail?.error ?? error.message ?? String(error)), { setupNeeded: !!detail?.setupNeeded });
  }
  return data as T;
}

/** One line about what a finished step did, from its own answer. */
export function describeResult(id: string, r: Record<string, unknown> | null): string {
  if (!r) return "done";
  const n = (k: string) => Number(r[k] ?? 0);
  switch (id) {
    case "earnings-bulk": return `${n("weeks")} calendar weeks read · ${n("savedNext")} next and ${n("savedLast")} last report dates saved`;
    case "earnings-each": return `${n("checked")} companies checked · ${n("savedNext")} next dates saved${n("checked") ? "" : " (waiting for Finnhub allowance)"}`;
    case "last-sec": return `${n("checked")} companies checked · ${n("savedLast")} last report dates saved`;
    case "sessions": return `${n("fetched")} market day(s) saved`;
    case "prices": return `${n("updated")} of ${n("asked")} stocks updated`;
    case "stages": return `${n("staged")} of ${n("asked")} stocks got a stage`;
    case "industry": { const ran = r.ran as { stage1?: { done?: number }; ai?: { done?: number } } | undefined; return `${(ran?.stage1?.done ?? 0) + (ran?.ai?.done ?? 0)} companies classified`; }
    case "long-record": return `${n("saved")} companies scored`;
    case "smart-lists": { const d = (r.done as string[] | undefined)?.length ?? 0, f = (r.failed as string[] | undefined)?.length ?? 0; return `${d} list(s) updated${f ? ` · ${f} not answered (allowance or provider)` : ""}`; }
    case "sponsorship": return `${n("saved")} of ${n("asked")} stocks got fund and short numbers`;
    case "short-interest": return r.note === "already saved" ? `short interest for ${r.date} already saved` : `${n("saved")} stocks' short interest saved${r.date ? ` (settled ${r.date})` : ""}`;
    default: return "done";
  }
}

export function stopFilling() { if (state.running) set({ stopping: true }); }

export async function startFilling() {
  if (state.running) return;
  set({ running: true, stopping: false, phase: "working", current: null, start: null, log: [], error: null, startedAt: Date.now() });
  const skip = new Set<string>();
  const stuck = new Map<string, number>();
  let pending: { id: string; before: number } | null = null;
  try {
    while (!state.stopping) {
      const plan = await call<FillPlan>("data-filler", { action: "plan", skip: [...skip] });
      if (!plan?.ok) throw Object.assign(new Error(plan?.error ?? "The filler did not answer"), { setupNeeded: plan?.setupNeeded });
      set({ plan, start: state.start ?? plan.gaps });
      if (pending) {
        const after = Number(plan.gaps[TASK_GAP[pending.id]] ?? 0);
        const count = after < pending.before ? 0 : (stuck.get(pending.id) ?? 0) + 1;
        stuck.set(pending.id, count);
        if (count >= 2 || pending.id === "earnings-bulk") skip.add(pending.id);
        pending = null;
      }
      const task = plan.tasks.find((t) => !skip.has(t.id));
      if (!task) { set({ phase: "done", current: null }); break; }
      set({ current: task });
      const before = Number(plan.gaps[TASK_GAP[task.id]] ?? 0);
      let result: Record<string, unknown> | null = null, ok = true, text: string;
      try {
        result = await call<Record<string, unknown>>(task.fn, task.body);
        text = describeResult(task.id, result);
      } catch (e) {
        ok = false;
        text = e instanceof Error ? e.message : String(e);
        if ((e as { setupNeeded?: boolean }).setupNeeded) throw e;
      }
      set({ log: [{ at: Date.now(), label: task.label, text, ok }, ...state.log].slice(0, 40) });
      pending = { id: task.id, before };
      // the provider's allowance was busy (scans running): give it a minute instead of spinning
      await sleep(task.id === "earnings-each" && result && Number(result.checked ?? 0) === 0 ? 30_000 : 1500);
    }
    if (state.stopping) set({ phase: "stopped", current: null });
  } catch (e) {
    const setup = (e as { setupNeeded?: boolean }).setupNeeded;
    set({ phase: "error", current: null, error: setup
      ? "The database part of this feature isn't installed yet. Close Theme Pulse and start it again once (Stop, then Start Theme Pulse); it installs on start."
      : e instanceof Error ? e.message : String(e) });
  } finally {
    set({ running: false, stopping: false });
  }
}

/** Status only (no work): what is missing now and the allowances used today. */
export async function loadFillPlan() {
  try {
    const plan = await call<FillPlan>("data-filler", { action: "plan" });
    if (plan?.ok) set({ plan });
  } catch (e) {
    if ((e as { setupNeeded?: boolean }).setupNeeded) set({ phase: "error", error: "The database part of this feature isn't installed yet. Restart Theme Pulse once (Stop, then Start); it installs on start." });
  }
}
