// Colors shared by the daily movers view and the weekend recap: price direction, catalyst type chips,
// and catalyst text with {+good}/{-bad} parts colored.
import { catalystParts, type CatType } from "@/lib/moversCatalysts";

export const UP = "hsl(142 62% 55%)", DOWN = "hsl(0 78% 63%)", BLUE = "hsl(222 82% 68%)";
export const TYPE_COLOR: Record<CatType, string> = {
  EARNINGS: "hsl(43 96% 56%)", GUIDANCE: "hsl(43 96% 56%)", ANALYST: "hsl(172 66% 60%)", DEAL: "hsl(270 90% 80%)", INDEX: "hsl(222 90% 76%)",
  FDA: "hsl(330 80% 72%)", OFFERING: "hsl(15 85% 65%)", PRODUCT: "hsl(190 80% 62%)", SECTOR: "hsl(270 60% 72%)", MACRO: "hsl(200 70% 66%)", "NO NEWS": "hsl(220 10% 62%)",
};
export const typeColor = (t?: string | null) => TYPE_COLOR[(t ?? "") as CatType] ?? TYPE_COLOR["NO NEWS"];
/** A tinted background for a color: the "chip" look used across the movers views. */
export const tint = (c: string, pct = 14) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;

export function TypeChip({ t }: { t?: string | null }) {
  if (!t) return null;
  const c = typeColor(t);
  return <span className="me-1.5 inline-block rounded px-1.5 py-px align-[1px] text-[10px] font-bold tracking-wide" style={{ color: c, background: tint(c) }}>{t}</span>;
}

/** Catalyst text with its {+…} / {-…} parts colored. */
export function ToneText({ text }: { text: string }) {
  return <>{catalystParts(text).map((p, i) => p.tone ? <span key={i} style={{ color: p.tone === "pos" ? UP : DOWN }}>{p.text}</span> : <span key={i}>{p.text}</span>)}</>;
}
