import type { MouseEvent } from "react";

export const CURRENT_PRICE_LINE_OPACITY = 0.36;

/** Open the app's chart pop-up for a symbol (rendered once by <ChartHost/> in App). */
export function openChart(symbol: string) {
  const s = String(symbol ?? "").toUpperCase().trim();
  if (s) window.dispatchEvent(new CustomEvent("tp:open-chart", { detail: s }));
}

/**
 * onClick for ticker links that point at TradingView: a plain click opens the app's chart,
 * Ctrl/⌘/middle-click still opens TradingView in a new tab.
 */
export function chartClick(symbol: string, stop = true) {
  return (e: MouseEvent) => {
    if (stop) e.stopPropagation();
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openChart(symbol);
  };
}

/** Extra facts the calling screen already knows (e.g. RS Alpha's row), shown as a strip in the panel. */
export interface StockFact { label: string; value: string; tone?: number | null; title?: string }
export interface StockSheetRequest { symbol: string; source?: string; facts?: StockFact[] }

/** Open the full stock side panel from anywhere (rendered once by <StockSheetHost/> in App). */
export function openStockSheet(req: StockSheetRequest | string) {
  const r = typeof req === "string" ? { symbol: req } : req;
  const symbol = String(r.symbol ?? "").toUpperCase().trim();
  if (symbol) window.dispatchEvent(new CustomEvent<StockSheetRequest>("tp:open-stock", { detail: { ...r, symbol } }));
}

