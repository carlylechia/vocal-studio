"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { Track } from "@/lib/audio/engine";
import { TimelineWaveform } from "./TimelineWaveform";

const ROW_H = 60;
const RULER_H = 30;
const LABEL_W = 136;
const MIN_PX = 0.05; // pixels per second (fit any length)
const MAX_PX = 400;

type Drag =
  | { kind: "move"; id: string; startX: number; base: { id: string; start: number }[]; startDisplay: number; len: number; moved: boolean }
  | { kind: "trim-l"; id: string; startX: number; start: number; baseOffset: number; end: number; moved: boolean }
  | { kind: "trim-r"; id: string; startX: number; start: number; baseTrimEnd: number; offset: number; duration: number; moved: boolean }
  | { kind: "slice1"; id: string; startX: number; a: number; b: number; moved: boolean }
  | { kind: "slice2"; id: string; startX: number; a: number; b: number; moved: boolean; commitNow: boolean };

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function fmtTime(s: number) {
  const ms = Math.max(0, Math.round(s * 1000));
  const m = Math.floor(ms / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  const rem = ms % 1000;
  return `${m}:${String(sec).padStart(2, "0")}.${String(rem).padStart(3, "0")}`;
}

function groupKey(t: Track) {
  return t.clipGroup ?? t.id;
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
  onDelete,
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
  onDelete?: (id: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [px, setPx] = useState(60);
  const [viewW, setViewW] = useState(0);
  const [snap, setSnap] = useState(true);
  const [tool, setTool] = useState<"select" | "slice1" | "slice2">("select");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [linked, setLinked] = useState<Record<string, boolean>>({});
  const [snapLines, setSnapLines] = useState<number[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [ctx, setCtx] = useState<{ id: string; x: number; y: number } | null>(null);
  const [sliceAnchor, setSliceAnchor] = useState<{ id: string; a: number } | null>(null);
  const didFit = useRef(false);
  const pendingScroll = useRef<number | null>(null);

  const hiddenCount = tracks.filter((t) => t.hidden).length;
  const visible = showHidden ? tracks : tracks.filter((t) => !t.hidden);

  // ---- Clip geometry -----------------------------------------------------
  const startOf = useCallback((t: Track) => (t.start ?? 0) + (t.offset ?? 0), []);
  const endOf = useCallback(
    (t: Track) => (t.start ?? 0) + (t.trimEnd ?? t.buffer?.duration ?? 0),
    []
  );
  const lenOf = useCallback(
    (t: Track) => Math.max(0.001, endOf(t) - startOf(t)),
    [endOf, startOf]
  );

  // ---- Group clips into rows (slices of one source share a row) ----------
  const groups = new Map<string, Track[]>();
  for (const t of visible) {
    const k = groupKey(t);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(t);
  }
  const groupList = Array.from(groups.entries());

  const maxEnd = Math.max(4, ...visible.map((t) => endOf(t)));
  const beat = 60 / (tempo || 120);
  const contentW = Math.max(viewW, Math.ceil((maxEnd + 1) * px) + 40);

  const selected = selectedId ? tracks.find((t) => t.id === selectedId) ?? null : null;
  const selectedGroup = selected ? groups.get(groupKey(selected)) ?? [selected] : [];
  const selectedLinked = selected ? !!linked[groupKey(selected)] : false;

  // ---- Measure the canvas width -----------------------------------------
  const fitAll = useCallback(
    (widthOverride?: number) => {
      const w = widthOverride ?? viewW;
      if (!w) return;
      const target = clamp((w - 32) / Math.max(1, maxEnd), MIN_PX, MAX_PX);
      setPx(target);
      const el = scrollRef.current;
      if (el) el.scrollLeft = 0;
    },
    [viewW, maxEnd]
  );

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      setViewW(w);
      if (!didFit.current && w > 0 && maxEnd > 0 && visible.length > 0) {
        didFit.current = true;
        const target = clamp((w - 32) / Math.max(1, maxEnd), MIN_PX, MAX_PX);
        setPx(target);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [maxEnd, visible.length]);

  // Apply a scroll target after a zoom has been committed to the DOM.
  useLayoutEffect(() => {
    if (pendingScroll.current == null) return;
    const el = scrollRef.current;
    if (el) el.scrollLeft = pendingScroll.current;
    pendingScroll.current = null;
  }, [px]);

  const zoomIn = () => setPx((p) => clamp(p * 1.5, MIN_PX, MAX_PX));
  const zoomOut = () => setPx((p) => clamp(p / 1.5, MIN_PX, MAX_PX));

  const zoomToClip = () => {
    if (!selected) return;
    const a = startOf(selected);
    const b = endOf(selected);
    const span = Math.max(0.15, b - a);
    const next = clamp((viewW - 48) / span, MIN_PX, MAX_PX);
    pendingScroll.current = Math.max(0, a * next - 24);
    setPx(next);
  };

  // Keep the playhead in view while playing.
  useEffect(() => {
    if (!isPlaying) return;
    const el = scrollRef.current;
    if (!el) return;
    const x = playhead * px;
    if (x < el.scrollLeft + 24 || x > el.scrollLeft + el.clientWidth - 48) {
      el.scrollLeft = Math.max(0, x - el.clientWidth * 0.3);
    }
  }, [playhead, px, isPlaying]);

  // ---- Time <-> pixels ---------------------------------------------------
  const timeAt = (clientX: number) => {
    const el = scrollRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return Math.max(0, (clientX - r.left + el.scrollLeft) / px);
  };

  const beginCapture = (e: ReactPointerEvent) => {
    try {
      scrollRef.current?.setPointerCapture(e.pointerId);
    } catch {}
  };

  // ---- Snap helpers ------------------------------------------------------
  const snapTargets = (exclude: Set<string>) => {
    const out: number[] = [0, playhead, ...markers.map((m) => m.time)];
    for (const t of visible) {
      if (exclude.has(t.id)) continue;
      out.push(startOf(t), endOf(t));
    }
    return out;
  };

  const applySnapStart = (raw: number, len: number, targets: number[], thr: number) => {
    let best = raw;
    let bestDiff = thr;
    for (const t of targets) {
      const ds = Math.abs(raw - t);
      if (ds < bestDiff) {
        bestDiff = ds;
        best = t;
      }
      const de = Math.abs(raw + len - t);
      if (de < bestDiff) {
        bestDiff = de;
        best = t - len;
      }
    }
    if (bestDiff >= thr && snap) {
      const grid = beat * px >= 6 ? beat : 0.5;
      best = Math.round(raw / grid) * grid;
    }
    return Math.max(0, best);
  };

  const applySnapPoint = (raw: number, targets: number[], thr: number) => {
    let best = raw;
    let bestDiff = thr;
    for (const t of targets) {
      const d = Math.abs(raw - t);
      if (d < bestDiff) {
        bestDiff = d;
        best = t;
      }
    }
    if (bestDiff >= thr && snap) {
      const grid = beat * px >= 6 ? beat : 0.5;
      best = Math.round(raw / grid) * grid;
    }
    return best;
  };

  // ---- Pointer down on a clip -------------------------------------------
  const onClipDown = (e: ReactPointerEvent, t: Track) => {
    e.stopPropagation();
    e.preventDefault();
    beginCapture(e);
    setSelectedId(t.id);
    setCtx(null);
    const at = timeAt(e.clientX);
    const inClip = clamp(at, startOf(t) + 0.001, endOf(t) - 0.001);

    if (tool === "slice1") {
      setDrag({ kind: "slice1", id: t.id, startX: e.clientX, a: inClip, b: inClip, moved: false });
      return;
    }
    if (tool === "slice2") {
      const pending = sliceAnchor && sliceAnchor.id === t.id ? sliceAnchor.a : null;
      setDrag({
        kind: "slice2",
        id: t.id,
        startX: e.clientX,
        a: pending ?? inClip,
        b: inClip,
        moved: false,
        commitNow: pending != null,
      });
      return;
    }

    // Move vs trim: the edge grips stop propagation themselves, so anything
    // reaching here is a body drag.
    const id = t.id;
    const k = groupKey(t);
    const linkedGroup = !!linked[k];
    const base = (linkedGroup ? groups.get(k) ?? [t] : [t]).map((x) => ({ id: x.id, start: x.start ?? 0 }));
    setDrag({ kind: "move", id, startX: e.clientX, base, startDisplay: startOf(t), len: lenOf(t), moved: false });
  };

  const onTrimDown = (e: ReactPointerEvent, t: Track, side: "l" | "r") => {
    e.stopPropagation();
    e.preventDefault();
    beginCapture(e);
    setSelectedId(t.id);
    setCtx(null);
    if (side === "l") {
      setDrag({
        kind: "trim-l",
        id: t.id,
        startX: e.clientX,
        start: t.start ?? 0,
        baseOffset: t.offset ?? 0,
        end: t.trimEnd ?? t.buffer?.duration ?? 0,
        moved: false,
      });
    } else {
      setDrag({
        kind: "trim-r",
        id: t.id,
        startX: e.clientX,
        start: t.start ?? 0,
        baseTrimEnd: t.trimEnd ?? t.buffer?.duration ?? 0,
        offset: t.offset ?? 0,
        duration: t.buffer?.duration ?? 0,
        moved: false,
      });
    }
  };

  // ---- Pointer move ------------------------------------------------------
  const onMove = (e: ReactPointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dt = dx / px;
    const moved = drag.moved || Math.abs(dx) > 3;

    if (drag.kind === "move") {
      const t = tracks.find((x) => x.id === drag.id);
      if (!t) return;
      const exclude = new Set(drag.base.map((b) => b.id));
      const targets = snapTargets(exclude);
      const thr = Math.max(0.01, 8 / px);
      const raw = drag.startDisplay + dt;
      const snapped = applySnapStart(raw, drag.len, targets, thr);
      let delta = snapped - drag.startDisplay;
      // Never let any clip in the move set cross zero.
      for (const b of drag.base) {
        const bs = b.start + (tracks.find((x) => x.id === b.id)?.offset ?? 0);
        if (bs + delta < 0) delta = -bs;
      }
      for (const b of drag.base) onUpdate(b.id, { start: Math.max(0, b.start + delta) });
      if (snap) {
        const lines = targets.filter((v) => Math.abs(v - snapped) < 0.002 || Math.abs(v - (snapped + drag.len)) < 0.002);
        setSnapLines(lines);
      }
      setDrag({ ...drag, moved });
      return;
    }

    if (drag.kind === "trim-l") {
      const targets = snapTargets(new Set([drag.id]));
      const thr = Math.max(0.01, 8 / px);
      const rawDisplay = drag.start + drag.baseOffset + dt;
      const snappedDisplay = applySnapPoint(rawDisplay, targets, thr);
      const nextOffset = clamp(snappedDisplay - drag.start, 0, drag.end - 0.02);
      onUpdate(drag.id, { offset: nextOffset });
      setDrag({ ...drag, moved });
      return;
    }

    if (drag.kind === "trim-r") {
      const targets = snapTargets(new Set([drag.id]));
      const thr = Math.max(0.01, 8 / px);
      const rawDisplay = drag.start + drag.baseTrimEnd + dt;
      const snappedDisplay = applySnapPoint(rawDisplay, targets, thr);
      const nextEnd = clamp(snappedDisplay - drag.start, drag.offset + 0.02, drag.duration);
      onUpdate(drag.id, { trimEnd: nextEnd >= drag.duration - 0.001 ? null : nextEnd });
      setDrag({ ...drag, moved });
      return;
    }

    // Slice tools: preview the cut position / range.
    const t = tracks.find((x) => x.id === drag.id);
    if (!t) return;
    const at = clamp(timeAt(e.clientX), startOf(t), endOf(t));
    setDrag({ ...drag, b: at, moved });
  };

  const finishDrag = () => {
    if (!drag) return;
    if (drag.kind === "slice1" && !drag.moved) {
      const t = tracks.find((x) => x.id === drag.id);
      if (t && onSplit) {
        onSplit(drag.id, clamp(drag.a, startOf(t) + 0.05, endOf(t) - 0.05));
        setSelectedId(null);
        setTool("select");
      }
    } else if (drag.kind === "slice2") {
      const a = Math.min(drag.a, drag.b);
      const b = Math.max(drag.a, drag.b);
      const t = tracks.find((x) => x.id === drag.id);
      if (t && b - a > 0.05) {
        onSplitRange?.(drag.id, clamp(a, startOf(t) + 0.05, endOf(t) - 0.05), clamp(b, startOf(t) + 0.05, endOf(t) - 0.05));
        setSliceAnchor(null);
        setSelectedId(null);
        setTool("select");
      } else if (!drag.moved) {
        // Tap-tap mode: plant / re-plant one end of the range.
        setSliceAnchor({ id: drag.id, a: drag.a });
      }
    }
    setDrag(null);
    setSnapLines([]);
  };

  // ---- Per-clip gain / mute (respects the group link toggle) ------------
  const targetsFor = (t: Track) => {
    if (!linked[groupKey(t)]) return [t];
    return groups.get(groupKey(t)) ?? [t];
  };
  const setGain = (t: Track, v: number) => {
    for (const x of targetsFor(t)) onUpdate(x.id, { gain: clamp(v, 0, 2) });
  };
  const toggleMute = (t: Track) => {
    for (const x of targetsFor(t)) onUpdate(x.id, { mute: !t.mute });
  };

  const nudge = (t: Track, ms: number) => {
    for (const x of targetsFor(t)) onUpdate(x.id, { start: Math.max(0, (x.start ?? 0) + ms / 1000) });
  };

  const deleteClip = (id: string) => {
    if (onDelete) onDelete(id);
    else (window as unknown as { __tsDeleteTrack?: (id: string) => void }).__tsDeleteTrack?.(id);
  };

  // ---- Ruler ticks (adaptive, so long timelines stay cheap) --------------
  const tickSteps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
  const tickStep = tickSteps.find((s) => s * px >= 68) ?? 1800;
  const ticks: number[] = [];
  for (let s = 0; s <= maxEnd + tickStep; s += tickStep) ticks.push(Math.round(s * 1000) / 1000);
  const beatLines: number[] = [];
  if (beat * px >= 7 && maxEnd / beat <= 400) {
    for (let s = 0; s <= maxEnd + beat; s += beat) beatLines.push(s);
  }

  const ctxTrack = ctx ? tracks.find((t) => t.id === ctx.id) ?? null : null;

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight">Timeline</h2>
          <p className="text-[11px] text-[#7f879b] max-w-xl">
            Tap a clip to select · drag it to move · drag its edges to trim. Slices stay in the same row and are
            independent; use <span className="text-[#c8cee0]">Link</span> to move or edit them together.
          </p>
        </div>
      </div>

      {/* ---- Zoom / tools -------------------------------------------------- */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-2.5 py-2 text-[10px] text-[#8a90a2]">
        <div className="flex items-center gap-1.5">
          <button onClick={zoomOut} className="h-8 w-8 rounded-lg bg-white/5 hover:bg-white/10 text-sm text-white/80" title="Zoom out">−</button>
          <input
            type="range"
            min={MIN_PX}
            max={MAX_PX}
            step={0.05}
            value={px}
            onChange={(e) => setPx(parseFloat(e.target.value))}
            className="w-24 md:w-32 slider-mini"
            aria-label="Timeline zoom"
          />
          <button onClick={zoomIn} className="h-8 w-8 rounded-lg bg-white/5 hover:bg-white/10 text-sm text-white/80" title="Zoom in">+</button>
        </div>
        <button onClick={() => fitAll()} className="px-2.5 py-1.5 rounded-lg border bg-white/[0.04] border-white/10 text-white/80 hover:bg-white/10">
          Fit all
        </button>
        <button
          onClick={zoomToClip}
          disabled={!selected}
          className={`px-2.5 py-1.5 rounded-lg border ${selected ? "bg-white/[0.04] border-white/10 text-white/80 hover:bg-white/10" : "border-white/5 text-white/25"}`}
        >
          Zoom to clip
        </button>
        <span className="tabular w-16">{px < 1 ? px.toFixed(2) : px < 10 ? px.toFixed(1) : Math.round(px)} px/s</span>

        <div className="mx-1 h-5 w-px bg-white/10" />

        <button
          onClick={() => setSnap((v) => !v)}
          className={`px-2.5 py-1.5 rounded-lg border transition ${snap ? "bg-[#7c5cff]/20 border-[#7c5cff]/40 text-white" : "bg-white/[0.04] border-white/10"}`}
        >
          Snap {snap ? "on" : "off"}
        </button>

        <div className="flex items-center rounded-lg border border-white/10 overflow-hidden">
          <button
            onClick={() => { setTool("select"); setSliceAnchor(null); }}
            className={`px-2.5 py-1.5 ${tool === "select" ? "bg-white/15 text-white" : "bg-white/[0.03] hover:bg-white/10"}`}
          >
            Move
          </button>
          <button
            onClick={() => { setTool("slice1"); setSliceAnchor(null); }}
            className={`px-2.5 py-1.5 border-l border-white/10 ${tool === "slice1" ? "bg-[#2dd4bf]/25 text-white" : "bg-white/[0.03] hover:bg-white/10"}`}
            title="One cut: tap a clip to split it in two"
          >
            ✂ Cut 1
          </button>
          <button
            onClick={() => { setTool("slice2"); setSliceAnchor(null); }}
            className={`px-2.5 py-1.5 border-l border-white/10 ${tool === "slice2" ? "bg-[#2dd4bf]/25 text-white" : "bg-white/[0.03] hover:bg-white/10"}`}
            title="Two cuts: drag (or tap twice) to cut a range out"
          >
            ✂ Cut 2
          </button>
        </div>

        {hiddenCount > 0 && (
          <button
            onClick={() => setShowHidden((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border ${showHidden ? "bg-white/10 border-white/20 text-white" : "bg-white/[0.04] border-white/10"}`}
          >
            {showHidden ? "Hide hidden" : `Show ${hiddenCount} hidden`}
          </button>
        )}

        <span className="ml-auto tabular text-[#c8cee0]">Playhead {fmtTime(playhead)}</span>
      </div>

      {tool !== "select" && (
        <div className="rounded-lg border border-[#2dd4bf]/30 bg-[#2dd4bf]/[0.06] px-3 py-2 text-[11px] text-[#b8f3ec]">
          {tool === "slice1"
            ? "Cut 1 — tap any clip to split it into two pieces. The pieces stay in place in the same row."
            : sliceAnchor
              ? `Cut 2 — first cut at ${fmtTime(sliceAnchor.a)}. Tap (or drag to) the second cut point.`
              : "Cut 2 — drag across a clip to remove a range, or tap twice to set the two cut points."}
        </div>
      )}

      {/* ---- Selected clip inspector --------------------------------------- */}
      {selected && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#7c5cff]/30 bg-[#7c5cff]/[0.08] px-2.5 py-2 text-[11px]">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: selected.color }} />
          <span className="font-medium text-white truncate max-w-[9rem]">{selected.name}</span>
          <span className="tabular text-[#8a90a2]">{fmtTime(startOf(selected))} → {fmtTime(endOf(selected))}</span>

          <div className="mx-1 h-5 w-px bg-white/15" />

          <span className="text-[#8a90a2]">Volume</span>
          <button
            onClick={() => setGain(selected, selected.gain - 0.1)}
            className="h-7 w-7 rounded-md bg-white/10 hover:bg-white/20 text-white"
            title="Quieter"
          >
            −
          </button>
          <input
            type="range"
            min={0}
            max={2}
            step={0.01}
            value={selected.gain}
            onChange={(e) => setGain(selected, parseFloat(e.target.value))}
            className="w-24 md:w-32 slider-mini"
            aria-label="Selected clip volume"
          />
          <button
            onClick={() => setGain(selected, selected.gain + 0.1)}
            className="h-7 w-7 rounded-md bg-white/10 hover:bg-white/20 text-white"
            title="Louder"
          >
            +
          </button>
          <span className="tabular w-12 text-[#fbbf24]">{Math.round(selected.gain * 100)}%</span>

          <button
            onClick={() => toggleMute(selected)}
            className={`px-2 py-1 rounded-md border ${selected.mute ? "bg-white/15 border-white/25 text-white" : "bg-white/[0.04] border-white/10"}`}
          >
            {selected.mute ? "Unmute" : "Mute"}
          </button>

          {selectedGroup.length > 1 && (
            <button
              onClick={() => setLinked((prev) => ({ ...prev, [groupKey(selected)]: !selectedLinked }))}
              className={`px-2 py-1 rounded-md border ${selectedLinked ? "bg-[#2dd4bf]/25 border-[#2dd4bf]/50 text-white" : "bg-white/[0.04] border-white/10"}`}
              title="When linked, moving, volume and mute changes apply to every slice in this row"
            >
              {selectedLinked ? "🔗 Linked" : "⛓ Link slices"}
            </button>
          )}

          <button
            onClick={() => { onSplit?.(selected.id, clamp(playhead, startOf(selected) + 0.05, endOf(selected) - 0.05)); setSelectedId(null); }}
            disabled={!(playhead > startOf(selected) + 0.05 && playhead < endOf(selected) - 0.05)}
            className={`px-2 py-1 rounded-md border ${playhead > startOf(selected) + 0.05 && playhead < endOf(selected) - 0.05 ? "bg-white/[0.04] border-white/10 hover:bg-white/10" : "border-white/5 text-white/25"}`}
            title="Cut the selected clip at the playhead"
          >
            ✂ Cut at playhead
          </button>

          <button
            onClick={() => { deleteClip(selected.id); setSelectedId(null); }}
            className="ml-auto px-2 py-1 rounded-md border border-red-400/30 bg-red-500/10 text-red-200 hover:bg-red-500/20"
          >
            Delete
          </button>
        </div>
      )}

      {/* ---- DAW area: fixed labels + scrollable canvas -------------------- */}
      <div className="rounded-xl border border-white/10 overflow-hidden bg-[#0a0c11]">
        <div className="flex">
          {/* labels */}
          <div className="shrink-0 border-r border-white/10 bg-[#0a0c11]" style={{ width: LABEL_W }}>
            <div style={{ height: RULER_H }} className="border-b border-white/5" />
            {groupList.map(([gid, gTracks]) => {
              const head = gTracks[0];
              const isLinked = !!linked[gid];
              return (
                <div key={gid} style={{ height: ROW_H }} className="flex flex-col justify-center gap-1 border-b border-white/5 px-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="h-2 w-2 rounded-full shrink-0" style={{ background: head.color }} />
                    <span className="text-[11px] font-medium truncate text-[#dfe4f1]" title={head.name}>{head.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 pl-3.5">
                    <span className="text-[9px] text-[#7f879b]">{gTracks.length} clip{gTracks.length === 1 ? "" : "s"}</span>
                    {gTracks.length > 1 && (
                      <button
                        onClick={() => setLinked((prev) => ({ ...prev, [gid]: !prev[gid] }))}
                        className={`text-[9px] px-1.5 py-0.5 rounded border ${isLinked ? "bg-[#2dd4bf]/20 border-[#2dd4bf]/40 text-[#b8f3ec]" : "border-white/10 text-[#8a90a2] hover:text-white"}`}
                      >
                        {isLinked ? "🔗 linked" : "link"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {groupList.length === 0 && <div style={{ height: ROW_H }} className="border-b border-white/5" />}
          </div>

          {/* canvas */}
          <div
            ref={scrollRef}
            className="flex-1 min-w-0 overflow-x-auto scrollbar"
            style={{ touchAction: "pan-x pan-y" }}
            onPointerMove={onMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onPointerDown={(e) => {
              if (e.target === e.currentTarget) setSelectedId(null);
            }}
            tabIndex={0}
            onKeyDown={(e) => {
              if (!selected) return;
              if (e.key === "ArrowLeft") { e.preventDefault(); nudge(selected, e.shiftKey ? -100 : -10); }
              else if (e.key === "ArrowRight") { e.preventDefault(); nudge(selected, e.shiftKey ? 100 : 10); }
              else if (e.key === "Delete" || e.key === "Backspace") {
                e.preventDefault();
                deleteClip(selected.id);
                setSelectedId(null);
              }
            }}
          >
            <div style={{ width: contentW, position: "relative" }}>
              {/* ruler */}
              <div
                className="sticky top-0 z-20 border-b border-white/5 bg-[#0a0c11]/95 cursor-crosshair select-none"
                style={{ height: RULER_H, width: contentW }}
                onDoubleClick={(e) => {
                  const t = timeAt(e.clientX);
                  const name = window.prompt("Marker name:", "Cue");
                  if (name) onMarkersChange([...markers, { name, time: Math.round(t * 100) / 100 }]);
                }}
                onClick={(e) => onSeek(timeAt(e.clientX))}
                title="Click to move the playhead · double-click to add a marker"
              >
                {beatLines.map((t, i) => (
                  <div key={`b${i}`} className="absolute top-0 bottom-0 w-px bg-white/[0.05]" style={{ left: t * px }} />
                ))}
                {ticks.map((t) => (
                  <div key={`t${t}`} className="absolute top-0 bottom-0" style={{ left: t * px }}>
                    <div className="absolute top-0 left-0 h-2 w-px bg-white/25" />
                    <span className="absolute bottom-0.5 left-1 text-[9px] tabular text-[#7f879b] whitespace-nowrap">{fmtTime(t)}</span>
                  </div>
                ))}
                {markers.map((m, i) => (
                  <div
                    key={`m${i}`}
                    className="absolute top-0 bottom-0 cursor-pointer group"
                    style={{ left: m.time * px }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm(`Delete marker "${m.name}"?`)) onMarkersChange(markers.filter((_, j) => j !== i));
                    }}
                    title={`${m.name} — click to delete`}
                  >
                    <div className="h-full w-px bg-[#f59e0b]" />
                    <span className="absolute top-0.5 left-1 rounded bg-[#0a0c11]/85 px-1 text-[9px] text-[#fbbf24] whitespace-nowrap">{m.name}</span>
                  </div>
                ))}
              </div>

              {groupList.length === 0 && (
                <div className="flex items-center justify-center text-sm text-[#8a90a2]" style={{ height: ROW_H }}>
                  {tracks.length === 0 ? "No tracks yet." : "All tracks are hidden — use “Show hidden” above."}
                </div>
              )}

              {/* rows */}
              {groupList.map(([gid, gTracks]) => {
                const spanStart = Math.min(...gTracks.map(startOf));
                const spanEnd = Math.max(...gTracks.map(endOf));
                return (
                  <div
                    key={gid}
                    className="relative border-b border-white/5"
                    style={{ height: ROW_H, width: contentW }}
                    onPointerDown={(e) => {
                      if (e.target === e.currentTarget) {
                        setSelectedId(null);
                        onSeek(timeAt(e.clientX));
                      }
                    }}
                  >
                    {/* faint group span */}
                    <div
                      className="absolute rounded bg-white/[0.02]"
                      style={{ left: spanStart * px, width: Math.max(1, (spanEnd - spanStart) * px), top: 4, bottom: 4 }}
                    />
                    {gTracks.map((t) => {
                      const a = startOf(t);
                      const b = endOf(t);
                      const left = a * px;
                      const w = Math.max(6, (b - a) * px);
                      const isSel = t.id === selectedId;
                      return (
                        <div
                          key={t.id}
                          role="button"
                          tabIndex={0}
                          aria-label={`Clip ${t.name}`}
                          className={`absolute rounded-lg border select-none overflow-hidden ${
                            isSel ? "border-[#7c5cff] shadow-[0_0_0_1px_#7c5cff,0_8px_24px_rgba(124,92,255,0.25)]" : "border-white/15"
                          }`}
                          style={{
                            left,
                            width: w,
                            top: 8,
                            height: ROW_H - 16,
                            background: `linear-gradient(180deg, ${t.color}dd, ${t.color}88)`,
                            opacity: t.mute ? 0.4 : 1,
                            touchAction: "none",
                            cursor: tool === "select" ? "grab" : "crosshair",
                          }}
                          onPointerDown={(e) => onClipDown(e, t)}
                          onDoubleClick={() => setSelectedId(t.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedId(t.id);
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setSelectedId(t.id);
                            setCtx({ id: t.id, x: e.clientX, y: e.clientY });
                          }}
                          title={tool === "select" ? "Drag to move · drag edges to trim · right-click for more" : "Tap to cut"}
                        >
                          {/* Actual audio waveform for the audible slice of this clip */}
                          <TimelineWaveform
                            buffer={t.buffer}
                            start={t.offset ?? 0}
                            end={t.trimEnd ?? t.buffer?.duration ?? 0}
                            width={w}
                            height={ROW_H - 16}
                          />

                          <div className="relative z-10 flex h-full items-center gap-1 px-2 pointer-events-none">
                            <span className="truncate text-[10px] font-semibold text-white/95" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.75)" }}>{t.name}</span>
                            {t.gain !== 1 && (
                              <span className="shrink-0 rounded bg-black/35 px-1 text-[9px] text-[#fde68a]">
                                {t.gain > 1 ? "+" : "−"}{Math.abs(Math.round((t.gain - 1) * 100))}%
                              </span>
                            )}
                          </div>

                          {/* trim grips */}
                          {tool === "select" && (
                            <>
                              <div
                                className="absolute left-0 top-0 bottom-0 z-20 w-3 cursor-ew-resize bg-white/0 hover:bg-white/30 active:bg-white/40"
                                style={{ touchAction: "none" }}
                                onPointerDown={(e) => onTrimDown(e, t, "l")}
                                title="Trim start"
                              />
                              <div
                                className="absolute right-0 top-0 bottom-0 z-20 w-3 cursor-ew-resize bg-white/0 hover:bg-white/30 active:bg-white/40"
                                style={{ touchAction: "none" }}
                                onPointerDown={(e) => onTrimDown(e, t, "r")}
                                title="Trim end"
                              />
                            </>
                          )}
                        </div>
                      );
                    })}

                    {/* slice range preview / anchor */}
                    {(() => {
                      const id = drag?.kind === "slice2" ? drag.id : sliceAnchor?.id;
                      if (!id) return null;
                      if (!gTracks.some((t) => t.id === id)) return null;
                      const a = drag?.kind === "slice2" ? Math.min(drag.a, drag.b) : sliceAnchor!.a;
                      const b = drag?.kind === "slice2" ? Math.max(drag.a, drag.b) : sliceAnchor!.a;
                      return (
                        <>
                          <div className="absolute top-0 bottom-0 w-px bg-[#2dd4bf] z-20 pointer-events-none" style={{ left: a * px }} />
                          {b > a && (
                            <div
                              className="absolute top-1 bottom-1 z-10 rounded bg-[#2dd4bf]/20 border border-[#2dd4bf]/60 pointer-events-none"
                              style={{ left: a * px, width: (b - a) * px }}
                            />
                          )}
                          <div className="absolute top-0 bottom-0 w-px bg-[#2dd4bf] z-20 pointer-events-none" style={{ left: b * px }} />
                        </>
                      );
                    })()}

                    {/* slice1 cursor */}
                    {drag?.kind === "slice1" && gTracks.some((t) => t.id === drag.id) && (
                      <div className="absolute top-0 bottom-0 z-20 w-px bg-[#2dd4bf] pointer-events-none" style={{ left: drag.b * px }} />
                    )}
                  </div>
                );
              })}

              {/* snap guides */}
              {snapLines.map((t, i) => (
                <div key={`s${i}`} className="absolute top-0 bottom-0 z-20 w-px bg-[#2dd4bf]/80 pointer-events-none" style={{ left: t * px }} />
              ))}

              {/* playhead */}
              <div className="absolute top-0 bottom-0 z-30 w-px bg-white/90 pointer-events-none" style={{ left: playhead * px }}>
                <div className="absolute -left-1.5 top-0 h-3 w-3 rounded-full bg-white shadow" />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-[#6f778b]">
        <span>Tap a clip to select and show its volume controls.</span>
        <span>Cut 1 = one cut (two pieces). Cut 2 = two cuts (range).</span>
        <span>Slices keep their own volume and position; toggle Link to edit them together.</span>
        <span>Arrow keys nudge ±10 ms (Shift ±100 ms).</span>
      </div>

      {/* ---- context menu ------------------------------------------------- */}
      {ctx && ctxTrack && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setCtx(null)} />
          <div className="fixed z-50 menu max-w-[240px]" style={{ left: Math.min(ctx.x, (typeof window !== "undefined" ? window.innerWidth : 800) - 250), top: Math.min(ctx.y, (typeof window !== "undefined" ? window.innerHeight : 800) - 260) }}>
            <div className="px-2 py-1.5 text-[10px] uppercase tracking-wide text-[#7f879b] truncate">{ctxTrack.name}</div>
            <label className="menu-item flex items-center gap-2 text-xs px-2 py-2">
              <span className="text-[#8a90a2]">Vol</span>
              <input
                type="range"
                min={0}
                max={2}
                step={0.01}
                defaultValue={ctxTrack.gain}
                onChange={(e) => setGain(ctxTrack, parseFloat(e.target.value))}
                className="w-28 slider-mini"
              />
            </label>
            <button className="menu-item" onClick={() => { toggleMute(ctxTrack); setCtx(null); }}>
              {ctxTrack.mute ? "Unmute clip" : "Mute clip"}
            </button>
            <button className="menu-item" onClick={() => { onUpdate(ctxTrack.id, { hidden: !ctxTrack.hidden }); setCtx(null); }}>
              {ctxTrack.hidden ? "Show clip" : "Hide clip"}
            </button>
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => { onSplit?.(ctxTrack.id, clamp(playhead, startOf(ctxTrack) + 0.05, endOf(ctxTrack) - 0.05)); setCtx(null); }}>
              ✂ Cut at playhead
            </button>
            <button className="menu-item" onClick={() => { onUpdate(ctxTrack.id, { start: 0 }); setCtx(null); }}>
              Move to start
            </button>
            <div className="menu-sep" />
            <button className="menu-item danger" onClick={() => { const id = ctxTrack.id; setCtx(null); deleteClip(id); }}>
              Delete clip
            </button>
          </div>
        </>
      )}
    </div>
  );
}
