import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { catalystLabel, catalystPriceTarget, type ChartCatalyst } from "@/lib/chartCatalysts";

/** how far a price target sits from the current price, in % (null when either is unknown) */
export function targetGap(target: string, price?: number | null) {
  const value = Number(target.replace(/[^0-9.]/g, ""));
  return price && price > 0 && value > 0 ? (value / price - 1) * 100 : null;
}

export function CatalystPriceTarget({ event, price }: { event: ChartCatalyst; price?: number | null }) {
  const target = catalystPriceTarget(event);
  if (!target) return null;
  const gap = targetGap(target.current, price);
  return <p className="text-primary">
    Price target <strong className="font-mono tabular-nums">{target.current}</strong>
    {gap != null && <span className="ml-1 font-mono tabular-nums" style={{color:gap >= 0 ? "hsl(var(--up))" : "hsl(var(--down))"}}
      title={"From the current price " + price!.toFixed(2)}>
      ({gap >= 0 ? "+" : "−"}{Math.abs(gap).toFixed(1)}% {gap >= 0 ? "upside" : "downside"})</span>}
    {target.previous && <span className="ml-1 text-muted-foreground">from {target.previous}</span>}
  </p>;
}

export function CatalystReportHover({ events, anchor, label = "Catalyst report", showDetail = true, price }: {
  events: ChartCatalyst[]; anchor: DOMRect; label?: string; showDetail?: boolean; price?: number | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = box.current;
    if (!panel) return;
    const {width,height} = panel.getBoundingClientRect();
    const viewport = document.documentElement;
    const left = Math.max(8,Math.min(anchor.left,viewport.clientWidth - width - 8));
    const fitsBelow = anchor.bottom + height + 8 <= viewport.clientHeight - 8;
    const top = fitsBelow ? anchor.bottom + 8 : Math.max(8,anchor.top - height - 8);
    panel.style.left = left + "px";
    panel.style.top = top + "px";
  },[events,anchor]);

  return createPortal(<div ref={box} role="tooltip" aria-label={label}
    className="pointer-events-none fixed z-[80] w-[26rem] max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] overflow-hidden rounded-lg border border-border bg-popover px-3 py-2.5 text-xs leading-relaxed text-popover-foreground shadow-xl">
    {events.slice(0,3).map(event => <section key={event.date + "|" + event.title}
      className="space-y-1 border-b border-border/60 py-1 first:pt-0 last:border-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-2 text-[11px]">
        <strong style={{color:event.color}}>{catalystLabel(event)}</strong>
        <span className="text-muted-foreground">{event.date}{event.timing && " · " + event.timing}</span>
      </div>
      <p className="break-words text-[13px] font-semibold">{event.title}</p>
      <CatalystPriceTarget event={event} price={price} />
      {showDetail && event.detail && event.detail !== event.title && <p className="line-clamp-6 text-muted-foreground">{event.detail}</p>}
      <p className="text-[11px] text-muted-foreground">{event.source}</p>
    </section>)}
    {events.length > 3 && <p className="pt-1 text-[11px] text-muted-foreground">Open Events to view all {events.length} reports.</p>}
  </div>,document.body);
}
