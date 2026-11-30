import { Suspense, useEffect, useState } from "react";
import { lazyPage } from "@/lib/lazyPage";
import type { StockSheetRequest } from "@/lib/chart";
import QuietBoundary from "@/components/QuietBoundary";

const Chart = lazyPage(() => import("../chart/ChartHost").then(m => ({ default: m.ChartHost })));
const Stock = lazyPage(() => import("./StockSheet").then(m => ({ default: m.StockSheetHost })));

type OpenRequest = { id: number } & ({ kind: "chart"; symbol: string } | { kind: "stock"; req: StockSheetRequest });

export function StockOverlays() {
  const [active, setActive] = useState<OpenRequest | null>(null);
  useEffect(() => {
    let id = 0;
    const chart = (e: Event) => setActive({ id: ++id, kind: "chart", symbol: (e as CustomEvent<string>).detail });
    const stock = (e: Event) => setActive({ id: ++id, kind: "stock", req: (e as CustomEvent<StockSheetRequest>).detail });
    window.addEventListener("tp:open-chart", chart);
    window.addEventListener("tp:open-stock", stock);
    return () => {
      window.removeEventListener("tp:open-chart", chart);
      window.removeEventListener("tp:open-stock", stock);
    };
  }, []);
  if (!active) return null;
  const close = () => setActive(current => current?.id === active.id ? null : current);
  return <QuietBoundary key={active.id} name={active.kind === "chart" ? "Chart pop-up" : "Stock panel"}>
    <Suspense fallback={<div role="status" className="pointer-events-none fixed bottom-4 right-4 z-50 rounded-lg border border-border bg-popover px-4 py-2 text-sm shadow-lg">Opening stock view…</div>}>
      {active.kind === "chart" ? <Chart symbol={active.symbol} onClose={close} /> : <Stock req={active.req} onClose={close} />}
    </Suspense>
  </QuietBoundary>;
}
