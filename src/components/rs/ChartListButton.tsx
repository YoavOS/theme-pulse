import { BarChart3 } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { CHART_LIST_OPEN, publishChartList, type ChartListSection, type ChartListRecipe } from "@/lib/chartLists";

export function useOpenChartList() {
  const navigate = useNavigate();
  const location = useLocation();
  return (name: string, sections: ChartListSection[], ema?: ChartListRecipe) => {
    if (!publishChartList(name,sections,ema)) return;
    try {
      localStorage.setItem("rs-chart-view","1");
      localStorage.setItem("cv-source",JSON.stringify("saved"));
    } catch { /* The open event also handles the current page. */ }
    if (location.pathname === "/rs-alpha") window.dispatchEvent(new Event(CHART_LIST_OPEN));
    else navigate("/rs-alpha",{ state:{ openChartList:true } });
  };
}

export function ChartListButton({ name, symbols, sections, ema, onOpen, className = "" }: {
  name: string; symbols?: string[]; sections?: ChartListSection[]; ema?: ChartListRecipe; onOpen?: () => void; className?: string;
}) {
  const openChartList = useOpenChartList();
  const selected = sections ?? [{ name:"",symbols:symbols ?? [] }];
  return <button type="button" disabled={!selected.some(section => section.symbols.length)}
    onClick={() => { openChartList(name,selected,ema); onOpen?.(); }}
    className={`inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/20 disabled:opacity-50 ${className}`}>
    <BarChart3 size={13} /> View in Chart View
  </button>;
}
