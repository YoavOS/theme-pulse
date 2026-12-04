// Answers questions about one company's quarterly results (revenue, profit, cash flow, EPS, growth vs
// expected growth) using ONLY the figures the app sends. For a beginner; no buy/sell advice.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
import { hasAnyLlm, llmFetch } from "../_shared/llm.ts";

interface ChatMsg { role: "user" | "assistant"; content: string }
interface ReqBody { symbol: string; company?: string | null; lang?: "en" | "he"; facts: string; messages: ChatMsg[] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!hasAnyLlm()) return json({ error: "No free AI provider is set up (GEMINI_API_KEY or GROQ_API_KEY)." }, 503);
    const body = (await req.json()) as ReqBody;
    if (!body?.symbol || !body.facts || !Array.isArray(body.messages) || !body.messages.length) return json({ error: "symbol, facts and messages required" }, 400);
    const he = body.lang === "he";
    const system = [
      `You explain one company's quarterly financial results to a beginner who trades growth stocks. Company: ${body.symbol}${body.company ? ` (${body.company})` : ""}.`,
      "Use ONLY the figures in the data below. If something isn't in the data, say so plainly instead of guessing. Do your arithmetic carefully and show the key numbers you use.",
      "Explain terms in plain words the first time (operating profit, net profit, adjusted EPS, QoQ, YoY, percentage points).",
      "Useful facts: net profit can exceed operating profit only through other income or a tax benefit, which usually don't repeat; analysts usually estimate ADJUSTED EPS, which can differ from the filed (GAAP) EPS; 'expected growth' = the analyst estimate compared with the comparison quarter.",
      "Never tell the user to buy, sell or hold, and don't predict the stock price. Keep answers under ~180 words, short paragraphs or bullets, no code fences.",
      he ? "Answer in Hebrew, using gender-neutral phrasing (no gendered 'you' forms; prefer impersonal or plural phrasing)." : "Answer in English.",
      "", "DATA (amounts in USD; quarters oldest → newest):", String(body.facts).slice(0, 12000),
    ].join("\n");
    const messages = [{ role: "system", content: system }, ...body.messages.slice(-10).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "").slice(0, 2000) }))];
    const res = await llmFetch({ model: "openai/gpt-oss-120b", reasoning_effort: "low", temperature: 0.2, messages }, { task: "fast", label: "lens-results-chat" });
    if (!res.ok) return json({ error: `AI ${res.status}: ${(await res.text()).slice(0, 200)}` }, 502);
    const data = await res.json();
    return json({ reply: data?.choices?.[0]?.message?.content ?? "" });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
