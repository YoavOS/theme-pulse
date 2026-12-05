const decode = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, "").trim();

export async function googleNews(query: string) {
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6_000) });
    if (!r.ok) { await r.body?.cancel(); return []; }
    const xml = await r.text();
    const items = xml.split("<item>").slice(1, 16);
    return items.map((it) => {
      const tag = (t: string) => { const m = it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return m ? decode(m[1]) : null; };
      const date = tag("pubDate");
      return {
        title: tag("title") ?? "", url: tag("link") ?? "", source: tag("source"),
        time: date && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : null,
      };
    }).filter((i) => i.title && i.url);
  } catch { return []; }
}

