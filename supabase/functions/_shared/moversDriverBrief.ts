export interface DriverBriefSource {
  title: string;
  url: string | null;
  source: string | null;
  time: string | null;
}

export interface DriverBrief {
  whatHappened: string;
  whyItMatters: string;
  watch: string;
  sources: DriverBriefSource[];
}

export const driverBriefKey = (date: string, title: string) => `driver-brief:v1:${date}:${title}`;

function newsUrl(url: unknown): string | null {
  if (typeof url !== "string" || url.length > 4096) return null;
  try {
    const parsed = new URL(url);
    return ["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : null;
  } catch { return null; }
}

export function readDriverBrief(value: unknown, articles: DriverBriefSource[], grounded: unknown): DriverBrief | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  const paragraph = (key: string) => typeof data[key] === "string" ? data[key].trim() : "";
  const whatHappened = paragraph("whatHappened");
  const whyItMatters = paragraph("whyItMatters");
  const watch = paragraph("watch");
  if ([whatHappened, whyItMatters, watch].some(text => !text || text.length > 1000) || data.insufficient === true) return null;

  const sources = new Map<string, DriverBriefSource>();
  const add = (source: DriverBriefSource) => {
    const url = newsUrl(source.url);
    if (url && !sources.has(url)) sources.set(url, { ...source, url });
  };
  if (Array.isArray(data.sourceIds)) for (const id of data.sourceIds) {
    if (Number.isInteger(id) && articles[id - 1]) add(articles[id - 1]);
  }
  if (Array.isArray(grounded)) for (const source of grounded) {
    if (source && typeof source.title === "string" && source.title.trim()) {
      add({ title: source.title.slice(0, 200), url: source.url, source: "Web search", time: null });
    }
  }
  return sources.size ? { whatHappened, whyItMatters, watch, sources: [...sources.values()].slice(0, 6) } : null;
}
