import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Index from "./pages/Index";
// Every other page loads only when it is opened: the dashboard no longer downloads and keeps in
// memory the code for RS Alpha, Stages, Bases, Earnings, Live Execution, Minervini, etc.
const Admin = lazyPage(() => import("./pages/Admin"));
const RsAlpha = lazyPage(() => import("./pages/RsAlpha"));
const LiveExecution = lazyPage(() => import("./pages/LiveExecution"));
const Earnings = lazyPage(() => import("./pages/Earnings"));
const MarketFlag = lazyPage(() => import("./pages/MarketFlag"));
const MinerviniChecker = lazyPage(() => import("./pages/MinerviniChecker"));
const StageAnalysis = lazyPage(() => import("./pages/StageAnalysis"));
const BaseScanner = lazyPage(() => import("./pages/BaseScanner"));
const FundamentalsLens = lazyPage(() => import("./pages/FundamentalsLens"));
const AiAnalyst = lazyPage(() => import("./pages/AiAnalyst"));
const Portfolio = lazyPage(() => import("./pages/Portfolio"));
const SmartMoney = lazyPage(() => import("./pages/SmartMoney"));
const NotFound = lazyPage(() => import("./pages/NotFound"));
import { Suspense, useEffect } from "react";
import { lazyPage } from "@/lib/lazyPage";
import AppErrorBoundary from "@/components/AppErrorBoundary";
import { scheduleStorageCleanup } from "@/lib/storageHygiene";
import { autoRunClassificationOncePerDay } from "@/lib/classification";
import SleepOverlay from "@/components/SleepOverlay";
import DataFillerButton from "@/components/DataFillerButton";
import { StockOverlays } from "@/components/stock/StockOverlays";
import { useTodayListNotifier } from "@/hooks/useTodayListNotifier";

const queryClient = new QueryClient();

function PageLoading() {
  return <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">Loading…</div>;
}

/** Once a day, quietly continue the industry-classification queue (see classify-tickers). */
function ClassificationAutoRunner() {
  useTodayListNotifier();
  useEffect(() => { scheduleStorageCleanup(); }, []);
  useEffect(() => {
    if (import.meta.env.VITE_LIGHT_MODE === "true") return;
    const t = window.setTimeout(() => { autoRunClassificationOncePerDay().catch(() => undefined); }, 15_000);
    return () => window.clearTimeout(t);
  }, []);
  return null;
}

const App = () => (
  <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <ClassificationAutoRunner />
        <SleepOverlay />
        <DataFillerButton />
        <BrowserRouter>
          <StockOverlays />
          <AppErrorBoundary>
          <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/login" element={<Navigate to="/" replace />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/intelligence" element={<Navigate to="/" replace />} />
            <Route path="/rs-alpha" element={<RsAlpha />} />
            <Route path="/live" element={<LiveExecution />} />
            <Route path="/lens" element={<FundamentalsLens />} />
            <Route path="/earnings" element={<Earnings />} />
            <Route path="/market-drivers" element={<Navigate to="/" replace />} />
            <Route path="/morning-brief" element={<Navigate to="/?brief=1" replace />} />
            <Route path="/market-flag" element={<MarketFlag />} />
            <Route path="/storage" element={<Navigate to="/" replace />} />
            <Route path="/minervini" element={<MinerviniChecker />} />
            <Route path="/stages" element={<StageAnalysis />} />
            <Route path="/bases" element={<BaseScanner />} />
            <Route path="/ai" element={<AiAnalyst />} />
            <Route path="/portfolio" element={<Portfolio />} />
            <Route path="/smart-money" element={<SmartMoney />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
          </Suspense>
          </AppErrorBoundary>
        </BrowserRouter>
      </TooltipProvider>
  </QueryClientProvider>
);

export default App;
