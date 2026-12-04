import { describe, expect, it } from "vitest";
import { withLiveCandle } from "./ChartView";
const b = { d: ["2026-12-02", "2026-12-03"], o: [50, 52], h: [53, 54], l: [49, 52], c: [52, 53.29], v: [100, 200] };
const t = (iso: string) => Date.parse(iso) / 1000;
describe("today's candle from the live quote", () => {
  it("adds a new day", () => {
    const x = withLiveCandle(b, { time: t("2026-12-04T15:00:00Z"), open: 60, price: 66.02, dayHigh: 66.5, dayLow: 59.8, volume: 900 })!;
    expect(x.d.at(-1)).toBe("2026-12-04"); expect(x.c.at(-1)).toBe(66.02); expect(x.o.at(-1)).toBe(60); expect(x.d).toHaveLength(3);
  });
  it("updates the same day", () => {
    const x = withLiveCandle(b, { time: t("2026-12-03T20:00:00Z"), price: 53.5, dayHigh: 54.2, dayLow: 52, volume: 250 })!;
    expect(x.d).toHaveLength(2); expect(x.c.at(-1)).toBe(53.5); expect(x.h.at(-1)).toBe(54.2); expect(x.v.at(-1)).toBe(250);
  });
});
