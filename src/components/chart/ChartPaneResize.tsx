import { useEffect, useRef, useState } from "react";
import { GripHorizontal, GripVertical } from "lucide-react";

type Sizes = { normal: number | null; focus: number | null };

export function useChartPaneSize(key: string, focus: boolean) {
  const [sizes, setSizes] = useState<Sizes>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
      const size = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
      return { normal:size(saved?.normal), focus:size(saved?.focus) };
    } catch {
      return { normal:null, focus:null };
    }
  });
  const mode = focus ? "focus" : "normal";
  const latest = useRef(sizes);
  const save = () => { try { localStorage.setItem(key, JSON.stringify(latest.current)); } catch { /* private mode */ } };
  useEffect(() => {
    window.addEventListener("pagehide",save);
    return () => { window.removeEventListener("pagehide",save); save(); };
  }, [key]);
  const resize = (size: number | null) => {
    if (latest.current[mode] === size) return;
    latest.current = { ...latest.current,[mode]:size };
    setSizes(latest.current);
  };
  return [sizes[mode],resize,save] as const;
}

export function ChartPaneResize({ label, axis, direction, size, min, max, onResize, onCommit }: {
  label: string; axis: "x" | "y"; direction: 1 | -1; size: number; min: number; max: number;
  onResize: (size: number | null) => void; onCommit: () => void;
}) {
  const drag = useRef<{ pointer: number; start: number; size: number } | null>(null);
  const [resizing,setResizing] = useState(false);
  const horizontal = axis === "x";
  const Grip = horizontal ? GripVertical : GripHorizontal;
  const move = (amount: number) => onResize(amount <= min / 2 ? 0 : Math.min(max,Math.max(min,Math.round(amount))));
  const growKey = horizontal ? "ArrowRight" : "ArrowDown";
  const shrinkKey = horizontal ? "ArrowLeft" : "ArrowUp";
  const endDrag = (id: number) => {
    if (drag.current?.pointer !== id) return;
    drag.current = null;
    setResizing(false);
    onCommit();
  };
  return <div role="separator" tabIndex={0} aria-label={label} aria-orientation={horizontal ? "vertical" : "horizontal"}
    aria-valuemin={0} aria-valuemax={Math.round(max)} aria-valuenow={Math.round(size)} aria-valuetext={size ? Math.round(size) + " pixels" : "Collapsed"}
    title={label + " · Double-click to reset"}
    data-chart-resize
    className={[
      "relative z-[3] flex shrink-0 touch-none select-none items-center justify-center rounded-sm text-muted-foreground/60 hover:bg-primary/15 hover:text-primary focus-visible:bg-primary/15 focus-visible:text-primary focus-visible:outline-none",
      horizontal ? "w-2 cursor-col-resize" : "h-2 cursor-row-resize",
      resizing ? "bg-primary/25 text-primary" : size ? "" : "bg-primary/10 text-primary",
    ].join(" ")}
    onDoubleClick={() => { onResize(null); onCommit(); }}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer:event.pointerId,start:horizontal ? event.clientX : event.clientY,size };
      setResizing(true);
    }}
    onPointerMove={event => {
      const active = drag.current;
      if (!active || active.pointer !== event.pointerId) return;
      const point = horizontal ? event.clientX : event.clientY;
      move(active.size + direction * (point - active.start));
    }}
    onPointerUp={event => endDrag(event.pointerId)}
    onPointerCancel={event => endDrag(event.pointerId)}
    onLostPointerCapture={event => endDrag(event.pointerId)}
    onKeyDown={event => {
      if (event.key === "Home") onResize(0);
      else if (event.key === "End") onResize(max);
      else if (event.key === "Enter") onResize(null);
      else if (event.key === growKey || event.key === shrinkKey) {
        const sign = (event.key === growKey ? 1 : -1) * direction;
        onResize(size === 0 ? (sign > 0 ? Math.min(min,max) : 0)
          : size <= min && sign < 0 ? 0 : Math.min(max,Math.max(min,size + sign * 24)));
      } else return;
      onCommit();
      event.preventDefault();
      event.stopPropagation();
    }}>
    <Grip size={11} className="pointer-events-none" aria-hidden="true" />
  </div>;
}
