export type ForwardEstimate = {
  source: "Tradytics" | "Equibles";
  end: string;
  observedOn: string;
  values: Partial<Record<Exclude<GuidanceField,"dilutedEPS"> | "eps",number|null>>;
};

export function parseTradyticsEstimates(payload: unknown, symbol: string, observedOn: string): ForwardEstimate[] | null {
  const data = (payload as {data?: unknown} | null)?.data;
  if (!Array.isArray(data)) return null;
  const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
  return data.flatMap(row => {
    if (row?.symbol !== symbol || typeof row.period_end !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.period_end) ||
      !Number.isFinite(Date.parse(row.period_end)) || !/^Q[1-4]$/.test(row.fiscal_period)) return [];
    const values = {revenue:number(row.revenue_average_usd),eps:number(row.eps_average),net:number(row.net_income_average_usd)};
    return Object.values(values).some(value => value != null)
      ? [{source:"Tradytics" as const,end:row.period_end,observedOn,values}] : [];
  });
}
export type GuidanceField = "revenue" | "dilutedEPS" | "net" | "operating" | "ocf" | "sbc";
export type GuidanceEstimate = {
  field: GuidanceField; year: number; quarter: number; observedOn: string;
  estimate: number; low: number; high: number; url: string | null;
};

const guidanceFields: Record<string, GuidanceField> = {
  revenue:"revenue", "total revenue":"revenue", "net sales":"revenue",
  "diluted eps":"dilutedEPS", "diluted earnings per share":"dilutedEPS", "earnings per diluted share":"dilutedEPS",
  "net income":"net", "net profit":"net", "net income loss":"net",
  "operating income":"operating", "operating profit":"operating", "income from operations":"operating",
  "operating cash flow":"ocf", "cash flow from operations":"ocf", "net cash provided by operating activities":"ocf",
  "stock based compensation":"sbc", "share based compensation":"sbc", "stock compensation":"sbc",
  "stock based compensation expense":"sbc", "share based compensation expense":"sbc",
};

export function parseEquiblesGuidance(payload: unknown, symbol: string): GuidanceEstimate[] | null {
  const response = payload as {ticker?: unknown; data?: unknown} | null;
  if (response?.ticker !== symbol || !Array.isArray(response.data)) return null;
  return response.data.flatMap(row => {
    if (typeof row?.metric !== "string" || typeof row.filedDate !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.filedDate) || !Number.isFinite(Date.parse(row.filedDate)) ||
      !Number.isInteger(row.fiscalYear) || ![1,2,3,4].includes(row.fiscalQuarter) || !["Gaap","Unspecified"].includes(row.basis)) return [];
    const metric = row.metric.toLowerCase().replace(/^gaap\s+/,"").replace(/[^a-z0-9]+/g," ").trim();
    const field = Object.prototype.hasOwnProperty.call(guidanceFields,metric) ? guidanceFields[metric] : undefined;
    if (!field || row.unit !== (field === "dilutedEPS" ? "USD/share" : "USD") ||
      ![row.low,row.high,row.midpoint].every(v => typeof v === "number" && Number.isFinite(v)) ||
      row.low > row.midpoint || row.midpoint > row.high) return [];
    const url = typeof row.filingUrl === "string" && /^https:\/\/(equibles\.com|www\.sec\.gov)\//.test(row.filingUrl) ? row.filingUrl : null;
    return [{field,year:row.fiscalYear,quarter:row.fiscalQuarter,observedOn:row.filedDate,
      estimate:row.midpoint,low:row.low,high:row.high,url}];
  });
}

export function parseEquiblesConsensus(payload: unknown, symbol: string, today: string): ForwardEstimate[] | null {
  const response = payload as {ticker?:unknown;status?:unknown;capturedAt?:unknown;data?:unknown}|null;
  if (response?.ticker !== symbol || !Array.isArray(response.data)) return null;
  if (response.status !== "Available" || typeof response.capturedAt !== "string" || !Number.isFinite(Date.parse(response.capturedAt))) return [];
  const observedOn = new Date(response.capturedAt).toISOString().slice(0,10);
  if (observedOn > today) return [];
  const candidates = new Map<string,Map<string,number|null>>();
  for (const row of response.data) {
    if (typeof row?.metric !== "string" || typeof row.period !== "string" || row.dimensions || row.analyst ||
      row.statistic !== "Average") continue;
    const end = row.period.match(/^Q(?:uarter)? ending (\d{4}-\d{2}-\d{2})$/i)?.[1];
    if (!end || !Number.isFinite(Date.parse(end)) || new Date(end).toISOString().slice(0,10) !== end) continue;
    const metric = row.metric.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
    const field = metric === "eps" ? "dilutedEPS" : Object.prototype.hasOwnProperty.call(guidanceFields,metric) ? guidanceFields[metric] : null;
    if (!field || (field === "dilutedEPS" ? row.unit !== "USD" && row.unit !== "USD/share" : row.unit !== "USD")) continue;
    const value = typeof row.value === "number" || typeof row.value === "string" && /^-?\d+(?:\.\d+)?$/.test(row.value)
      ? Number(row.value) : NaN;
    if (!Number.isFinite(value)) continue;
    const key = field === "dilutedEPS" ? "eps" : field;
    const observations = candidates.get(end) ?? new Map<string,number|null>();
    if (observations.has(key) && observations.get(key) !== value) observations.set(key,null);
    else observations.set(key,value);
    candidates.set(end,observations);
  }
  return [...candidates].flatMap(([end,values])=>[...values.values()].some(value=>value!=null)
    ? [{source:"Equibles" as const,end,observedOn,values:Object.fromEntries(values)}] : []);
}
