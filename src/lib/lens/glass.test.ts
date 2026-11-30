import { describe, expect, it } from "vitest";
import type { LensPayload } from "@/lib/lens/types";
import NVDA from "./__fixtures__/lens-NVDA.json";
import JPM from "./__fixtures__/lens-JPM.json";
import { glass } from "./glass";

const nvda = NVDA as unknown as LensPayload;
const clean = (s: string) => expect(s).not.toMatch(/undefined|NaN|Infinity|null|—%/);

describe("half full / half empty", () => {
  it("builds both readings from the company's own numbers", () => {
    const g = glass(nvda);
    expect(g.facts.map((f) => f.key)).toEqual(["growth", "margins", "returns", "reinvest", "cash", "debt", "owners", "price", "stage"]);
    const r = g.facts.find((f) => f.key === "returns")!;
    expect(r.lean).toBe("full");
    expect(r.full).toMatch(/320\.2% return on invested capital/);
    expect(g.level).toBeGreaterThan(0.5);
    expect(g.level).toBeLessThanOrEqual(1);
    for (const lang of [false, true]) for (const f of glass(nvda, lang).facts) [f.title, f.figure, f.full, f.empty, f.settle, f.why, f.compare ?? ""].forEach(clean);
  });
  it("a loss-maker leans empty on margins, cash and returns", () => {
    const p = structuredClone(nvda) as LensPayload;
    for (const c of [...p.cards, ...p.foundations]) for (const m of c.metrics) {
      if (["op_margin", "fcf_margin", "roic", "excess_return"].includes(m.id)) { m.value = -12; m.display = "−12.0%"; }
      if (m.id === "op_margin_change") { m.value = -5; m.display = "−5.0 pp"; }
    }
    const g = glass(p);
    for (const k of ["margins", "cash", "returns"]) expect(g.facts.find((f) => f.key === k)!.lean).toBe("empty");
    expect(g.level).toBeLessThan(glass(nvda).level);
  });
  it("banks skip industrial measures and still produce a glass", () => {
    const g = glass(JPM as unknown as LensPayload);
    expect(g.facts.some((f) => f.key === "margins" || f.key === "cash")).toBe(false);
    g.facts.forEach((f) => [f.full, f.empty].forEach(clean));
  });
});
