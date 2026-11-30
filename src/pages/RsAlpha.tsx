import { lazyPage } from "@/lib/lazyPage";
import { useState, useMemo, useEffect, useCallback, useRef, Suspense, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, RefreshCw, Loader2, Info, ChevronDown, ChevronUp, ArrowUpDown, Filter, Hammer, Pause, Play, RotateCcw, Copy, Download, Settings2, PieChart as PieChartIcon, Database, BarChart3, Trophy, Crown, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { useRsAlpha, RsStock, RS_FILTER_THRESHOLDS } from "@/hooks/useRsAlpha";
import { useFundamentalsScan } from "@/hooks/useFundamentalsScan";
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import HelpButton from "@/components/HelpButton";
import OverallWeightsPanel, { RsWeights, DEFAULT_RS_WEIGHTS, normalizeWeights } from "@/components/rs/OverallWeightsPanel";
import RsRatingBadge, { computeRsRatings } from "@/components/rs/RsRatingBadge";


import AddSingleStockModal from "@/components/rs/AddSingleStockModal";




import { useSuperperformance } from "@/hooks/useSuperperformance";

import HighsLowsPanel, { HighsLowsRail, hlCounts, hlWindowDays, type HlStock, type HlWindow } from "@/components/rs/HighsLowsPanel";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

/** Media query as state (same pattern as the Dashboard's Brief). */
function useMedia(q: string) {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => { const mq = window.matchMedia(q); const on = () => setM(mq.matches); on(); mq.addEventListener("change", on); return () => mq.removeEventListener("change", on); }, [q]);
  return m;
}
import { useCuratedThemes } from "@/hooks/useCuratedThemes";
import { GROUP_MODE_LABEL, groupKeyForIndustry, type GroupMode } from "@/lib/groupColors";
import { Segmented } from "@/components/Explainer";
import { EXPORT_FORMAT_LABEL, rankedGroups, tvSectionsText, type ExportFormat } from "@/lib/tvSections";




import { useStockFundamentalsMap } from "@/hooks/useStockFundamentalsMap";
import { useFiftyTwoWeekHighs } from "@/hooks/useFiftyTwoWeekHighs";
import { supabase } from "@/integrations/supabase/client";
import {
  DEFAULT_GROWTH_FILTERS,
  GrowthFiltersState,
  passesAllActiveFilters,
  anyActive,
  passesGrowth,
  passesHighGrowth,
  passesONeil,
} from "@/lib/growthFilters";
import { moveBox, toneBox } from "@/lib/moveTint";
import { ChartButton } from "@/components/chart/ChartButton";
import { useHoverChart } from "@/components/stock/HoverChart";
import { openStockSheet } from "@/lib/chart";

import type { UniverseFilters } from "@/components/rs/UniverseSettingsModal";

const CustomTradingViewListModal = lazyPage(() => import("@/components/rs/CustomTradingViewListModal"));
const CustomListAnalyzerModal = lazyPage(() => import("@/components/rs/CustomListAnalyzerModal"));
const Clean21EmaScanModal = lazyPage(() => import("@/components/rs/Clean21EmaScanModal"));
const SuperperformanceScanModal = lazyPage(() => import("@/components/rs/SuperperformanceScanModal"));
const LeadersShortlistModal = lazyPage(() => import("@/components/rs/LeadersShortlistModal"));
const IndustryLeadersModal = lazyPage(() => import("@/components/rs/IndustryLeadersModal"));
const SetupAnalyzerModal = lazyPage(() => import("@/components/rs/SetupAnalyzerModal"));
const SectorDistributionModal = lazyPage(() => import("@/components/rs/SectorDistributionModal"));
const ThemeDistributionModal = lazyPage(() => import("@/components/rs/ThemeDistributionModal"));
const FundamentalsCoverageModal = lazyPage(() => import("@/components/rs/FundamentalsCoverageModal"));
const UniverseSettingsModal = lazyPage(() => import("@/components/rs/UniverseSettingsModal"));
const RS_ROW_HEIGHT = 44;
const RS_OVERSCAN = 8;
function DeferredDialog({ open, children }: { open: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(open);
  useEffect(() => { if (open) setVisited(true); }, [open]);
  return open || visited ? <Suspense fallback={open ? <div role="status" className="fixed bottom-4 right-4 z-50 rounded-lg border border-border bg-popover p-3 text-sm shadow-lg">Opening scanner…</div> : null}>{children}</Suspense> : null;
}

// Strongest-first: Rocket (High Growth) > Fire (Growth) > Diamond (O'Neil).
function growthBadge(f: ReturnType<typeof useStockFundamentalsMap>["map"] extends Map<string, infer T> ? T | undefined : never): { emoji: string; label: string } | null {
  if (!f) return null;
  if (passesHighGrowth(f)) return { emoji: "🚀", label: "High Growth" };
  if (passesGrowth(f)) return { emoji: "🔥", label: "Growth Stock" };
  if (passesONeil(f)) return { emoji: "💎", label: "O'Neil Growth" };
  return null;
}

type TabId = "overall" | "1d" | "1w" | "1m" | "3m" | "6m";
type SortField = "rank" | "symbol" | "company" | "rs" | "rating" | "stockReturn" | "spyReturn" | "price" | "coil" | "ema9d" | "ema21d" | "ema9w" | "rsNh" | "nh52w";
type RsNhFilter = "off" | "20d" | "6m" | "any";
type SortDir = "asc" | "desc";

const RS_WEIGHTS_KEY = "rs-overall-weights-v2";
const GROWTH_FILTERS_KEY = "rs-growth-filters-v1";
const COIL_SETTINGS_KEY = "rs-coil-settings-v1";

interface TightRangeScore {
  score: number | null;
  recentAvgRangePct: number | null;
  baselineAvgRangePct: number | null;
  ranges: number[];
  dataPoints: number;
}

export interface EmaDistanceInfo {
  dist9d: number | null;
  dist21d: number | null;
  dist9w: number | null;
  ema9d: number | null;
  ema21d: number | null;
  ema9w: number | null;
}

const TABS: { id: TabId; label: string }[] = [
  { id: "overall", label: "Overall" },
  { id: "1d", label: "1 Day" },
  { id: "1w", label: "1 Week" },
  { id: "1m", label: "1 Month" },
  { id: "3m", label: "3 Months" },
  { id: "6m", label: "6 Months" },
];

function getRsField(stock: RsStock, tab: TabId): number | null {
  switch (tab) {
    case "1d": return stock.rs1d;
    case "1w": return stock.rs1w;
    case "1m": return stock.rs1m;
    case "3m": return stock.rs3m;
    case "6m": return stock.rs6m;
    default: return stock.rsOverall;
  }
}
function getReturnField(stock: RsStock, tab: TabId): number | null {
  switch (tab) {
    case "1d": return stock.return1d;
    case "1w": return stock.return1w;
    case "1m": return stock.return1m;
    case "3m": return stock.return3m;
    case "6m": return stock.return6m;
    default: return stock.return1m; // Overall column shows 1M return
  }
}
function getSpyField(stock: RsStock, tab: TabId): number | null {
  switch (tab) {
    case "1d": return stock.spyReturn1d;
    case "1w": return stock.spyReturn1w;
    case "1m": return stock.spyReturn1m;
    case "3m": return stock.spyReturn3m;
    case "6m": return stock.spyReturn6m;
    default: return stock.spyReturn1m;
  }
}

function rsColor(val: number | null): string {
  if (val === null) return "text-muted-foreground";
  if (val >= 10) return "text-[hsl(222,82%,66%)] font-bold";
  if (val >= 5) return "text-[hsl(222,82%,68%)]";
  if (val > 0) return "text-[hsl(222,82%,71%)]";
  if (val < -5) return "text-destructive font-semibold";
  if (val < 0) return "text-destructive/80";
  return "text-muted-foreground";
}
function rsBg(val: number | null): string {
  if (val === null) return "";
  if (val >= 10) return "bg-[hsl(222,82%,66%)]/10";
  if (val >= 5) return "bg-[hsl(222,82%,68%)]/5";
  if (val < -5) return "bg-destructive/5";
  return "";
}
function pctDisplay(val: number | null): string {
  if (val === null) return "N/A";
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`;
}
function coilColor(score: number | null): string {
  if (score === null) return "text-muted-foreground";
  if (score < 0.75) return "text-[hsl(222,82%,68%)] font-bold";
  if (score <= 1.05) return "text-[hsl(40,90%,58%)] font-semibold";
  return "text-destructive font-semibold";
}
function emaDistColor(d: number | null): string {
  if (d === null || d === undefined) return "text-muted-foreground";
  const a = Math.abs(d);
  if (a <= 2) return "text-[hsl(222,82%,71%)] font-semibold"; // close pullback / hugging EMA
  if (a <= 5) return "text-[hsl(222,75%,71%)]";
  if (a <= 10) return "text-foreground";
  return d >= 0 ? "text-amber-400" : "text-destructive/80";
}
function emaDistDisplay(d: number | null | undefined): string {
  if (d === null || d === undefined) return "—";
  return `${d >= 0 ? "+" : ""}${d.toFixed(1)}%`;
}

export default function RsAlpha() {
  const {
    stocks, isLoading, isRebuilding, isPaused, isMutatingScan,
    isRecalculating, recalcStatus,
    error, progress, rebuildUniverse, pauseScan, resumeScan, recalculateRs,
    reload: reloadUniverse,
  } = useRsAlpha();
  const fundScan = useFundamentalsScan();
  const { map: fundamentalsMap } = useStockFundamentalsMap();
  const [activeTab, setActiveTab] = useState<TabId>("overall");
  const hoverChart = useHoverChart();
  const [showAll, setShowAll] = useState(false);
  const tableViewport = useRef<HTMLDivElement>(null);
  const [tableTop, setTableTop] = useState(0);
  const scrollTable = (expanded: boolean) => {
    if (tableViewport.current) tableViewport.current.scrollTop = 0;
    setTableTop(0);
    setShowAll(expanded);
  };
  const [sortField, setSortField] = useState<SortField>("rs");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [customListOpen, setCustomListOpen] = useState(false);
  const [addSingleStockOpen, setAddSingleStockOpen] = useState(false);
  const [clean21EmaOpen, setClean21EmaOpen] = useState(false);
  const [analyzerOpen, setAnalyzerOpen] = useState(false);
  const [setupAnalyzerOpen, setSetupAnalyzerOpen] = useState(false);
  const [sectorDistOpen, setSectorDistOpen] = useState(false);
  const [themeDistOpen, setThemeDistOpen] = useState(false);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [universeSettingsOpen, setUniverseSettingsOpen] = useState<null | "resume" | "restart">(null);
  const [superperfScanOpen, setSuperperfScanOpen] = useState(false);
  const [leadersOpen, setLeadersOpen] = useState(false);
  const [industryLeadersOpen, setIndustryLeadersOpen] = useState(false);
  const [superperfFilterOn, setSuperperfFilterOn] = useState(false);
  const { sets: superperfSets, fundamentalQualifiers: superperfSet } = useSuperperformance();
  const [hideOtc, setHideOtc] = useState<boolean>(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("rs-hide-otc") : null;
    return saved === null ? true : saved === "true";
  });
  const [growthFilters, setGrowthFilters] = useState<GrowthFiltersState>(() => {
    if (typeof window === "undefined") return { ...DEFAULT_GROWTH_FILTERS };
    try {
      const raw = localStorage.getItem(GROWTH_FILTERS_KEY);
      if (!raw) return { ...DEFAULT_GROWTH_FILTERS };
      const parsed = JSON.parse(raw);
      return {
        growth: !!parsed.growth,
        highGrowth: !!parsed.highGrowth,
        oneil: !!parsed.oneil,
      };
    } catch {
      return { ...DEFAULT_GROWTH_FILTERS };
    }
  });
  const [weights, setWeights] = useState<RsWeights>(() => {
    if (typeof window === "undefined") return { ...DEFAULT_RS_WEIGHTS };
    try {
      const raw = localStorage.getItem(RS_WEIGHTS_KEY);
      if (!raw) return { ...DEFAULT_RS_WEIGHTS };
      const parsed = JSON.parse(raw);
      return {
        w1d: Number(parsed.w1d ?? DEFAULT_RS_WEIGHTS.w1d),
        w1w: Number(parsed.w1w ?? DEFAULT_RS_WEIGHTS.w1w),
        w1m: Number(parsed.w1m ?? DEFAULT_RS_WEIGHTS.w1m),
        w3m: Number(parsed.w3m ?? DEFAULT_RS_WEIGHTS.w3m),
        w6m: Number(parsed.w6m ?? DEFAULT_RS_WEIGHTS.w6m),
      };
    } catch {
      return { ...DEFAULT_RS_WEIGHTS };
    }
  });
  const [coilSettings, setCoilSettings] = useState(() => {
    if (typeof window === "undefined") return { shortDays: 7, longDays: 30 };
    try {
      const parsed = JSON.parse(localStorage.getItem(COIL_SETTINGS_KEY) ?? "{}");
      return {
        shortDays: Math.max(2, Math.min(40, Number(parsed.shortDays ?? 7))),
        longDays: Math.max(10, Math.min(120, Number(parsed.longDays ?? 30))),
      };
    } catch {
      return { shortDays: 7, longDays: 30 };
    }
  });
  const [coilScores, setCoilScores] = useState<Map<string, TightRangeScore>>(new Map());
  const [coilLoading, setCoilLoading] = useState(false);
  const [coilPanelOpen, setCoilPanelOpen] = useState(false);
  const [emaDistances, setEmaDistances] = useState<Map<string, EmaDistanceInfo>>(new Map());
  const [emaLoading, setEmaLoading] = useState(false);
  const [qqqPctChange, setQqqPctChange] = useState<number | null>(null);
  const [rsNhFilter, setRsNhFilter] = useState<RsNhFilter>(() => {
    if (typeof window === "undefined") return "off";
    return (localStorage.getItem("rs-nh-filter") as RsNhFilter) || "off";
  });
  useEffect(() => { localStorage.setItem("rs-nh-filter", rsNhFilter); }, [rsNhFilter]);
  const [nh52wOn, setNh52wOn] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("rs-52w-filter") === "true";
  });
  useEffect(() => { localStorage.setItem("rs-52w-filter", String(nh52wOn)); }, [nh52wOn]);

  // New 52-week highs & lows — a side panel like the Dashboard's Brief: docked on the right on wide
  // screens (open, or collapsed to a rail), a slide-over below 1280px. One timeframe for the panel
  // and the table filter.
  const isWide = useMedia("(min-width: 1280px)");
  const isPhone = useMedia("(max-width: 639px)");
  const [hlSheet, setHlSheet] = useState(false);
  const [hlOpen, setHlOpen] = useState<boolean>(() => { try { return localStorage.getItem("rs-hl-open") !== "0"; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem("rs-hl-open", hlOpen ? "1" : "0"); } catch { /* ignore */ } }, [hlOpen]);
  const [hlRange, setHlRange] = useState<HlWindow>(() => { try { return (localStorage.getItem("rs-hl-range") as HlWindow) || "1w"; } catch { return "1w"; } });
  useEffect(() => { try { localStorage.setItem("rs-hl-range", hlRange); } catch { /* ignore */ } }, [hlRange]);
  const [hlMode, setHlMode] = useState<GroupMode>("industry");
  const { themes: curatedThemesForHl } = useCuratedThemes();
  const [exFmt, setExFmt] = useState<ExportFormat>(() => { try { return (localStorage.getItem("rs-export-format") as ExportFormat) || "lines"; } catch { return "lines"; } });
  useEffect(() => { try { localStorage.setItem("rs-export-format", exFmt); } catch { /* ignore */ } }, [exFmt]);
  const [exGroup, setExGroup] = useState<GroupMode>(() => { try { return (localStorage.getItem("rs-export-group") as GroupMode) || "industry"; } catch { return "industry"; } });
  useEffect(() => { try { localStorage.setItem("rs-export-group", exGroup); } catch { /* ignore */ } }, [exGroup]);

  // Days-ago cutoff for the chosen window (see hlWindowDays).
  const nh52wWindowDays = useMemo(() => hlWindowDays(hlRange), [hlRange]);

  const { highsMap: nh52wMap, loading: nh52wLoading } = useFiftyTwoWeekHighs(
    useMemo(() => stocks.map(s => s.symbol), [stocks]),
    stocks.length > 0 && (nh52wOn || hlOpen),
  );

  useEffect(() => { setShowAll(false); }, [activeTab]);
  useEffect(() => { localStorage.setItem("rs-hide-otc", String(hideOtc)); }, [hideOtc]);
  useEffect(() => { localStorage.setItem(RS_WEIGHTS_KEY, JSON.stringify(weights)); }, [weights]);
  useEffect(() => { localStorage.setItem(GROWTH_FILTERS_KEY, JSON.stringify(growthFilters)); }, [growthFilters]);
  useEffect(() => { localStorage.setItem(COIL_SETTINGS_KEY, JSON.stringify(coilSettings)); }, [coilSettings]);

  useEffect(() => { setCoilScores(new Map()); }, [coilSettings.shortDays, coilSettings.longDays]);

  const loadCoilScores = useCallback(async () => {
    if (stocks.length === 0) {
      toast.error("No qualified universe stocks available for Tight Range scoring.");
      return;
    }
    setCoilLoading(true);
    const next = new Map<string, TightRangeScore>();
    try {
      const symbols = stocks.map((s) => s.symbol);
      const longDays = Math.max(coilSettings.longDays, coilSettings.shortDays + 1);
      const CHUNK = 400;
      for (let i = 0; i < symbols.length; i += CHUNK) {
        const slice = symbols.slice(i, i + CHUNK);
        const { data, error } = await supabase.functions.invoke("tight-range-scores", {
          body: { symbols: slice, shortDays: coilSettings.shortDays, longDays },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        for (const row of data?.rows ?? []) {
          next.set(String(row.symbol).toUpperCase(), {
            score: row.score ?? null,
            recentAvgRangePct: row.recentAvgRangePct ?? null,
            baselineAvgRangePct: row.baselineAvgRangePct ?? null,
            ranges: Array.isArray(row.ranges) ? row.ranges : [],
            dataPoints: row.dataPoints ?? 0,
          });
        }
        setCoilScores(new Map(next));
      }
      toast.success(`Tight Range scores updated for ${next.size.toLocaleString()} stocks.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to calculate Tight Range scores");
    } finally {
      setCoilLoading(false);
    }
  }, [stocks, coilSettings.shortDays, coilSettings.longDays]);

  // Load EMA distances (9D / 21D / 9W) for the qualified universe.
  useEffect(() => {
    if (stocks.length === 0) return;
    let cancelled = false;
    const run = async () => {
      setEmaLoading(true);
      try {
        const symbols = stocks.map((s) => s.symbol);
        const next = new Map<string, EmaDistanceInfo>();
        const CHUNK = 300;
        for (let i = 0; i < symbols.length; i += CHUNK) {
          const slice = symbols.slice(i, i + CHUNK);
          const { data, error } = await supabase.functions.invoke("ema-distances", { body: { symbols: slice } });
          if (error) throw error;
          if (data?.error) throw new Error(data.error);
          if (cancelled) return;
          for (const row of data?.rows ?? []) {
            next.set(String(row.symbol).toUpperCase(), {
              dist9d: row.dist9d ?? null,
              dist21d: row.dist21d ?? null,
              dist9w: row.dist9w ?? null,
              ema9d: row.ema9d ?? null,
              ema21d: row.ema21d ?? null,
              ema9w: row.ema9w ?? null,
            });
          }
          setEmaDistances(new Map(next));
        }
      } catch (e) {
        if (!cancelled) toast.error(e instanceof Error ? e.message : "Failed to calculate EMA distances");
      } finally {
        if (!cancelled) setEmaLoading(false);
      }
    };
    run();
    return () => { cancelled = true; };
  }, [stocks]);

  // Fetch QQQ today's % change once for relative-strength scanner profiles.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase.functions.invoke("get-intraday-prices", { body: { symbols: ["QQQ"], interval: "5m" } });
        if (error) throw error;
        if (cancelled) return;
        const r = (data as { results?: { QQQ?: { close: number[]; prevClose: number | null } } })?.results?.QQQ;
        if (r && r.close.length > 0 && r.prevClose && r.prevClose > 0) {
          const last = r.close[r.close.length - 1];
          setQqqPctChange(((last - r.prevClose) / r.prevClose) * 100);
        }
      } catch { /* non-blocking */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // Heuristic: 5-letter all-caps tickers ending in 'F' are typically foreign OTC (e.g., FKURF).
  // Also defensively block any symbol with OTC suffixes that may have slipped through historically.
  const isOtcSymbol = (sym: string): boolean => {
    if (!sym) return false;
    if (/\.(PK|OTC|OB)$/i.test(sym)) return true;
    if (/^[A-Z]{5}$/.test(sym) && sym.endsWith("F")) return true;
    return false;
  };

  // Compute custom Overall RS using user-defined weights (auto-rebalance for missing timeframes).
  const computeCustomOverall = (s: RsStock): number | null => {
    const parts: { v: number; w: number }[] = [];
    if (s.rs1d !== null && weights.w1d > 0) parts.push({ v: s.rs1d, w: weights.w1d });
    if (s.rs1w !== null && weights.w1w > 0) parts.push({ v: s.rs1w, w: weights.w1w });
    if (s.rs1m !== null && weights.w1m > 0) parts.push({ v: s.rs1m, w: weights.w1m });
    if (s.rs3m !== null && weights.w3m > 0) parts.push({ v: s.rs3m, w: weights.w3m });
    if (s.rs6m !== null && weights.w6m > 0) parts.push({ v: s.rs6m, w: weights.w6m });
    if (parts.length === 0) return null;
    const tw = parts.reduce((sum, p) => sum + p.w, 0);
    if (tw <= 0) return null;
    return Math.round(parts.reduce((sum, p) => sum + p.v * (p.w / tw), 0) * 100) / 100;
  };

  // Stable reference for the ranked-industries export (recomputes only when the weights change).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const overallRsForExport = useCallback((s: RsStock) => computeCustomOverall(s), [weights]);

  const getRsForTab = (s: RsStock, tab: TabId): number | null => {
    if (tab === "overall") return computeCustomOverall(s);
    return getRsField(s, tab);
  };

  const toggleSort = (field: SortField) => {
    // EMA distance + Coil sort: smaller is better → default ascending.
    const ascByDefault = field === "coil" || field === "ema9d" || field === "ema21d" || field === "ema9w" || field === "rsNh" || field === "nh52w";
    if (sortField === field) setSortDir(d => d === "desc" ? "asc" : "desc");
    else { setSortField(field); setSortDir(ascByDefault ? "asc" : "desc"); }
  };

  const growthActive = anyActive(growthFilters);

  // Filter, then compute RS Rating (1-99) by ranking within the filtered list for the active timeframe.
  const { sortedStocks, ratingMap, growthFilteredOutCount } = useMemo(() => {
    let droppedByGrowth = 0;
    const filtered = stocks.filter(s => {
      if (getRsForTab(s, activeTab) === null) return false;
      if (hideOtc && isOtcSymbol(s.symbol)) return false;
      if (superperfFilterOn && !superperfSet.has(s.symbol)) return false;
      if (growthActive) {
        const f = fundamentalsMap.get(s.symbol);
        if (!passesAllActiveFilters(growthFilters, f)) {
          droppedByGrowth++;
          return false;
        }
      }
      if (rsNhFilter !== "off") {
        const hit20 = !!s.rsNh20d;
        const hit6 = !!s.rsNh6m;
        if (rsNhFilter === "20d" && !hit20) return false;
        if (rsNhFilter === "6m" && !hit6) return false;
        if (rsNhFilter === "any" && !hit20 && !hit6) return false;
      }
      if (nh52wOn) {
        const nh = nh52wMap.get(s.symbol);
        if (!nh || nh.lastHighDaysAgo === null) return false;
        if (nh.lastHighDaysAgo > nh52wWindowDays) return false;
      }
      return true;
    });
    const rsValues = filtered.map(s => getRsForTab(s, activeTab));
    const ratings = computeRsRatings(rsValues);
    const map = new Map<string, number | null>();
    filtered.forEach((s, i) => map.set(s.symbol, ratings[i]));

    const sorted = [...filtered].sort((a, b) => {
      const mul = sortDir === "desc" ? -1 : 1;
      switch (sortField) {
        case "symbol": return mul * a.symbol.localeCompare(b.symbol);
        case "company": return mul * (a.companyName ?? "").localeCompare(b.companyName ?? "");
        case "rs": return mul * ((getRsForTab(a, activeTab) ?? -999) - (getRsForTab(b, activeTab) ?? -999));
        case "rating": return mul * ((map.get(a.symbol) ?? -1) - (map.get(b.symbol) ?? -1));
        case "stockReturn": return mul * ((getReturnField(a, activeTab) ?? -999) - (getReturnField(b, activeTab) ?? -999));
        case "spyReturn": return mul * ((getSpyField(a, activeTab) ?? -999) - (getSpyField(b, activeTab) ?? -999));
        case "price": return mul * ((a.price ?? 0) - (b.price ?? 0));
        case "rsNh": {
          // Freshest signal first when ascending: prefer hit, then smallest daysAgo.
          const score = (s: RsStock) => {
            const d20 = s.rsNh20d ? (s.rsNh20dDaysAgo ?? 0) : null;
            const d6 = s.rsNh6m ? (s.rsNh6mDaysAgo ?? 0) + 100 : null;
            const cands = [d20, d6].filter((x): x is number => x !== null);
            return cands.length ? Math.min(...cands) : 9999;
          };
          return mul * (score(a) - score(b));
        }
        case "coil": {
          const av = coilScores.get(a.symbol)?.score ?? 999;
          const bv = coilScores.get(b.symbol)?.score ?? 999;
          return mul * (av - bv);
        }
        case "nh52w": {
          const av = nh52wMap.get(a.symbol)?.lastHighDaysAgo;
          const bv = nh52wMap.get(b.symbol)?.lastHighDaysAgo;
          const aa = av === null || av === undefined ? Infinity : av;
          const bb = bv === null || bv === undefined ? Infinity : bv;
          return mul * (aa - bb);
        }
        case "ema9d":
        case "ema21d":
        case "ema9w": {
          const key = sortField === "ema9d" ? "dist9d" : sortField === "ema21d" ? "dist21d" : "dist9w";
          const av = emaDistances.get(a.symbol)?.[key];
          const bv = emaDistances.get(b.symbol)?.[key];
          // Sort by absolute distance (closest = best). Missing values pushed to end.
          const aa = av === null || av === undefined ? Infinity : Math.abs(av);
          const bb = bv === null || bv === undefined ? Infinity : Math.abs(bv);
          return mul * (aa - bb);
        }
        default: return 0;
      }
    });
    return { sortedStocks: sorted, ratingMap: map, growthFilteredOutCount: droppedByGrowth };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stocks, activeTab, sortField, sortDir, hideOtc, weights, growthFilters, fundamentalsMap, coilScores, emaDistances, rsNhFilter, superperfFilterOn, superperfSet, nh52wOn, nh52wMap, nh52wWindowDays]);

  const otcHiddenCount = useMemo(
    () => hideOtc ? stocks.filter(s => isOtcSymbol(s.symbol) && getRsForTab(s, activeTab) !== null).length : 0,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stocks, hideOtc, activeTab, weights]
  );

  const hlStocks = useMemo<HlStock[]>(() => {
    const themeOf = new Map<string, string>();
    for (const t of curatedThemesForHl) for (const sym of t.symbols) if (!themeOf.has(sym)) themeOf.set(sym, t.name);
    const out: HlStock[] = [];
    for (const s of stocks) {
      if (isOtcSymbol(s.symbol)) continue;
      const m = nh52wMap.get(s.symbol);
      if (!m) continue;
      const sym = s.symbol.toUpperCase();
      out.push({ symbol: sym, name: s.companyName ?? null, industry: s.sector ?? null, theme: themeOf.get(sym) ?? null, rating: ratingMap.get(s.symbol) ?? null, hi: m.lastHighDaysAgo, lo: m.lastLowDaysAgo ?? null });
    }
    return out;
  }, [stocks, nh52wMap, curatedThemesForHl, ratingMap]);

  const hlTotals = useMemo(() => hlCounts(hlStocks, hlRange), [hlStocks, hlRange]);

  const exportItems = () => {
    const themeOf = new Map<string, string>();
    for (const t of curatedThemesForHl) for (const sym of t.symbols) if (!themeOf.has(sym)) themeOf.set(sym, t.name);
    return sortedStocks.map((st) => ({
      symbol: st.symbol,
      group: exGroup === "theme" ? (themeOf.get(st.symbol.toUpperCase()) ?? "No theme") : groupKeyForIndustry(st.sector, exGroup),
      score: getRsForTab(st, activeTab),
    }));
  };
  const exportText = (sep: string) => (exFmt === "sections" ? tvSectionsText(exportItems(), exGroup) : sortedStocks.map((st) => st.symbol).join(sep));

  const windowSize = 32;
  const firstVisible = showAll ? tableTop : 0;
  const rowStart = showAll ? Math.max(0, Math.min(sortedStocks.length - 1, firstVisible) - RS_OVERSCAN) : 0;
  const rowEnd = Math.min(sortedStocks.length, showAll ? rowStart + windowSize : 25);
  const displayStocks = sortedStocks.slice(rowStart, rowEnd);
  const tableOrder = sortedStocks.map(s => s.symbol).join(",");
  useEffect(() => {
    if (tableViewport.current) tableViewport.current.scrollTop = 0;
    setTableTop(0);
  }, [tableOrder]);
  const hasMore = sortedStocks.length > 25;

  const SortHeader = ({ field, label, className = "" }: { field: SortField; label: string; className?: string }) => (
    <button
      onClick={() => toggleSort(field)}
      className={`inline-flex items-center gap-1 text-left font-medium text-muted-foreground hover:text-foreground transition-colors ${className}`}
    >
      {label}
      {sortField === field ? (
        sortDir === "desc" ? <ChevronDown size={12} /> : <ChevronUp size={12} />
      ) : (
        <ArrowUpDown size={10} className="opacity-40" />
      )}
    </button>
  );

  const rebuildPctDone = progress.totalQueued > 0
    ? Math.min(100, Math.round((progress.processed / progress.totalQueued) * 100))
    : 0;
  const liveUniverseSynced = progress.status === "complete" && progress.qualified > 0 && stocks.length === progress.qualified;

  const formatEta = (sec: number | null): string => {
    if (sec === null || sec <= 0) return "—";
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (h > 0) return `~${h}h ${m}m remaining`;
    return `~${m}m remaining`;
  };

  return (
    <div className="flex min-h-screen bg-background">
    <div className="min-w-0 flex-1">
      <header className="z-30 border-b border-border bg-background/80 backdrop-blur-md md:sticky md:top-0">
        <div className="container flex flex-wrap items-center justify-between gap-y-2 py-3">
          <div className="flex items-center gap-3">
            <Link to="/" className="rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
              <ArrowLeft size={16} />
            </Link>
            <h1 className="font-['Syne',sans-serif] text-xl font-bold tracking-tight text-foreground">RS Alpha Watchlist</h1>
            <TooltipProvider delayDuration={200}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="cursor-help text-muted-foreground"><Info size={14} /></span>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="max-w-[340px] text-xs">
                  <p className="font-semibold mb-1">Relative Strength (RS)</p>
                  <p className="text-muted-foreground mb-2">
                    RS = Stock % return − SPY % return for each timeframe.
                    1D uses live scan data; 1M / 3M / 6M use Yahoo Finance with a 24h cache.
                  </p>
                  <p className="font-semibold mb-1">Overall weighting</p>
                  <p className="text-muted-foreground">50% × 1M + 30% × 3M + 20% × 6M (weights auto-rebalance if a timeframe is missing).</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Start / Resume / Continue */}
            {!isRebuilding && (
              <button
                onClick={() => {
                  if (isPaused) {
                    // Paused → just resume the existing queue (re-enable cron).
                    resumeScan();
                  } else {
                    setUniverseSettingsOpen("restart");
                  }
                }}
                disabled={isMutatingScan}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                title={isPaused ? "Resume the paused scan" : "Start or continue the qualified universe scan"}
              >
                {isMutatingScan ? (
                  <><Loader2 size={12} className="animate-spin" /> Working…</>
                ) : isPaused ? (
                  <><Play size={12} /> Resume Scan</>
                ) : progress.totalQueued > 0 && progress.processed < progress.totalQueued ? (
                  <><Play size={12} /> Continue Scan</>
                ) : (
                  <><Hammer size={12} /> Update Stock List</>
                )}
              </button>
            )}

            {/* Pause */}
            {isRebuilding && (
              <button
                onClick={() => pauseScan()}
                disabled={isMutatingScan}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-500 transition-colors hover:bg-amber-500/20 disabled:opacity-50"
                title="Pause the scan (resumable later)"
              >
                {isMutatingScan ? <Loader2 size={12} className="animate-spin" /> : <Pause size={12} />}
                Pause Scan
              </button>
            )}

            {/* Restart from scratch */}
            {progress.totalQueued > 0 && (
              <button
                onClick={() => setUniverseSettingsOpen("restart")}
                disabled={isMutatingScan}
                className="inline-flex items-center justify-center rounded-md border border-border px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                title="Wipe progress and restart from scratch"
              >
                <RotateCcw size={12} />
              </button>
            )}

            {activeTab === "overall" && (
              <OverallWeightsPanel
                weights={weights}
                onChange={setWeights}
                onReset={() => setWeights({ ...DEFAULT_RS_WEIGHTS })}
              />
            )}

            <div className="relative">
              <button
                onClick={() => setCoilPanelOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                title="Configure and update Tight Range / Coil scores"
              >
                <Settings2 size={12} /> Tight Range Settings
                {coilScores.size > 0 && <span className="rounded-full bg-primary/15 px-1.5 text-[10px] text-primary">{coilScores.size}</span>}
              </button>
              {coilPanelOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setCoilPanelOpen(false)} />
                  <div className="absolute right-0 top-full z-50 mt-1 w-[360px] rounded-lg border border-border bg-card p-4 shadow-xl">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-foreground">Tight Range / Coil Score</h3>
                      <button
                        onClick={() => { setSortField("coil"); setSortDir("asc"); setCoilPanelOpen(false); }}
                        className="text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        Tightest first
                      </button>
                    </div>
                    <p className="mb-3 text-[11px] text-muted-foreground">
                      Score = recent average daily range divided by baseline range. Lower values are tighter coils.
                    </p>
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-3">
                        <span className="w-24 text-xs font-medium text-muted-foreground">Recent days</span>
                        <input
                          type="range"
                          min={2}
                          max={40}
                          value={coilSettings.shortDays}
                          onChange={(e) => setCoilSettings((p) => ({ ...p, shortDays: Math.max(2, Math.min(40, Number(e.target.value))) }))}
                          className="flex-1 accent-primary"
                        />
                        <input
                          type="number"
                          min={2}
                          max={40}
                          value={coilSettings.shortDays}
                          onChange={(e) => setCoilSettings((p) => ({ ...p, shortDays: Math.max(2, Math.min(40, Number(e.target.value))) }))}
                          className="w-14 rounded-md border border-border bg-background px-2 py-1 text-right text-xs"
                        />
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-24 text-xs font-medium text-muted-foreground">Baseline days</span>
                        <input
                          type="range"
                          min={10}
                          max={120}
                          value={coilSettings.longDays}
                          onChange={(e) => setCoilSettings((p) => ({ ...p, longDays: Math.max(10, Math.min(120, Number(e.target.value))) }))}
                          className="flex-1 accent-primary"
                        />
                        <input
                          type="number"
                          min={10}
                          max={120}
                          value={coilSettings.longDays}
                          onChange={(e) => setCoilSettings((p) => ({ ...p, longDays: Math.max(10, Math.min(120, Number(e.target.value))) }))}
                          className="w-14 rounded-md border border-border bg-background px-2 py-1 text-right text-xs"
                        />
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
                      <span className="text-[11px] text-muted-foreground">{coilScores.size > 0 ? `${coilScores.size.toLocaleString()} scores ready` : "Scores update only when requested"}</span>
                      <button
                        onClick={loadCoilScores}
                        disabled={coilLoading || stocks.length === 0}
                        className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
                      >
                        {coilLoading ? <><Loader2 size={12} className="animate-spin" /> Updating…</> : "Update Scores"}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            <button
              onClick={recalculateRs}
              disabled={isRecalculating || isRebuilding || stocks.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
            >
              {isRecalculating ? (
                <><Loader2 size={12} className="animate-spin" /> {recalcStatus || "Recalculating…"}</>
              ) : (
                <><RefreshCw size={12} /> Recalculate RS Scores</>
              )}
            </button>

            <button
              onClick={() => setAddSingleStockOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-accent/20"
              title="Manually add a single ticker to the qualified universe (no qualification checks)."
            >
              <Hammer size={12} /> Add Single Stock to Universe
            </button>

            <button
              onClick={() => setClean21EmaOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
              title="Run a manual scan for stocks that stayed above the selected EMA."
            >
              <Settings2 size={12} /> Clean EMA Uptrend Scan
            </button>

            {/* ── Pull Fundamentals for Universe ── */}
            {!fundScan.isRunning && (
              <button
                onClick={() => {
                  if (stocks.length === 0) {
                    toast.error("Run 'Update Stock List' first to build the qualified universe.");
                    return;
                  }
                  // Completed → restart fresh; otherwise resume existing queue
                  const mode =
                    fundScan.isComplete || fundScan.progress.totalQueued === 0
                      ? "restart"
                      : "resume";
                  fundScan.startScan(mode);
                }}
                disabled={fundScan.isMutating || stocks.length === 0}
                className="inline-flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-accent/20 disabled:opacity-50"
                title="Pull fundamentals (EPS, revenue, P/E, margins...) from Yahoo + Finnhub for every qualified stock. Runs in background."
              >
                {fundScan.isMutating ? (
                  <><Loader2 size={12} className="animate-spin" /> Working…</>
                ) : fundScan.isComplete ? (
                  <><RefreshCw size={12} /> Re-scan Fundamentals</>
                ) : fundScan.isPaused ? (
                  <><Play size={12} /> Resume Fundamentals</>
                ) : fundScan.progress.totalQueued > 0 && fundScan.progress.processed < fundScan.progress.totalQueued ? (
                  <><Play size={12} /> Continue Fundamentals</>
                ) : (
                  <><Database size={12} /> Pull Fundamentals for Universe</>
                )}
              </button>
            )}
            {fundScan.isRunning && (
              <button
                onClick={() => fundScan.pauseScan()}
                disabled={fundScan.isMutating}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-500 transition-colors hover:bg-amber-500/20 disabled:opacity-50"
                title="Pause the fundamentals scan (resumable later)"
              >
                {fundScan.isMutating ? <Loader2 size={12} className="animate-spin" /> : <Pause size={12} />}
                Pause Fundamentals
              </button>
            )}
            {fundScan.progress.totalQueued > 0 && (
              <button
                onClick={() => setCoverageOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                title="View % coverage per metric across the scanned universe"
              >
                <BarChart3 size={12} /> Coverage
              </button>
            )}

            <HelpButton />
          </div>
        </div>

        {/* Filter banner */}
        <div className="container pb-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/50 bg-muted/20 px-3 py-1.5 text-[11px] text-muted-foreground">
            <div className="flex items-center gap-2">
              <Filter size={11} className="shrink-0" />
              <span>
                Showing RS rankings from <strong className="text-foreground">{sortedStocks.length}</strong> qualified stocks
                (Market Cap &gt; ${RS_FILTER_THRESHOLDS.MIN_MARKET_CAP / 1000}B
                {" · "}Avg Dollar Volume &gt; ${(RS_FILTER_THRESHOLDS.MIN_DOLLAR_VOLUME / 1_000_000).toFixed(0)}M
                {" · "}Avg Daily Range &gt; {RS_FILTER_THRESHOLDS.MIN_AVG_DAILY_RANGE}%
                {" · "}Price &gt; ${RS_FILTER_THRESHOLDS.MIN_PRICE})
              </span>
            </div>
            <label className="flex items-center gap-2 cursor-pointer select-none" title="Hide OTC / Pink Sheet tickers (e.g. 5-letter foreign symbols ending in F)">
              <span className={hideOtc ? "text-foreground font-medium" : ""}>Hide OTC Stocks</span>
              <button
                type="button"
                role="switch"
                aria-checked={hideOtc}
                onClick={() => setHideOtc(v => !v)}
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${hideOtc ? "bg-primary" : "bg-muted-foreground/30"}`}
              >
                <span className={`inline-block h-3 w-3 transform rounded-full bg-background transition-transform ${hideOtc ? "translate-x-3.5" : "translate-x-0.5"}`} />
              </button>
              {hideOtc && otcHiddenCount > 0 && (
                <span className="text-[10px] text-muted-foreground">({otcHiddenCount} hidden)</span>
              )}
            </label>
          </div>
        </div>

        {/* Growth Filters bar */}
        <div className="container pb-1.5">
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-border/50 bg-muted/10 px-3 py-1.5 text-[11px]">
            <div className="flex items-center gap-1.5 text-muted-foreground shrink-0">
              <Filter size={11} />
              <span className="font-medium text-foreground">Growth Filters</span>
              <TooltipProvider delayDuration={150}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="cursor-help"><Info size={11} /></span>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-[320px] text-xs">
                    Filters use the latest fundamentals from the universe scan (Yahoo + Finnhub).
                    Stocks without fundamentals data are excluded when any filter is active.
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>

            <TooltipProvider delayDuration={150}>
              {/* Growth Stocks Only */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={growthFilters.growth}
                      onClick={() => setGrowthFilters(p => ({ ...p, growth: !p.growth }))}
                      className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${growthFilters.growth ? "bg-primary" : "bg-muted-foreground/30"}`}
                    >
                      <span className={`inline-block h-3 w-3 transform rounded-full bg-background transition-transform ${growthFilters.growth ? "translate-x-3.5" : "translate-x-0.5"}`} />
                    </button>
                    <span className={growthFilters.growth ? "text-foreground font-medium" : "text-muted-foreground"}>
                      Growth Stocks Only
                    </span>
                  </label>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="max-w-[340px] text-xs">
                  <p className="font-semibold mb-1">Growth Stocks Only — needs 2 of 3</p>
                  <ul className="text-muted-foreground space-y-0.5 list-disc pl-4">
                    <li>Revenue: Quarterly YoY ≥ 20% OR TTM YoY ≥ 15%</li>
                    <li>EPS: Quarterly YoY ≥ 25% OR TTM YoY ≥ 25% (only if data exists)</li>
                    <li>Profitability: ROE ≥ 15% OR Net Margin ≥ 10%</li>
                  </ul>
                </TooltipContent>
              </Tooltip>

              {/* High Growth */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={growthFilters.highGrowth}
                      onClick={() => setGrowthFilters(p => ({ ...p, highGrowth: !p.highGrowth }))}
                      className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${growthFilters.highGrowth ? "bg-[hsl(280,70%,55%)]" : "bg-muted-foreground/30"}`}
                    >
                      <span className={`inline-block h-3 w-3 transform rounded-full bg-background transition-transform ${growthFilters.highGrowth ? "translate-x-3.5" : "translate-x-0.5"}`} />
                    </button>
                    <span className={growthFilters.highGrowth ? "text-foreground font-medium" : "text-muted-foreground"}>
                      High Growth
                    </span>
                  </label>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="max-w-[340px] text-xs">
                  <p className="font-semibold mb-1">High Growth — strict, all required</p>
                  <ul className="text-muted-foreground space-y-0.5 list-disc pl-4">
                    <li>Revenue Quarterly YoY ≥ 25%</li>
                    <li>EPS Quarterly YoY ≥ 40% (only if data available)</li>
                    <li>ROE ≥ 20%</li>
                  </ul>
                </TooltipContent>
              </Tooltip>

              {/* O'Neil Growth */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={growthFilters.oneil}
                      onClick={() => setGrowthFilters(p => ({ ...p, oneil: !p.oneil }))}
                      className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${growthFilters.oneil ? "bg-[hsl(222,82%,66%)]" : "bg-muted-foreground/30"}`}
                    >
                      <span className={`inline-block h-3 w-3 transform rounded-full bg-background transition-transform ${growthFilters.oneil ? "translate-x-3.5" : "translate-x-0.5"}`} />
                    </button>
                    <span className={growthFilters.oneil ? "text-foreground font-medium" : "text-muted-foreground"}>
                      O'Neil Growth
                    </span>
                  </label>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="max-w-[360px] text-xs">
                  <p className="font-semibold mb-1">O'Neil Growth — needs 4 of 5</p>
                  <ul className="text-muted-foreground space-y-0.5 list-disc pl-4">
                    <li>EPS Quarterly YoY ≥ 30% (falls back to TTM YoY)</li>
                    <li>Revenue Quarterly YoY ≥ 25% (falls back to TTM YoY)</li>
                    <li>ROE ≥ 17%</li>
                    <li>Debt/Equity is low (≤ 1.5)</li>
                    <li>Net Margin is positive</li>
                  </ul>
                  <p className="mt-1.5 text-[10px] text-muted-foreground">No max P/E — high P/E growth leaders allowed.</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>

            {growthActive && (
              <div className="ml-auto flex items-center gap-2 text-[10px] text-muted-foreground">
                {growthFilteredOutCount > 0 && (
                  <span>{growthFilteredOutCount.toLocaleString()} excluded by growth filter</span>
                )}
                <button
                  onClick={() => setGrowthFilters({ ...DEFAULT_GROWTH_FILTERS })}
                  className="rounded border border-border px-2 py-0.5 hover:bg-accent hover:text-foreground"
                >
                  Clear
                </button>
              </div>
            )}

            {!growthActive && fundamentalsMap.size === 0 && (
              <span className="ml-auto text-[10px] text-muted-foreground italic">
                Run "Pull Fundamentals for Universe" to enable growth filters.
              </span>
            )}
          </div>
        </div>

        {/* RS New High Before Price filter */}
        <div className="container pb-2">
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card/30 px-3 py-2 text-xs">
            <Filter size={11} className="shrink-0" />
            <span className="font-medium text-foreground">RS New High Before Price</span>
            <span className="text-[10px] text-muted-foreground" title="Stocks where the Relative Strength line (vs SPY) made a new high in the window, but price hasn't confirmed yet. Classic institutional accumulation signal.">
              <Info size={10} className="inline" />
            </span>
            <div className="flex items-center gap-1 ml-1">
              {([
                { id: "off", label: "Off" },
                { id: "20d", label: "20D" },
                { id: "6m", label: "6M" },
                { id: "any", label: "Any" },
              ] as { id: RsNhFilter; label: string }[]).map(opt => (
                <button
                  key={opt.id}
                  onClick={() => setRsNhFilter(opt.id)}
                  className={`rounded px-2 py-0.5 text-[11px] border transition-colors ${
                    rsNhFilter === opt.id
                      ? "border-[hsl(222,82%,66%)] bg-[hsl(222,82%,66%)]/15 text-[hsl(222,82%,71%)] font-medium"
                      : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {rsNhFilter !== "off" && (
              <span className="ml-auto text-[10px] text-muted-foreground">
                {sortedStocks.filter(s => s.rsNh20d || s.rsNh6m).length.toLocaleString()} matches
              </span>
            )}
          </div>
        </div>

        {/* New 52-week highs & lows — side panel on wide screens; here a bar that opens it below 1280px */}
        {!isWide && (
          <div className="container pb-2">
            <button onClick={() => setHlSheet(true)} className="flex w-full items-center gap-2 rounded-md border border-border bg-card/30 px-3 py-2 text-left text-xs hover:bg-accent/30"
              style={hlTotals.highs + hlTotals.lows > 0 ? moveBox(hlTotals.highs - hlTotals.lows, Math.max(10, (hlTotals.highs + hlTotals.lows) / 2)) : undefined}>
              <TrendingUp size={13} className="text-[hsl(222,82%,64%)]" />
              <span className="font-medium">52-week highs &amp; lows</span>
              <span className="font-mono text-[hsl(222,82%,64%)]">{hlTotals.highs}</span>
              <span className="text-muted-foreground">/</span>
              <span className="font-mono text-[hsl(330,72%,61%)]">{hlTotals.lows}</span>
              <span className="text-muted-foreground">{nh52wOn ? "· table filtered to new highs" : ""}</span>
              <span className="ml-auto text-[11px] text-muted-foreground">Open</span>
            </button>
          </div>
        )}

        {(isRebuilding || isPaused || (progress.totalQueued > 0 && progress.processed < progress.totalQueued)) && (
          <div className="container pb-2">
            <div className={`rounded-md border px-3 py-2 text-xs ${isPaused ? "border-amber-500/30 bg-amber-500/5" : "border-accent/30 bg-accent/5"}`}>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-foreground font-medium">
                  {isPaused ? <Pause size={11} className="mr-1 inline text-amber-500" /> : <Hammer size={11} className="mr-1 inline" />}
                  {isPaused ? "New universe scan paused" : "Building new universe"} — {rebuildPctDone}%
                </span>
                <span className="text-muted-foreground">
                  {progress.processed.toLocaleString()} / {progress.totalQueued.toLocaleString()} symbols · {progress.qualified} qualified so far · {progress.failed} failed
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                <div className={`h-full transition-all ${isPaused ? "bg-amber-500/60" : "bg-primary"}`} style={{ width: `${rebuildPctDone}%` }} />
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
                <span>
                  ✓ Current universe ({stocks.length.toLocaleString()} stocks) stays fully usable — the new list only replaces it once the scan finishes successfully.{" "}
                  {isPaused
                    ? "Click Resume Scan to continue from where it stopped."
                    : "Runs server-side · safe to close this tab, progress is saved per batch."}
                </span>
                {!isPaused && progress.etaSeconds !== null && (
                  <span className="font-medium whitespace-nowrap">{formatEta(progress.etaSeconds)}</span>
                )}
              </div>
            </div>
          </div>
        )}

        {progress.status === "complete" && progress.totalQueued > 0 && !isRebuilding && liveUniverseSynced && (
          <div className="container pb-2">
            <div className="rounded-md border border-[hsl(222,82%,68%)]/30 bg-[hsl(222,82%,68%)]/5 px-3 py-1.5 text-xs text-[hsl(222,82%,68%)]">
              ✓ Universe published — {progress.qualified} stocks now live (atomically swapped from staging).
            </div>
          </div>
        )}

        {/* Fundamentals scan progress bar */}
        {!fundScan.isComplete && (fundScan.isRunning || fundScan.isPaused || (fundScan.progress.totalQueued > 0 && fundScan.progress.processed < fundScan.progress.totalQueued)) && (
          <div className="container pb-2">
            <div className={`rounded-md border px-3 py-2 text-xs ${fundScan.isPaused ? "border-amber-500/30 bg-amber-500/5" : "border-accent/30 bg-accent/5"}`}>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-foreground font-medium">
                  {fundScan.isPaused ? <Pause size={11} className="mr-1 inline text-amber-500" /> : <Database size={11} className="mr-1 inline" />}
                  {fundScan.isPaused ? "Fundamentals scan paused" : "Pulling fundamentals (Yahoo + Finnhub)"} — {fundScan.progress.totalQueued > 0 ? Math.min(100, Math.round((fundScan.progress.processed / fundScan.progress.totalQueued) * 100)) : 0}%
                </span>
                <span className="text-muted-foreground">
                  {fundScan.progress.processed.toLocaleString()} / {fundScan.progress.totalQueued.toLocaleString()} stocks · {fundScan.progress.succeeded} saved · {fundScan.progress.failed} failed
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                <div
                  className={`h-full transition-all ${fundScan.isPaused ? "bg-amber-500/60" : "bg-accent"}`}
                  style={{ width: `${fundScan.progress.totalQueued > 0 ? Math.min(100, (fundScan.progress.processed / fundScan.progress.totalQueued) * 100) : 0}%` }}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
                <span>
                  {fundScan.isPaused
                    ? "Click Resume Fundamentals to continue from where it stopped."
                    : "~50 symbols/min · runs server-side · safe to close this tab."}
                </span>
                {!fundScan.isPaused && fundScan.progress.etaSeconds !== null && (
                  <span className="font-medium">{formatEta(fundScan.progress.etaSeconds)}</span>
                )}
              </div>
            </div>
          </div>
        )}

        {fundScan.isComplete && fundScan.progress.totalQueued > 0 && !fundScan.isRunning && (
          <div className="container pb-2">
            <div className="rounded-md border border-[hsl(222,82%,68%)]/30 bg-[hsl(222,82%,68%)]/5 px-3 py-1.5 text-xs text-[hsl(222,82%,68%)] flex items-center justify-between">
              <span>✓ Fundamentals scan completed — {fundScan.progress.processed.toLocaleString()} stocks processed · {fundScan.progress.succeeded.toLocaleString()} saved · {fundScan.progress.failed} failed.</span>
              <button onClick={() => setCoverageOpen(true)} className="text-foreground underline-offset-2 hover:underline">View Coverage →</button>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="container pb-2">
          <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-muted/30 p-1 w-fit">
            {TABS.map(tab => (
              <button
                key={tab.id}
                onClick={() => { setActiveTab(tab.id); setSortField("rs"); setSortDir("desc"); }}
                className={`relative shrink-0 whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-all ${
                  activeTab === tab.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label} Best RS
                {activeTab === tab.id && <span className="absolute bottom-0 left-1/2 -translate-x-1/2 h-0.5 w-6 rounded-full bg-primary" />}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="container py-5">
        {error && (
          <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>
        )}

        {/* Recommendation note */}
        <div className="mb-4 rounded-md border border-border/50 bg-muted/10 px-3 py-2 text-[11px] text-muted-foreground">
          <strong className="text-foreground">Tip:</strong> Run <em>Rebuild Qualified Universe</em> once per week (or when market conditions shift) to refresh the stock pool. The scan runs in the background and may take several hours. Use <em>Recalculate RS Scores</em> daily for fresh rankings on the existing universe.
        </div>

        {isLoading && stocks.length === 0 ? (
          <div className="space-y-2">
            {Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="h-12 w-full rounded-md" />)}
          </div>
        ) : stocks.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-border bg-card py-20 text-center">
            <h3 className="text-lg font-semibold text-foreground mb-1">No Qualified Universe Yet</h3>
            <p className="text-sm text-muted-foreground mb-4 max-w-md">
              Click <em>Rebuild Qualified Universe</em> to scan the full US market and find stocks meeting all four quality criteria.
              The scan runs in the background and takes 6–10 hours; results stream in as stocks qualify.
            </p>
            <button onClick={() => setUniverseSettingsOpen("restart")} disabled={isMutatingScan} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
              {isMutatingScan ? "Starting…" : "Update Stock List"}
            </button>
          </div>
        ) : (
          <>
            {/* Summary stats */}
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-border bg-card p-3">
                <div className="text-xs text-muted-foreground">Qualified Stocks</div>
                <div className="text-xl font-bold text-foreground">{stocks.length}</div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3" style={toneBox("good", 0.4)}>
                <div className="text-xs text-muted-foreground">Positive RS</div>
                <div className="text-xl font-bold text-[hsl(222,82%,68%)]">
                  {sortedStocks.filter(s => (getRsForTab(s, activeTab) ?? 0) > 0).length}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3" style={toneBox("bad", 0.4)}>
                <div className="text-xs text-muted-foreground">Negative RS</div>
                <div className="text-xl font-bold text-destructive">
                  {sortedStocks.filter(s => (getRsForTab(s, activeTab) ?? 0) < 0).length}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <div className="text-xs text-muted-foreground">Top RS Score</div>
                <div className="text-xl font-bold text-[hsl(222,82%,68%)]">
                  {sortedStocks.length > 0 ? pctDisplay(getRsForTab(sortedStocks[0], activeTab)) : "—"}
                </div>
              </div>
            </div>

            {/* Export to TradingView */}
            {sortedStocks.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2">
                <div className="text-[11px] text-muted-foreground">
                  Exports all <strong className="text-foreground">{sortedStocks.length}</strong> tickers in this timeframe for easy import into TradingView.
                  <span className="ml-2 inline-flex flex-wrap items-center gap-1.5 align-middle">
                    <Segmented<ExportFormat> size="xs" value={exFmt} onChange={setExFmt}
                      options={(["lines", "sections"] as ExportFormat[]).map((f) => ({ value: f, label: EXPORT_FORMAT_LABEL[f], title: f === "sections" ? "Each group under its own heading — best groups (highest average RS in this timeframe) first, worst last" : "A plain list, best RS first" }))} />
                    {exFmt === "sections" && (
                      <select value={exGroup} onChange={(e) => setExGroup(e.target.value as GroupMode)} className="h-6 rounded border border-border bg-background px-1.5 text-[11px] text-foreground" aria-label="Sections by">
                        {(["industry", "subIndustry", "sector", "theme"] as GroupMode[]).map((m) => <option key={m} value={m}>by {GROUP_MODE_LABEL[m]}</option>)}
                      </select>
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={async () => {
                      const symbols = sortedStocks.map(s => s.symbol);
                      const text = exportText(",");
                      try {
                        await navigator.clipboard.writeText(text);
                        toast.success(`${symbols.length} symbols copied to clipboard.`, {
                          description: "Paste into TradingView Watchlist → Import symbols.",
                        });
                      } catch {
                        toast.error("Could not copy to clipboard.");
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
                    title="Copy comma-separated tickers"
                  >
                    <Copy size={12} /> Export to TradingView (Copy)
                  </button>
                  <button
                    onClick={() => {
                      const symbols = sortedStocks.map(s => s.symbol);
                      const blob = new Blob([exportText("\n") + "\n"], { type: "text/plain;charset=utf-8" });
                      const url = URL.createObjectURL(blob);
                      const tabLabel = TABS.find(t => t.id === activeTab)?.label.replace(/\s+/g, "") ?? activeTab;
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `RS_${tabLabel}_BestRS_${symbols.length}tickers${exFmt === "sections" ? `_by${exGroup}` : ""}.txt`;
                      document.body.appendChild(a);
                      a.click();
                      document.body.removeChild(a);
                      URL.revokeObjectURL(url);
                      toast.success(`Downloaded ${symbols.length} symbols.`, {
                        description: exFmt === "sections"
                          ? `${rankedGroups(exportItems()).length} ${GROUP_MODE_LABEL[exGroup].toLowerCase()} sections, best average RS first — ready for TradingView import.`
                          : "One ticker per line — ready for TradingView import.",
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    title="Download .txt with one ticker per line"
                  >
                    <Download size={12} /> Download .txt
                  </button>
                  <button
                    onClick={() => setSectorDistOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-accent/60 bg-accent/15 px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-accent/25"
                    title="View interactive GICS sector breakdown of this list"
                  >
                    <PieChartIcon size={12} /> Sector Distribution
                  </button>
                  <button
                    onClick={() => setThemeDistOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-primary/20"
                    title="See how this list distributes across your curated themes + discover new themes with AI"
                  >
                    <PieChartIcon size={12} /> Theme Distribution
                  </button>
                  <button
                    onClick={() => setCustomListOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-primary/60 bg-primary/15 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/25"
                    title="Open custom filters to build a refined TradingView list"
                  >
                    <Settings2 size={12} /> Create Custom TradingView List
                  </button>
                  <button
                    onClick={() => setAnalyzerOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[hsl(280,70%,60%)]/60 bg-[hsl(280,70%,60%)]/15 px-3 py-1.5 text-xs font-semibold text-[hsl(280,80%,75%)] transition-colors hover:bg-[hsl(280,70%,60%)]/25"
                    title="Paste any ticker list and rank it by RS, Tight Range, Growth and more"
                  >
                    <Settings2 size={12} /> Import &amp; Analyze List
                  </button>
                  <button
                    onClick={() => setSetupAnalyzerOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[hsl(222,82%,66%)]/60 bg-[hsl(222,82%,66%)]/15 px-3 py-1.5 text-xs font-semibold text-[hsl(222,82%,76%)] transition-colors hover:bg-[hsl(222,82%,66%)]/25"
                    title="Paste a setup list — ranks by theme strength, RS, RS new high, and catalysts"
                  >
                    🎯 Rank Setup List
                  </button>
                  <button
                    onClick={() => setLeadersOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[hsl(40,90%,55%)]/60 bg-[hsl(40,90%,55%)]/15 px-3 py-1.5 text-xs font-semibold text-[hsl(40,90%,65%)] transition-colors hover:bg-[hsl(40,90%,55%)]/25"
                    title="Stocks strong on every front: earnings profiles, RS, Stage 2 and a good spot on the chart — with settings and TradingView export"
                  >
                    <Crown size={12} /> Leaders shortlist
                  </button>
                  <button
                    onClick={() => setIndustryLeadersOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[hsl(199,85%,62%)]/60 bg-[hsl(199,85%,62%)]/15 px-3 py-1.5 text-xs font-semibold text-[hsl(199,85%,72%)] transition-colors hover:bg-[hsl(199,85%,62%)]/25"
                    title="Industries ranked by strength on a timeframe you pick, the best businesses in each one vs their peers — and a ranked TradingView export"
                  >
                    <Crown size={12} /> Industry leaders
                  </button>
                  <button
                    onClick={() => setSuperperfScanOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[hsl(40,90%,55%)]/60 bg-[hsl(40,90%,55%)]/15 px-3 py-1.5 text-xs font-semibold text-[hsl(40,90%,65%)] transition-colors hover:bg-[hsl(40,90%,55%)]/25"
                    title="Score your stock list against growth-stock profiles (Minervini, O'Neil, Ryan, Current). Update only rescans stocks that are new or not scored in 2 weeks."
                  >
                    <Trophy size={12} /> Scan for Superperformance Stocks
                    {superperfSet.size > 0 && (
                      <span className="ml-1 rounded-full bg-[hsl(40,90%,55%)]/30 px-1.5 text-[10px] font-bold text-[hsl(40,90%,75%)]">{superperfSet.size}</span>
                    )}
                  </button>
                  {superperfSet.size > 0 && (
                    <button
                      onClick={() => setSuperperfFilterOn((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${superperfFilterOn ? "border-[hsl(40,90%,55%)] bg-[hsl(40,90%,55%)]/25 text-[hsl(40,90%,75%)]" : "border-border bg-muted/20 text-muted-foreground hover:bg-muted/40"}`}
                      title="Filter the table to only show Superperformance Stocks"
                    >
                      🏆 {superperfFilterOn ? "Showing Superperf Only" : "Filter: Superperf Only"}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Growth badges legend */}
            <div className="mb-2 flex flex-wrap items-center gap-3 rounded-md border border-border bg-card px-3 py-1.5 text-[11px] text-muted-foreground">
              <span className="font-semibold text-foreground">Growth badges:</span>
              <span><span className="mr-1">🚀</span>High Growth</span>
              <span><span className="mr-1">🔥</span>Growth Stock</span>
              <span><span className="mr-1">💎</span>O'Neil Growth</span>
              <span className="opacity-60">· strongest badge shown per ticker</span>
            </div>

            {/* Table */}
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <div ref={tableViewport} onScroll={e => { if (showAll) setTableTop(Math.floor(e.currentTarget.scrollTop / RS_ROW_HEIGHT)); }}
                className={showAll ? "max-h-[min(65vh,720px)] overflow-auto" : "overflow-x-auto"}>
                <table aria-rowcount={showAll ? sortedStocks.length + 1 : undefined} className="w-full text-sm">
                  <thead className={showAll ? "sticky top-0 z-10 bg-card" : undefined}>
                    <tr className="border-b border-border bg-muted/30">
                      <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground w-12">#</th>
                      <th className="px-3 py-2.5 text-left"><SortHeader field="symbol" label="Ticker" /></th>
                      <th className="px-3 py-2.5 text-center"><SortHeader field="rating" label="RS Rating" className="justify-center" /></th>
                      <th className="px-3 py-2.5 text-left"><SortHeader field="company" label="Company" /></th>
                      <th className="px-3 py-2.5 text-right"><SortHeader field="rs" label="RS Score" className="justify-end" /></th>
                      <th className="px-3 py-2.5 text-right"><SortHeader field="stockReturn" label="Stock Return" className="justify-end" /></th>
                      <th className="px-3 py-2.5 text-right"><SortHeader field="spyReturn" label="SPY Return" className="justify-end" /></th>
                      <th className="px-2 py-2.5 text-center" title="RS New High Before Price — RS line (vs SPY) hit a new high while price hasn't"><SortHeader field="rsNh" label="RS NH" className="justify-center" /></th>
                      <th className="px-3 py-2.5 text-right"><SortHeader field="coil" label="Tight Range" className="justify-end" /></th>
                      <th className="px-2 py-2.5 text-right" title="Distance from current price to 9-day EMA"><SortHeader field="ema9d" label="To 9D EMA" className="justify-end" /></th>
                      <th className="px-2 py-2.5 text-right" title="Distance from current price to 21-day EMA"><SortHeader field="ema21d" label="To 21D EMA" className="justify-end" /></th>
                      <th className="px-2 py-2.5 text-right" title="Distance from current price to 9-week EMA"><SortHeader field="ema9w" label="To 9W EMA" className="justify-end" /></th>
                      <th className="px-3 py-2.5 text-right"><SortHeader field="price" label="Price" className="justify-end" /></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rowStart > 0 && <tr aria-hidden="true"><td colSpan={13} style={{ height: rowStart * RS_ROW_HEIGHT }} /></tr>}
                    {displayStocks.map((stock, windowIndex) => {
                      const idx = rowStart + windowIndex;
                      const rs = getRsForTab(stock, activeTab);
                      const ret = getReturnField(stock, activeTab);
                      const spy = getSpyField(stock, activeTab);
                      const rating = ratingMap.get(stock.symbol) ?? null;
                      const badge = growthBadge(fundamentalsMap.get(stock.symbol));
                      const coil = coilScores.get(stock.symbol);
                      const ema = emaDistances.get(stock.symbol);
                      const nh52 = nh52wMap.get(stock.symbol);
                      const nh52Fresh = nh52 && nh52.lastHighDaysAgo !== null && nh52.lastHighDaysAgo <= nh52wWindowDays;
                      return (
                        <tr key={stock.symbol} aria-rowindex={showAll ? idx + 2 : undefined} style={showAll ? { height: RS_ROW_HEIGHT, whiteSpace: "nowrap" } : undefined} {...hoverChart.bind(stock.symbol, stock.companyName)} tabIndex={0}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest("a,button")) return;
                            const tabLabel = TABS.find((x) => x.id === activeTab)?.label ?? "";
                            openStockSheet({ symbol: stock.symbol, source: "RS Alpha", facts: [
                              { label: `RS vs SPY · ${tabLabel}`, value: pctDisplay(rs), tone: rs },
                              { label: "RS rank", value: `#${idx + 1}${rating != null ? ` · rating ${rating}` : ""}` },
                              { label: `Stock · ${tabLabel}`, value: pctDisplay(ret), tone: ret },
                              { label: `SPY · ${tabLabel}`, value: pctDisplay(spy), tone: spy },
                              ...(stock.rsNh20d ? [{ label: "RS line", value: `new 20-day high ${stock.rsNh20dDaysAgo ?? 0}d ago` }] : stock.rsNh6m ? [{ label: "RS line", value: `new 6-month high ${stock.rsNh6mDaysAgo ?? 0}d ago` }] : []),
                              ...(coil?.score != null ? [{ label: "Tight range", value: `${coil.score.toFixed(2)}x`, title: "Recent daily range vs its longer average — below 1 is tighter" }] : []),
                              ...(nh52Fresh ? [{ label: "52-week high", value: nh52!.lastHighDaysAgo === 0 ? "today" : `${nh52!.lastHighDaysAgo}d ago` }] : []),
                              ...(badge ? [{ label: "Fundamentals", value: `${badge.emoji} ${badge.label}` }] : []),
                            ] });
                          }}
                          onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) e.currentTarget.click(); }}
                          className={`cursor-pointer border-b border-border/50 transition-colors hover:bg-muted/20 focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary ${rsBg(rs)}`}>
                          <td className="px-3 py-2 text-xs text-muted-foreground">{idx + 1}</td>
                          <td className="px-3 py-2 font-mono font-semibold text-foreground">
                            <span className="inline-flex items-center gap-1.5">
                              {stock.symbol}
                              <ChartButton symbol={stock.symbol} />
                              {badge && (
                                <span title={badge.label} className="text-[13px] leading-none">
                                  {badge.emoji}
                                </span>
                              )}
                              {nh52Fresh && (
                                <span
                                  className="inline-flex items-center rounded-full border border-[hsl(45,90%,55%)] bg-[hsl(45,90%,55%)]/15 px-1.5 py-0.5 text-[9px] font-semibold text-[hsl(45,90%,60%)]"
                                  title={`Closed at a new 52-week high ${nh52!.lastHighDaysAgo === 0 ? "today" : `${nh52!.lastHighDaysAgo}d ago`} · high ${nh52!.high52w?.toFixed(2) ?? "—"}`}
                                >
                                  52W {nh52!.lastHighDaysAgo === 0 ? "★" : `+${nh52!.lastHighDaysAgo}d`}
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-center"><RsRatingBadge rating={rating} /></td>
                          <td className="px-3 py-2 text-muted-foreground max-w-[240px] truncate" title={stock.companyName ?? ""}>
                            {stock.companyName ?? stock.sector ?? "—"}
                          </td>
                          <td className={`px-3 py-2 text-right font-mono font-semibold ${rsColor(rs)}`}>{pctDisplay(rs)}</td>
                          <td className={`px-3 py-2 text-right font-mono ${ret !== null && ret >= 0 ? "text-[hsl(222,82%,71%)]" : "text-destructive/80"}`}>
                            {pctDisplay(ret)}
                          </td>
                          <td className={`px-3 py-2 text-right font-mono text-xs ${spy !== null && spy >= 0 ? "text-[hsl(222,82%,71%)]" : "text-destructive/80"}`}>
                            {pctDisplay(spy)}
                          </td>
                          <td className="px-2 py-2 text-center">
                            {stock.rsNh20d ? (
                              <span
                                className="inline-flex items-center rounded-full border border-[hsl(222,82%,66%)] bg-[hsl(222,82%,66%)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[hsl(222,82%,71%)]"
                                title={`RS line vs SPY made a new 20-day high ${stock.rsNh20dDaysAgo ?? 0}d ago, price has not confirmed`}
                              >
                                RS NH +{stock.rsNh20dDaysAgo ?? 0}d
                              </span>
                            ) : stock.rsNh6m ? (
                              <span
                                className="inline-flex items-center rounded-full border border-[hsl(222,70%,63%)]/60 px-1.5 py-0.5 text-[10px] font-medium text-[hsl(222,70%,71%)]"
                                title={`RS line vs SPY made a new 6-month high ${stock.rsNh6mDaysAgo ?? 0}d ago, price has not confirmed`}
                              >
                                6M +{stock.rsNh6mDaysAgo ?? 0}d
                              </span>
                            ) : (
                              <span className="text-muted-foreground/50">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="flex items-center justify-end gap-2">
                              {coil?.ranges?.length ? (
                                <span className="flex h-5 items-end gap-0.5" title={`Recent ${coilSettings.shortDays}d ADR ${coil.recentAvgRangePct?.toFixed(2) ?? "—"}% vs ${coilSettings.longDays}d ${coil.baselineAvgRangePct?.toFixed(2) ?? "—"}%`}>
                                  {coil.ranges.slice(-10).map((range, i) => (
                                    <span
                                      key={i}
                                      className="w-1 rounded-sm bg-primary/45"
                                      style={{ height: `${Math.max(3, Math.min(18, range * 2.4))}px` }}
                                    />
                                  ))}
                                </span>
                              ) : null}
                              <span className={`font-mono text-xs ${coilColor(coil?.score ?? null)}`}>
                                {coil?.score !== null && coil?.score !== undefined ? `${coil.score.toFixed(2)}x` : coilLoading ? "…" : "N/A"}
                              </span>
                            </div>
                          </td>
                          <td className={`px-2 py-2 text-right font-mono text-xs ${emaDistColor(ema?.dist9d ?? null)}`} title={ema?.ema9d ? `9D EMA: $${ema.ema9d.toFixed(2)}` : ""}>
                            {ema?.dist9d === null || ema?.dist9d === undefined ? (emaLoading ? "…" : "—") : emaDistDisplay(ema.dist9d)}
                          </td>
                          <td className={`px-2 py-2 text-right font-mono text-xs ${emaDistColor(ema?.dist21d ?? null)}`} title={ema?.ema21d ? `21D EMA: $${ema.ema21d.toFixed(2)}` : ""}>
                            {ema?.dist21d === null || ema?.dist21d === undefined ? (emaLoading ? "…" : "—") : emaDistDisplay(ema.dist21d)}
                          </td>
                          <td className={`px-2 py-2 text-right font-mono text-xs ${emaDistColor(ema?.dist9w ?? null)}`} title={ema?.ema9w ? `9W EMA: $${ema.ema9w.toFixed(2)}` : ""}>
                            {ema?.dist9w === null || ema?.dist9w === undefined ? (emaLoading ? "…" : "—") : emaDistDisplay(ema.dist9w)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-muted-foreground">
                            {stock.price !== null ? `$${stock.price.toFixed(2)}` : "N/A"}
                          </td>
                        </tr>
                      );
                    })}
                    {showAll && rowEnd < sortedStocks.length && <tr aria-hidden="true"><td colSpan={13} style={{ height: (sortedStocks.length - rowEnd) * RS_ROW_HEIGHT }} /></tr>}
                  </tbody>
                </table>
              </div>

              {hasMore && !showAll && (
                <div className="border-t border-border p-3 text-center">
                  <button onClick={() => scrollTable(true)} className="rounded-md border border-border px-4 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors">
                    Show All {sortedStocks.length} Stocks
                  </button>
                </div>
              )}
              {showAll && hasMore && (
                <div className="border-t border-border p-3 text-center">
                  <button onClick={() => scrollTable(false)} className="rounded-md border border-border px-4 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors">
                    Show Top 25 Only
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </main>
      {hoverChart.node}

      <DeferredDialog open={customListOpen}><CustomTradingViewListModal
        open={customListOpen}
        onOpenChange={setCustomListOpen}
        tabId={activeTab}
        tabLabel={`${TABS.find(t => t.id === activeTab)?.label ?? ""} Best RS`}
        stocks={sortedStocks}
        ratingMap={ratingMap}
        getRsForTab={getRsForTab}
        getReturnField={getReturnField}
        isOtcSymbol={isOtcSymbol}
        fundamentalsMap={fundamentalsMap}
        coilScores={coilScores}
        coilShortDays={coilSettings.shortDays}
        coilLongDays={coilSettings.longDays}
        emaDistances={emaDistances}
        qqqPctChange={qqqPctChange}
        superperfSets={superperfSets}
        nh52wMap={nh52wMap}
      /></DeferredDialog>

      <DeferredDialog open={analyzerOpen}><CustomListAnalyzerModal
        onUniverseChanged={reloadUniverse}
        open={analyzerOpen}
        onOpenChange={setAnalyzerOpen}
        tabId={activeTab}
        tabLabel={`${TABS.find(t => t.id === activeTab)?.label ?? ""} RS`}
        universe={stocks}
        getRsForTab={getRsForTab}
        getReturnField={getReturnField}
        isOtcSymbol={isOtcSymbol}
        fundamentalsMap={fundamentalsMap}
        coilScores={coilScores}
        coilShortDays={coilSettings.shortDays}
        coilLongDays={coilSettings.longDays}
        emaDistances={emaDistances}
        superperfSets={superperfSets}
        
      /></DeferredDialog>

      <AddSingleStockModal
        open={addSingleStockOpen}
        onOpenChange={setAddSingleStockOpen}
        onAdded={reloadUniverse}
      />

      <DeferredDialog open={clean21EmaOpen}><Clean21EmaScanModal
        open={clean21EmaOpen}
        onOpenChange={setClean21EmaOpen}
        universe={stocks}
        ratingMap={ratingMap}
      /></DeferredDialog>


      <DeferredDialog open={setupAnalyzerOpen}><SetupAnalyzerModal
        open={setupAnalyzerOpen}
        onOpenChange={setSetupAnalyzerOpen}
        universe={stocks}
      /></DeferredDialog>

      <DeferredDialog open={sectorDistOpen}><SectorDistributionModal
        open={sectorDistOpen}
        onOpenChange={setSectorDistOpen}
        tabId={activeTab}
        tabLabel={`${TABS.find(t => t.id === activeTab)?.label ?? ""} Best RS`}
        stocks={sortedStocks}
        ratingMap={ratingMap}
        getRsForTab={getRsForTab}
        getReturnField={getReturnField}
        isOtcSymbol={isOtcSymbol}
      /></DeferredDialog>

      <DeferredDialog open={themeDistOpen}><ThemeDistributionModal
        open={themeDistOpen}
        onOpenChange={setThemeDistOpen}
        tabId={activeTab}
        tabLabel={`${TABS.find(t => t.id === activeTab)?.label ?? ""} Best RS`}
        stocks={sortedStocks}
        ratingMap={ratingMap}
        getRsForTab={getRsForTab}
        getReturnField={getReturnField}
        isOtcSymbol={isOtcSymbol}
      /></DeferredDialog>

      <DeferredDialog open={coverageOpen}><FundamentalsCoverageModal open={coverageOpen} onClose={() => setCoverageOpen(false)} /></DeferredDialog>

      <DeferredDialog open={universeSettingsOpen !== null}><UniverseSettingsModal
        open={universeSettingsOpen !== null}
        mode={universeSettingsOpen ?? "resume"}
        onClose={() => setUniverseSettingsOpen(null)}
        onConfirm={(filters) => {
          const mode = universeSettingsOpen ?? "resume";
          setUniverseSettingsOpen(null);
          if (!confirm("Start a fresh universe scan? This wipes the current scan queue and reseeds the full US market. Your live universe keeps serving reads until the new scan finishes and publishes.")) return;
          rebuildUniverse(mode, filters as unknown as Record<string, unknown>);
        }}
      /></DeferredDialog>

      <DeferredDialog open={industryLeadersOpen}><IndustryLeadersModal
        overallRs={overallRsForExport}
        open={industryLeadersOpen}
        onOpenChange={setIndustryLeadersOpen}
        stocks={stocks}
        isOtcSymbol={isOtcSymbol}
        fundamentalsMap={fundamentalsMap}
      /></DeferredDialog>

      <DeferredDialog open={leadersOpen}><LeadersShortlistModal
        open={leadersOpen}
        onOpenChange={setLeadersOpen}
        stocks={stocks}
        isOtcSymbol={isOtcSymbol}
      /></DeferredDialog>

      <DeferredDialog open={superperfScanOpen}><SuperperformanceScanModal
        open={superperfScanOpen}
        onOpenChange={setSuperperfScanOpen}
        universe={stocks.filter((s) => !isOtcSymbol(s.symbol)).map((s) => s.symbol)}
        universeStocks={stocks}
        ratingMap={ratingMap}
        getRsForTab={getRsForTab as any}
        getReturnField={getReturnField as any}
        isOtcSymbol={isOtcSymbol}
        fundamentalsMap={fundamentalsMap}
        coilScores={coilScores}
        emaDistances={emaDistances}
        nh52wMap={nh52wMap}
        qqqPctChange={qqqPctChange}
      /></DeferredDialog>

      {!isWide && (
        <Sheet open={hlSheet} onOpenChange={setHlSheet}>
          <SheetContent side={isPhone ? "bottom" : "right"} className={`p-0 [&>button]:hidden ${isPhone ? "h-[88vh] rounded-t-2xl" : "w-full sm:max-w-[480px]"}`}>
            <SheetTitle className="sr-only">52-week highs and lows</SheetTitle>
            <HighsLowsPanel docked
              stocks={hlStocks} loading={nh52wLoading} range={hlRange} onRange={setHlRange} mode={hlMode} onMode={setHlMode}
              filterOn={nh52wOn} onFilter={setNh52wOn} tableMatches={sortedStocks.length} onHide={() => setHlSheet(false)}
            />
          </SheetContent>
        </Sheet>
      )}
    </div>
    {isWide && (
      <aside className={`sticky top-0 z-40 h-screen shrink-0 border-l border-border bg-background ${hlOpen ? "w-[440px] 2xl:w-[500px]" : "w-14"}`} aria-label="52-week highs and lows">
        {hlOpen
          ? <HighsLowsPanel docked
              stocks={hlStocks} loading={nh52wLoading} range={hlRange} onRange={setHlRange} mode={hlMode} onMode={setHlMode}
              filterOn={nh52wOn} onFilter={setNh52wOn} tableMatches={sortedStocks.length} onHide={() => setHlOpen(false)}
            />
          : <HighsLowsRail highs={hlTotals.highs} lows={hlTotals.lows} range={hlRange} onOpen={() => setHlOpen(true)} />}
      </aside>
    )}
    </div>
  );
}
