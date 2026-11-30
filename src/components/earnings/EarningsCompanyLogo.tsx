import { useState } from "react";

export function EarningsCompanyLogo({ symbol }: { symbol: string }) {
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");

  return <span aria-hidden="true" className="relative grid size-6 shrink-0 place-items-center overflow-hidden rounded-md border border-border bg-muted text-[9px] font-bold text-muted-foreground">
    {symbol.slice(0, 2)}
    {state !== "unavailable" && <img
      src={"https://images.financialmodelingprep.com/symbol/" + encodeURIComponent(symbol) + ".png"}
      alt="" width={22} height={22} loading="lazy" decoding="async" referrerPolicy="no-referrer"
      className={"absolute inset-0 size-full bg-white object-contain p-px " + (state === "ready" ? "opacity-100" : "opacity-0")}
      onLoad={() => setState("ready")} onError={() => setState("unavailable")}
    />}
  </span>;
}
