"use client";
import { useRef, useState } from "react";
import type { Track } from "@/lib/audio/engine";
import { IconPlay, IconPause } from "./icons";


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
  onMarkersChange: (m: { name: string; time: number }[]) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [px, setPx] = useState(60);
  const [snap, setSnap] = useState(true);
  const [slice, setSlice] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [snapLines, setSnapLines] = useState<number[]>([]);
  const [ctxMenu, setCtxMenu] = useState<{ id: string; x: number; y: number; time: number } | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const hiddenCount = tracks.filter((t) => t.hidden).length;
  const visibleTracks = showHidden ? tracks : tracks.filter((t) => !t.hidden);
  const dragRef = useRef<{
    id: string;
    mode: "move" | "left" | "right";
    baseStart: number;
    baseOffset: number;
    baseTrimEnd: number;
    pointerStartX: number;
  } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const maxEnd = Math.max(4, ...tracks.map((t) => (t.start ?? 0) + (t.trimEnd ?? t.buffer?.duration ?? 0)));
  const beat = 60 / (tempo || 120);
  const width = 120 + Math.max(720, Math.ceil((maxEnd + 2) * px));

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
    return Math.max(0, (clientX - r.left + el.scrollLeft - 120) / px);
  };

  const onPointerDownClip = (e: React.PointerEvent, t: Track) => {
    e.stopPropagation();
    if (slice) {
      onSplit?.(t.id, timeAtClientX(e.clientX));
      return;
    }
    try {
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } catch {}
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const nearLeft = e.clientX - rect.left < 8;
    const nearRight = rect.right - e.clientX < 8;
    dragRef.current = {
      id: t.id,
      mode: nearLeft ? "left" : nearRight ? "right" : "move",
      baseStart: t.start ?? 0,
      baseOffset: t.offset ?? 0,
      baseTrimEnd: t.trimEnd ?? t.buffer?.duration ?? 0,
      pointerStartX: e.clientX,
    };
    setDraggingId(t.id);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.pointerStartX;
    const dt = dx / px;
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
      // Snap to markers and to other clips' edges first (vocal/beat alignment),
      // then fall back to the tempo grid.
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
        if (dStart < bestDiff) {
          bestDiff = dStart;
          best = target - off;
        }
        const dEnd = Math.abs(rawEnd - target);
        if (dEnd < bestDiff) {
          bestDiff = dEnd;
          best = target - myLen - off;
        }
      }
      if (bestDiff < 0.04) {
        snapped = best;
      } else {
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
  };

  const onPointerUp = () => {
    dragRef.current = null;
    setDraggingId(null);
    setSnapLines([]);
  };

  const ticks: number[] = [];
  for (let s = 0; s <= maxEnd + 1; s += 1) ticks.push(s);

  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-base font-semibold tracking-tight">Timeline</h2>
        <p className="text-[11px] text-[#7f879b]">
          Drag each clip left/right to position it in the song. Use the nudge buttons (or type a value) to compensate for latency in ms. Cutting/trimming keeps the clip where you put it.
        </p>
      </div>

      <div className="panel overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-white/5 text-[10px] text-[#7f879b] flex-wrap">
          <label className="flex items-center gap-2">
            <span>Zoom</span>
            <input type="range" min={20} max={200} step={5} value={px} onChange={(e) => setPx(parseFloat(e.target.value))} className="w-24 slider-mini" />
            <span className="tabular">{px} px/s</span>
          </label>
          <button
            onClick={() => setSnap((v) => !v)}
            className={`px-2 py-1 rounded text-[10px] border transition ${
              snap ? "bg-[#7c5cff]/20 border-[#7c5cff]/40 text-white" : "bg-white/[0.04] border-white/10 text-[#8a90a2]"
            }`}
            title="Snap to grid"
          >
            Snap {snap ? "on" : "off"}
          </button>
          <button
            onClick={() => setSlice((v) => !v)}
            className={`px-2 py-1 rounded text-[10px] border transition ${
              slice ? "bg-[#2dd4bf]/20 border-[#2dd4bf]/50 text-white" : "bg-white/[0.04] border-white/10 text-[#8a90a2]"
            }`}
            title="Slice tool — click a clip to cut it at that point"
          >
            ✂ Slice {slice ? "on" : "off"}
          </button>
          {hiddenCount > 0 && (
            <button
              onClick={() => setShowHidden((v) => !v)}
              className={`px-2 py-1 rounded text-[10px] border transition ${
                showHidden ? "bg-white/10 border-white/20 text-white" : "bg-white/[0.04] border-white/10 text-[#8a90a2]"
              }`}
              title="Hidden tracks stay audible; this only changes what you see"
            >
              👁 {showHidden ? "Hide hidden" : `Show ${hiddenCount} hidden`}
            </button>
          )}
          <button
            onClick={() => {
              const id = selectedId ?? tracks.find((t) => t.buffer)?.id;
              if (id) onSplit?.(id, playhead);
            }}
            className="px-2 py-1 rounded text-[10px] border bg-white/[0.04] border-white/10 text-[#8a90a2] hover:text-white"
            title="Split the selected clip at the playhead"
          >
            ✂ At playhead
          </button>
          <span className="ml-auto">
            Playhead: <span className="text-[#c8cee0] tabular">{fmtMs(playhead)}</span>
          </span>
        </div>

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
          <div style={{ width, position: "relative" }}>
            {/* ruler */}
            <div
              className="sticky top-0 z-20 h-6 bg-[#0a0c11]/95 border-b border-white/5 cursor-crosshair"
              style={{ width }}
              onDoubleClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = e.clientX - rect.left - 120;
                const t = Math.max(0, x / px);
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
                  <div
                    key={`b${i}`}
                    className="absolute top-0 h-full w-px bg-white/[0.06]"
                    style={{ left: 120 + t * px }}
                  />
                );
              })}
              {ticks.map((s) => (
                <div
                  key={s}
                  className="absolute top-0 h-full"
                  style={{ left: 120 + s * px }}
                >
                  <div className="absolute top-0 left-0 h-2 w-px bg-white/25" />
                  {s % 5 === 0 && (
                    <span className="absolute top-2 left-1 text-[9px] text-[#7f879b] tabular">{s}s</span>
                  )}
                </div>
              ))}
              {/* markers */}
              {markers.map((m, i) => (
                <div
                  key={i}
                  className="absolute top-0 h-full cursor-pointer group"
                  style={{ left: 120 + m.time * px }}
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

            {visibleTracks.map((t, i) => {
              const start = t.start ?? 0;
              const off = t.offset ?? 0;
              const end = t.trimEnd ?? t.buffer?.duration ?? 0;
              const len = Math.max(0.05, end - off);
              const left = (start + off) * px;
              const w = len * px;
              const isDragging = draggingId === t.id;
              return (
                <div
                  key={t.id}
                  className="relative h-12 border-b border-white/5"
                  style={{ width }}
                  onPointerDown={(e) => {
                    if (e.target === e.currentTarget) onSeek(timeAtClientX(e.clientX));
                  }}
                >
                  {/* track label column */}
                  <div className="sticky left-0 top-0 h-full w-[120px] bg-[#0a0c11]/80 border-r border-white/5 flex items-center gap-1.5 px-2 z-10">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: t.color }} />
                    <span className="text-[11px] font-medium truncate flex-1" title={t.name}>
                      {t.name}
                    </span>
                  </div>

                  {/* clip */}
                  {t.buffer && (
                    <div
                      onClick={() => setSelectedId(t.id)}
                      onPointerDown={(e) => onPointerDownClip(e, t)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setCtxMenu({ id: t.id, x: e.clientX, y: e.clientY, time: timeAtClientX(e.clientX) });
                      }}
                      onPointerMove={onPointerMove}
                      onPointerUp={onPointerUp}
                      className={`group absolute top-1.5 h-9 rounded-md cursor-grab active:cursor-grabbing select-none border ${
                        isDragging ? "border-white/70 shadow-lg" : selectedId === t.id ? "border-white/50" : "border-white/15"
                      }`}
                      style={{
                        left: 120 + left,
                        width: Math.max(6, w),
                        background: `linear-gradient(180deg, ${t.color}cc, ${t.color}77)`,
                        boxShadow: isDragging ? `0 0 0 2px ${t.color}66` : "none",
                      }}
                      title={slice ? "Click to slice" : "Drag to reposition · drag the edges to trim · right-click for more"}
                    >
                      {/* trim grips */}
                      <div className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/25 rounded-l" title="Trim start" />
                      <div className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/25 rounded-r" title="Trim end" />
                      {t.loop && (
                        <div
                          className="absolute top-0 bottom-0 bg-white/15 hover:bg-white/30 border-x border-white/50 cursor-pointer"
                          title="Click to turn off this track's loop"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdate(t.id, { loop: false });
                          }}
                          style={{
                            left: `${Math.max(0, Math.min(100, (((t.loopStart ?? off) - off) / len) * 100))}%`,
                            width: `${Math.max(0.5, Math.min(100, ((((t.loopEnd ?? end) - (t.loopStart ?? off)) / len) * 100)))}%`,
                          }}
                        />
                      )}
                      <div className="px-2 text-[10px] font-semibold text-white/95 truncate leading-9">
                        {t.name}
                        {t.loop && <span className="ml-1 text-white/80">↻</span>}
                      </div>
                    </div>
                  )}

                  {/* nudge controls */}
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5 z-10">
                    <button
                      onClick={() => nudge(t.id, -100)}
                      className="w-6 h-6 rounded bg-white/5 hover:bg-white/10 text-[10px] text-[#8a90a2] hover:text-white"
                      title="Shift back 100 ms"
                    >
                      «
                    </button>
                    <button
                      onClick={() => nudge(t.id, -10)}
                      className="w-6 h-6 rounded bg-white/5 hover:bg-white/10 text-[10px] text-[#8a90a2] hover:text-white"
                      title="Shift back 10 ms"
                    >
                      ‹
                    </button>
                    <input
                      type="number"
                      step={10}
                      value={Math.round((start + off) * 1000)}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) onUpdate(t.id, { start: Math.max(0, v / 1000 - off) });
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="!w-16 !py-0.5 !px-1 !text-[10px] !rounded-md text-center tabular"
                      title="Start position in ms"
                    />
                    <button
                      onClick={() => nudge(t.id, 10)}
                      className="w-6 h-6 rounded bg-white/5 hover:bg-white/10 text-[10px] text-[#8a90a2] hover:text-white"
                      title="Shift forward 10 ms"
                    >
                      ›
                    </button>
                    <button
                      onClick={() => nudge(t.id, 100)}
                      className="w-6 h-6 rounded bg-white/5 hover:bg-white/10 text-[10px] text-[#8a90a2] hover:text-white"
                      title="Shift forward 100 ms"
                    >
                      »
                    </button>
                  </div>
                </div>
              );
            })}

            {/* snap lines */}
            {snapLines.map((t, i) => (
              <div
                key={`snap${i}`}
                className="absolute top-6 bottom-0 w-px bg-[#2dd4bf] z-20 pointer-events-none"
                style={{ left: 120 + t * px }}
              />
            ))}

            {/* context menu */}
            {ctxMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setCtxMenu(null)} />
                <div className="fixed z-50 menu" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
                  <button
                    className="menu-item"
                    onClick={() => {
                      const t = tracks.find((x) => x.id === ctxMenu.id);
                      if (t) onUpdate(ctxMenu.id, { start: 0 });
                      setCtxMenu(null);
                    }}
                  >
                    Reset position
                  </button>
                  <button
                    className="menu-item"
                    onClick={() => {
                      onSplit?.(ctxMenu.id, ctxMenu.time);
                      setCtxMenu(null);
                    }}
                  >
                    ✂ Split here
                  </button>
                  <button
                    className="menu-item"
                    onClick={() => {
                      const t = tracks.find((x) => x.id === ctxMenu.id);
                      if (t?.buffer) {
                        const aStart = (t.start ?? 0) + (t.offset ?? 0);
                        const aEnd = (t.start ?? 0) + (t.trimEnd ?? t.buffer.duration);
                        onSplit?.(ctxMenu.id, (aStart + aEnd) / 2);
                      }
                      setCtxMenu(null);
                    }}
                  >
                    ✂ Split in half
                  </button>
                  <button
                    className="menu-item"
                    onClick={() => {
                      const t = tracks.find((x) => x.id === ctxMenu.id);
                      if (t) onUpdate(ctxMenu.id, { loop: !t.loop });
                      setCtxMenu(null);
                    }}
                  >
                    ↻ Toggle track loop
                  </button>
                  <div className="menu-sep" />
                  <button
                    className="menu-item"
                    onClick={() => {
                      const t = tracks.find((x) => x.id === ctxMenu.id);
                      if (t) onUpdate(ctxMenu.id, { mute: !t.mute });
                      setCtxMenu(null);
                    }}
                  >
                    Toggle mute
                  </button>
                  <div className="menu-sep" />
                  <button
                    className="menu-item danger"
                    onClick={() => {
                      const id = ctxMenu.id;
                      setCtxMenu(null);
                      (window as any).__tsDeleteTrack?.(id);
                    }}
                  >
                    Delete clip
                  </button>
                </div>
              </>
            )}

            {/* playhead */}
            <div
              className="absolute top-0 bottom-0 w-px bg-white/90 z-30 pointer-events-none"
              style={{ left: 120 + playhead * px }}
            >
              <div className="absolute -top-1 -left-1.5 w-3 h-3 rounded-full bg-white" />
            </div>
          </div>
        </div>
      </div>

      <div className="text-[10px] text-[#6f778b] leading-relaxed">
        Drag a clip to move it · drag its edges to trim · turn on ✂ Slice and click a clip to cut at that point · click the ruler to move the playhead · double-click the ruler to add a marker. Nudge buttons shift by 10 / 100 ms for latency compensation. Position, loops and markers are saved with the project.
      </div>
    </div>
  );
}
