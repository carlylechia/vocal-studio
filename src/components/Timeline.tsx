"use client";
import { useCallback, useRef, useState } from "react";
import type { Track } from "@/lib/audio/engine";
import { IconPlay, IconPause, IconScissors, IconMore, IconX } from "./icons";

function fmtMs(s: number) {
  const ms = Math.round(s * 1000);
  const sign = ms < 0 ? "-" : "";
  const a = Math.abs(ms);
  return `${sign}${Math.floor(a / 1000)}.${String(a % 1000).padStart(3, "0")}s`;
}

export function Timeline({
  tracks,
  playhead,
  isPlaying,
  tempo,
  markers,
  onUpdate,
  onSeek,
  onSplit,
  onSplitRange,
  onMarkersChange,
}: {
  tracks: Track[];
  playhead: number;
  isPlaying: boolean;
  tempo: number;
  markers: { name: string; time: number }[];
  onUpdate: (id: string, patch: Partial<Track>) => void;
  onSeek: (sec: number) => void;
  onSplit?: (id: string, time: number) => void;
  onSplitRange?: (id: string, start: number, end: number) => void;
  onMarkersChange: (m: { name: string; time: number }[]) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const [px, setPx] = useState(60); // pixels per second
  const [snap, setSnap] = useState(true);
  const [sliceMode, setSliceMode] = useState<"off" | "single" | "range">("off");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [snapLines, setSnapLines] = useState<number[]>([]);
  const [ctxMenu, setCtxMenu] = useState<{ id: string; x: number; y: number; time: number } | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [dragRef, setDragRef] = useState<{
    id: string;
    mode: "move" | "left" | "right";
    baseStart: number;
    baseOffset: number;
    baseTrimEnd: number;
    pointerStartX: number;
  } | null>(null);
  const [zoomFit, setZoomFit] = useState(false);

  const hiddenCount = tracks.filter((t) => t.hidden).length;
  const visibleTracks = showHidden ? tracks : tracks.filter((t) => !t.hidden);

  // ---- Group tracks into clip rows ---------------------------------------
  // Tracks sharing a clipGroup (slices of the same source) render in one row.
  const groups = new Map<string, Track[]>();
  for (const t of visibleTracks) {
    const key = t.clipGroup ?? t.id; // ungrouped tracks are their own group
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(t);
  }
  const groupList = Array.from(groups.entries());

  const maxEnd = Math.max(4, ...visibleTracks.map((t) => (t.start ?? 0) + (t.trimEnd ?? t.buffer?.duration ?? 0)));
  const beat = 60 / (tempo || 120);

  // Container width scales with zoom. When fitAll is on we recompute px on render.
  const containerW = rulerRef.current?.getBoundingClientRect().width || 720;
  const fitPx = maxEnd > 0 ? (containerW - 140) / maxEnd : 60;
  const effectivePx = zoomFit ? fitPx : px;

  const width = 120 + Math.max(720, Math.ceil((maxEnd + 2) * effectivePx));

  const nudge = (id: string, ms: number) => {
    const t = tracks.find((x) => x.id === id);
    if (!t) return;
    const off = t.offset ?? 0;
    onUpdate(id, { start: Math.max(0, (t.start ?? 0) + off + ms / 1000) - off });
  };

  const timeAtClientX = (clientX: number) => {
    const el = scrollRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return Math.max(0, (clientX - r.left + el.scrollLeft - 120) / effectivePx);
  };

  // ---- Zoom helpers ------------------------------------------------------
  const zoomToFit = () => setZoomFit(true);
  const zoomToSelection = () => {
    if (!selectedId) return;
    const el = scrollRef.current;
    if (!el) return;
    const t = tracks.find((x) => x.id === selectedId);
    if (!t || !t.buffer) return;
    const aStart = (t.start ?? 0) + (t.offset ?? 0);
    const aEnd = (t.start ?? 0) + (t.trimEnd ?? t.buffer.duration);
    const pad = 2;
    const span = aEnd - aStart + pad * 2;
    const targetPx = Math.max(20, Math.min(200, (el.clientWidth - 140) / Math.max(0.1, span)));
    setPx(targetPx);
    setZoomFit(false);
    // center the selection
    const targetLeft = Math.max(0, (aStart - pad) * targetPx - el.clientWidth / 2 + 120);
    el.scrollLeft = targetLeft;
  };
  const zoomIn = () => setPx((p) => Math.min(200, p + 20));
  const zoomOut = () => setPx((p) => Math.max(20, p - 20));

  const onPointerDownClip = (e: React.PointerEvent, t: Track) => {
    e.stopPropagation();
    if (sliceMode === "single") {
      onSplit?.(t.id, timeAtClientX(e.clientX));
      return;
    }
    setSelectedId(t.id);
    try {
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } catch {}
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const nearLeft = e.clientX - rect.left < 8;
    const nearRight = rect.right - e.clientX < 8;
    setDragRef({
      id: t.id,
      mode: nearLeft ? "left" : nearRight ? "right" : "move",
      baseStart: t.start ?? 0,
      baseOffset: t.offset ?? 0,
      baseTrimEnd: t.trimEnd ?? t.buffer?.duration ?? 0,
      pointerStartX: e.clientX,
    });
  };

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = dragRef;
    if (!d) return;
    const dx = e.clientX - d.pointerStartX;
    const dt = dx / effectivePx;
    if (d.mode === "left" || d.mode === "right") {
      const t = tracks.find((x) => x.id === d.id);
      const dur = t?.buffer?.duration ?? d.baseTrimEnd;
      if (d.mode === "left") {
        const next = Math.min(d.baseTrimEnd - 0.05, Math.max(0, d.baseOffset + dt));
        onUpdate(d.id, { offset: next });
      } else {
        const next = Math.min(dur, Math.max(d.baseOffset + 0.05, d.baseTrimEnd + dt));
        onUpdate(d.id, { trimEnd: next >= dur - 0.001 ? null : next });
      }
      return;
    }
    const raw = d.baseStart + dt;
    const me = tracks.find((t) => t.id === d.id);
    const off = me?.offset ?? 0;
    const myLen = me?.buffer ? Math.max(0.01, (me.trimEnd ?? me.buffer.duration) - off) : 0;
    let snapped = raw;
    if (snap) {
      const targets: number[] = markers.map((m) => m.time);
      for (const o of visibleTracks) {
        if (o.id === d.id || !o.buffer) continue;
        targets.push((o.start ?? 0) + (o.offset ?? 0));
        targets.push((o.start ?? 0) + (o.trimEnd ?? o.buffer.duration));
      }
      const rawPos = raw + off;
      const rawEnd = rawPos + myLen;
      let best = 0;
      let bestDiff = 0.04;
      for (const target of targets) {
        const dStart = Math.abs(rawPos - target);
        if (dStart < bestDiff) { bestDiff = dStart; best = target - off; }
        const dEnd = Math.abs(rawEnd - target);
        if (dEnd < bestDiff) { bestDiff = dEnd; best = target - myLen - off; }
      }
      if (bestDiff < 0.04) snapped = best;
      else {
        const grid = beat > 0 ? beat : 0.01;
        snapped = Math.round(rawPos / grid) * grid - off;
      }
    }
    snapped = Math.max(0, Math.round(snapped * 1000) / 1000);
    const lines: number[] = [];
    if (me?.buffer) {
      const myStart = snapped + off;
      const myEnd = myStart + myLen;
      for (const o of visibleTracks) {
        if (o.id === d.id || !o.buffer) continue;
        const oStart = (o.start ?? 0) + (o.offset ?? 0);
        const oEnd = (o.start ?? 0) + (o.trimEnd ?? o.buffer.duration);
        if (Math.abs(myStart - oStart) < 0.05) lines.push(oStart);
        if (Math.abs(myStart - oEnd) < 0.05) lines.push(oEnd);
        if (Math.abs(myEnd - oStart) < 0.05) lines.push(oStart);
        if (Math.abs(myEnd - oEnd) < 0.05) lines.push(oEnd);
      }
    }
    setSnapLines(lines);
    onUpdate(d.id, { start: snapped });
  }, [dragRef, effectivePx, snap, markers, visibleTracks, beat, onUpdate]);

  const onPointerUp = () => {
    setDragRef(null);
    setSnapLines([]);
  };

  const ticks: number[] = [];
  for (let s = 0; s <= maxEnd + 1; s += 1) ticks.push(s);

  const isMobile = window.innerWidth < 640;

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-base font-semibold tracking-tight">Timeline</h2>
        <p className="text-[11px] text-[#7f879b]">
          Clips that came from the same source share a row (clip group). Drag a clip to reposition · drag its edges to trim ·
          ✂ Slice cuts at a point (single) or a range (double) · each clip keeps its own volume.
        </p>
      </div>

      {/* ---- Controls ----------------------------------------------------- */}
      <div className="panel overflow-hidden">
        <div className={isMobile ? "flex flex-col gap-2 px-3 py-2" : "flex items-center gap-2 px-3 py-2 border-b border-white/5 text-[10px] text-[#7f879b] flex-wrap"}>
          {/* Zoom */}
          <div className="flex items-center gap-2">
            <span className="text-[10px]">Zoom</span>
            <div className="flex items-center gap-1">
              <button onClick={zoomOut} className="w-6 h-6 rounded bg-white/5 hover:bg-white/10 text-[10px]">−</button>
              <input
                type="range"
                min={20}
                max={200}
                step={5}
                value={effectivePx}
                onChange={(e) => { setPx(parseFloat(e.target.value)); setZoomFit(false); }}
                className="w-24 slider-mini"
                disabled={zoomFit}
              />
              <button onClick={zoomIn} className="w-6 h-6 rounded bg-white/5 hover:bg-white/10 text-[10px]">+</button>
              <span className="text-[10px] tabular w-16">{effectivePx} px/s</span>
            </div>
            <button
              onClick={zoomToFit}
              className={`px-2 py-1 rounded text-[10px] border transition ${zoomFit ? "bg-[#7c5cff]/20 border-[#7c5cff]/40 text-white" : "bg-white/[0.04] border-white/10 text-[#8a90a2]"}`}
              title="Zoom to fit entire timeline"
            >
              Fit all
            </button>
            {selectedId && (
              <button
                onClick={zoomToSelection}
                className="px-2 py-1 rounded text-[10px] border bg-white/[0.04] border-white/10 text-[#8a90a2] hover:text-white"
                title="Zoom to selected clip"
              >
                Zoom to clip
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 border-l border-white/10 pl-3">
            <button
              onClick={() => setSnap((v) => !v)}
              className={`px-2 py-1 rounded text-[10px] border transition ${snap ? "bg-[#7c5cff]/20 border-[#7c5cff]/40 text-white" : "bg-white/[0.04] border-white/10 text-[#8a90a2]"}`}
              title="Snap to grid"
            >
              Snap {snap ? "on" : "off"}
            </button>
            <button
              onClick={() => setSliceMode((m) => (m === "off" ? "single" : m === "single" ? "range" : "off"))}
              className={`px-2 py-1 rounded text-[10px] border transition ${
                sliceMode !== "off"
                  ? "bg-[#2dd4bf]/20 border-[#2dd4bf]/50 text-white"
                  : "bg-white/[0.04] border-white/10 text-[#8a90a2]"
              }`}
              title={sliceMode === "off" ? "Slice tool off" : sliceMode === "single" ? "Slice: single cut (click a clip)" : "Slice: range cut (drag a selection)"}
            >
              ✂ {sliceMode === "off" ? "Slice off" : sliceMode === "single" ? "Slice: single" : "Slice: range"}
            </button>
            {hiddenCount > 0 && (
              <button
                onClick={() => setShowHidden((v) => !v)}
                className={`px-2 py-1 rounded text-[10px] border transition ${showHidden ? "bg-white/10 border-white/20 text-white" : "bg-white/[0.04] border-white/10 text-[#8a90a2]"}`}
                title="Hidden tracks stay audible; this only changes what you see"
              >
                👁 {showHidden ? "Hide hidden" : `Show ${hiddenCount} hidden`}
              </button>
            )}
          </div>

          <span className="ml-auto text-[10px] text-[#8a90a2]">
            Playhead: <span className="text-[#c8cee0] tabular">{fmtMs(playhead)}</span>
          </span>
        </div>

        {/* ---- Timeline area ------------------------------------------------ */}
        <div
          ref={scrollRef}
          className="overflow-x-auto scrollbar"
          style={{ maxHeight: 420 }}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          tabIndex={0}
          onKeyDown={(e) => {
            if (!selectedId) return;
            if (e.key === "ArrowLeft") { e.preventDefault(); nudge(selectedId, e.shiftKey ? -100 : -10); }
            else if (e.key === "ArrowRight") { e.preventDefault(); nudge(selectedId, e.shiftKey ? 100 : 10); }
          }}
        >
          <div ref={rulerRef} style={{ width, position: "relative" }}>
            {/* ruler */}
            <div
              className="sticky top-0 z-20 h-6 bg-[#0a0c11]/95 border-b border-white/5 cursor-crosshair"
              style={{ width }}
              onDoubleClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = e.clientX - rect.left - 120;
                const t = Math.max(0, x / effectivePx);
                const name = window.prompt("Marker name:", "Cue");
                if (name) onMarkersChange([...markers, { name, time: Math.round(t * 100) / 100 }]);
              }}
              onClick={(e) => onSeek(timeAtClientX(e.clientX))}
              title="Click to move the playhead · double-click to add a marker"
            >
              {/* beat grid */}
              {Array.from({ length: Math.ceil((maxEnd + 2) / beat) + 1 }).map((_, i) => {
                const t = i * beat;
                return (
                  <div key={`b${i}`} className="absolute top-0 h-full w-px bg-white/[0.06]" style={{ left: 120 + t * effectivePx }} />
                );
              })}
              {ticks.map((s) => (
                <div key={s} className="absolute top-0 h-full" style={{ left: 120 + s * effectivePx }}>
                  <div className="absolute top-0 left-0 h-2 w-px bg-white/25" />
                  {s % 5 === 0 && (
                    <span className="absolute top-2 left-1 text-[9px] text-[#7f879b] tabular whitespace-nowrap">{s}s</span>
                  )}
                </div>
              ))}
              {/* markers */}
              {markers.map((m, i) => (
                <div
                  key={i}
                  className="absolute top-0 h-full cursor-pointer group"
                  style={{ left: 120 + m.time * effectivePx }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.confirm(`Delete marker "${m.name}"?`)) {
                      onMarkersChange(markers.filter((_, j) => j !== i));
                    }
                  }}
                  title={`${m.name} — click to delete`}
                >
                  <div className="w-px h-full bg-[#f59e0b]" />
                  <span className="absolute top-0 left-1 text-[9px] text-[#fbbf24] whitespace-nowrap bg-[#0a0c11]/80 px-1 rounded">
                    {m.name}
                  </span>
                </div>
              ))}
            </div>

            {visibleTracks.length === 0 && (
              <div className="py-10 text-center text-[#8a90a2] text-sm">
                {tracks.length === 0 ? "No tracks yet." : "All tracks are hidden — use “Show hidden” above."}
              </div>
            )}

            {/* ---- Clip rows (grouped by clipGroup) ---- */}
            {groupList.map(([groupId, groupTracks]) => {
              return (
                <div key={groupId} className="relative h-12 border-b border-white/5" style={{ width }}>
                  {/* track label column (shows first track name, with group indicator if sliced) */}
                  <div className="sticky left-0 top-0 h-full w-[120px] bg-[#0a0c11]/80 border-r border-white/5 flex items-center gap-1.5 px-2 z-10">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: groupTracks[0].color }} />
                    <span className="text-[11px] font-medium truncate flex-1" title={groupTracks[0].name}>
                      {groupTracks[0].name}
                      {groupTracks.length > 1 && <span className="ml-1 text-[9px] text-[#7c5cff]">· {groupTracks.length} clips</span>}
                    </span>
                  </div>

                  {groupTracks.map((t) => {
                    const start = t.start ?? 0;
                    const off = t.offset ?? 0;
                    const end = t.trimEnd ?? t.buffer?.duration ?? 0;
                    const len = Math.max(0.05, end - off);
                    const left = (start + off) * effectivePx;
                    const w = len * effectivePx;
                    const isSelected = selectedId === t.id;
                    return (
                      <div
                        key={t.id}
                        className="relative"
                        style={{ width }}
                        onPointerDown={(e) => {
                          if (e.target === e.currentTarget) onSeek(timeAtClientX(e.clientX));
                        }}
                      >
                        {/* clip */}
                        {t.buffer && (
                          <div
                            onClick={(e) => { e.stopPropagation(); setSelectedId(t.id); }}
                            onPointerDown={(e) => onPointerDownClip(e, t)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setCtxMenu({ id: t.id, x: e.clientX, y: e.clientY, time: timeAtClientX(e.clientX) });
                            }}
                            className={`group absolute top-1.5 h-9 rounded-md cursor-grab active:cursor-grabbing select-none border ${
                              isSelected ? "border-[#7c5cff] shadow-lg" : "border-white/15"
                            } bg-white/5`}
                            style={{
                              left: 120 + left,
                              width: Math.max(6, w),
                              background: `linear-gradient(180deg, ${t.color}cc, ${t.color}77)`,
                              opacity: t.mute ? 0.4 : 1,
                            }}
                            title={
                              sliceMode !== "off" ? "Click to slice" : "Drag to reposition · drag edges to trim · right-click for volume & more"
                            }
                          >
                            {/* trim grips */}
                            <div className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/30 rounded-l" title="Trim start" />
                            <div className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/30 rounded-r" title="Trim end" />
                            <div className="px-2 text-[10px] font-semibold text-white/95 truncate leading-9">
                              {t.name}
                              {t.gain !== 1 && <span className="ml-1 text-[#fbbf24]">{t.gain > 1 ? "+" : "−"}{Math.abs(Math.round((t.gain - 1) * 100))}%</span>}
                            </div>
                            {/* per-clip volume indicator badge */}
                            {t.gain !== 1 && (
                              <div className="absolute top-0 right-0 w-4 h-4 rounded-tr-md bg-[#fbbf24]/20 text-[#fbbf24] text-[8px] flex items-center justify-center">
                                {t.gain > 1 ? "+" : "−"}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* snap lines */}
            {snapLines.map((t, i) => (
              <div key={`snap${i}`} className="absolute top-6 bottom-0 w-px bg-[#2dd4bf] z-20 pointer-events-none" style={{ left: 120 + t * effectivePx }} />
            ))}

            {/* context menu */}
            {ctxMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setCtxMenu(null)} />
                <div className="fixed z-50 menu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
                  <button className="menu-item" onClick={() => { const t = tracks.find((x) => x.id === ctxMenu.id); if (t) onUpdate(ctxMenu.id, { start: 0 }); setCtxMenu(null); }}>
                    Reset position
                  </button>
                  {sliceMode !== "off" && onSplit && (
                    <button className="menu-item" onClick={() => { onSplit(ctxMenu.id, ctxMenu.time); setCtxMenu(null); }}>
                      ✂ Split here (single cut)
                    </button>
                  )}
                  {onSplitRange && (
                    <button className="menu-item" onClick={() => { setCtxMenu(null); }}>
                      ✂ Cut range (use selection in Track detail)
                    </button>
                  )}
                  <div className="menu-sep" />
                  <label className="menu-item flex items-center gap-2 text-xs p-2">
                    <span>Volume</span>
                    <input type="range" min={0} max={2} step={0.05} defaultValue={tracks.find((x) => x.id === ctxMenu.id)?.gain ?? 1} onChange={(e) => { const v = parseFloat(e.target.value); const t = tracks.find((x) => x.id === ctxMenu.id); if (t) onUpdate(t.id, { gain: v }); }} className="w-24 slider-mini" />
                  </label>
                  <button className="menu-item" onClick={() => { const t = tracks.find((x) => x.id === ctxMenu.id); if (t) onUpdate(ctxMenu.id, { mute: !t.mute }); setCtxMenu(null); }}>
                    {tracks.find((x) => x.id === ctxMenu.id)?.mute ? "Unmute" : "Mute"} clip
                  </button>
                  <div className="menu-sep" />
                  <button className="menu-item" onClick={() => { const t = tracks.find((x) => x.id === ctxMenu.id); if (t) onUpdate(ctxMenu.id, { hidden: !t.hidden }); setCtxMenu(null); }}>
                    {tracks.find((x) => x.id === ctxMenu.id)?.hidden ? "Show" : "Hide"} clip
                  </button>
                  <div className="menu-sep" />
                  <button className="menu-item danger" onClick={() => { const id = ctxMenu.id; setCtxMenu(null); (window as any).__tsDeleteTrack?.(id); }}>
                    Delete clip
                  </button>
                </div>
              </>
            )}

            {/* playhead */}
            <div className="absolute top-0 bottom-0 w-px bg-white/90 z-30 pointer-events-none" style={{ left: 120 + playhead * effectivePx }}>
              <div className="absolute -top-1 -left-1.5 w-3 h-3 rounded-full bg-white" />
            </div>
          </div>
        </div>
      </div>

      <div className="text-[10px] text-[#6f778b] leading-relaxed">
        Clip groups: slices of the same source share one row. Drag a clip to reposition · drag its edges to trim · right-click for volume, mute, hide, delete. Turn on ✂ Slice to cut clips at a point (single) or a range. Nudge: arrow keys (±10 ms, shift ±100 ms).
      </div>
    </div>
  );
}
