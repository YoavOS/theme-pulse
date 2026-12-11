// Shared shapes for "where the revenue comes from" (no Deno APIs: the front end imports these types).
export type SourceAxis = "segment" | "product" | "region";
export type SourceSeries = { member: string; label: string; values: (number | null)[] };
export type RevenueSources = { quarters: string[]; axes: Partial<Record<SourceAxis, SourceSeries[]>>; filings: { form: string; filed: string; url: string }[] };
export type RevenueSourcesResult = RevenueSources & {
  basis: "quarterly" | "yearly";
  latest?: string;
  checkedAt: string;
  note?: string;
};
