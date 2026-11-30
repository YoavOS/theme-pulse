export type ConsensusMetric = "eps" | "revenue";
export type ConsensusValues = { estimate: number | null; actual: number | null; source?: string };
export type ConsensusAmounts = { eps: ConsensusValues; revenue: ConsensusValues; source: string };

type VendorValues = { epsActual: number | null; epsEstimate: number | null; revenueActual: number | null; revenueEstimate: number | null; epsSource?:string|null; revenueSource?:string|null };

export function consensusAmounts(row: VendorValues, source: string): ConsensusAmounts {
  return { eps:{estimate:row.epsEstimate, actual:row.epsActual,source:row.epsSource??source},
    revenue:{estimate:row.revenueEstimate, actual:row.revenueActual,source:row.revenueSource??source}, source };
}

export function classifySurprise(metric: ConsensusMetric, values: ConsensusValues) {
  const { estimate, actual } = values;
  if (estimate == null) return null;
  if (actual == null) return { status:"pending" as const, difference:null, percent:null };
  const difference = actual - estimate;
  // A cent of EPS rounding or a few basis points of revenue precision should not imply a miss.
  const threshold = metric === "eps" ? 0.005 : Math.max(Math.abs(estimate) * 0.0005, 1);
  const status = Math.abs(difference) <= threshold + 1e-10 ? "inline" as const : difference > 0 ? "beat" as const : "miss" as const;
  const percent = Math.abs(estimate) >= (metric === "eps" ? 0.01 : 1) ? difference / Math.abs(estimate) * 100 : null;
  return { status, difference, percent };
}
