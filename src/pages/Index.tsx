import { useState, useMemo, useCallback, useRef, useEffect, Suspense } from "react";
import { lazyPage } from "@/lib/lazyPage";
import IndexBreadthStrip from "@/components/dashboard/IndexBreadthStrip";
import StagePerformanceStrip from "@/components/dashboard/StagePerformanceStrip";
import { ThemeData } from "@/data/themeData";
import { useLiveThemeData } from "@/hooks/useLiveThemeData";
import ThemeDrilldownModal from "@/components/ThemeDrilldownModal";
import ValidateTickersDialog from "@/components/ValidateTickersDialog";
import {
  RefreshCw, Download, Wifi, WifiOff, Loader2, Settings, ScanLine, X,
  ShieldCheck, ChevronDown, LayoutDashboard, AlertTriangle, Landmark,
  Zap, Activity, DollarSign, Sun, Trophy, Briefcase,
  Share2, Flag, Layers, Boxes, GraduationCap,
  Bot,
} from "lucide-react";
import HeatmapGridView from "@/components/dashboard/HeatmapGridView";
import ThemeTracker from "@/components/dashboard/ThemeTracker";
import SessionView from "@/components/dashboard/SessionView";
import SectorIndustryHeatmap from "@/components/dashboard/SectorIndustryHeatmap";
import DashboardConcentrationPanel from "@/components/dashboard/DashboardConcentrationPanel";

import OverallBestThemesList from "@/components/dashboard/OverallBestThemesList";
import { GroupBars, GroupCards } from "@/components/dashboard/GroupDisplays";
import ExportTopLeadersDialog from "@/components/dashboard/ExportTopLeadersDialog";
import ThemeStrengthMeter from "@/components/dashboard/ThemeStrengthMeter";
import DashboardWeightsPanel, {
  DashboardWeights,
  DEFAULT_DASHBOARD_WEIGHTS,
} from "@/components/dashboard/DashboardWeightsPanel";

import DemoDataConfirmDialog from "@/components/DemoDataConfirmDialog";
import { getCacheAge } from "@/hooks/useScanCache";
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { useSpyBenchmark } from "@/hooks/useSpyBenchmark";
import { useFullScan } from "@/hooks/useFullScan";
import { useVolumeData } from "@/hooks/useVolumeData";
import { useSuperperformance } from "@/hooks/useSuperperformance";
import { Link, useSearchParams } from "react-router-dom";
import BriefPanel from "@/components/brief/BriefPanel";
import BriefRail from "@/components/brief/BriefRail";
import { useBriefData } from "@/hooks/useBrief";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import HelpButton from "@/components/HelpButton";
import ThemeSearchBar from "@/components/ThemeSearchBar";
import { useThemeSearch } from "@/hooks/useThemeSearch";
import { useThemeNews } from "@/hooks/useThemeNews";
import { useFundamentals } from "@/hooks/useFundamentals";
import NewsPanel from "@/components/NewsPanel";
import { SmartMoneyToday } from "@/components/dashboard/SmartMoneyToday";
import { useUniverseSectors } from "@/hooks/useUniverseSectors";
import ClassificationCoverage from "@/components/dashboard/ClassificationCoverage";
import { buildGroupedThemes, buildUniverseGroups } from "@/lib/groupThemes";
import type { PerfCache } from "@/hooks/useFullScan";
import { GROUP_MODE_LABEL, type GroupMode, groupKeyForIndustry } from "@/lib/groupColors";
import { GroupStageModeContext } from "@/lib/groupStage";
const MoversCatalysts = lazyPage(() => import("@/components/movers/MoversCatalysts"));

const TIMEFRAMES = ["Today", "1W", "1M", "3M", "Overall"] as const;
const GROUP_MODE_PLURAL: Record<GroupMode, string> = {
  theme: "themes", industry: "industries", subIndustry: "sub-industries", sector: "sectors",
};
const DASHBOARD_WEIGHTS_KEY = "dashboard_overall_weights_v1";

function formatDate(d: Date) {
  return d.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
}
function formatTime(d: Date) {
  return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}


function useMedia(q: string) {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => { const mq = window.matchMedia(q); const on = () => setM(mq.matches); on(); mq.addEventListener("change", on); return () => mq.removeEventListener("change", on); }, [q]);
  return m;
}
export default function Index() {
  const [activeTimeframe, setActiveTimeframe] = useState<string>("Today");
  const [showPlaceholders, setShowPlaceholders] = useState(false);
  const [selectedThemes, setSelectedThemes] = useState<Set<string>>(new Set());
  const [showSelector, setShowSelector] = useState(false);
  const [showValidateDialog, setShowValidateDialog] = useState(false);
  const [drilldownTheme, setDrilldownTheme] = useState<ThemeData | null>(null);

  // ── Brief side panel (replaces the Morning Brief page) ──
  const isWide = useMedia("(min-width: 1280px)");
  const isPhone = useMedia("(max-width: 639px)");
  const [briefDocked, setBriefDocked] = useState<boolean>(() => { try { return localStorage.getItem("dashboard_brief_open_v1") !== "0"; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem("dashboard_brief_open_v1", briefDocked ? "1" : "0"); } catch { /* ignore */ } }, [briefDocked]);
  const [briefSheet, setBriefSheet] = useState(false);
  const briefData = useBriefData(true, { news: false }); // the News section was removed from the brief: no AI news digest
  const toggleBrief = () => (isWide ? setBriefDocked((v) => !v) : setBriefSheet((v) => !v));
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get("brief") !== "1") return;
    if (window.matchMedia("(min-width: 1280px)").matches) setBriefDocked(true); else setBriefSheet(true);
    const next = new URLSearchParams(searchParams); next.delete("brief"); setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const [showOptions, setShowOptions] = useState(false);
  const [showDemoConfirm, setShowDemoConfirm] = useState(false);
  const [showExportLeaders, setShowExportLeaders] = useState(false);
  const [strengthMeterTheme, setStrengthMeterTheme] = useState<ThemeData | null>(null);
  const [groupMode, setGroupMode] = useState<GroupMode>(
    () => ((typeof window !== "undefined" && localStorage.getItem("dashboard_group_mode_v1")) as GroupMode) || "theme",
  );
  useEffect(() => {
    try { localStorage.setItem("dashboard_group_mode_v1", groupMode); } catch { /* ignore */ }
  }, [groupMode]);
  // Sector + Industry: industries grouped under their sector (uses the industry groups underneath).
  const [mixed, setMixed] = useState<boolean>(() => { try { return localStorage.getItem("dashboard_mixed_v1") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("dashboard_mixed_v1", mixed ? "1" : "0"); } catch { /* ignore */ } }, [mixed]);
  const pickGroupMode = (m: GroupMode) => { setMixed(false); setGroupMode(m); };
  const pickMixed = () => { setMixed(true); setGroupMode("industry"); };
  // Heatmap view display: boxes (default), bars, cards, or (Overall only) the ranked table.
  type BoardDisplay = "boxes" | "bars" | "cards" | "list";
  const [boardDisplay, setBoardDisplay] = useState<BoardDisplay>(() => {
    try {
      const v = localStorage.getItem("board_display_v1");
      if (v === "boxes" || v === "bars" || v === "cards" || v === "list") return v;
      return localStorage.getItem("overall_view_v1") === "list" ? "list" : "boxes";
    } catch { return "boxes"; }
  });
  useEffect(() => {
    try { localStorage.setItem("board_display_v1", boardDisplay); } catch { /* ignore */ }
  }, [boardDisplay]);
  const boardShown: BoardDisplay = boardDisplay === "list" && activeTimeframe !== "Overall" ? "boxes" : boardDisplay;
  // Movers only: hide every group whose move is inside ±moveMin% (all views, all group modes).
  const [moversOnly, setMoversOnly] = useState<boolean>(() => { try { return localStorage.getItem("dashboard_movers_only_v1") === "1"; } catch { return false; } });
  const [moveMin, setMoveMin] = useState<number>(() => { try { const v = Number(localStorage.getItem("dashboard_move_min_v1")); return v > 0 ? v : 1; } catch { return 1; } });
  useEffect(() => { try { localStorage.setItem("dashboard_movers_only_v1", moversOnly ? "1" : "0"); localStorage.setItem("dashboard_move_min_v1", String(moveMin)); } catch { /* ignore */ } }, [moversOnly, moveMin]);

  // Top Movers & Catalysts: full-screen workspace opened from the Brief panel (⤢ Expand)
  const [moversView, setMoversView] = useState(false);
  const [dashView, setDashView] = useState<"heatmap" | "tracker" | "session">(() => {
    try { const v = localStorage.getItem("dashboard_view_v1"); return v === "tracker" || v === "session" ? v : "heatmap"; } catch { return "heatmap"; }
  });
  useEffect(() => {
    try { localStorage.setItem("dashboard_view_v1", dashView); } catch { /* ignore */ }
  }, [dashView]);

  const [overallWeights, setOverallWeights] = useState<DashboardWeights>(() => {
    if (typeof window === "undefined") return { ...DEFAULT_DASHBOARD_WEIGHTS };
    try {
      const raw = localStorage.getItem(DASHBOARD_WEIGHTS_KEY);
      if (!raw) return { ...DEFAULT_DASHBOARD_WEIGHTS };
      const parsed = JSON.parse(raw);
      return {
        w1d: Number(parsed.w1d ?? DEFAULT_DASHBOARD_WEIGHTS.w1d),
        w1w: Number(parsed.w1w ?? DEFAULT_DASHBOARD_WEIGHTS.w1w),
        w1m: Number(parsed.w1m ?? DEFAULT_DASHBOARD_WEIGHTS.w1m),
        w3m: Number(parsed.w3m ?? DEFAULT_DASHBOARD_WEIGHTS.w3m),
      };
    } catch { return { ...DEFAULT_DASHBOARD_WEIGHTS }; }
  });
  useEffect(() => {
    try { localStorage.setItem(DASHBOARD_WEIGHTS_KEY, JSON.stringify(overallWeights)); } catch {}
  }, [overallWeights]);

  const { fetchVolume, getThemeSignals, volumeMap } = useVolumeData();
  const { fundamentalQualifiers: superperfLeaders } = useSuperperformance();
  const {
    fetchThemeNews, prefetchTopThemes, getThemeArticles,
    getAiSummary, getAiSummaryFull, getThemeSentiment,
  } = useThemeNews();
  // Stable loader for the drill-down's AI summary (news headlines → short summary).
  const newsFnsRef = useRef({ fetchThemeNews, getAiSummaryFull });
  newsFnsRef.current = { fetchThemeNews, getAiSummaryFull };
  const loadAiRead = useCallback(async (t: ThemeData) => {
    const articles = await newsFnsRef.current.fetchThemeNews(t.tickers.filter(tk => !tk.skipped).map(tk => tk.symbol));
    const r = await newsFnsRef.current.getAiSummaryFull(t.theme_name, articles);
    return { summary: r?.summary ?? null, sentiment: r?.sentiment ?? null, headlines: articles.length };
  }, []);
  const [newsPanelTheme, setNewsPanelTheme] = useState<ThemeData | null>(null);
  const [newsPanelSummary, setNewsPanelSummary] = useState<string | null>(null);
  const [newsPanelSummaryLoading, setNewsPanelSummaryLoading] = useState(false);
  const [newsPanelSentiment, setNewsPanelSentiment] = useState<import("@/hooks/useThemeNews").SentimentData | null>(null);
  const { fetchFundamentals, getCachedFundamentals, isLoading: isFundLoading } = useFundamentals();
  const [drilldownDefaultTab, setDrilldownDefaultTab] = useState<"tickers" | "news" | "fundamentals">("tickers");

  const {
    themes: allThemes,
    isLoading,
    isLive,
    lastFetched,
    rateLimited,
    symbolsFetched,
    usingCache,
    isStale,
    fetchLiveData,
    resetToDemo,
    setScanResults,
  } = useLiveThemeData(activeTimeframe);

  const { spy } = useSpyBenchmark();
  const {
    query: searchQuery, setQuery: setSearchQuery, isSearching,
    result: searchResult, clearSearch, runSearch, history: searchHistory,
  } = useThemeSearch(allThemes);

  const searchMatchSet = useMemo(() => {
    if (!searchResult) return null;
    return new Set(searchResult.matchingThemes.map(n => n.toLowerCase()));
  }, [searchResult]);

  const handleScanComplete = useCallback((themes: ThemeData[], timeframe: string) => {
    setScanResults(themes, timeframe);
  }, [setScanResults]);

  const {
    isRunning: isFullScanning,
    statusText: fullScanStatus,
    progress: scanProgress,
    startFullScan,
    clearProgress,
    loadTimeframe,
    loadPerfMap,
    scanCompletedAt,
  } = useFullScan(handleScanComplete);

  const prevTimeframe = useRef(activeTimeframe);
  useEffect(() => {
    if (prevTimeframe.current !== activeTimeframe) {
      prevTimeframe.current = activeTimeframe;
      const weightsArg = activeTimeframe === "Overall" ? overallWeights : undefined;
      loadTimeframe(activeTimeframe, weightsArg).then((loaded) => {
        // Never trigger a network fetch for Overall — it's computed locally from
        // the cached Full Scan perf map. If the cache is missing, we show the
        // empty state asking the user to run a Full Scan.
        if (!loaded && activeTimeframe !== "Overall" && !isLive && !isLoading) {
          fetchLiveData();
        }
      });
    }
  }, [activeTimeframe, isLive, isLoading, fetchLiveData, loadTimeframe, overallWeights]);

  // Recompute Overall locally whenever weights change (no network).
  useEffect(() => {
    if (activeTimeframe === "Overall") {
      loadTimeframe("Overall", overallWeights);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overallWeights]);

  const handleNewsBadgeClick = useCallback(async (theme: ThemeData) => {
    setNewsPanelTheme(theme);
    setNewsPanelSummary(null);
    setNewsPanelSummaryLoading(true);
    setNewsPanelSentiment(null);
    const symbols = theme.tickers.map(t => t.symbol);
    const articles = await fetchThemeNews(symbols);
    const summary = await getAiSummary(theme.theme_name, articles);
    setNewsPanelSummary(summary || null);
    setNewsPanelSummaryLoading(false);
    setNewsPanelSentiment(getThemeSentiment(theme.theme_name));
  }, [fetchThemeNews, getAiSummary, getThemeSentiment]);

  const baseThemes = useMemo(() => {
    if (showPlaceholders) return allThemes;
    return allThemes.filter(
      (t) => t.tickers.length > 0 || t.up_count > 0 || t.down_count > 0
    );
  }, [allThemes, showPlaceholders]);

  // ── Theme / Industry / Sector grouping ──────────────────────────
  const { rows: sectorRows, extra: sectorExtra, loading: sectorsLoading, load: loadSectors } = useUniverseSectors();
  useEffect(() => { if (groupMode !== "theme") loadSectors(); }, [groupMode, loadSectors]);

  const industryBySymbol = useMemo(() => {
    const m = new Map<string, string | null>();
    // Theme tickers outside the RS universe still get their permanent classification.
    for (const r of sectorExtra) m.set(r.symbol.toUpperCase(), r.sector);
    for (const r of sectorRows) m.set(r.symbol.toUpperCase(), r.sector);
    return m;
  }, [sectorRows, sectorExtra]);

  // Industry / Sub-Industry / Sector cover the whole stock list, with numbers from
  // the Dashboard's own Full Scan (independent of RS Alpha's calculations).
  const [scanPerf, setScanPerf] = useState<PerfCache | null>(null);
  useEffect(() => {
    if (groupMode === "theme") return;
    let cancelled = false;
    loadPerfMap().then((p) => { if (!cancelled) setScanPerf(p); });
    return () => { cancelled = true; };
  }, [groupMode, loadPerfMap, scanCompletedAt]);

  const universeList = useMemo(() => {
    // Stock list + theme tickers outside it (both scanned by Full Scan).
    const seen = new Set<string>();
    const list: { symbol: string; sector: string | null; name?: string | null }[] = [];
    for (const r of sectorRows) { const s = r.symbol.toUpperCase(); if (!seen.has(s)) { seen.add(s); list.push(r); } }
    for (const t of baseThemes) for (const tk of t.tickers) {
      const s = tk.symbol.toUpperCase();
      if (!seen.has(s)) { seen.add(s); list.push({ symbol: s, sector: industryBySymbol.get(s) ?? null, name: tk.name }); }
    }
    return list;
  }, [sectorRows, baseThemes, industryBySymbol]);

  const usingUniverse = groupMode !== "theme" && sectorRows.length > 0 && !!scanPerf;
  const rankingAsOf = usingUniverse ? (scanPerf?.scannedAt ? new Date(scanPerf.scannedAt) : null) : isLive ? lastFetched : null;
  // industry → sector, from the same classification the groups use (majority vote per industry)
  const sectorOfMap = useMemo(() => {
    const votes = new Map<string, Map<string, number>>();
    for (const r of universeList) {
      const ind = groupKeyForIndustry(r.sector, "industry"), sec = groupKeyForIndustry(r.sector, "sector");
      const v = votes.get(ind) ?? new Map<string, number>();
      v.set(sec, (v.get(sec) ?? 0) + 1);
      votes.set(ind, v);
    }
    const m = new Map<string, string>();
    votes.forEach((v, ind) => m.set(ind, [...v.entries()].sort((a, b) => b[1] - a[1])[0][0]));
    return m;
  }, [universeList]);
  const sectorOf = useCallback((ind: string) => sectorOfMap.get(ind) ?? "Other", [sectorOfMap]);
  const isMixed = mixed && groupMode === "industry";
  const scannedInList = useMemo(
    () => (scanPerf ? universeList.filter(r => scanPerf.tickers[r.symbol.toUpperCase()]).length : 0),
    [scanPerf, universeList],
  );
  const themes = useMemo(
    () =>
      groupMode === "theme"
        ? baseThemes
        : usingUniverse
          ? buildUniverseGroups(universeList, scanPerf!.tickers, groupMode, activeTimeframe, overallWeights)
          : buildGroupedThemes(baseThemes, industryBySymbol, groupMode),
    [baseThemes, industryBySymbol, groupMode, usingUniverse, universeList, scanPerf, activeTimeframe, overallWeights],
  );
  const boardThemes = useMemo(
    () => (moversOnly ? themes.filter((t) => Math.abs(t.performance_pct) >= moveMin) : themes),
    [themes, moversOnly, moveMin],
  );
  const hiddenMovers = themes.length - boardThemes.length;


  // Prefetch news for the top 5 most-moving themes
  useEffect(() => {
    if (isLive && baseThemes.length > 0) {
      const sorted = [...baseThemes].sort(
        (a, b) => Math.abs(b.performance_pct) - Math.abs(a.performance_pct),
      );
      const top5 = sorted.slice(0, 5).map(t => ({
        name: t.theme_name,
        symbols: t.tickers.filter(tk => !tk.skipped).map(tk => tk.symbol),
      }));
      prefetchTopThemes(top5);
    }
  }, [isLive, baseThemes, prefetchTopThemes]);

  const nonEmptyThemeNames = allThemes
    .filter((t) => t.tickers.length > 0 || t.up_count > 0 || t.down_count > 0)
    .map((t) => t.theme_name);

  const toggleTheme = (name: string) => {
    setSelectedThemes((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const selectAll = () => setSelectedThemes(new Set(nonEmptyThemeNames));
  const selectNone = () => setSelectedThemes(new Set());

  const handleExport = () => {
    const rows = themes.map((t) =>
      [t.rank, t.theme_name, t.performance_pct, t.up_count, t.down_count, t.category, t.notes || ""].join(",")
    );
    const csv = "Rank,Theme,Performance%,Up,Down,Category,Notes\n" + rows.join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `themes_${formatDate(lastFetched).replace(/\//g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Volume for every stock in the groups on screen (themes, or the whole list in
  // Industry / Sector modes) — feeds the volume bar on each box. Cached for 4h.
  useEffect(() => {
    if (themes.length === 0 || (!isLive && groupMode === "theme")) return;
    const allSymbols = [...new Set(themes.flatMap(t => t.tickers.filter(tk => !tk.skipped).map(tk => tk.symbol.toUpperCase())))];
    if (allSymbols.length > 0) fetchVolume(allSymbols);
  }, [isLive, groupMode, themes, fetchVolume]);

  const dashboardTabs = [
    { to: "/", label: "Dashboard", icon: <LayoutDashboard size={14} />, active: true, color: "" },
    { to: "/portfolio", label: "Portfolio", icon: <Briefcase size={14} />, active: false, color: "text-[hsl(160,70%,50%)]" },
    { to: "/market-flag", label: "Market Flag", icon: <Flag size={14} />, active: false, color: "text-[hsl(222,82%,66%)]" },
    { to: "/rs-alpha", label: "RS Alpha", icon: <Zap size={14} />, active: false, color: "text-[hsl(280,70%,60%)]" },
    { to: "/stages", label: "Stages", icon: <Layers size={14} />, active: false, color: "text-[hsl(222,82%,64%)]" },
    { to: "/smart-money", label: "Smart Money", icon: <Landmark size={14} />, active: false, color: "text-[hsl(152,60%,52%)]" },
    { to: "/live", label: "Live Execution", icon: <Activity size={14} />, active: false, color: "text-[hsl(222,82%,66%)]" },
    { to: "/ai", label: "AI Analyst", icon: <Bot size={14} />, active: false, color: "text-[hsl(160,70%,50%)]" },
    { to: "/lens", label: "Fundamentals", icon: <GraduationCap size={14} />, active: false, color: "text-[hsl(40,90%,60%)]" },
    { to: "/earnings", label: "Earnings", icon: <DollarSign size={14} />, active: false, color: "text-[hsl(40,90%,55%)]" },
    { to: "/minervini", label: "Minervini", icon: <Trophy size={14} />, active: false, color: "text-[hsl(40,90%,55%)]" },
  ];

  return (
    <GroupStageModeContext.Provider value={isMixed ? undefined : groupMode}>
    <div className="relative flex min-h-screen items-start">
      <div className="min-w-0 flex-1">
      {isStale && isLive && (
        <div className="border-b border-[hsl(40,80%,50%)]/30 bg-[hsl(40,80%,50%)]/10 px-4 py-2 text-center text-xs text-[hsl(40,80%,50%)]">
          <AlertTriangle size={12} className="mr-1 inline" />
          Showing data from {getCacheAge(lastFetched.toISOString())} — run a fresh scan for latest
        </div>
      )}

      <DemoDataConfirmDialog
        open={showDemoConfirm}
        onConfirm={() => { resetToDemo(); setShowDemoConfirm(false); }}
        onCancel={() => setShowDemoConfirm(false)}
      />

      <header className="z-30 border-b border-border bg-background/80 backdrop-blur-md md:sticky md:top-0">
        <div className="w-full px-4 py-3 lg:px-6">
          {/* Row 1: title + status */}
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-foreground">
                {groupMode === "theme" ? "Best Performing Themes" : "Market Group Rankings"}
              </h1>
              <p className="mt-0.5 text-xs text-muted-foreground">{rankingAsOf ? <>Ranking data · <time dateTime={rankingAsOf.toISOString()}>{formatDate(rankingAsOf)} {formatTime(rankingAsOf)}</time></> : groupMode === "theme" && !isLive ? "Demo theme data" : "Ranking time unavailable"}</p>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {isLive ? (
                <span className="inline-flex items-center gap-1 text-gain-medium">
                  <Wifi size={12} /> Live
                </span>
              ) : (
                <span className="inline-flex items-center gap-1">
                  <WifiOff size={12} /> Demo
                </span>
              )}
              {isLive && (
                rateLimited ? (
                  <span className="inline-flex items-center gap-1 rounded border border-destructive/30 bg-destructive/10 px-1.5 py-0.5 text-[10px] font-semibold text-destructive">
                    Rate limited
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded border border-gain-medium/30 bg-gain-medium/10 px-1.5 py-0.5 text-[10px] font-semibold text-gain-medium">
                    Finnhub OK
                  </span>
                )
              )}
              {usingCache && (
                <span className="rounded border border-border bg-secondary/50 px-1.5 py-0.5 text-[10px] font-semibold">
                  Cached
                </span>
              )}
              {spy.perf_1d !== null && (
                <TooltipProvider delayDuration={200}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold cursor-help ${
                        spy.perf_1d >= 0
                          ? "border-gain-medium/30 bg-gain-medium/10 text-gain-medium"
                          : "border-destructive/30 bg-destructive/10 text-destructive"
                      }`}>
                        SPY: {spy.perf_1d >= 0 ? "+" : ""}{spy.perf_1d.toFixed(2)}%
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="max-w-[220px] text-xs">
                      <p className="font-semibold mb-1">S&amp;P 500 Benchmark</p>
                      <p className="text-muted-foreground">All "vs SPY" values compare theme performance to this index</p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )}
              <span className="hidden sm:inline">· {themes.length} {GROUP_MODE_PLURAL[groupMode]}</span>
              {isLive && <span className="hidden sm:inline">· {symbolsFetched} symbols</span>}
              {scanProgress && scanProgress.failed > 0 && (
                <span className="text-[10px] text-destructive">⚠ {scanProgress.failed} unavailable</span>
              )}
            </div>
          </div>

          {/* Search */}
          <div className="mt-2.5">
            <ThemeSearchBar
              query={searchQuery}
              setQuery={setSearchQuery}
              isSearching={isSearching}
              clearSearch={clearSearch}
              runSearch={runSearch}
              history={searchHistory}
            />
          </div>

          {/* Row 2: Timeframes + Actions */}
          <div className="mt-2.5 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border border-border bg-secondary/50">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  onClick={() => setActiveTimeframe(tf)}
                  className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                    activeTimeframe === tf
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
            <button
              onClick={toggleBrief}
              aria-pressed={isWide ? briefDocked : briefSheet}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${(isWide ? briefDocked : briefSheet) ? "border-[hsl(40,90%,55%)]/70 bg-[hsl(40,90%,55%)]/15 text-[hsl(40,90%,62%)]" : "border-border text-muted-foreground hover:text-foreground"}`}
              title="Brief: market context, events, earnings, news and the AI brief"
            >
              <Sun size={13} /> Brief
            </button>
            </div>

            <div className="flex items-center gap-2">
              {dashView === "heatmap" && (
                <div className="inline-flex items-center gap-0.5 rounded-md border border-border bg-muted/20 p-0.5">
                  {([
                    ["boxes", "Boxes", "Heatmap boxes with signals and volume"],
                    ["bars", "Bars", "Every group as one bar, strongest first"],
                    ["cards", "Cards", "Every group as a card with its move, strongest first"],
                    ...(activeTimeframe === "Overall" ? [["list", "Ranked list", "The Overall ranking as a table"]] : []),
                  ] as [BoardDisplay, string, string][]).map(([v, label, tip]) => (
                    <button
                      key={v}
                      onClick={() => setBoardDisplay(v)}
                      title={tip}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium transition ${boardShown === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {activeTimeframe === "Overall" && (
                <DashboardWeightsPanel
                  weights={overallWeights}
                  onChange={setOverallWeights}
                  onReset={() => setOverallWeights({ ...DEFAULT_DASHBOARD_WEIGHTS })}
                />
              )}
              <button
                onClick={startFullScan}
                disabled={isFullScanning || isLoading}
                className="rounded-md border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
                title="Update all themes sequentially"
              >
                {isFullScanning ? (
                  <span className="inline-flex items-center gap-1">
                    <Loader2 size={12} className="animate-spin" /> Scanning…
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <ScanLine size={12} /> Full Scan
                  </span>
                )}
              </button>
              <button
                onClick={() => setShowExportLeaders(true)}
                disabled={themes.length === 0}
                className="rounded-md border border-[hsl(40,90%,55%)]/40 bg-[hsl(40,90%,55%)]/10 px-3 py-1.5 text-xs font-semibold text-[hsl(40,90%,55%)] transition-colors hover:bg-[hsl(40,90%,55%)]/20 disabled:opacity-50"
                title="Export top 3 stocks from top 10 themes in current timeframe"
              >
                <span className="inline-flex items-center gap-1">
                  <Trophy size={12} /> Export Top Leaders
                </span>
              </button>
              {fullScanStatus && (
                <span className="hidden sm:inline-flex max-w-[200px] items-center gap-1 truncate text-[10px] text-muted-foreground" title={fullScanStatus}>
                  {fullScanStatus}
                  {!isFullScanning && fullScanStatus.includes("ticker") && (
                    <button onClick={clearProgress} className="ml-1 rounded p-0.5 text-destructive hover:bg-destructive/10" title="Clear">
                      <X size={10} />
                    </button>
                  )}
                </span>
              )}
              <HelpButton />
              <div className="relative">
                <button
                  onClick={() => setShowOptions(!showOptions)}
                  className="inline-flex items-center gap-1 rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  title="More options"
                >
                  <Settings size={14} />
                  <ChevronDown size={10} className={`transition-transform ${showOptions ? "rotate-180" : ""}`} />
                </button>
                {showOptions && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setShowOptions(false)} />
                    <div className="absolute right-0 top-full z-50 mt-1 w-56 rounded-lg border border-border bg-card p-1 shadow-xl">
                      {isLive ? (
                        <button
                          onClick={() => { setShowDemoConfirm(true); setShowOptions(false); }}
                          className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                        >
                          <WifiOff size={13} /> Switch to Demo Data
                        </button>
                      ) : (
                        <button
                          onClick={() => { fetchLiveData(); setShowOptions(false); }}
                          disabled={isLoading}
                          className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-gain-medium hover:bg-accent transition-colors disabled:opacity-50"
                        >
                          <Wifi size={13} /> Go Live (All)
                        </button>
                      )}
                      <button
                        onClick={() => { setShowSelector(!showSelector); setShowOptions(false); }}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                      >
                        <ScanLine size={13} /> {showSelector ? "Hide" : "Select"} Themes
                      </button>
                      <button
                        onClick={() => { setShowPlaceholders(!showPlaceholders); setShowOptions(false); }}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                      >
                        <LayoutDashboard size={13} /> {showPlaceholders ? "Hide" : "Show"} Empty Themes
                      </button>
                      <button
                        onClick={() => { handleExport(); setShowOptions(false); }}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                      >
                        <Download size={13} /> Export CSV
                      </button>
                      <button
                        onClick={() => { setShowValidateDialog(true); setShowOptions(false); }}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                      >
                        <ShieldCheck size={13} /> Validate Tickers
                      </button>
                      <button
                        onClick={() => { isLive && fetchLiveData(); setShowOptions(false); }}
                        disabled={isLoading || !isLive}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors disabled:opacity-30"
                      >
                        <RefreshCw size={13} /> Refresh Data
                      </button>
                      <div className="my-1 border-t border-border" />
                      <Link
                        to="/admin"
                        onClick={() => setShowOptions(false)}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                      >
                        <Settings size={13} /> Manage Themes &amp; Tickers
                      </Link>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Row 3: tab navigation */}
          <div className="mt-3 flex items-center gap-1 border-t border-border/50 pt-2.5 flex-wrap">
            {dashboardTabs.map((tab) => (
              <Link
                key={tab.to}
                to={tab.to}
                className={`relative inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-sm font-medium transition-colors ${
                  tab.active
                    ? "bg-primary/10 text-primary border-b-2 border-primary"
                    : `text-muted-foreground hover:bg-accent hover:text-foreground ${tab.color}`
                }`}
              >
                <span className={tab.active ? "text-primary" : tab.color}>{tab.icon}</span>
                {tab.label}
              </Link>
            ))}
          </div>
        </div>
      </header>

      {isLoading && (
        <div className="w-full px-4 py-4 lg:px-6">
          <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-4">
            <Loader2 size={20} className="animate-spin text-primary" />
            <div>
              <p className="text-sm font-medium text-foreground">Fetching live data from Finnhub…</p>
              <p className="text-xs text-muted-foreground">
                Finnhub free tier: 60 calls/min. Should complete quickly.
              </p>
            </div>
          </div>
        </div>
      )}

      {showSelector && (
        <div className="w-full px-4 py-4 lg:px-6">
          <div className="rounded-lg border border-border bg-card p-4">
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-foreground">
                  Select Themes to Refresh ({selectedThemes.size} selected)
                </p>
                <p className="text-xs text-muted-foreground">
                  Finnhub free: 60 calls/min — plenty for normal use.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={selectAll} className="text-xs text-primary hover:underline">All</button>
                <button onClick={selectNone} className="text-xs text-muted-foreground hover:underline">None</button>
                <button
                  onClick={() => fetchLiveData([...selectedThemes])}
                  disabled={isLoading || selectedThemes.size === 0}
                  className="rounded-md border border-gain-medium/40 bg-gain-medium/10 px-3 py-1.5 text-xs font-semibold text-gain-medium transition-colors hover:bg-gain-medium/20 disabled:opacity-50"
                >
                  {isLoading ? (
                    <span className="inline-flex items-center gap-1">
                      <Loader2 size={12} className="animate-spin" /> Fetching…
                    </span>
                  ) : (
                    `Refresh Selected (${selectedThemes.size})`
                  )}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {nonEmptyThemeNames.map((name) => (
                <label
                  key={name}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                    selectedThemes.has(name)
                      ? "border-primary/50 bg-primary/10 text-foreground"
                      : "border-border bg-secondary/30 text-muted-foreground hover:bg-secondary/60"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={selectedThemes.has(name)}
                    onChange={() => toggleTheme(name)}
                    className="sr-only"
                  />
                  {name}
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      <main className="w-full min-w-0 px-4 py-6 lg:px-6">
        {searchResult && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-4 py-2.5 text-sm">
            <span className="font-medium text-foreground">
              {searchResult.matchingThemes.length > 0
                ? `Showing ${searchResult.matchingThemes.length} theme${searchResult.matchingThemes.length === 1 ? "" : "s"} matching "${searchQuery}"`
                : `No themes match your query`}
            </span>
            {searchResult.explanation && (
              <span className="text-xs text-muted-foreground">· {searchResult.explanation}</span>
            )}
            <button onClick={clearSearch} className="ml-auto inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
              Clear <X size={12} />
            </button>
          </div>
        )}

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-[11px] uppercase tracking-wide text-muted-foreground">View</span>
          <div className="inline-flex items-center gap-0.5 rounded-md border border-border bg-muted/20 p-0.5">
            {(["heatmap", "tracker", "session"] as const).map(v => (
              <button
                key={v}
                onClick={() => setDashView(v)}
                title={v === "tracker" ? "Every group ranked, as bars or a heatmap — with a live 'Since Open' view" : v === "session" ? "Combined: how each group opened (the gap) and what it did once trading started" : "Heatmap cards"}
                className={`rounded px-3 py-1 text-[11px] font-medium transition ${
                  dashView === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {v === "session" ? "Combined" : v === "tracker" ? "Tracker" : "Heatmap"}
              </button>
            ))}
          </div>
          <span
            className={`inline-flex items-center overflow-hidden rounded-md border text-[11px] ${moversOnly ? "border-primary/60 bg-primary/10" : "border-border bg-muted/20"}`}
            title={`Movers only: hide every group whose move is between −${moveMin}% and +${moveMin}%, so only the significant movers show`}
          >
            <button onClick={() => setMoversOnly(!moversOnly)} aria-pressed={moversOnly}
              className={`px-2.5 py-1 font-medium transition ${moversOnly ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
              Movers only
            </button>
            <select value={moveMin} onChange={(e) => { setMoveMin(Number(e.target.value)); setMoversOnly(true); }} aria-label="Minimum move"
              className="h-full border-l border-border bg-transparent px-1 py-1 text-[11px] text-muted-foreground outline-none">
              {[0.5, 1, 2, 3, 5].map((x) => <option key={x} value={x}>±{x}%</option>)}
            </select>
          </span>
          {moversOnly && dashView === "heatmap" && hiddenMovers > 0 && (
            <span className="text-[11px] text-muted-foreground">{hiddenMovers} quiet group{hiddenMovers === 1 ? "" : "s"} hidden</span>
          )}
          <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Group by</span>
          <div className="inline-flex items-center gap-0.5 rounded-md border border-border bg-muted/20 p-0.5">
            {(["theme", "industry", "subIndustry", "sector"] as GroupMode[]).map(m => (
              <button
                key={m}
                onClick={() => pickGroupMode(m)}
                className={`rounded px-3 py-1 text-[11px] font-medium transition ${
                  groupMode === m && !isMixed ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {GROUP_MODE_LABEL[m]}
              </button>
            ))}
          </div>
          <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Mixed</span>
          <div className="inline-flex items-center gap-0.5 rounded-md border border-border bg-muted/20 p-0.5">
            <button
              onClick={pickMixed}
              title="Industries grouped under their sector — see each sector's move and what drives it"
              className={`rounded px-3 py-1 text-[11px] font-medium transition ${isMixed ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              Sector + Industry
            </button>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {sectorsLoading && groupMode !== "theme"
              ? "Loading industry data…"
              : isMixed
                ? `${new Set(themes.map(t => sectorOf(t.theme_name))).size} sectors · ${themes.length} industries`
                : `${themes.length} ${GROUP_MODE_LABEL[groupMode].toLowerCase()} groups`}
            {usingUniverse && (
              <span title="Industry, Sub-Industry and Sector views cover the whole stock list (RS universe list + theme tickers). Numbers come from this Dashboard's own Full Scan — press Full Scan to refresh them.">
                {` · ${scannedInList.toLocaleString("en-US")}/${universeList.length.toLocaleString("en-US")} stocks scanned`}
                {scanPerf?.scannedAt && ` · Full Scan ${new Date(scanPerf.scannedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`}
                {scannedInList < universeList.length * 0.9 && " · run Full Scan to include all"}
              </span>
            )}
          </span>
          {groupMode !== "theme" && <ClassificationCoverage onUpdated={() => loadSectors(true)} />}
        </div>

        {dashView === "session" ? (
          <SessionView groupMode={groupMode} baseThemes={baseThemes} industryBySymbol={industryBySymbol} onOpen={setDrilldownTheme} sectorOf={isMixed ? sectorOf : undefined} minMove={moversOnly ? moveMin : 0} />
        ) : dashView === "tracker" ? (
          <ThemeTracker
            groupMode={groupMode}
            baseThemes={baseThemes}
            universeList={universeList}
            industryBySymbol={industryBySymbol}
            loadPerfMap={loadPerfMap}
            scanCompletedAt={scanCompletedAt}
            onOpen={setDrilldownTheme}
            sectorOf={isMixed ? sectorOf : undefined}
            minMove={moversOnly ? moveMin : 0}
          />
        ) : boardShown === "bars" || boardShown === "cards" ? (
          <div className="rounded-xl border border-border bg-card px-4 py-3.5">
            {(() => {
              const rows = (groupMode === "theme" && searchMatchSet ? boardThemes.filter(t => searchMatchSet.has(t.theme_name.toLowerCase())) : boardThemes).filter(t => t.tickers.length > 0);
              const sec = isMixed ? sectorOf : undefined;
              return !rows.length
                ? <div className="py-10 text-center text-sm text-muted-foreground">{moversOnly && hiddenMovers ? `No group moved more than ±${moveMin}% — turn off Movers only to see all.` : "No groups to show yet."}</div>
                : boardShown === "bars"
                  ? <GroupBars rows={rows} onOpen={setDrilldownTheme} sectorOf={sec} />
                  : <GroupCards rows={rows} onOpen={setDrilldownTheme} sectorOf={sec} />;
            })()}
            <p className="mt-3 text-[11.5px] text-muted-foreground">
              {activeTimeframe === "Overall" ? "Overall score (weighted 1D / 1W / 1M / 3M average)" : `${activeTimeframe} change`}, strongest first{boardShown === "bars" ? "; the right column is breadth (stocks up / stocks with data)" : "; hover a card for its breadth"}. Click a group to open its stocks.
            </p>
          </div>
        ) : boardShown === "list" ? (
          <OverallBestThemesList
            themes={groupMode === "theme" && searchMatchSet ? boardThemes.filter(t => searchMatchSet.has(t.theme_name.toLowerCase())) : boardThemes}
            weights={overallWeights}
            onThemeClick={setDrilldownTheme}
          />
        ) : isMixed ? (
          <SectorIndustryHeatmap industries={boardThemes} sectorOf={sectorOf} onOpen={setDrilldownTheme} volumeMap={volumeMap} timeframe={activeTimeframe} label={activeTimeframe === "Overall" ? "% score" : "%"} />
        ) : (
          <HeatmapGridView
            themes={boardThemes}
            onCardClick={setDrilldownTheme}
            onInfoClick={(t) => setStrengthMeterTheme(t)}
            getThemeSignals={getThemeSignals}
            volumeMap={volumeMap}
            dimmedThemes={groupMode === "theme" ? searchMatchSet : null}
            timeframe={activeTimeframe}
            leaders={superperfLeaders}
          />
        )}

        <DashboardConcentrationPanel themes={baseThemes} />

        <SmartMoneyToday />

        <StagePerformanceStrip />
        <IndexBreadthStrip timeframe={activeTimeframe} />
      </main>
      {moversView && <Suspense fallback={null}><MoversCatalysts onClose={() => setMoversView(false)} /></Suspense>}
      {!isWide && (
        <Sheet open={briefSheet} onOpenChange={setBriefSheet}>
          <SheetContent side={isPhone ? "bottom" : "right"} className={`p-0 [&>button]:hidden ${isPhone ? "h-[85vh] rounded-t-2xl" : "w-full sm:max-w-[420px]"}`}>
            <SheetTitle className="sr-only">Brief</SheetTitle>
            <BriefPanel data={briefData} themes={themes} timeframe={activeTimeframe} groupLabel={isMixed ? "Industry" : GROUP_MODE_LABEL[groupMode]} onOpenGroup={(t) => { setBriefSheet(false); setDrilldownTheme(t); }} onClose={() => setBriefSheet(false)} closeIcon="x" onExpandMovers={() => { setMoversView(true); setBriefSheet(false); }} />
          </SheetContent>
        </Sheet>
      )}


      <footer className="border-t border-border py-6 text-center text-xs text-muted-foreground">
        {isLive
          ? `Live data via Finnhub · ${symbolsFetched} symbols fetched`
          : usingUniverse ? "Rankings from the last full scan · quotes aren’t live" : "Demo data · Click \"Go Live\" to fetch real-time prices via Finnhub"}
      </footer>

      <ValidateTickersDialog open={showValidateDialog} onOpenChange={setShowValidateDialog} />
      <ExportTopLeadersDialog
        open={showExportLeaders}
        onOpenChange={setShowExportLeaders}
        themes={themes}
        timeframe={activeTimeframe}
      />
      <ThemeDrilldownModal
        theme={drilldownTheme}
        open={!!drilldownTheme}
        onOpenChange={(o) => { if (!o) { setDrilldownTheme(null); setDrilldownDefaultTab("tickers"); } }}
        newsArticles={drilldownTheme ? getThemeArticles(drilldownTheme.tickers.map(t => t.symbol)) : []}
        fetchNewsForTheme={fetchThemeNews}
        fundamentals={drilldownTheme ? getCachedFundamentals(drilldownTheme.tickers.filter(t => !t.skipped).map(t => t.symbol)) : null}
        fetchFundamentals={fetchFundamentals}
        isFundamentalsLoading={drilldownTheme ? isFundLoading(drilldownTheme.tickers.filter(t => !t.skipped).map(t => t.symbol)) : false}
        defaultTab={drilldownDefaultTab}
        timeframe={activeTimeframe}
        volumeMap={volumeMap}
        loadAiRead={loadAiRead}
        leaders={superperfLeaders}
      />

      <ThemeStrengthMeter
        theme={strengthMeterTheme}
        open={!!strengthMeterTheme}
        onOpenChange={(o) => { if (!o) setStrengthMeterTheme(null); }}
        mode={isMixed ? "industry" : groupMode}
      />

      {newsPanelTheme && (
        <NewsPanel
          themeName={newsPanelTheme.theme_name}
          articles={getThemeArticles(newsPanelTheme.tickers.map(t => t.symbol))}
          onClose={() => { setNewsPanelTheme(null); setNewsPanelSentiment(null); }}
          aiSummary={newsPanelSummary}
          isLoadingSummary={newsPanelSummaryLoading}
          sentiment={newsPanelSentiment}
        />
      )}
      </div>
      {isWide && (
        <aside
          className={`sticky top-0 z-40 h-screen shrink-0 border-l border-border bg-background ${briefDocked ? "w-[400px] 2xl:w-[440px]" : "w-14"}`}
          aria-label="Brief"
        >
          {briefDocked
            ? <BriefPanel data={briefData} themes={themes} timeframe={activeTimeframe} groupLabel={isMixed ? "Industry" : GROUP_MODE_LABEL[groupMode]} onOpenGroup={setDrilldownTheme} onClose={() => setBriefDocked(false)} onExpandMovers={() => setMoversView(true)} />
            : <BriefRail data={briefData} onOpen={() => setBriefDocked(true)} />}
        </aside>
      )}
    </div>
    </GroupStageModeContext.Provider>
  );
}
