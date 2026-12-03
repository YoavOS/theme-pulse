import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PopoverAnchor } from "@radix-ui/react-popover";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent } from "@/components/ui/popover";

type Anchor = HTMLElement | SVGElement;

export function useFinancialPreview<Key>() {
  const [active, setActive] = useState<{ key: Key; anchor: Anchor } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const pinned = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const anchor = active?.anchor ?? null;
  const anchorRef = useMemo(() => ({ current: anchor }), [anchor]);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);

  function dismiss(restoreFocus = false) {
    cancel();
    pinned.current = false;
    if (restoreFocus) active?.anchor.focus({ preventScroll: true });
    cancel(); // Returning keyboard focus must not reopen the preview.
    setActive(null);
  }

  function open(key: Key, anchor: Anchor, delay: number) {
    cancel();
    if (pinned.current || (active?.key === key && active.anchor === anchor)) return;
    timer.current = setTimeout(() => {
      if (anchor.isConnected) setActive({ key, anchor });
    }, delay);
  }

  function leave() {
    cancel();
    if (!pinned.current) timer.current = setTimeout(() => dismiss(), 320);
  }

  function pin(key: Key, anchor: Anchor, focus = false) {
    if (pinned.current && active?.key === key && active.anchor === anchor) {
      dismiss();
      return;
    }
    cancel();
    pinned.current = true;
    setActive({ key, anchor });
    if (focus) requestAnimationFrame(() => panel.current?.querySelector("button")?.focus());
  }

  function trigger<E extends Anchor>(key: Key) {
    return {
      "aria-haspopup": "dialog" as const,
      "aria-expanded": active?.key === key,
      onPointerEnter: (event: React.PointerEvent<E>) => {
        if (event.pointerType !== "touch") open(key, event.currentTarget, 170);
      },
      onPointerLeave: () => leave(),
      onFocus: (event: React.FocusEvent<E>) => {
        if (event.currentTarget.matches(":focus-visible")) open(key, event.currentTarget, 0);
      },
      onBlur: () => leave(),
      onKeyDown: (event: React.KeyboardEvent<E>) => {
        if (event.key === "Escape") dismiss();
        if (event.key === "ArrowDown") {
          event.preventDefault();
          pin(key, event.currentTarget, true);
        }
      },
    };
  }

  return { active, anchorRef, pinned, panel, trigger, pin, dismiss, leave, cancel };
}

export function FinancialPreview<Key>({ preview, label, closeLabel, heading, children, className, side }: {
  preview: ReturnType<typeof useFinancialPreview<Key>>;
  label: string;
  closeLabel: string;
  heading: ReactNode;
  children: ReactNode;
  className?: string;
  side?: "top" | "bottom";
}) {
  const { active, anchorRef, pinned, panel, dismiss, leave, cancel } = preview;
  if (!active) return null;
  return <Popover open onOpenChange={value => { if (!value) dismiss(); }}>
    <PopoverAnchor virtualRef={anchorRef} />
    <PopoverContent ref={panel}
      aria-label={label} side={side} sideOffset={6} collisionPadding={12} hideWhenDetached
      className={cn("z-[100] max-h-[min(80vh,var(--radix-popover-content-available-height))] overflow-y-auto rounded-xl border-border bg-popover p-3 shadow-2xl", className)}
      onOpenAutoFocus={event => { if (!pinned.current) event.preventDefault(); }}
      onCloseAutoFocus={event => event.preventDefault()}
      onEscapeKeyDown={event => { event.preventDefault(); dismiss(true); }}
      onInteractOutside={event => {
        if (event.target instanceof Node && active.anchor.contains(event.target)) event.preventDefault();
      }}
      onPointerEnter={cancel} onPointerLeave={leave} onFocusCapture={cancel}
      onClick={event => event.stopPropagation()}
    >
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="min-w-0">{heading}</div>
        <button type="button" aria-label={closeLabel} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={() => dismiss(true)}><X size={16} /></button>
      </div>
      {children}
    </PopoverContent>
  </Popover>;
}

