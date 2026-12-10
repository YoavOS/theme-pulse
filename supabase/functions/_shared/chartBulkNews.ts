import { appearanceHint } from "./issuerAppearances.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { takeApi } from "./apiBudget.ts";
import { newsCatalyst } from "./chartNewsSignals.ts";

const DAY = 86_400_000;
const DAYS = 183;
const NEWS_URL = "https://api.massive.com/v2/reference/news";
const JOB_SYMBOL = "*";
const JOB_KIND = "chart-massive-job-v1";
const NEWS_PREFIX = "chart-massive-news-v1:";
const STOCK_KIND = "chart-massive-stock-v1";
/** Bump when the headline rules (newsCatalyst) change what gets indexed: the next run rescans the whole window. */
const INDEX_VERSION = 2;
const iso = (time: number) => new Date(time).toISOString();
const windowStart = (now: number) => iso(Date.parse(iso(now).slice(0, 10)) - (DAYS - 1) * DAY);

type BulkItem = {
  id: string; headline: string; summary: string | null; url: string; source: string; time: number;
};
type Job = {
  status: "running" | "complete" | "paused"; from: string; to: string; coveredFrom: string; through: string;
  cursor: string | null; pages: number; articles: number; matches: number;
  failures: number; message: string | null; leaseId?: string; leaseUntil?: number;
  /** headline rules the index was built with, and the first day it really covers */
  version?: number; indexFrom?: string;
};
type CacheRow = { symbol: string; kind: string; data: { items: BulkItem[] } };
type MassiveArticle = {
  id?: string; title?: string; description?: string; article_url?: string; published_utc?: string;
  publisher?: { name?: string }; tickers?: string[];
};
type MassivePage = { results?: MassiveArticle[]; next_url?: string; status?: string };

function publicStatus(job?: Job) {
  if (!job) return { status: "idle" };
  const { status, from, to, through, pages, articles, matches, message } = job;
  const duration = Date.parse(to) - Date.parse(from);
  const percent = status === "complete" ? 100
    : Math.min(99, Math.max(0, Math.floor(100 * (Date.parse(through) - Date.parse(from)) / (duration || 1))));
  const full = job.version === INDEX_VERSION && !!job.indexFrom && Date.parse(job.indexFrom) <= Date.parse(windowStart(Date.now())) + 7 * DAY;
  return { status, from, to, through, pages, articles, matches, message, percent, hasIndex:pages > 0 || from > job.coveredFrom,
    /** false when the saved index covers only part of the six months, or was built with older headline rules */
    fullWindow:status === "complete" && full, indexFrom:job.indexFrom ?? null };
}

async function readJob(db: SupabaseClient) {
  const { data, error } = await db.from("portfolio_cache").select("data,fetched_at")
    .eq("symbol", JOB_SYMBOL).eq("kind", JOB_KIND).maybeSingle();
  if (error) throw error;
  return data ? { job: data.data as Job, version: data.fetched_at as string } : null;
}

function nextJob(previous: Job | undefined, now: number): Job {
  if (previous?.status === "paused") {
    return { ...previous, status:"running", failures:0, message:null, leaseId:undefined, leaseUntil:undefined };
  }
  const coveredFrom = windowStart(now);
  // only add the latest days when the saved index already covers the six months with today's rules
  const upToDate = previous?.status === "complete" && previous.version === INDEX_VERSION && !!previous.indexFrom
    && Date.parse(previous.indexFrom) <= Date.parse(coveredFrom) + 7 * DAY;
  const from = upToDate ? iso(Math.max(Date.parse(coveredFrom), Date.parse(previous!.to) - DAY)) : coveredFrom;
  return { status:"running", from, coveredFrom, to:iso(now), through:from, cursor:null, pages:0, articles:0, matches:0, failures:0, message:null,
    version:INDEX_VERSION, indexFrom:upToDate ? previous!.indexFrom : coveredFrom };
}

function cursorFor(nextUrl?: string) {
  if (!nextUrl) return null;
  const next = new URL(nextUrl);
  const cursor = next.searchParams.get("cursor");
  if (next.protocol !== "https:" || next.hostname !== "api.massive.com" || next.pathname !== "/v2/reference/news" || !cursor || cursor.length > 8192) {
    throw new Error("Massive returned an invalid pagination cursor.");
  }
  return cursor;
}

async function fetchPage(key: string, job: Job): Promise<MassivePage> {
  const url = new URL(NEWS_URL);
  url.search = (job.cursor ? new URLSearchParams({ cursor:job.cursor }) : new URLSearchParams({
    "published_utc.gte":job.from, "published_utc.lt":job.to, sort:"published_utc", order:"asc", limit:"1000",
  })).toString();
  return requestNewsPage(url,key);
}

export async function recentMassiveNews(symbol: string, from: string, to: string) {
  const key = Deno.env.get("MASSIVE_API_KEY")?.trim();
  if (!key || !await takeApi("massive",true)) return null;
  const url = new URL(NEWS_URL);
  url.search = new URLSearchParams({
    ticker:symbol, "published_utc.gte":from, "published_utc.lt":to, sort:"published_utc", order:"desc", limit:"100",
  }).toString();
  const page = await requestNewsPage(url,key).catch(() => null);
  return page?.results?.flatMap(article => {
    const time = Date.parse(article.published_utc ?? "") / 1000;
    if (!article.title || !article.article_url || !Number.isFinite(time)) return [];
    return [{ headline:article.title, summary:article.description ?? null, source:article.publisher?.name ?? null,
      url:article.article_url, time, related:symbol }];
  }) ?? null;
}

async function requestNewsPage(url: URL, key: string): Promise<MassivePage> {
  const response = await fetch(url, {
    headers: { Authorization:"Bearer " + key, Accept:"application/json" },
    redirect:"error", signal:AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(String(response.status));
  }
  const page = await response.json() as MassivePage;
  if ((page.status && page.status !== "OK") || !Array.isArray(page.results)) throw new Error("Unexpected response from Massive.");
  return page;
}

function weekKind(time: number) {
  const date = new Date(time);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return NEWS_PREFIX + iso(time - daysSinceMonday * DAY).slice(0, 10);
}

function collectRows(page: MassiveArticle[], job: Pick<Job, "from" | "to" | "through">) {
  const rows = new Map<string, CacheRow>();
  let matches = 0;
  let through = job.through;
  const from = Date.parse(job.from), to = Date.parse(job.to);
  for (const article of page) {
    const time = Date.parse(article.published_utc ?? "");
    if (!Number.isFinite(time) || time < from || time >= to) continue;
    if (time > Date.parse(through)) through = iso(time);
    const headline = typeof article.title === "string" ? article.title.trim().slice(0, 300) : "";
    const url = article.article_url ?? "";
    if (!article.id || !/^https?:\/\//i.test(url) || (!newsCatalyst(headline) && !appearanceHint.test(headline))) continue;
    const symbols = [...new Set((Array.isArray(article.tickers) ? article.tickers : [])
      .filter(symbol => typeof symbol === "string" && /^[A-Z][A-Z0-9./-]{0,14}$/.test(symbol)))];
    if (!symbols.length) continue;
    matches++;
    const item: BulkItem = { id:article.id, headline, summary:article.description?.slice(0,400) ?? null,
      url, source:article.publisher?.name ?? "Massive news", time:time / 1000 };
    const kind = weekKind(time);
    for (const symbol of symbols) {
      const index = symbol + ":" + kind;
      const row = rows.get(index) ?? { symbol, kind, data:{ items:[] } };
      row.data.items.push(item);
      rows.set(index,row);
    }
  }
  return { rows:[...rows.values()], matches, through };
}

async function saveRows(db: SupabaseClient, rows: CacheRow[]) {
  for (let offset = 0; offset < rows.length; offset += 100) {
    const batch = rows.slice(offset,offset + 100);
    const symbols = [...new Set(batch.map(row => row.symbol))];
    const weeks = [...new Set(batch.map(row => row.kind))];
    const { data, error } = await db.from("portfolio_cache").select("symbol,kind,data").in("symbol",symbols).in("kind",weeks);
    if (error) throw error;
    const saved = new Map((data ?? []).map(row => [row.symbol + ":" + row.kind, row.data?.items as BulkItem[] | undefined]));
    for (const row of batch) {
      const items = new Map((saved.get(row.symbol + ":" + row.kind) ?? []).map(item => [item.id,item]));
      for (const item of row.data.items) items.set(item.id,item);
      row.data.items = [...items.values()];
    }
    const { error: writeError } = await db.from("portfolio_cache").upsert(batch, { onConflict:"symbol,kind" });
    if (writeError) throw writeError;
  }
}

async function work(db: SupabaseClient, key: string) {
  const row = await readJob(db);
  if (!row || row.job.status !== "running" || (row.job.leaseUntil ?? 0) > Date.now()) return publicStatus(row?.job);
  const leaseId = crypto.randomUUID();
  const job: Job = { ...row.job, leaseId, leaseUntil:Date.now() + 90_000 };
  const { data: claimed, error } = await db.from("portfolio_cache").update({ data:job, fetched_at:iso(Date.now()) })
    .eq("symbol",JOB_SYMBOL).eq("kind",JOB_KIND).eq("fetched_at",row.version).select("fetched_at").maybeSingle();
  if (error) throw error;
  if (!claimed) return publicStatus((await readJob(db))?.job);
  async function save(release = false) {
    const { data, error } = await db.from("portfolio_cache")
      .update({ data:release ? { ...job, leaseId:undefined, leaseUntil:undefined } : job, fetched_at:iso(Date.now()) })
      .eq("symbol",JOB_SYMBOL).eq("kind",JOB_KIND).eq("data->>leaseId",leaseId).select("fetched_at").maybeSingle();
    if (error || !data) throw error ?? new Error("The bulk news worker no longer owns this job.");
  }
  try {
    const started = Date.now();
    for (let request = 0; request < 3 && Date.now() - started < 39_000; request++) {
      if (!(await takeApi("massive", true))) {
        job.message = "Waiting for the shared Massive allowance.";
        break;
      }
      const page = await fetchPage(key,job);
      const cursor = cursorFor(page.next_url);
      if (cursor && cursor === job.cursor) throw new Error("Massive returned the same page cursor.");
      const results = page.results ?? [];
      const batch = collectRows(results,job);
      await saveRows(db,batch.rows);
      job.pages++;
      job.articles += results.length;
      job.matches += batch.matches;
      job.through = cursor ? batch.through : job.to;
      job.cursor = cursor;
      job.message = null;
      job.failures = 0;
      if (!cursor) {
        job.status = "complete";
        // Each symbol read uses only the latest 183 days. Drop obsolete weekly buckets globally.
        await db.from("portfolio_cache").delete().like("kind",NEWS_PREFIX + "%")
          .lt("kind",weekKind(Date.parse(job.coveredFrom))).then(() => null);
        break;
      }
      await save();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "429") job.message = "Massive rate limit reached. The job will retry.";
    else {
      job.failures++;
      job.status = message === "401" || message === "403" || job.failures >= 3 ? "paused" : "running";
      job.message = message === "401" || message === "403" ? "Massive rejected the key or news access."
        : job.status === "paused" ? "The scan paused after repeated errors. Press Resume to retry the saved page."
        : "A page failed. The job will retry from the saved cursor.";
    }
  }
  await save(true);
  return publicStatus(job);
}

// ---------------- one stock's six months, on demand (the stock being viewed) ----------------
type StockJob = { status: "running" | "complete"; from: string; to: string; through: string; cursor: string | null;
  pages: number; articles: number; matches: number; version: number; message: string | null };
const stockStatus = (j?: StockJob | null) => !j ? { status:"idle" as const } : { status:j.status, from:j.from, to:j.to, pages:j.pages,
  articles:j.articles, matches:j.matches, message:j.message, percent:j.status === "complete" ? 100
    : Math.min(99, Math.max(0, Math.floor(100 * (Date.parse(j.through) - Date.parse(j.from)) / ((Date.parse(j.to) - Date.parse(j.from)) || 1)))) };
async function stockBackfill(db: SupabaseClient, key: string | undefined, symbol: string, step: boolean) {
  const { data:saved } = await db.from("portfolio_cache").select("data").eq("symbol",symbol).eq("kind",STOCK_KIND).maybeSingle();
  let job = saved?.data as StockJob | undefined;
  if (!step) return stockStatus(job);
  if (!key) return { ...stockStatus(job), error:"Add a Massive API key (MASSIVE_API_KEY) to back-fill news." };
  const now = Date.now();
  // a finished run in the last 12 hours with today's rules: nothing to do
  if (job?.status === "complete" && job.version === INDEX_VERSION && now - Date.parse(job.to) < 12 * 3600_000) return stockStatus(job);
  if (!job || job.status === "complete" || job.version !== INDEX_VERSION) {
    const from = windowStart(now);
    job = { status:"running", from, to:iso(now), through:from, cursor:null, pages:0, articles:0, matches:0, version:INDEX_VERSION, message:null };
  }
  const started = Date.now();
  try {
    for (let request = 0; request < 3 && Date.now() - started < 30_000; request++) {
      // the on-screen allowance: the person is waiting for this one
      if (!(await takeApi("massive", false))) { job.message = "Waiting for the Massive allowance (5 calls a minute)."; break; }
      const url = new URL(NEWS_URL);
      url.search = (job.cursor ? new URLSearchParams({ cursor:job.cursor }) : new URLSearchParams({
        ticker:symbol, "published_utc.gte":job.from, "published_utc.lt":job.to, sort:"published_utc", order:"asc", limit:"1000",
      })).toString();
      const page = await requestNewsPage(url,key);
      const cursor = cursorFor(page.next_url);
      const results = page.results ?? [];
      const batch = collectRows(results,job);
      await saveRows(db,batch.rows);
      job.pages++; job.articles += results.length; job.matches += batch.matches; job.message = null;
      job.through = cursor ? batch.through : job.to;
      job.cursor = cursor;
      if (!cursor) { job.status = "complete"; break; }
    }
  } catch (error) {
    const m = error instanceof Error ? error.message : "";
    job.message = m === "429" ? "Massive rate limit reached. Try again in a minute."
      : m === "401" || m === "403" ? "Massive rejected the key or news access." : "A page failed. Press again to continue.";
  }
  await db.from("portfolio_cache").upsert({ symbol, kind:STOCK_KIND, data:job, fetched_at:iso(Date.now()) },{ onConflict:"symbol,kind" });
  return stockStatus(job);
}

export async function chartBulkNews(db: SupabaseClient, action: string, symbol?: string) {
  if (action === "chart-bulk-news-stock" || action === "chart-bulk-news-stock-status") {
    if (!symbol || !/^[A-Z][A-Z0-9./-]{0,14}$/.test(symbol)) throw new Error("Valid ticker required.");
    return stockBackfill(db, Deno.env.get("MASSIVE_API_KEY")?.trim(), symbol, action === "chart-bulk-news-stock");
  }
  if (action === "chart-bulk-news-symbol") {
    if (!symbol || !/^[A-Z][A-Z0-9./-]{0,14}$/.test(symbol)) throw new Error("Valid ticker required.");
    const from = Date.parse(windowStart(Date.now()));
    const { data, error } = await db.from("portfolio_cache").select("data").eq("symbol",symbol)
      .like("kind",NEWS_PREFIX + "%").gte("kind",weekKind(from));
    if (error) throw error;
    const items = (data ?? []).flatMap(row => (row.data?.items ?? []) as BulkItem[])
      .filter(item => item.time * 1000 >= from).sort((a,b) => b.time - a.time);
    return { items };
  }
  const saved = await readJob(db);
  if (action === "chart-bulk-news-status") return publicStatus(saved?.job);
  if (action === "chart-bulk-news-pause") {
    if (saved?.job.status !== "running") return publicStatus(saved?.job);
    const job: Job = { ...saved.job, status:"paused", message:"Paused. Press Resume to continue from the saved page.", leaseId:undefined, leaseUntil:undefined };
    await db.from("portfolio_cache").update({ data:job, fetched_at:iso(Date.now()) }).eq("symbol",JOB_SYMBOL).eq("kind",JOB_KIND);
    return publicStatus(job);
  }
  const key = Deno.env.get("MASSIVE_API_KEY")?.trim();
  if (!key) return { ...publicStatus(saved?.job), error:"Add a Massive API key to scan market-wide news." };
  if (action === "chart-bulk-news-tick") return work(db,key);
  if (saved?.job.status === "running") return publicStatus(saved.job);
  const job = nextJob(saved?.job,Date.now());
  const record = { symbol:JOB_SYMBOL, kind:JOB_KIND, data:job, fetched_at:iso(Date.now()) };
  if (!saved) {
    const { error } = await db.from("portfolio_cache").insert(record);
    if (error && error.code !== "23505") throw error;
    if (error) return publicStatus((await readJob(db))?.job);
  } else {
    const { data, error } = await db.from("portfolio_cache").update({ data:job, fetched_at:record.fetched_at })
      .eq("symbol",JOB_SYMBOL).eq("kind",JOB_KIND).eq("fetched_at",saved.version).select("fetched_at").maybeSingle();
    if (error) throw error;
    if (!data) return publicStatus((await readJob(db))?.job);
  }
  return publicStatus(job);
}
