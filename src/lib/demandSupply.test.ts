import { describe, expect, it } from "vitest";
import { demandSupply } from "./demandSupply";
import { parseOwners, parseShorts } from "../../supabase/functions/_shared/smartParse";
import own from "./__fixtures__/smart/eq-inst-ownership.json";
import act from "./__fixtures__/smart/eq-inst-activity.json";
import summ from "./__fixtures__/smart/eq-ownership-summary.json";
import msFloat from "./__fixtures__/smart/ms-float.json";
const part = <T,>(data: T) => ({ data, fetchedAt: "" });
describe("I and S of CAN SLIM", () => {
  it("builds the checks with words and numbers", () => {
    const s = { ok: true, symbol: "NVDA", sponsorship: null, shortLatest: null, parts: { owners: part(parseOwners(own, act, summ)), shorts: part(parseShorts({ results: [{ settlement_date: "2026-11-14", short_interest: 2.3e8, days_to_cover: 1.3 }] }, msFloat)) } };
    const c = demandSupply(s as never, [24.9e9, 24.6e9, 24.5e9, 24.4e9]);
    expect(c.map((x) => x.key)).toEqual(["funds-shares", "buyers", "owned", "float", "shares", "short"]);
    expect(c.find((x) => x.key === "shares")).toMatchObject({ status: "pass" });
    // NVDA: a few more funds, but they held ~2% fewer shares → judged by shares
    expect(c[0].value).toMatch(/^−2\.1% shares held \(6\d\.\d% of the company\) · funds \+/);
    for (const x of c) expect(x.value).not.toMatch(/NaN|undefined|null/);
  });
  it("nothing known → no checks", () => expect(demandSupply(null, [])).toEqual([]));
});
