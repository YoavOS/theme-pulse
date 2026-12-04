import { describe, expect, it } from "vitest";
import { parseCompanyFacts, periodLists, CONCEPTS } from "../../../supabase/functions/_shared/secFundamentals";
import { parseLensHistory } from "../../../supabase/functions/_shared/lensMetrics";
// A lessor (like PRG): contract-sales revenue is only a part; the total is tagged "Revenues".
const f = (val: number, start: string, end: string, filed = "2026-10-29") => ({ val, start, end, filed, form: "10-Q", fp: "Q3", fy: 2026 });
const json = { facts: { "us-gaap": {
  RevenueFromContractWithCustomerExcludingAssessedTax: { units: { USD: [f(144.1e6, "2026-07-01", "2026-09-30"), f(147.6e6, "2026-04-01", "2026-06-30", "2026-07-29")] } },
  Revenues: { units: { USD: [f(725.8e6, "2026-07-01", "2026-09-30"), f(604.7e6, "2026-04-01", "2026-06-30", "2026-07-29")] } },
  NetIncomeLoss: { units: { USD: [f(37.2e6, "2026-07-01", "2026-09-30"), f(37e6, "2026-04-01", "2026-06-30", "2026-07-29")] } },
} } };
describe("total revenue", () => {
  it("takes the total, not the contract-sales part", () => {
    const [merged] = periodLists(json.facts["us-gaap"] as never, CONCEPTS.revenue, ["USD"]);
    expect(merged.map((x) => x.val).sort()).toEqual([604.7e6, 725.8e6]);
    expect(parseCompanyFacts(json as never)[0].revenue).toBe(725.8e6);
    expect(parseLensHistory(json as never).quarters[0].flow.revenue).toBe(725.8e6);
  });
  it("a company with only one revenue concept is unchanged", () => {
    const one = { facts: { "us-gaap": { RevenueFromContractWithCustomerExcludingAssessedTax: json.facts["us-gaap"].RevenueFromContractWithCustomerExcludingAssessedTax, NetIncomeLoss: json.facts["us-gaap"].NetIncomeLoss } } };
    expect(parseCompanyFacts(one as never)[0].revenue).toBe(144.1e6);
  });
});
