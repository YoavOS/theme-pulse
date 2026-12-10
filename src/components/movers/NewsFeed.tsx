import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { FeedItem, NewsFeed, NewsSentiment, NewsType } from "../../../supabase/functions/_shared/moversNewsFeed";

/**
 * The Brief panel's News view: today's market news, newest first, each headline with its sentiment for stocks,
 * what kind of news it is, the tickers or sectors it touches and one line on why — in the Movers & Catalysts style.
 */
const UP = "hsl(142 62% 55%)", DOWN = "hsl(0 78% 63%)", MIXED = "hsl(43 96% 56%)", FLAT = "hsl(220 10% 62%)";
const TONE: Record<NewsSentiment, { label: string; color: string }> = {
  bullish: { label: "Bullish", color: UP }, bearish: { label: "Bearish", color: DOWN }, mixed: { label: "Mixed", color: MIXED }, neutral: { label: "Neutral", color: FLAT },
};
const TYPE_COLOR: Record<NewsType, string> = {
  MACRO: "hsl(200 70% 66%)", EARNINGS: "hsl(43 96% 56%)", GUIDANCE: "hsl(43 96% 56%)", DEAL: "hsl(270 90% 80%)", ANALYST: "hsl(172 66% 60%)",
  FDA: "hsl(330 80% 72%)", PRODUCT: "hsl(190 80% 62%)", OFFERING: "hsl(15 85% 65%)", INDEX: "hsl(222 90% 76%)", SECTOR: "hsl(270 60% 72%)",
  LEGAL: "hsl(5 70% 68%)", OTHER: "hsl(220 10% 62%)",
};
type Filter = "all" | NewsSentiment;

async function loadFeed(force: boolean) {
  const { data, error } = await supabase.functions.invoke("movers-catalysts", { body: { action: "news-feed", force } });
  if (error) throw new Error(error.message);
  return (data?.feed ?? null) as NewsFeed | null;
}
const etTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

export function NewsFeedView({ onBack }: { onBack: () => void }) {
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const feed = useQuery({ queryKey: ["brief-news-feed"], queryFn: () => loadFeed(false), staleTime: 5 * 60_000, refetchInterval: 10 * 60_000, refetchOnWindowFocus: false, retry: 1 });
  const [filter, setFilter] = useState<Filter>("all");
  const [type, setType] = useState<NewsType | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const items = feed.data?.items ?? [];
  // the list shows at once; ratings arrive in rounds of up to 40 stories
  const unrated = items.filter((i) => !i.sentiment).length;
  const rating = useRef(false);
  const [ratingNow, setRatingNow] = useState(false);
  useEffect(() => {
    if (!unrated || rating.current) return;
    rating.current = true; setRatingNow(true);
    void (async () => {
      try {
        for (let round = 0; round < 4; round++) {
          const { data } = await supabase.functions.invoke("movers-catalysts", { body: { action: "news-feed-rate" } });
          if (data?.feed) qc.setQueryData(["brief-news-feed"], data.feed);
          if (!data?.left) break;
        }
      } catch { /* the next refresh tries again */ } finally { rating.current = false; setRatingNow(false); }
    })();
  }, [feed.data?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => {
    const c: Record<NewsSentiment, number> = { bullish: 0, bearish: 0, mixed: 0, neutral: 0 };
    for (const i of items) if (i.sentiment) c[i.sentiment]++;
    return c;
  }, [items]);
  const types = useMemo(() => {
    const m = new Map<NewsType, number>();
    for (const i of items) if (i.type && i.type !== "OTHER") m.set(i.type, (m.get(i.type) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);
  const shown = items.filter((i) => (filter === "all" || i.sentiment === filter) && (!type || i.type === type));
  const rated = counts.bullish + counts.bearish + counts.mixed + counts.neutral;
  const refresh = () => {
    setRefreshing(true);
    void loadFeed(true).then((d) => { if (d) qc.setQueryData(["brief-news-feed"], d); }).catch(() => {}).finally(() => setRefreshing(false));
  };

  return (
    <section aria-label="Market news" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-4 py-2">
        <button onClick={onBack} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11.5px] text-muted-foreground hover:text-foreground"><ArrowLeft size={11} /> Brief</button>
        <h3 className="text-[13px] font-semibold">Market news</h3>
        {feed.data?.at && <span className="text-[10.5px] text-muted-foreground">{etTime(feed.data.at)} ET</span>}
        {ratingNow && unrated > 0 && <span className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground"><Loader2 size={10} className="animate-spin" />rating {unrated}</span>}
        <button onClick={refresh} disabled={feed.isFetching || refreshing} aria-label="Refresh news" title="Refresh"
          className="ms-auto grid size-6 place-items-center rounded-md border border-border text-muted-foreground hover:text-foreground disabled:opacity-50">
          {feed.isFetching || refreshing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
        </button>
      </div>

      {/* sentiment balance: also the filter */}
      {rated > 0 && <div className="space-y-1.5 border-b border-white/[0.06] px-4 py-2">
        <div className="flex h-1.5 overflow-hidden rounded-full bg-white/5" aria-hidden="true">
          {(["bullish", "mixed", "neutral", "bearish"] as NewsSentiment[]).map((s) => counts[s] > 0 && <span key={s} style={{ width: `${(counts[s] / rated) * 100}%`, background: TONE[s].color, opacity: s === "neutral" ? 0.5 : 0.9 }} />)}
        </div>
        <div className="flex flex-wrap gap-1 text-[11px]">
          {(["all", "bullish", "bearish", "mixed", "neutral"] as Filter[]).map((f) => (
            <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f}
              className={`rounded-full border px-2 py-0.5 ${filter === f ? "border-[hsl(222_82%_64%)] bg-[hsl(222_82%_64%/0.12)] text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}>
              {f === "all" ? `All ${items.length}` : <><span className="me-1 inline-block size-1.5 rounded-full align-middle" style={{ background: TONE[f].color }} />{TONE[f].label} {counts[f]}</>}
            </button>
          ))}
        </div>
        {types.length > 1 && <div className="flex flex-wrap gap-1">
          {types.map(([t, n]) => (
            <button key={t} onClick={() => setType(type === t ? null : t)} aria-pressed={type === t}
              className="rounded px-1.5 py-px text-[10px] font-bold tracking-wide"
              style={{ color: TYPE_COLOR[t], background: `color-mix(in srgb, ${TYPE_COLOR[t]} ${type === t ? 30 : 12}%, transparent)`, outline: type === t ? `1px solid ${TYPE_COLOR[t]}` : undefined }}>
              {t} <span className="font-normal opacity-75">{n}</span>
            </button>
          ))}
        </div>}
      </div>}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
        {feed.isLoading ? <p className="px-4 py-3 text-[12px] text-muted-foreground">Reading today's market news…</p>
          : feed.isError && !items.length ? <p className="px-4 py-3 text-[12px] text-muted-foreground">The news could not load. <button onClick={refresh} className="text-primary hover:underline">Try again</button></p>
          : !shown.length ? <p className="px-4 py-3 text-[12px] text-muted-foreground">{items.length ? "No news matches this filter." : "No market news saved yet today."}</p>
          : shown.map((i) => <NewsRow key={i.id} i={i} open={open === i.id} onToggle={() => setOpen(open === i.id ? null : i.id)} />)}
        {items.length > 0 && <p className="px-4 py-2 text-[10.5px] text-muted-foreground">Sentiment is what each story means for the stocks it touches, read by AI from the headline. Not advice.</p>}
      </div>
    </section>
  );
}

function NewsRow({ i, open, onToggle }: { i: FeedItem; open: boolean; onToggle: () => void }) {
  const tone = i.sentiment ? TONE[i.sentiment] : null;
  const c = i.type ? TYPE_COLOR[i.type] : null;
  const tags = [...i.tickers, ...i.affects];
  return (
    <article className={`border-b border-white/[0.05] px-4 py-2 ${open ? "bg-[linear-gradient(90deg,hsl(222_82%_64%/0.12),hsl(222_82%_64%/0.02))]" : "hover:bg-white/[0.025]"}`}
      style={{ boxShadow: `inset 3px 0 0 ${tone?.color ?? "transparent"}` }}>
      <button onClick={onToggle} aria-expanded={open} className="block w-full text-start">
        <div className="flex items-start gap-2">
          <p className={`min-w-0 flex-1 text-[12.5px] leading-[1.45] text-foreground/90 ${open ? "" : "line-clamp-2"}`}>
            {c && i.type !== "OTHER" && <span className="me-1.5 inline-block rounded px-1.5 py-px align-[1px] text-[10px] font-bold tracking-wide" style={{ color: c, background: `color-mix(in srgb, ${c} 14%, transparent)` }}>{i.type}</span>}
            {i.title.replace(/ - [^-]{2,40}$/, "")}
          </p>
          <span className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-semibold" style={tone ? { color: tone.color, background: `color-mix(in srgb, ${tone.color} 14%, transparent)` } : undefined}>
            {tone?.label ?? <span className="text-muted-foreground">Rating…</span>}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[10.5px] text-muted-foreground">
          {tags.slice(0, 4).map((t) => <span key={t} className={/^[A-Z.]{1,6}$/.test(t) ? "font-mono font-semibold text-foreground/80" : ""}>{t}</span>)}
          {tags.length > 0 && <span>·</span>}
          <span>{etTime(i.time)}</span>{i.source && <span>· {i.source}</span>}
        </div>
      </button>
      {open && <div className="mt-1.5 space-y-1.5 text-[12px] leading-relaxed">
        {i.why && <p><b className="text-foreground/80">Why it matters </b><span className="text-foreground/85">{i.why}</span></p>}
        {i.summary && <p className="text-muted-foreground">{i.summary}</p>}
        <a href={i.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary hover:underline">Read the article <ExternalLink size={10} /></a>
      </div>}
    </article>
  );
}
