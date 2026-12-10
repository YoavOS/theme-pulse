// Shared AI router for all edge functions.
//
// Every function used to call Groq (or the Lovable AI gateway) directly, so all
// AI features shared one free Groq allowance (~8K tokens/min, 200K/day for
// gpt-oss-120b). This module spreads the work across free providers and falls
// over to the next one when a provider is missing, rate-limited or down:
//
//   task "long"     → Gemini → Groq → Cerebras → OpenRouter   (long inputs, reasoning)
//   task "fast"     → Groq → Cerebras → Gemini → OpenRouter   (short, latency-sensitive)
//   task "grounded" → Gemini + Google Search, then the "long" chain without search
//
// `llmFetch(body, opts)` is a drop-in for `fetch(".../chat/completions", …)`:
// it takes the same OpenAI-style body (messages, temperature, max_tokens,
// response_format, tools, tool_choice; `model` is ignored) and resolves to a
// `Response` whose JSON is OpenAI-shaped ({ choices: [{ message }] }), plus
// `provider`, `model` and, for grounded calls, `sources`.
//
// Secrets (only GEMINI_API_KEY or GROQ_API_KEY is required; the others add backups):
//   GEMINI_API_KEY, GROQ_API_KEY, CEREBRAS_API_KEY, OPENROUTER_API_KEY
// Optional overrides: GEMINI_MODELS (comma list, tried in order), GROQ_MODEL,
//   CEREBRAS_MODEL, OPENROUTER_MODEL.
// Running on your own PC: LOCAL_LLM_URL (an Ollama server, e.g. http://host.docker.internal:11434)
//   and LOCAL_LLM_MODEL put the local model first in every chain — free, private, no rate limits.
//   LOCAL_LLM_CTX (context tokens, default 16384) and LOCAL_LLM_THINK ("true" lets reasoning models think).

export type LlmTask = "long" | "fast" | "grounded";

// deno-lint-ignore no-explicit-any
type Body = Record<string, any>;
type Provider = "local" | "gemini" | "groq" | "cerebras" | "openrouter";

const env = (k: string) => (Deno.env.get(k) ?? "").trim();

const GEMINI_MODELS = (env("GEMINI_MODELS") || "gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite")
  .split(",").map((s) => s.trim()).filter(Boolean);
const GROQ_MODEL = env("GROQ_MODEL") || "openai/gpt-oss-120b";
const CEREBRAS_MODEL = env("CEREBRAS_MODEL") || "gpt-oss-120b";
const OPENROUTER_MODEL = env("OPENROUTER_MODEL") || "openai/gpt-oss-120b:free";

// Per-attempt timeouts, and a budget for the whole call so a chain of slow
// providers can't run past the edge function's wall-clock limit.
const GEMINI_TIMEOUT_MS = 30_000;
const OTHER_TIMEOUT_MS = 40_000;
const LOCAL_URL = env("LOCAL_LLM_URL").replace(/\/+$/, "");
const LOCAL_MODEL = env("LOCAL_LLM_MODEL") || "qwen3:8b";
const LOCAL_CTX = Number(env("LOCAL_LLM_CTX")) || 16384;
const LOCAL_THINK = env("LOCAL_LLM_THINK") === "true";
// a local model has no wall-clock limit to respect, but a big prompt takes a while to read
const LOCAL_TIMEOUT_MS = Number(env("LOCAL_LLM_TIMEOUT_MS")) || 45_000;
// The local backend stops a request after about a minute, so a direct call stays inside that; long jobs on the
// PC model go through the database instead (see _shared/aiJobs.ts).
const TOTAL_BUDGET_MS = 55_000;

// Gemini models that answered "not found" in this worker — skipped afterwards.
const deadGemini = new Set<string>();
// Gemini models that timed out (e.g. an overloaded preview model) — skipped for a while.
const slowGemini = new Map<string, number>();
const SLOW_SKIP_MS = 30 * 60_000;
// Google Search grounding refused for quota — skipped for an hour (free keys may have none).
let groundingBlockedUntil = 0;
// …and shared with every function and worker through one saved row, so a used-up daily quota is known everywhere
// until it resets (midnight Pacific), instead of each worker spending a failed call to find out.
let sharedReadAt = 0;
const QUOTA_ROW = "portfolio_cache?symbol=eq.%40LLM&kind=eq.grounding-quota";
async function sharedBlock(): Promise<number> {
  if (Date.now() - sharedReadAt < 60_000) return groundingBlockedUntil;
  sharedReadAt = Date.now();
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return groundingBlockedUntil;
  try {
    const r = await fetch(`${url}/rest/v1/${QUOTA_ROW}&select=data`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(3_000) });
    const rows = r.ok ? await r.json() : [];
    const until = Number(rows?.[0]?.data?.until);
    if (Number.isFinite(until) && until > groundingBlockedUntil) groundingBlockedUntil = until;
  } catch { /* keep what this worker knows */ }
  return groundingBlockedUntil;
}
/** Midnight Pacific after `now`: when Gemini's daily quotas reset. */
export function nextPacificMidnight(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const sinceMidnight = (Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second)) * 1000;
  return now - sinceMidnight + 86_400_000;
}
async function blockGrounding(message: string) {
  // the daily allowance: until it resets; a per-minute limit: a couple of minutes
  const daily = /per ?day|perday|daily|requests_per_day/i.test(message) || !/per ?minute|perminute/i.test(message);
  groundingBlockedUntil = daily ? nextPacificMidnight() : Date.now() + 2 * 60_000;
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key || !daily) return;
  await fetch(`${url}/rest/v1/portfolio_cache?on_conflict=symbol,kind`, {
    method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ symbol: "@LLM", kind: "grounding-quota", data: { until: groundingBlockedUntil, at: Date.now() }, fetched_at: new Date().toISOString() }),
    signal: AbortSignal.timeout(3_000),
  }).catch(() => {});
}
/** Is Google Search grounding known to be out of quota right now (and until when)? */
export async function groundingStatus() { const until = await sharedBlock(); return { available: until <= Date.now(), until: until > Date.now() ? until : null }; }
const usable = (m: string) => !deadGemini.has(m) && !((slowGemini.get(m) ?? 0) > Date.now());
const isTimeout = (e: ProviderError) => e.status === 0 && /abort|timed? ?out/i.test(e.message);
// Providers that rate-limited us recently: provider → retry-after timestamp.
const cooling = new Map<Provider, number>();

const KEY_OF: Record<Provider, string> = { local: "LOCAL_LLM_URL", gemini: "GEMINI_API_KEY", groq: "GROQ_API_KEY", cerebras: "CEREBRAS_API_KEY", openrouter: "OPENROUTER_API_KEY" };

/** Test hook: forget rate-limit cool-downs and missing Gemini models. */
export function _resetLlmState() { cooling.clear(); deadGemini.clear(); slowGemini.clear(); groundingBlockedUntil = 0; }

export function hasAnyLlm(): boolean {
  return !!(LOCAL_URL || env("GEMINI_API_KEY") || env("GROQ_API_KEY") || env("CEREBRAS_API_KEY") || env("OPENROUTER_API_KEY"));
}

class ProviderError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function withTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  if (ms < 1500) throw new ProviderError(0, "out of time");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); }
  finally { clearTimeout(t); }
}

/** OpenAI-compatible chat call (Groq, Cerebras, OpenRouter, Gemini's compat endpoint). */
async function openAiCompatible(url: string, key: string, body: Body, ms: number, extraHeaders: Record<string, string> = {}): Promise<Body> {
  const res = await withTimeout(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  }, ms);
  if (!res.ok) throw new ProviderError(res.status, (await res.text().catch(() => "")).slice(0, 400));
  const j = await res.json();
  const msg = j?.choices?.[0]?.message;
  if (!msg || (!msg.content && !(msg.tool_calls?.length))) throw new ProviderError(502, "empty completion");
  return j;
}

function forGemini(body: Body): Body {
  // Gemini 3 models think at full depth unless told otherwise, which made long
  // calls take ~a minute: ask for low effort (the compat endpoint maps it to
  // thinking_level). Thinking also counts against max_tokens, so add headroom.
  const { model: _m, ...rest } = body;
  const out: Body = { ...rest, reasoning_effort: ["low", "medium", "high"].includes(body.reasoning_effort) ? body.reasoning_effort : "low" };
  if (typeof out.max_tokens === "number") out.max_tokens = out.max_tokens + 4096;
  return out;
}
const left = (deadline: number, cap: number) => Math.min(cap, deadline - Date.now());

async function callGemini(body: Body, deadline: number): Promise<{ json: Body; model: string }> {
  const key = env("GEMINI_API_KEY");
  if (!key) throw new ProviderError(0, "GEMINI_API_KEY not set");
  let last: ProviderError | null = null;
  for (const model of GEMINI_MODELS) {
    if (!usable(model)) continue;
    try {
      const json = await openAiCompatible("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key, { ...forGemini(body), model }, left(deadline, GEMINI_TIMEOUT_MS));
      return { json, model };
    } catch (e) {
      last = e instanceof ProviderError ? e : new ProviderError(0, String(e));
      if (last.status === 404) { deadGemini.add(model); continue; }
      if (last.status === 400 && /model/i.test(last.message)) { deadGemini.add(model); continue; }
      if (isTimeout(last)) { slowGemini.set(model, Date.now() + SLOW_SKIP_MS); continue; }
      if (last.status === 429 || last.status >= 500) continue; // next model has its own quota
      throw last;
    }
  }
  throw last ?? new ProviderError(0, "no Gemini model available");
}

/** Gemini with Google Search grounding (native API; plain text out, plus the web sources it used). */
async function callGeminiGrounded(body: Body, deadline: number): Promise<{ json: Body; model: string }> {
  const key = env("GEMINI_API_KEY");
  if (!key) throw new ProviderError(0, "GEMINI_API_KEY not set");
  // deno-lint-ignore no-explicit-any
  const msgs: any[] = Array.isArray(body.messages) ? body.messages : [];
  const system = msgs.filter((m) => m.role === "system").map((m) => String(m.content ?? "")).join("\n\n");
  const contents = msgs.filter((m) => m.role !== "system").map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: String(m.content ?? "") }],
  }));
  const wantsJson = body.response_format?.type === "json_object";
  const generationConfig: Body = {};
  if (typeof body.temperature === "number") generationConfig.temperature = body.temperature;
  if (typeof body.max_tokens === "number") generationConfig.maxOutputTokens = body.max_tokens + 4096;
  // Low thinking keeps grounded answers fast; dropped if a model rejects the field.
  let thinking = true;
  let last: ProviderError | null = null;
  for (let i = 0; i < GEMINI_MODELS.length; i++) {
    const model = GEMINI_MODELS[i];
    if (!usable(model)) continue;
    try {
      const res = await withTimeout(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(system ? { systemInstruction: { parts: [{ text: system + (wantsJson ? "\n\nReply with a single JSON object only, no markdown fences." : "") }] } } : {}),
          contents,
          tools: [{ google_search: {} }],
          generationConfig: thinking ? { ...generationConfig, thinkingConfig: { thinkingLevel: "low" } } : generationConfig,
        }),
      }, left(deadline, GEMINI_TIMEOUT_MS));
      if (!res.ok) throw new ProviderError(res.status, (await res.text().catch(() => "")).slice(0, 400));
      const j = await res.json();
      const cand = j?.candidates?.[0];
      // deno-lint-ignore no-explicit-any
      const text = (cand?.content?.parts ?? []).map((p: any) => p?.text ?? "").join("").trim();
      if (!text) throw new ProviderError(502, "empty completion");
      // deno-lint-ignore no-explicit-any
      const sources = (cand?.groundingMetadata?.groundingChunks ?? []).map((c: any) => ({ title: c?.web?.title ?? null, url: c?.web?.uri ?? null })).filter((s: Body) => s.url);
      return { json: { choices: [{ message: { role: "assistant", content: wantsJson ? extractJson(text) : text } }], sources }, model };
    } catch (e) {
      last = e instanceof ProviderError ? e : new ProviderError(0, String(e));
      if (last.status === 400 && thinking && /thinking/i.test(last.message)) { thinking = false; i--; continue; }
      if (last.status === 404) { deadGemini.add(model); continue; }
      if (isTimeout(last)) { slowGemini.set(model, Date.now() + SLOW_SKIP_MS); continue; }
      // Search quota is shared across models: once refused, stop trying it for a while.
      if (last.status === 429 && /quota/i.test(last.message)) { await blockGrounding(last.message); throw last; }
      if (last.status === 429 || last.status >= 500) continue;
      throw last;
    }
  }
  throw last ?? new ProviderError(0, "no Gemini model available");
}

/** Pull the JSON object out of a reply that may be wrapped in prose or ``` fences. */
export function extractJson(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const s = fenced ? fenced[1] : text;
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  return a >= 0 && b > a ? s.slice(a, b + 1) : s.trim();
}

/** Ollama's own chat API (it lets us set the context size per request), answered in OpenAI shape. */
/** An OpenAI-style chat body → Ollama's native /api/chat body (used directly, and by the database job runner). */
export function toOllamaRequest(body: Body): Body {
  // deno-lint-ignore no-explicit-any
  const messages = (body.messages ?? []).map((m: any) => {
    const out: Body = { role: m.role, content: typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "") };
    if (m.tool_calls) out.tool_calls = m.tool_calls.map((t: Body) => ({ function: { name: t.function?.name, arguments: typeof t.function?.arguments === "string" ? safeJson(t.function.arguments) : t.function?.arguments ?? {} } }));
    if (m.role === "tool" && m.name) out.tool_name = m.name;
    return out;
  });
  const req: Body = {
    model: LOCAL_MODEL, messages, stream: false, think: LOCAL_THINK, keep_alive: env("LOCAL_LLM_KEEP_ALIVE") || "60s",
    options: { num_ctx: LOCAL_CTX, num_thread: Math.max(1, Math.min(8, Number(env("LOCAL_LLM_THREADS")) || 4)), temperature: typeof body.temperature === "number" ? body.temperature : 0.3, ...(typeof body.max_tokens === "number" ? { num_predict: body.max_tokens + (LOCAL_THINK ? 4096 : 0) } : {}) },
  };
  if (body.tools) req.tools = body.tools;
  if (body.response_format?.type === "json_object") req.format = "json";
  return req;
}
/** Ollama's reply → an OpenAI-style assistant message (thinking removed; tool-call arguments as JSON strings). */
export function fromOllama(j: Body): Body {
  const content = String(j?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>\s*/g, "").trim();
  // deno-lint-ignore no-explicit-any
  const calls = (j?.message?.tool_calls ?? []).map((t: any, i: number) => ({ id: `call_${Date.now()}_${i}`, type: "function", function: { name: t.function?.name, arguments: JSON.stringify(t.function?.arguments ?? {}) } }));
  const message: Body = { role: "assistant", content };
  if (calls.length) message.tool_calls = calls;
  return message;
}
export const localModelName = () => LOCAL_MODEL;
export const localConfigured = () => !!LOCAL_URL;

async function callLocal(body: Body, deadline: number): Promise<{ json: Body; model: string }> {
  const req = toOllamaRequest(body);
  const res = await withTimeout(`${LOCAL_URL}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(req) }, left(deadline, LOCAL_TIMEOUT_MS));
  if (!res.ok) throw new ProviderError(res.status === 404 ? 404 : res.status, (await res.text().catch(() => "")).slice(0, 400));
  const j = await res.json();
  const message = fromOllama(j);
  if (!message.content && !message.tool_calls?.length) throw new ProviderError(502, "empty completion");
  return { json: { choices: [{ index: 0, message, finish_reason: message.tool_calls?.length ? "tool_calls" : "stop" }], usage: { prompt_tokens: j?.prompt_eval_count, completion_tokens: j?.eval_count } }, model: LOCAL_MODEL };
}
function safeJson(s: string): Body { try { return JSON.parse(s); } catch { return {}; } }

async function callProvider(p: Provider, body: Body, deadline: number): Promise<{ json: Body; model: string }> {
  const ms = left(deadline, OTHER_TIMEOUT_MS);
  switch (p) {
    case "local": return callLocal(body, deadline);
    case "gemini": return callGemini(body, deadline);
    case "groq": {
      const key = env("GROQ_API_KEY");
      if (!key) throw new ProviderError(0, "GROQ_API_KEY not set");
      return { json: await openAiCompatible("https://api.groq.com/openai/v1/chat/completions", key, { ...body, model: GROQ_MODEL }, ms), model: GROQ_MODEL };
    }
    case "cerebras": {
      const key = env("CEREBRAS_API_KEY");
      if (!key) throw new ProviderError(0, "CEREBRAS_API_KEY not set");
      return { json: await openAiCompatible("https://api.cerebras.ai/v1/chat/completions", key, { ...body, model: CEREBRAS_MODEL }, ms), model: CEREBRAS_MODEL };
    }
    case "openrouter": {
      const key = env("OPENROUTER_API_KEY");
      if (!key) throw new ProviderError(0, "OPENROUTER_API_KEY not set");
      return { json: await openAiCompatible("https://openrouter.ai/api/v1/chat/completions", key, { ...body, model: OPENROUTER_MODEL }, ms, { "X-Title": "Theme Pulse" }), model: OPENROUTER_MODEL };
    }
  }
}

const CHAINS: Record<Exclude<LlmTask, "grounded">, Provider[]> = {
  long: ["local", "gemini", "groq", "cerebras", "openrouter"],
  fast: ["local", "groq", "cerebras", "gemini", "openrouter"],
};

/**
 * Drop-in replacement for `fetch("https://api.groq.com/openai/v1/chat/completions", …)`.
 * Resolves to a Response with an OpenAI-shaped JSON body; when every provider
 * fails it resolves to a non-OK Response (429 if they were all rate-limited).
 */
export async function llmFetch(body: Body, opts: { task: LlmTask; label?: string; skipLocal?: boolean; budgetMs?: number;
  /** grounded only: answer 429 with search:"unavailable" instead of falling back to a model without search */
  searchOnly?: boolean } = { task: "long" }): Promise<Response> {
  const attempts: string[] = [];
  const deadline = Date.now() + Math.min(opts.budgetMs ?? TOTAL_BUDGET_MS, TOTAL_BUDGET_MS);
  let limited = 0, failed = 0;
  const wantsJson = body.response_format?.type === "json_object";
  const ok = (json: Body, provider: string, model: string) => {
    const msg = json?.choices?.[0]?.message;
    if (wantsJson && msg && typeof msg.content === "string") msg.content = extractJson(msg.content);
    if (attempts.length) console.log(`[llm${opts.label ? ":" + opts.label : ""}] served by ${provider}/${model} after: ${attempts.join(" | ")}`);
    const search = opts.task !== "grounded" ? undefined : provider === "gemini+search" ? "used" : groundingBlockedUntil > Date.now() ? "unavailable" : "failed";
    return new Response(JSON.stringify({ ...json, provider, model, ...(search ? { search, searchUntil: search === "unavailable" ? groundingBlockedUntil : null } : {}) }),
      { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const noSearch = () => new Response(JSON.stringify({ error: { message: "Web search unavailable" }, search: groundingBlockedUntil > Date.now() ? "unavailable" : "failed",
    searchUntil: groundingBlockedUntil > Date.now() ? groundingBlockedUntil : null }), { status: 429, headers: { "Content-Type": "application/json" } });

  if (opts.task === "grounded") await sharedBlock();
  if (opts.task === "grounded" && !body.tools && groundingBlockedUntil > Date.now()) { attempts.push("gemini+search skipped (quota)"); if (opts.searchOnly) return noSearch(); }
  else if (opts.task === "grounded" && !body.tools) {
    try {
      const r = await callGeminiGrounded(body, deadline);
      return ok(r.json, "gemini+search", r.model);
    } catch (e) {
      const pe = e instanceof ProviderError ? e : new ProviderError(0, String(e));
      attempts.push(`gemini+search ${pe.status || ""} ${pe.message.slice(0, 120)}`);
      // Search grounding shares Gemini's quota: a 429 here means plain Gemini is limited too.
      if (pe.status === 429) { limited++; if (groundingBlockedUntil <= Date.now()) cooling.set("gemini", Date.now() + 20_000); } else if (!/not set/.test(pe.message)) failed++;
      if (opts.searchOnly) return noSearch();
    }
  }

  const chain = CHAINS[opts.task === "fast" ? "fast" : "long"];
  for (const p of chain) {
    if (!env(KEY_OF[p])) continue;
    if (p === "local" && opts.skipLocal) continue;
    const until = cooling.get(p);
    if (until && until > Date.now()) { attempts.push(`${p} cooling`); continue; }
    try {
      const r = await callProvider(p, body, deadline);
      return ok(r.json, p, r.model);
    } catch (e) {
      const pe = e instanceof ProviderError ? e : new ProviderError(0, String(e));
      attempts.push(`${p} ${pe.status || ""} ${pe.message.slice(0, 120)}`);
      if (pe.status === 429) { cooling.set(p, Date.now() + 20_000); limited++; }
      else if (!/not set/.test(pe.message)) failed++;
    }
  }
  console.error(`[llm${opts.label ? ":" + opts.label : ""}] all providers failed: ${attempts.join(" | ")}`);
  // 429 when every provider we could reach was rate-limited; 503 when no key is configured at all.
  const status = limited + failed === 0 ? 503 : failed === 0 ? 429 : 502;
  const message = status === 503 ? "No AI provider key configured (set GEMINI_API_KEY or GROQ_API_KEY)" : `AI providers unavailable: ${attempts.join(" | ")}`;
  return new Response(JSON.stringify({ error: { message } }), { status, headers: { "Content-Type": "application/json" } });
}
