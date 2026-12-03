import { useEffect, useRef, useState } from "react";
import { Copy, Lock, Settings, Trash2, Unlock, X } from "lucide-react";
import type { ChartPoint } from "@/lib/proChart";

/**
 * TradingView-style settings for a drawing: a floating toolbar (colour, width, line style, settings,
 * lock, clone, delete) and a settings window with Style / Text / Coordinates / Visibility tabs.
 */
export type DrawType = "trend" | "ray" | "hline" | "rect" | "avwap";
export type LineDash = "solid" | "dashed" | "dotted";
export interface Stats { range: boolean; pct: boolean; bars: boolean; dates: boolean; angle: boolean }
export interface DrawStyle {
  color: string; width?: number; dash?: LineDash; opacity?: number;
  extL?: boolean; extR?: boolean; mid?: boolean; plabels?: boolean;
  stats?: Stats; statsAlways?: boolean; statsPos?: "left" | "center" | "right";
  text?: string; textColor?: string; textSize?: number; bold?: boolean; italic?: boolean;
  textV?: "top" | "middle" | "bottom"; textH?: "left" | "center" | "right";
  fill?: string; fillOpacity?: number;
  locked?: boolean; vis?: { D: boolean; W: boolean };
}
export type Draw = DrawStyle & { id: string; type: DrawType; a: ChartPoint; b?: ChartPoint };

export const PALETTE = [
  "#ffffff", "#d1d4dc", "#9598a1", "#5d606b", "#2a2e39", "#000000",
  "#f23645", "#ff9800", "#ffeb3b", "#4caf50", "#089981", "#00bcd4",
  "#2962ff", "#5b8def", "#673ab7", "#9c27b0", "#e91e63", "#f0a830",
  "#f7525f", "#ffb74d", "#fff176", "#81c784", "#4db6ac", "#4dd0e1",
];
export const NO_STATS: Stats = { range: false, pct: false, bars: false, dates: false, angle: false };
export const dashArray = (d: LineDash | undefined, w: number) => (d === "dashed" ? `${6 + w * 2} ${4 + w}` : d === "dotted" ? `${w} ${w * 2.5}` : undefined);
/** Is it a line with two ends (trend line or extended line)? */
export const isLine = (d: { type: DrawType }) => d.type === "trend" || d.type === "ray";
/** An old "extended line" kept its extension in its type. */
export const extRight = (d: Draw) => d.extR ?? d.type === "ray";
const TEMPLATE_KEY = (t: DrawType) => `pc-template-${isLine({ type: t }) ? "line" : t}`;
export function templateFor(t: DrawType): Partial<DrawStyle> { try { return JSON.parse(localStorage.getItem(TEMPLATE_KEY(t)) ?? "{}"); } catch { return {}; } }
function saveTemplate(d: Draw) {
  const { id: _i, type: _t, a: _a, b: _b, locked: _l, text: _x, ...style } = d;
  try { localStorage.setItem(TEMPLATE_KEY(d.type), JSON.stringify(style)); } catch { /* ignore */ }
}

function Swatch({ color, opacity = 1, onChange, onOpacity, label }: { color: string; opacity?: number; onChange: (c: string) => void; onOpacity?: (o: number) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", off); return () => window.removeEventListener("mousedown", off);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-label={label} title={label} className="flex h-7 w-7 items-center justify-center rounded hover:bg-muted">
        <span className="h-4 w-4 rounded-sm border border-border" style={{ background: color, opacity }} />
      </button>
      {open && (
        <div className="absolute left-0 top-8 z-50 w-[188px] rounded-lg border border-border bg-popover p-2 shadow-xl">
          <div className="grid grid-cols-6 gap-1">
            {PALETTE.map((c) => <button key={c} type="button" onClick={() => onChange(c)} className={`h-6 w-6 rounded border ${c.toLowerCase() === color.toLowerCase() ? "border-primary ring-1 ring-primary" : "border-border"}`} style={{ background: c }} aria-label={c} />)}
          </div>
          <label className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">Custom<input type="color" value={/^#[0-9a-f]{6}$/i.test(color) ? color : "#5b8def"} onChange={(e) => onChange(e.target.value)} className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent" /></label>
          {onOpacity && <label className="mt-2 block text-[11px] text-muted-foreground">Opacity {Math.round(opacity * 100)}%
            <input type="range" min={0.1} max={1} step={0.05} value={opacity} onChange={(e) => onOpacity(Number(e.target.value))} className="w-full accent-[hsl(var(--primary))]" /></label>}
        </div>
      )}
    </div>
  );
}

function WidthPick({ value, onChange }: { value: number; onChange: (w: number) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))} title="Line width" aria-label="Line width" className="h-7 rounded border border-border bg-background px-1 text-[11.5px]">
      {[1, 2, 3, 4].map((w) => <option key={w} value={w}>{w}px</option>)}
    </select>
  );
}
function DashPick({ value, onChange }: { value: LineDash; onChange: (d: LineDash) => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded border border-border" role="group" aria-label="Line style">
      {(["solid", "dashed", "dotted"] as LineDash[]).map((d) => (
        <button key={d} type="button" onClick={() => onChange(d)} title={d} aria-pressed={value === d} className={`flex h-7 w-8 items-center justify-center ${value === d ? "bg-primary/20" : "hover:bg-muted"}`}>
          <svg width="20" height="4"><line x1="1" x2="19" y1="2" y2="2" stroke="currentColor" strokeWidth="2" strokeDasharray={dashArray(d, 2)} /></svg>
        </button>
      ))}
    </div>
  );
}

/** The bar that floats over the chart while a drawing is selected. */
export function DrawToolbar({ d, onChange, onSettings, onDelete, onClone }: { d: Draw; onChange: (p: Partial<Draw>) => void; onSettings: () => void; onDelete: () => void; onClone: () => void }) {
  const b = "flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <div className="pointer-events-auto flex items-center gap-1 rounded-lg border border-border bg-popover/95 px-1.5 py-1 shadow-lg backdrop-blur" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
      <Swatch label="Line colour" color={d.color} opacity={d.opacity ?? 1} onChange={(c) => onChange({ color: c })} onOpacity={(o) => onChange({ opacity: o })} />
      {d.type === "rect" && <Swatch label="Fill colour" color={d.fill ?? d.color} opacity={d.fillOpacity ?? 0.12} onChange={(c) => onChange({ fill: c })} onOpacity={(o) => onChange({ fillOpacity: o })} />}
      {d.type !== "avwap" && <WidthPick value={d.width ?? 1} onChange={(w) => onChange({ width: w })} />}
      {d.type !== "avwap" && <DashPick value={d.dash ?? "solid"} onChange={(x) => onChange({ dash: x })} />}
      <span className="mx-0.5 h-5 w-px bg-border" />
      <button type="button" className={b} onClick={onSettings} title="Settings (or double-click the drawing)" aria-label="Settings"><Settings size={14} /></button>
      <button type="button" className={b} onClick={() => onChange({ locked: !d.locked })} title={d.locked ? "Unlock" : "Lock in place"} aria-label={d.locked ? "Unlock" : "Lock"}>{d.locked ? <Lock size={14} className="text-primary" /> : <Unlock size={14} />}</button>
      <button type="button" className={b} onClick={onClone} title="Clone" aria-label="Clone"><Copy size={14} /></button>
      <button type="button" className={b} onClick={onDelete} title="Delete (Del)" aria-label="Delete drawing"><Trash2 size={14} /></button>
    </div>
  );
}

const NAMES: Record<DrawType, string> = { trend: "Trend line", ray: "Trend line", hline: "Horizontal line", rect: "Rectangle", avwap: "Anchored VWAP" };

/** The settings window, like TradingView's: Style, Text, Coordinates, Visibility. Changes show live; Cancel undoes them. */
export function DrawSettings({ d, dates, onChange, onClose }: { d: Draw; dates: string[]; onChange: (next: Draw) => void; onClose: () => void }) {
  const [orig] = useState(d);
  const [tab, setTab] = useState<"style" | "text" | "coords" | "vis">("style");
  const set = (p: Partial<Draw>) => onChange({ ...d, ...p });
  const stats = d.stats ?? NO_STATS;
  const lab = "text-[12px] text-muted-foreground";
  const row = "flex items-center justify-between gap-3 py-1.5";
  const chk = (on: boolean, f: (v: boolean) => void, label: string) => <label className="flex cursor-pointer items-center gap-2 py-1 text-[12.5px]"><input type="checkbox" checked={on} onChange={(e) => f(e.target.checked)} />{label}</label>;
  const tabs: [typeof tab, string][] = [["style", "Style"], ...(d.type !== "avwap" ? [["text", "Text"]] as [typeof tab, string][] : []), ["coords", "Coordinates"], ["vis", "Visibility"]];
  const point = (k: "a" | "b", label: string) => {
    const pt = d[k]; if (!pt) return null;
    return (
      <div className="grid grid-cols-[70px_1fr_1fr] items-center gap-2 py-1">
        <span className={lab}>{label}</span>
        {d.type === "avwap" ? <span /> : <input type="number" step="0.01" value={Number(pt.p.toFixed(4))} onChange={(e) => set({ [k]: { ...pt, p: Number(e.target.value) } } as Partial<Draw>)} className="h-7 rounded border border-border bg-background px-2 font-mono text-[12px]" aria-label={`${label} price`} />}
        {d.type === "hline" ? <span /> : (
          <input type="date" value={pt.off ? "" : pt.t} min={dates[0]} max={dates[dates.length - 1]} onChange={(e) => e.target.value && set({ [k]: { t: e.target.value, p: pt.p } } as Partial<Draw>)} className="h-7 rounded border border-border bg-background px-2 font-mono text-[12px]" aria-label={`${label} date`} />
        )}
      </div>
    );
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onChange(orig); onClose(); } };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [orig, onChange, onClose]);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30" onMouseDown={() => { onChange(orig); onClose(); }} role="dialog" aria-label={`${NAMES[d.type]} settings`}>
      <div className="w-[min(440px,calc(100vw-24px))] rounded-xl border border-border bg-card shadow-2xl" onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 pt-3"><h3 className="text-sm font-semibold">{NAMES[d.type]}</h3><button onClick={() => { onChange(orig); onClose(); }} className="text-muted-foreground hover:text-foreground" aria-label="Cancel"><X size={16} /></button></div>
        <div className="flex gap-1 border-b border-border px-3 pt-2">
          {tabs.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-2.5 py-1.5 text-[12.5px] ${tab === k ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{l}</button>)}
        </div>
        <div className="max-h-[60vh] overflow-y-auto px-4 py-3">
          {tab === "style" && (
            <div>
              <div className={row}><span className={lab}>{d.type === "rect" ? "Border" : "Line"}</span>
                <div className="flex items-center gap-1.5"><Swatch label="Line colour" color={d.color} opacity={d.opacity ?? 1} onChange={(c) => set({ color: c })} onOpacity={(o) => set({ opacity: o })} />{d.type !== "avwap" && <><WidthPick value={d.width ?? 1} onChange={(w) => set({ width: w })} /><DashPick value={d.dash ?? "solid"} onChange={(x) => set({ dash: x })} /></>}</div></div>
              {d.type === "rect" && <div className={row}><span className={lab}>Background</span><Swatch label="Fill colour" color={d.fill ?? d.color} opacity={d.fillOpacity ?? 0.12} onChange={(c) => set({ fill: c })} onOpacity={(o) => set({ fillOpacity: o })} /></div>}
              {isLine(d) && <>
                <div className="grid grid-cols-2 border-t border-border/60 pt-1">
                  {chk(!!d.extL, (v) => set({ extL: v }), "Extend left")}
                  {chk(extRight(d), (v) => set({ extR: v }), "Extend right")}
                  {chk(!!d.mid, (v) => set({ mid: v }), "Middle point")}
                  {chk(!!d.plabels, (v) => set({ plabels: v }), "Price labels")}
                </div>
                <p className="mt-2 border-t border-border/60 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Stats</p>
                <div className="grid grid-cols-2">
                  {chk(stats.range, (v) => set({ stats: { ...stats, range: v } }), "Price range")}
                  {chk(stats.pct, (v) => set({ stats: { ...stats, pct: v } }), "Percent change")}
                  {chk(stats.bars, (v) => set({ stats: { ...stats, bars: v } }), "Bars range")}
                  {chk(stats.dates, (v) => set({ stats: { ...stats, dates: v } }), "Date range")}
                  {chk(stats.angle, (v) => set({ stats: { ...stats, angle: v } }), "Angle")}
                  {chk(!!d.statsAlways, (v) => set({ statsAlways: v }), "Always show stats")}
                </div>
                <div className={row}><span className={lab}>Stats position</span>
                  <div className="inline-flex overflow-hidden rounded border border-border">{(["left", "center", "right"] as const).map((p) => <button key={p} onClick={() => set({ statsPos: p })} className={`px-2 py-0.5 text-[12px] ${(d.statsPos ?? "right") === p ? "bg-primary/20 text-primary" : "text-muted-foreground"}`}>{p}</button>)}</div></div>
              </>}
            </div>
          )}
          {tab === "text" && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Swatch label="Text colour" color={d.textColor ?? d.color} onChange={(c) => set({ textColor: c })} />
                <select value={d.textSize ?? 12} onChange={(e) => set({ textSize: Number(e.target.value) })} className="h-7 rounded border border-border bg-background px-1 text-[12px]" aria-label="Font size">{[10, 11, 12, 14, 16, 20, 24, 28].map((s) => <option key={s} value={s}>{s}</option>)}</select>
                <button onClick={() => set({ bold: !d.bold })} aria-pressed={!!d.bold} className={`h-7 w-7 rounded border border-border font-bold ${d.bold ? "bg-primary/20 text-primary" : ""}`}>B</button>
                <button onClick={() => set({ italic: !d.italic })} aria-pressed={!!d.italic} className={`h-7 w-7 rounded border border-border italic ${d.italic ? "bg-primary/20 text-primary" : ""}`}>I</button>
              </div>
              <textarea value={d.text ?? ""} onChange={(e) => set({ text: e.target.value })} rows={3} placeholder="Add text" className="w-full rounded-md border border-border bg-background p-2 text-[13px]" />
              <div className="flex flex-wrap gap-3">
                <div><p className={lab}>Vertical</p><div className="inline-flex overflow-hidden rounded border border-border">{(["top", "middle", "bottom"] as const).map((p) => <button key={p} onClick={() => set({ textV: p })} className={`px-2 py-0.5 text-[12px] ${(d.textV ?? "top") === p ? "bg-primary/20 text-primary" : "text-muted-foreground"}`}>{p}</button>)}</div></div>
                <div><p className={lab}>Horizontal</p><div className="inline-flex overflow-hidden rounded border border-border">{(["left", "center", "right"] as const).map((p) => <button key={p} onClick={() => set({ textH: p })} className={`px-2 py-0.5 text-[12px] ${(d.textH ?? "center") === p ? "bg-primary/20 text-primary" : "text-muted-foreground"}`}>{p}</button>)}</div></div>
              </div>
            </div>
          )}
          {tab === "coords" && (
            <div>
              <div className="grid grid-cols-[70px_1fr_1fr] gap-2 pb-1 text-[11px] text-muted-foreground"><span /><span>{d.type === "avwap" ? "" : "Price"}</span><span>{d.type === "hline" ? "" : "Date"}</span></div>
              {point("a", d.type === "avwap" ? "Anchor" : d.type === "hline" ? "Price" : "Point 1")}
              {point("b", "Point 2")}
            </div>
          )}
          {tab === "vis" && (
            <div>
              <p className="pb-1 text-[12px] text-muted-foreground">Show this drawing on</p>
              {chk(d.vis?.D ?? true, (v) => set({ vis: { D: v, W: d.vis?.W ?? true } }), "Daily chart")}
              {chk(d.vis?.W ?? true, (v) => set({ vis: { D: d.vis?.D ?? true, W: v } }), "Weekly chart")}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-border px-4 py-2.5">
          <select value="" onChange={(e) => { if (e.target.value === "save") saveTemplate(d); if (e.target.value === "apply") onChange({ ...d, ...templateFor(d.type) }); if (e.target.value === "reset") onChange({ ...orig, ...Object.fromEntries(Object.keys(orig).filter((k) => !["id", "type", "a", "b", "color"].includes(k)).map((k) => [k, undefined])) } as Draw); }}
            className="h-7 rounded border border-border bg-background px-1 text-[12px]" aria-label="Template">
            <option value="">Template…</option><option value="save">Save as default</option><option value="apply">Apply default</option><option value="reset">Reset settings</option>
          </select>
          <span className="flex-1" />
          <button onClick={() => { onChange(orig); onClose(); }} className="h-7 rounded-md border border-border px-3 text-[12px]">Cancel</button>
          <button onClick={onClose} className="h-7 rounded-md bg-primary px-4 text-[12px] font-semibold text-primary-foreground">Ok</button>
        </div>
      </div>
    </div>
  );
}
