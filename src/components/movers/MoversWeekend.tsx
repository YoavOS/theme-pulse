import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, ChevronDown, ExternalLink, Eye, Loader2, Minimize2, RefreshCw } from "lucide-react";
import { EarningsCompanyLogo } from "@/components/earnings/EarningsCompanyLogo";
import { moversWeekendMoveHeadlines, moversWeekendMoveNews, moversWeekendNews, moversWeekendRecap, type Source } from "@/lib/moversCatalysts";
import { articleKey } from "../../../supabase/functions/_shared/moversStockNews";
import { weeklyReportTiming, type WeekendArticle, type WeekendWindow, type WeeklyMove } from "../../../supabase/functions/_shared/moversWeekend";
import { ReportTone } from "./ReportTone";
import { DOWN, TypeChip, ToneText, UP, tint } from "./catalystStyle";
import { catalystTheme, cleanHeadline, marketHeadlines } from "@/lib/weekendNews";

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York", timeZoneName: "short" });
const dateLabel = (date: string) => dateFormat.format(new Date(date));
const moveLabel = (move: number) => `${move >= 0 ? "+" : ""}${move.toFixed(1)}%`;
const moveColor = (move: number) => move >= 0 ? "text-[hsl(142_62%_55%)]" : "text-[hsl(0_78%_63%)]";
const dayFormat = new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
const box = "rounded-xl border border-border bg-card px-4 py-3";
type WeeklyLeads = Awaited<ReturnType<typeof moversWeekendMoveHeadlines>>;

function MoveList({ title, rows, window, headlines, pending, expanded, select, up }: {
  title: string; rows: WeeklyMove[]; window: WeekendWindow; headlines?: WeeklyLeads;
  pending: boolean; expanded: string | null; select: (symbol: string) => void; up: boolean;
}) {
  const color = up ? UP : DOWN;
  return <section className={`${box} border-t-2`} style={{ borderTopColor: color }}>
    <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold"><span className="size-2 rounded-full" style={{ background: color }} />{title}</h3>
    {rows.length ? <ul className="divide-y divide-border/70">{rows.map(row => <WeeklyMoveRow key={row.symbol}
      row={row} window={window} headline={headlines?.[row.symbol]} pending={pending}
      open={expanded === row.symbol} toggle={() => select(row.symbol)} />)}</ul>
      : <p className="py-2 text-xs text-muted-foreground">No matching weekly moves in the saved prices.</p>}
  </section>;
}

function WeeklyMoveRow({ row, window, headline, pending, open, toggle }: {
  row: WeeklyMove; window: WeekendWindow; headline?: WeeklyLeads[string]; pending: boolean; open: boolean; toggle: () => void;
}) {
  const query = useQuery({ queryKey: ["movers-weekly-stock-news",window.end,row.symbol,row.chg,row.lead?.summary],
    queryFn: () => moversWeekendMoveNews(window.end,row.symbol), enabled: open, retry: false, staleTime: 30 * 60_000 });
  const brief = query.data?.brief;
  const lead = row.lead?.summary ?? headline?.summary;
  const found = brief?.bull ? brief.what : lead ?? brief?.what;
  const summary = found ?? (pending ? "Checking reports from the week…" : "No clear catalyst yet · open for the evidence");
  // the catalyst type as a colored chip (like the daily view); only a word when there is no saved type
  const status = brief?.confidence === "unclear" ? "Cause unclear" : !row.lead?.type && (brief?.bull || headline) ? "Possible catalyst" : null;
  const id = `weekly-move-${row.symbol}`;
  const strongestDay = query.data?.strongestDay;
  return <li className="py-1">
    <button type="button" aria-expanded={open} aria-controls={id} aria-label={`What moved ${row.symbol}?`} onClick={toggle}
      className="block w-full rounded-md px-1.5 py-2 text-start hover:bg-accent/45 focus-visible:outline focus-visible:outline-primary">
      <span className="flex items-center gap-2">
        <EarningsCompanyLogo symbol={row.symbol} />
        <span className="min-w-0 flex-1"><b className="block text-[13px]">{row.symbol}</b>
          <span className="block truncate text-xs text-muted-foreground">{row.name ?? row.sector}</span></span>
        <b className={`font-mono text-sm tabular-nums ${moveColor(row.chg)}`}>{moveLabel(row.chg)}</b>
        <ChevronDown size={13} className={`shrink-0 text-muted-foreground ${open ? "rotate-180" : ""}`} aria-hidden />
      </span>
      <span className={`mt-1 text-xs leading-snug ${found ? "text-foreground/85" : "text-muted-foreground"} ${open ? "block" : "line-clamp-1"}`}>
        {row.lead?.type && <TypeChip t={row.lead.type} />}{status && <b className="me-1.5 text-primary">{status}</b>}<ToneText text={summary} />
      </span>
    </button>
    <div id={id} hidden={!open}>
      {open && <section aria-label={`${row.symbol} weekly catalyst explanation`} className="mb-2 mt-1 space-y-2 rounded-lg border border-primary/25 bg-primary/5 p-2.5 text-xs leading-relaxed">
        {query.isFetching && !brief && <p role="status" className="text-muted-foreground">Checking what drove the move and labeling each report…</p>}
        {strongestDay && <p className="text-muted-foreground">Largest same-direction session in saved prices · {dateLabel(strongestDay.date)} · <b className={moveColor(strongestDay.change)}>{moveLabel(strongestDay.change)}</b></p>}
        {brief?.why && <p><b>Why it matters </b>{brief.why}</p>}
        {brief?.bull && <p><b className="text-emerald-400">Bull case </b>{brief.bull}</p>}
        {brief?.bear && <p><b className="text-rose-400">Bear case </b>{brief.bear}</p>}
        {brief?.watch && <p><b>What to watch </b>{brief.watch}</p>}
        {headline && !brief?.bull && <ArticleLink article={headline.source} showDate />}
        {!query.isFetching && !brief?.bull && <p className="text-muted-foreground">
          A detailed explanation is unavailable. <button type="button" onClick={() => void query.refetch()} className="text-primary hover:underline">Try again</button>
        </p>}
        {!!query.data?.reports.length && <div className="space-y-1.5 border-t border-border pt-2">
          <h4 className="font-semibold">Reports and sentiment</h4>
          {query.data.reports.map(source => <article key={articleKey(source)} className="border-b border-border/60 pb-1.5 last:border-b-0">
            <ArticleLink article={source} showDate />
            {brief?.sources.some(used => articleKey(used) === articleKey(source)) && <p className="mb-0.5 text-primary">Used in the explanation</p>}
            {weeklyReportTiming(source.time,window) === "after cutoff" && <p className="mb-0.5 text-muted-foreground">Published after the weekly close</p>}
            <ReportTone sentiment={brief?.tones[articleKey(source)]} />
          </article>)}
        </div>}
      </section>}
    </div>
  </li>;
}

function ArticleLink({ article, showDate = false }: { article: Source; showDate?: boolean }) {
  return <a href={article.url} target="_blank" rel="noreferrer" className="flex items-start gap-1.5 py-1 text-xs leading-snug text-primary hover:underline">
    <ExternalLink size={11} className="mt-0.5 shrink-0" />
    <span>{article.title}{(article.source || (showDate && article.time)) && <span className="ms-1 text-muted-foreground">
      · {[article.source, showDate && article.time ? timeFormat.format(new Date(article.time)) : null].filter(Boolean).join(" · ")}
    </span>}</span>
  </a>;
}

type Candidate = NonNullable<Awaited<ReturnType<typeof moversWeekendNews>>>["candidates"][number];

/** One potential catalyst: a colored theme stripe, the story in a few lines, what to watch, and source chips. */
function CandidateCard({ item }: { item: Candidate }) {
  const [more, setMore] = useState(false);
  const theme = catalystTheme(item.title, item.affected);
  return <article className="rounded-xl border border-border border-s-4 bg-card px-4 py-3" style={{ borderInlineStartColor: theme.color }}>
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="rounded px-1.5 py-px font-bold uppercase tracking-wide" style={{ color: theme.color, background: tint(theme.color) }}>{theme.label}</span>
      {item.affected.filter(label => label.toLowerCase() !== theme.label.toLowerCase()).map((label,j) => <span key={j} className="rounded px-1.5 py-px text-muted-foreground ring-1 ring-border">{label}</span>)}
    </div>
    <h4 className="mt-1.5 text-[15px] font-semibold leading-snug">{item.title}</h4>
    <p className={`mt-1 text-[13px] leading-relaxed text-foreground/85 ${more ? "" : "line-clamp-2"}`}>{item.why}</p>
    {item.why.length > 160 && <button type="button" onClick={() => setMore(!more)} className="text-[11px] text-primary hover:underline">{more ? "Less" : "More"}</button>}
    {item.watch && <p className="mt-1.5 flex gap-1.5 text-xs leading-snug text-muted-foreground"><Eye size={12} className="mt-0.5 shrink-0" style={{ color: theme.color }} aria-label="What to watch" /><span className={more ? "" : "line-clamp-1"}>{item.watch}</span></p>}
    {!!item.articles.length && <div className="mt-2 flex flex-wrap gap-1.5">{item.articles.map(a => <a key={a.url} href={a.url} target="_blank" rel="noreferrer" title={a.title}
      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:border-primary/50 hover:text-primary">
      {a.source ?? "Source"}<ExternalLink size={10} /></a>)}</div>}
  </article>;
}

/** Market-related weekend headlines as a compact timeline; listicles, opinion and unrelated world news are left out. */
function WeekendHeadlines({ articles, used }: { articles: WeekendArticle[]; used: Set<string> }) {
  const [all, setAll] = useState(false);
  const rows = marketHeadlines(articles, used);
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, 8);
  return <section className={box}>
    <h3 className="mb-1 flex items-baseline justify-between text-sm font-semibold">Latest weekend news<span className="text-[11px] font-normal text-muted-foreground">{rows.length} market headlines</span></h3>
    <ul className="divide-y divide-border/60">{shown.map(a => {
      const theme = catalystTheme(a.title);
      return <li key={a.url}><a href={a.url} target="_blank" rel="noreferrer" className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2 py-1.5 text-xs hover:text-primary">
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{a.time ? dayFormat.format(new Date(a.time)) : ""}</span>
        <span className="leading-snug"><span className="me-1.5" style={{ color: theme.color }} aria-hidden>●</span>{cleanHeadline(a.title, a.source)}<span className="ms-1.5 text-muted-foreground">{a.source}</span></span>
      </a></li>;
    })}</ul>
    {rows.length > 8 && <button type="button" onClick={() => setAll(!all)} className="mt-1 text-[11px] text-primary hover:underline">{all ? "Show fewer" : `Show all ${rows.length}`}</button>}
  </section>;
}

export default function MoversWeekend({ window, onArchive, onClose }: {
  window: WeekendWindow; onArchive: (date?: string, story?: string) => void; onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState<string | null>(null);
  const newsKey = ["movers-weekend-news", window.end];
  const recapQuery = useQuery({ queryKey: ["movers-weekly-recap", window.end], queryFn: moversWeekendRecap, staleTime: 20 * 60_000, retry: false });
  const headlines = useQuery({ queryKey: ["movers-weekly-headlines",window.end],
    queryFn: () => moversWeekendMoveHeadlines(window.end), enabled: !!recapQuery.data,
    staleTime: 30 * 60_000, refetchOnWindowFocus: false, retry: false });
  const newsQuery = useQuery({ queryKey: newsKey, queryFn: () => moversWeekendNews(), staleTime: 25 * 60_000, refetchInterval: 30 * 60_000, retry: false });
  const refresh = useMutation({ mutationFn: () => moversWeekendNews(true), onSuccess: next => queryClient.setQueryData(newsKey, next) });
  const recap = recapQuery.data, news = newsQuery.data;
  const loading = newsQuery.isFetching || refresh.isPending;
  return <div role="dialog" aria-label="Top movers and catalysts" className="fixed inset-0 z-50 flex flex-col bg-background p-3">
    <header className="flex flex-wrap items-center justify-between gap-2 rounded-t-xl border border-border bg-card px-4 py-3 sm:px-6">
      <div><p className="text-xs text-muted-foreground">Top Movers &amp; Catalysts</p>
        <h2 className="text-xl font-semibold">Weekend recap <span className="ms-2 text-sm font-medium text-muted-foreground">{dateLabel(window.start)} – {dateLabel(window.end)}</span></h2></div>
      <div className="flex gap-2">
        <button type="button" onClick={() => onArchive()} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-accent">Daily archive</button>
        <button type="button" aria-label="Back to the dashboard" onClick={onClose} className="rounded-lg border border-border p-2 hover:bg-accent"><Minimize2 size={15} /></button>
      </div>
    </header>
    <div className="flex-1 overflow-y-auto rounded-b-xl border-x border-b border-border bg-background px-3 py-4 sm:px-6">
      <div className="mx-auto grid max-w-[1600px] items-start gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <div><h3 className="text-base font-semibold">Last week’s biggest movers</h3>
            <p className="mt-1 text-xs text-muted-foreground">{dateLabel(window.base)} close to {dateLabel(window.end)} close.
              {recap && <> Price coverage {recap.priceCoverage.matched.toLocaleString()} of {recap.priceCoverage.universe.toLocaleString()} tracked stocks.</>}</p></div>
          {recapQuery.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading saved prices and catalysts…</p>
            : recapQuery.isError ? <p role="status" className="text-sm text-muted-foreground">Weekly recap unavailable. <button type="button" onClick={() => void recapQuery.refetch()} className="text-primary hover:underline">Try again</button></p>
            : recap && <>
              <div className="grid items-start grid-cols-1 gap-3 sm:grid-cols-2">
                {[{ title: "Biggest gainers", rows: recap.gainers, up: true },{ title: "Biggest losers", rows: recap.losers, up: false }].map(list =>
                  <MoveList key={list.title} {...list} window={window} headlines={headlines.data} pending={headlines.isFetching}
                    expanded={expanded} select={symbol => setExpanded(current => current === symbol ? null : symbol)} />)}
              </div>
              <section className={box}>
                <h3 className="text-sm font-semibold">Biggest moves with a company catalyst</h3>
                <p className="mt-1 text-xs text-muted-foreground">Saved catalyst notes cover {recap.archivedDates.length} of {recap.tradingDays} sessions. Each percentage is for the session shown.</p>
                {recap.catalysts.length ? <ul className="mt-1 divide-y divide-border/70">{recap.catalysts.map(event => <li key={event.symbol}>
                  <button type="button" onClick={() => onArchive(event.date)} className="block w-full py-2.5 text-start hover:text-primary">
                    <span className="flex flex-wrap items-center gap-x-2 text-xs"><EarningsCompanyLogo symbol={event.symbol} /><b>{event.symbol}</b><b className={`font-mono tabular-nums ${moveColor(event.chg)}`}>{moveLabel(event.chg)}</b>
                      <span className="text-muted-foreground">{dateLabel(event.date)}{event.session === "pre" ? " · pre-market" : event.session === "post" ? " · after hours" : ""}</span><ArrowUpRight size={12} className="ms-auto text-muted-foreground" /></span>
                    <span className="mt-1 line-clamp-2 text-xs leading-relaxed text-foreground/85"><TypeChip t={event.type} /><ToneText text={event.summary} /></span>
                  </button>
                </li>)}</ul> : <p className="mt-2 text-xs text-muted-foreground">No company catalyst notes were saved for these sessions.</p>}
              </section>
              {!!recap.drivers.length && <section className={box}><h3 className="mb-1 text-sm font-semibold">Last week’s market drivers</h3>
                {recap.drivers.map(item => <button type="button" key={item.date + item.title} onClick={() => onArchive(item.date, item.title)}
                  className="block w-full border-t border-border py-2 text-start first-of-type:border-t-0 hover:text-primary">
                  <span className="me-2 font-mono text-[11px] text-muted-foreground">{dateLabel(item.date)}</span><span className="text-xs font-semibold" style={{ color: catalystTheme(item.title).color }}>●</span> <span className="text-xs font-semibold">{item.title}</span>
                  <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{item.summary}</span>
                </button>)}
              </section>}
            </>}
        </div>
        <div className="min-w-0 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div><h3 className="text-base font-semibold">Potential catalysts</h3>
              <p className="mt-1 text-xs text-muted-foreground">News since the last close · Next U.S. session {dateLabel(window.next)}{news && <> · Checked {timeFormat.format(new Date(news.checkedAt))}</>}</p></div>
            <button type="button" onClick={() => refresh.mutate()} disabled={loading} aria-label="Refresh weekend news" className="rounded-lg border border-border p-2 hover:bg-accent disabled:opacity-50">
              {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</button>
          </div>
          {!news && loading && <p role="status" className="text-sm text-muted-foreground">Checking weekend news…</p>}
          {(newsQuery.isError || refresh.isError) && <p role="status" className="text-xs text-muted-foreground">The news check failed. Use Refresh to try again.</p>}
          {news && !news.candidates.length && <p className="text-sm text-muted-foreground">{news.articles.length ? "No supported catalyst analysis yet. The latest source articles are below." : "No fresh articles from the monitored sources yet."}</p>}
          {news?.candidates.map((item,i) => <CandidateCard key={i} item={item} />)}
          {!!news?.articles.length && <WeekendHeadlines articles={news.articles} used={new Set(news.candidates.flatMap(c => c.articles.map(a => a.url)))} />}
        </div>
      </div>
    </div>
  </div>;
}
