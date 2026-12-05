import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { ChartCatalyst } from "@/lib/chartCatalysts";

export function CatalystReportHover({ event, anchor }: { event: ChartCatalyst; anchor: DOMRect }) {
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
  },[event,anchor]);

  return createPortal(<div ref={box} role="tooltip" aria-label="Catalyst report"
    className="pointer-events-none fixed z-[80] w-[24rem] max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] overflow-hidden rounded-lg border border-border bg-popover px-3 py-2.5 text-xs leading-relaxed text-popover-foreground shadow-xl">
    <div className="flex flex-wrap items-center gap-x-2 text-[11px]">
      <strong style={{color:event.color}}>{event.kind}</strong>
      <span className="text-muted-foreground">{event.date}{event.timing && " · " + event.timing}</span>
    </div>
    <p className="mt-1 line-clamp-4 text-[13px] font-semibold">{event.title}</p>
    {event.detail && event.detail !== event.title && <p className="mt-1.5 line-clamp-6 text-muted-foreground">{event.detail}</p>}
    <p className="mt-2 border-t border-border pt-1.5 text-[11px] text-muted-foreground">{event.source}{event.url && " · Click the note to open the source"}</p>
  </div>,document.body);
}
