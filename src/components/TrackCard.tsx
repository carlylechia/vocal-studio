"use client";
import { useEffect, useRef, useState } from "react";
import type { Track } from "@/lib/audio/engine";
import { getEngine } from "@/lib/audio/engine";
import { listAssets, saveAsset, type Asset } from "@/lib/storage/assets";
import { WaveformEditor, type Selection } from "./WaveformEditor";
import { LevelMeter } from "./LevelMeter";
import {
  IconPlay,
  IconPause,
  IconMic,
  IconUpload,
  IconScissors,
  IconSparkles,
  IconSliders,
  IconMore,
  IconTrash,
  IconCopy,
  IconDownload,
  IconTrim,
  IconX,
  IconWave,
  IconGrid,
  IconTune,
  IconEye,
  IconEyeOff,
} from "./icons";

const KIND_LABEL: Record<Track["kind"], string> = {
  vocal: "Vocal",
  instrumental: "Instrumental",
  import: "Audio",
};

function fmt(t: number) {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

function gainToDb(g: number) {
  if (g <= 0.0001) return "-∞";
  const db = 20 * Math.log10(g);
  return `${db > 0 ? "+" : ""}${db.toFixed(1)}`;
}

export function TrackCard({
  track,
  index,
  selected,
  isPlaying,
  playhead,
  projectDuration = 0,
  markers = [],
  snapTargets = [],
  recordingTarget,
  busy,
  dragging,
  dropTarget,
  onSelect,
  onUpdate,
  onRemove,
  onDuplicate,
  onRecord,
  onUpload,
  onOpenDetail,
  onOpenFX,
  onExportStem,
  onMakeInstrumental,
  onDenoise,
  onVoiceChain,
  onToggleLoop,
  onSplitAtPlayhead,
  onSplitSelection,
  onLoopSelection,
  onEditSelection,
  onSeek,
  onTogglePlay,
  onDragStart,
  onDragOverCard,
  onDropCard,
  onDragEnd,
  onDropFiles,
}: {
  track: Track;
  index: number;
  selected: boolean;
  isPlaying: boolean;
  playhead: number;
  projectDuration?: number;
  markers?: { name: string; time: number }[];
  snapTargets?: number[];
  recordingTarget: boolean;
  busy?: string | null;
  dragging: boolean;
  dropTarget: boolean;
  onSelect: () => void;
  onUpdate: (patch: Partial<Track>) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onRecord: () => void;
  onUpload: () => void;
  onOpenDetail: () => void;
  onOpenFX: () => void;
  onExportStem: () => void;
  onMakeInstrumental: () => void;
  onDenoise: () => void;
  onVoiceChain: () => void;
  onSplitAtPlayhead: () => void;
  onSplitSelection: (start: number, end: number) => void;
  onToggleLoop: () => void;
  onLoopSelection: (start: number, end: number) => void;
  onEditSelection: (action: "cut" | "silence" | "fadeIn" | "fadeOut" | "denoise" | "normalize", start: number, end: number) => void;
  onSeek: (sec: number) => void;
  onTogglePlay: () => void;
  onDragStart: () => void;
  onDragOverCard: (e: React.DragEvent) => void;
  onDropCard: () => void;
  onDragEnd: () => void;
  onDropFiles: (files: File[]) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [presets, setPresets] = useState<Asset[]>([]);
  const [selectedPreset, setSelectedPreset] = useState("");
  useEffect(() => {
    listAssets().then((a) => setPresets(a.filter((x) => x.type === "preset"))).catch(() => {});
  }, []);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menuOpen]);

  const offset = track.offset ?? 0;
  const trimEnd = track.trimEnd ?? null;
  const duration = track.buffer?.duration ?? 0;
  const end = trimEnd ?? duration;
  const clipLen = Math.max(0, end - offset);
  /** Audible left edge on the timeline (buffer origin + left trim). */
  const pos = (track.start ?? 0) + offset;
  const laneDuration = Math.max(0.001, projectDuration, pos + clipLen);
  const laneRef = useRef<HTMLDivElement>(null);
  const laneDrag = useRef<
    { mode: "move" | "scrub"; baseStart: number; anchorX: number; width: number; dur: number; moved: boolean } | null
  >(null);
  const [laneActive, setLaneActive] = useState(false);
  const [laneSnap, setLaneSnap] = useState<number | null>(null);

  const laneTimeAt = (clientX: number) => {
    const el = laneRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width))) * laneDuration;
  };
  const onLanePointerDown = (e: React.PointerEvent) => {
    const el = laneRef.current;
    if (!el) return;
    e.stopPropagation();
    const r = el.getBoundingClientRect();
    const onClip = !!(e.target as HTMLElement).closest("[data-lane-clip]");
    try {
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
    laneDrag.current = {
      mode: onClip ? "move" : "scrub",
      baseStart: track.start ?? 0,
      anchorX: e.clientX,
      width: Math.max(1, r.width),
      dur: laneDuration,
      moved: false,
    };
    setLaneActive(true);
    if (!onClip) onSeek(laneTimeAt(e.clientX));
  };
  const onLanePointerMove = (e: React.PointerEvent) => {
    const d = laneDrag.current;
    if (!d) return;
    e.stopPropagation();
    const dx = e.clientX - d.anchorX;
    if (Math.abs(dx) > 1) d.moved = true;
    if (d.mode === "move") {
      const dt = (dx / d.width) * d.dur;
      const rawStart = Math.max(0, d.baseStart + dt);
      let newStart = rawStart;
      let hit: number | null = null;
      if (e.shiftKey) {
        newStart = Math.round(rawStart / 0.001) * 0.001;
      } else {
        const rawPos = rawStart + offset;
        let bestDiff = 0.04;
        for (const target of snapTargets) {
          const diff = Math.abs(rawPos - target);
          if (diff < bestDiff) {
            bestDiff = diff;
            hit = target;
          }
        }
        newStart = hit != null ? Math.max(0, hit - offset) : Math.round(rawStart / 0.01) * 0.01;
      }
      setLaneSnap(hit);
      onUpdate({ start: Math.max(0, newStart) });
    } else {
      onSeek(laneTimeAt(e.clientX));
    }
  };
  const onLanePointerUp = (e: React.PointerEvent) => {
    laneDrag.current = null;
    setLaneActive(false);
    setLaneSnap(null);
    e.stopPropagation();
  };
  // Only count effects the user actually dialled in, so the badge isn't always on.
  const fxCount = [
    Math.abs(track.eqLow) > 0.25 || Math.abs(track.eqMid) > 0.25 || Math.abs(track.eqHigh) > 0.25,
    track.reverb > 0.2,
    track.delay > 0.02,
    track.chorus > 0.02,
    track.saturation > 0.02,
    track.sidechain,
  ].filter(Boolean).length;

  // Project playhead -> position inside this track's buffer, so the cursor
  // matches the audio actually being heard (accounts for clip start + trim).
  // Shown whether playing or paused, so edits always line up with the timer.
  const audibleStart = offset;
  const audibleEnd = end;
  let inBuf = playhead - (track.start ?? 0);
  if (track.loop && inBuf > 0) {
    // When this track loops independently, the audio wraps inside the loop
    // region while the project timer keeps running — show where the audio is.
    const ls = Math.max(offset, track.loopStart ?? offset);
    const le = Math.max(ls + 0.01, Math.min(end, track.loopEnd ?? end));
    const len = Math.max(0.01, le - ls);
    if (inBuf > ls) inBuf = ls + ((inBuf - ls) % len);
  }
  const playheadInBuffer =
    inBuf >= audibleStart - 0.001 && inBuf <= audibleEnd + 0.001 ? inBuf : -1;

  const applySelection = (action: "cut" | "silence" | "fadeIn" | "fadeOut" | "denoise" | "normalize") => {
    if (!selection) return;
    onEditSelection(action, selection.start, selection.end);
    setSelection(null);
  };

  const FX_FIELDS = ["gain","pan","eqLow","eqMid","eqHigh","reverb","delay","delayTime","delayFeedback","chorus","chorusRate","chorusDepth","saturation","limiterThreshold","sidechain","sidechainAmount","sidechainTrigger"] as const;
  const savePreset = async () => {
    const name = window.prompt("Preset name", track.name + " preset");
    if (!name) return;
    const data: any = {};
    for (const k of FX_FIELDS) (data as any)[k] = (track as any)[k];
    await saveAsset({ id: Math.random().toString(36).slice(2, 10), name, type: "preset", data, createdAt: Date.now() });
    setPresets(await listAssets().then((a) => a.filter((x) => x.type === "preset")));
  };
  const applyPreset = (id: string) => {
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    onUpdate(p.data);
  };

  const previewClip = () => {
    if (!track.buffer || isPlaying) return;
    const eng = getEngine();
    if (!eng) return;
    eng.resume();
    const off = track.offset ?? 0;
    const len = Math.max(0.2, Math.min(4, (track.trimEnd ?? track.buffer.duration) - off));
    const node = eng.trackNodes.get(track.id);
    // Audition even when the track is paused/muted, then restore the mix.
    if (node) {
      window.setTimeout(() => node.gain.gain.setTargetAtTime(track.gain, eng.ctx.currentTime, 0.01), 30);
    }
    eng.playTrack({ ...track, loop: false, playing: true, mute: false }, eng.ctx.currentTime + 0.03, off, len);
    if (node) {
      const audible = !track.mute && track.playing !== false ? track.gain : 0;
      window.setTimeout(
        () => node.gain.gain.setTargetAtTime(audible, eng.ctx.currentTime, 0.03),
        (len + 0.12) * 1000
      );
    }
  };

  // Is the current selection exactly the region this track is already looping?
  const selectionLooped =
    !!selection &&
    !!track.loop &&
    Math.abs((track.loopStart ?? offset) - selection.start) < 0.02 &&
    Math.abs((track.loopEnd ?? end) - selection.end) < 0.02;

  return (
    <div
      className={`track-card group ${selected ? "selected" : ""} ${dragging ? "track-dragging" : ""} ${
        dropTarget ? "drop-target" : ""
      }`}
      onDragOver={onDragOverCard}
      onDrop={(e) => {
        const files = e.dataTransfer?.files;
        if (files && files.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          onDropFiles(Array.from(files));
          return;
        }
        e.preventDefault();
        onDropCard();
      }}
      onDragEnd={onDragEnd}
      onClick={onSelect}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("button,input,select,label")) return;
        onOpenDetail();
      }}
    >
      {/* header */}
      <div className="relative flex items-center gap-2 px-3 pt-2.5 pb-1.5 min-w-0">
        <span
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", String(index));
            onDragStart();
          }}
          onDragEnd={onDragEnd}
          className="cursor-grab active:cursor-grabbing text-[#5b6378] hover:text-[#9aa2b8] px-0.5 shrink-0"
          title="Drag to reorder"
          onClick={(e) => e.stopPropagation()}
        >
          <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden>
            <circle cx="3" cy="3" r="1.2" />
            <circle cx="7" cy="3" r="1.2" />
            <circle cx="3" cy="8" r="1.2" />
            <circle cx="7" cy="8" r="1.2" />
            <circle cx="3" cy="13" r="1.2" />
            <circle cx="7" cy="13" r="1.2" />
          </svg>
        </span>

        <button
          onClick={(e) => {
            e.stopPropagation();
            onTogglePlay();
          }}
          disabled={!track.buffer}
          className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center transition ${
            isPlaying && track.playing !== false
              ? "bg-[#2dd4bf] text-black"
              : "bg-white/6 text-[#c8cee0] hover:bg-white/12"
          } disabled:opacity-30`}
          title={
            !isPlaying
              ? "Play session"
              : track.playing === false
              ? "Unmute this track in the mix"
              : "Mute this track in the mix"
          }
        >
          {isPlaying && track.playing !== false ? <IconPause size={12} /> : <IconPlay size={12} />}
        </button>

        <span
          className="shrink-0 w-2.5 h-2.5 rounded-full"
          style={{ background: track.color, boxShadow: `0 0 10px ${track.color}80` }}
        />

        <input
          value={track.name}
          onChange={(e) => onUpdate({ name: e.target.value })}
          onClick={(e) => e.stopPropagation()}
          className="bg-transparent border-none text-[13px] font-semibold flex-1 min-w-0 outline-none focus:bg-white/5 focus:px-1 rounded px-1 py-0.5 -mx-1"
          aria-label="Track name"
        />

        <div className="hidden md:flex items-center gap-1.5 shrink-0 pr-1">
          <span className="text-[10px] uppercase tracking-wider text-[#7f879b] bg-white/[0.045] border border-white/5 px-1.5 py-0.5 rounded">
            {KIND_LABEL[track.kind]}
          </span>
          {recordingTarget && (
            <span className="text-[10px] uppercase tracking-wider text-[#ff8fa3] bg-[#ff5c7a]/15 border border-[#ff5c7a]/30 px-1.5 py-0.5 rounded rec-pulse">
              Rec
            </span>
          )}
          {fxCount > 0 && (
            <span className="text-[10px] text-[#b9a6ff] bg-[#7c5cff]/12 border border-[#7c5cff]/25 px-1.5 py-0.5 rounded tabular" title={`${fxCount} active effect${fxCount > 1 ? "s" : ""}`}>
              FX {fxCount}
            </span>
          )}
          {track.buffer && (
            <span className="text-[10px] text-[#8a90a2] tabular">
              {fmt(clipLen)}
              {trimEnd !== null && <span className="text-[#2dd4bf]"> trimmed</span>}
            </span>
          )}
        </div>

        {/* quick actions */}
        <div className={`track-actions ${menuOpen ? "open" : ""}`}>
          <div className="hidden sm:flex items-center gap-0.5">
            <button className="icon-btn" title={isPlaying ? "Stop playback to preview" : "Preview this clip"} disabled={isPlaying || !track.buffer} onClick={(e) => { e.stopPropagation(); previewClip(); }}>
              <IconPlay size={13} />
            </button>
            <button className="icon-btn" title={track.hidden ? "Show in workspace" : "Hide from workspace"} onClick={(e) => { e.stopPropagation(); onUpdate({ hidden: !track.hidden }); }}>
              {track.hidden ? <IconEyeOff size={14} /> : <IconEye size={14} />}
            </button>
            <button className="icon-btn" title="Record into this track" onClick={(e) => { e.stopPropagation(); onRecord(); }}>
              <IconMic size={14} />
            </button>
            <button className="icon-btn" title="Upload / replace audio" onClick={(e) => { e.stopPropagation(); onUpload(); }}>
              <IconUpload size={14} />
            </button>
            <button className="icon-btn" title="Trim, cut & repair" onClick={(e) => { e.stopPropagation(); onOpenDetail(); }}>
              <IconScissors size={14} />
            </button>
            <button className="icon-btn" title="Auto-Tune & vocal tools" onClick={(e) => { e.stopPropagation(); onVoiceChain(); }}>
              <IconTune size={14} />
            </button>
            <button
              className="icon-btn"
              title="Make instrumental (remove vocals)"
              onClick={(e) => { e.stopPropagation(); onMakeInstrumental(); }}
            >
              <IconSparkles size={14} />
            </button>
            <button className="icon-btn" title="Plugins & mix" onClick={(e) => { e.stopPropagation(); onOpenFX(); }}>
              <IconSliders size={14} />
            </button>
          </div>
          <div className="relative" ref={menuRef}>
            <button
              className="icon-btn"
              title="More actions"
              onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v); }}
            >
              <IconMore size={15} />
            </button>
            {menuOpen && (
              <div className="menu absolute right-0 top-8 z-40" onClick={(e) => e.stopPropagation()}>
                <button className="menu-item" onClick={() => { setMenuOpen(false); onOpenDetail(); }}>
                  <IconTrim size={14} /> Trim & cut…
                </button>
                <button className="menu-item" onClick={() => { setMenuOpen(false); onDenoise(); }}>
                  <IconWave size={14} /> Denoise (studio)
                </button>
                <button className="menu-item" onClick={() => { setMenuOpen(false); onSplitAtPlayhead(); }}>
                  ✂ Split at playhead
                </button>
                <button className="menu-item" onClick={() => { setMenuOpen(false); onToggleLoop(); }}>
                  ↻ {track.loop ? "Unloop track" : "Loop track / region"}
                </button>
                <button className="menu-item" onClick={() => { setMenuOpen(false); onVoiceChain(); }}>
                  <IconTune size={14} /> Auto-Tune (manual)…
                </button>
                <button className="menu-item" onClick={() => { setMenuOpen(false); onMakeInstrumental(); }}>
                  <IconSparkles size={14} /> Make instrumental
                </button>
                <button className="menu-item" onClick={() => { setMenuOpen(false); onOpenFX(); }}>
                  <IconSliders size={14} /> Plugins & mix…
                </button>
                <div className="menu-sep" />
                <button className="menu-item" onClick={() => { setMenuOpen(false); onDuplicate(); }}>
                  <IconCopy size={14} /> Duplicate track
                </button>
                <button className="menu-item" onClick={() => { setMenuOpen(false); onUpdate({ hidden: !track.hidden }); }}>
                  {track.hidden ? <IconEyeOff size={14} /> : <IconEye size={14} />} {track.hidden ? "Show in workspace" : "Hide from workspace"}
                </button>
                <button className="menu-item" onClick={() => { setMenuOpen(false); onExportStem(); }} disabled={!track.buffer}>
                  <IconDownload size={14} /> Export stem (WAV)
                </button>
                <div className="menu-sep" />
                <button className="menu-item danger" onClick={() => { setMenuOpen(false); onRemove(); }}>
                  <IconTrash size={14} /> Delete track
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* body */}
      {track.buffer ? (
        <div className="px-3 pb-2.5">
          {/* mini project lane — aligned with the Timeline, drag to reposition */}
          <div
            ref={laneRef}
            onPointerDown={onLanePointerDown}
            onPointerMove={onLanePointerMove}
            onPointerUp={onLanePointerUp}
            onPointerCancel={onLanePointerUp}
            className={`relative mb-1.5 h-8 rounded-md bg-black/40 border overflow-hidden select-none touch-none ${
              laneActive ? "border-[#2dd4bf]/60" : "border-white/5 hover:border-white/15"
            }`}
            title="Project timeline — drag the clip bar to reposition, click empty space to move the playhead"
          >
            {/* beat ticks */}
            {Array.from({ length: 9 }).map((_, i) => {
              const t = (i / 8) * laneDuration;
              return (
                <div
                  key={`lt${i}`}
                  className="absolute top-0 bottom-0 w-px bg-white/[0.05] pointer-events-none"
                  style={{ left: `${(t / laneDuration) * 100}%` }}
                />
              );
            })}
            {/* markers (baselines) */}
            {markers.map((m, i) => (
              <div
                key={`lm${i}`}
                className="absolute top-0 bottom-0 w-px bg-[#f59e0b]/70 pointer-events-none"
                style={{ left: `${Math.min(100, (m.time / laneDuration) * 100)}%` }}
                title={`${m.name} · ${fmt(m.time)}`}
              />
            ))}
            {/* clip bar */}
            <div
              data-lane-clip
              className="absolute top-1 bottom-1 rounded-[3px] cursor-grab active:cursor-grabbing overflow-hidden"
              style={{
                left: `${Math.min(100, (pos / laneDuration) * 100)}%`,
                width: `${Math.max(0.8, Math.min(100, (clipLen / laneDuration) * 100))}%`,
                background: `linear-gradient(180deg, ${track.color}dd, ${track.color}77)`,
                boxShadow: `inset 0 0 0 1px ${track.color}`,
              }}
            >
              <span className="absolute inset-0 flex items-center px-1.5 text-[9px] font-semibold text-black/80 tabular whitespace-nowrap">
                {fmt(pos)}
              </span>
            </div>
            {/* snap guide */}
            {laneSnap != null && (
              <div
                className="absolute top-0 bottom-0 w-px bg-[#2dd4bf] pointer-events-none"
                style={{ left: `${Math.min(100, (laneSnap / laneDuration) * 100)}%` }}
              />
            )}
            {/* playhead */}
            <div
              className="absolute top-0 bottom-0 w-px bg-white/90 pointer-events-none"
              style={{ left: `${Math.min(100, (playhead / laneDuration) * 100)}%` }}
            />
            <span className="absolute right-1 top-0.5 text-[9px] text-[#c8cee0] tabular pointer-events-none">
              {Math.round(pos * 1000)} ms
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2 flex-wrap">
            <span className="text-[10px] uppercase tracking-wide text-[#6f778b]">FX preset</span>
            <select
              value={selectedPreset}
              onChange={(e) => setSelectedPreset(e.target.value)}
              className="bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-xs flex-1 min-w-[140px]"
            >
              <option value="">— choose —</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <button
              onClick={() => { if (selectedPreset) applyPreset(selectedPreset); }}
              disabled={!selectedPreset}
              className="px-2 py-1 text-xs rounded bg-[#2dd4bf] text-black disabled:opacity-40"
            >
              Apply
            </button>
            <button onClick={savePreset} className="px-2 py-1 text-xs rounded bg-[#7c5cff] text-white">
              Save current as preset
            </button>
          </div>
          <WaveformEditor
            buffer={track.buffer}
            color={track.color}
            height={78}
            offset={offset}
            trimEnd={trimEnd}
            clipStart={track.start ?? 0}
            onStartChange={(st) => onUpdate({ start: st })}
            playhead={playheadInBuffer}
            active={isPlaying || recordingTarget}
            selection={selection}
            onSelectionChange={setSelection}
            onTrimChange={(o, te) => onUpdate({ offset: o, trimEnd: te })}
            onSeek={(s) => onSeek((track.start ?? 0) + Math.max(0, Math.min(clipLen, s - offset)))}
            onOpenDetail={onOpenDetail}
          />

          {busy && (
            <div className="mt-2 flex items-center gap-2 text-[11px] text-[#2dd4bf]">
              <span className="w-3 h-3 rounded-full border-2 border-[#2dd4bf]/30 border-t-[#2dd4bf] animate-spin" />
              {busy}
            </div>
          )}

          {selection && (
            <div className="mt-2 flex flex-wrap items-center gap-1 animate-slide-up">
              <span className="text-[10px] text-[#8a90a2] mr-1 tabular">
                {(selection.end - selection.start).toFixed(2)}s
              </span>
              <button className="btn btn-sm" onClick={() => applySelection("cut")}>Ripple delete</button>
              <button className="btn btn-sm" onClick={() => applySelection("silence")}>Cut (leave gap)</button>
              <button className="btn btn-sm" onClick={() => { if (selection) onSplitSelection(selection.start, selection.end); }}>Split selection</button>
              <button
                className={`btn btn-sm ${selectionLooped ? "btn-accent" : ""}`}
                onClick={() => {
                  if (!selection) return;
                  if (selectionLooped) onUpdate({ loop: false });
                  else onLoopSelection(selection.start, selection.end);
                }}
                title={selectionLooped ? "Turn off this loop" : "Loop the selected section"}
              >
                {selectionLooped ? "Unloop selection" : "Loop selection"}
              </button>
              <button className="btn btn-sm" onClick={() => applySelection("fadeIn")}>Fade in</button>
              <button className="btn btn-sm" onClick={() => applySelection("fadeOut")}>Fade out</button>
              <button className="btn btn-sm" onClick={() => applySelection("denoise")}>Denoise</button>
              <button className="btn btn-sm" onClick={() => applySelection("normalize")}>Normalize</button>
              <button className="btn btn-sm btn-ghost" onClick={() => setSelection(null)} title="Clear selection">
                <IconX size={12} />
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-2">
            <div className="flex items-center gap-0.5">
              <button
                onClick={(e) => { e.stopPropagation(); onUpdate({ mute: !track.mute }); }}
                className={`w-6 h-6 rounded text-[10px] font-bold transition ${
                  track.mute ? "bg-[#ff5c7a]/25 text-[#ff8fa3] border border-[#ff5c7a]/40" : "bg-white/5 text-[#8a90a2] hover:bg-white/10 border border-transparent"
                }`}
                title="Mute"
              >
                M
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); onToggleLoop(); }}
                className={`w-6 h-6 rounded text-[9px] font-bold transition ${
                  track.loop ? "bg-[#7c5cff]/25 text-[#b9a6ff] border border-[#7c5cff]/40" : "bg-white/5 text-[#8a90a2] hover:bg-white/10 border border-transparent"
                }`}
                title={track.loop ? "Turn off this track's loop" : "Loop this track's region"}
                aria-pressed={!!track.loop}
              >
                ↻
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); onUpdate({ solo: !track.solo }); }}
                className={`w-6 h-6 rounded text-[10px] font-bold transition ${
                  track.solo ? "bg-[#f59e0b]/25 text-[#fbbf24] border border-[#f59e0b]/40" : "bg-white/5 text-[#8a90a2] hover:bg-white/10 border border-transparent"
                }`}
                title="Solo"
              >
                S
              </button>
            </div>

            <label className="flex items-center gap-1.5 min-w-[132px] flex-1 max-w-[220px]" onClick={(e) => e.stopPropagation()}>
              <span className="text-[10px] uppercase tracking-wide text-[#6f778b] w-7">Vol</span>
              <input
                type="range"
                min={0}
                max={2}
                step={0.01}
                value={track.gain}
                onChange={(e) => onUpdate({ gain: parseFloat(e.target.value) })}
                className="slider-mini"
                aria-label="Track volume"
              />
              <span className="text-[10px] text-[#a7aec1] tabular w-9 text-right">{gainToDb(track.gain)}</span>
            </label>

            <label className="hidden md:flex items-center gap-1.5 w-[150px]" onClick={(e) => e.stopPropagation()}>
              <span className="text-[10px] uppercase tracking-wide text-[#6f778b] w-7">Pan</span>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.01}
                value={track.pan}
                onChange={(e) => onUpdate({ pan: parseFloat(e.target.value) })}
                className="slider-mini"
                aria-label="Track pan"
              />
              <span className="text-[10px] text-[#a7aec1] tabular w-8 text-right">
                {Math.abs(track.pan) < 0.02 ? "C" : `${track.pan < 0 ? "L" : "R"}${Math.round(Math.abs(track.pan) * 100)}`}
              </span>
            </label>

            <select
              value=""
              onChange={(e) => {
                const db = parseFloat(e.target.value);
                if (!isNaN(db)) onUpdate({ gain: Math.pow(10, db / 20) });
              }}
              onClick={(e) => e.stopPropagation()}
              className="!py-1 !px-2 !text-[10px] !rounded-md bg-white/5 border-white/10 w-[74px]"
              title="Level presets"
            >
              <option value="">Level</option>
              <option value="-12">-12 dB</option>
              <option value="-6">-6 dB</option>
              <option value="-3">-3 dB</option>
              <option value="0">0 dB</option>
              <option value="3">+3 dB</option>
              <option value="6">+6 dB</option>
            </select>

            <div className="hidden xl:block">
              <LevelMeter trackId={track.id} />
            </div>

            <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()} title="Clip position on the timeline">
              <button
                onClick={() => onUpdate({ start: Math.max(0, pos - 0.1 - offset) })}
                className="w-5 h-5 rounded bg-white/5 hover:bg-white/10 text-[9px] text-[#8a90a2] hover:text-white"
                title="Shift back 100 ms"
              >
                «
              </button>
              <button
                onClick={() => onUpdate({ start: Math.max(0, pos - 0.01 - offset) })}
                className="w-5 h-5 rounded bg-white/5 hover:bg-white/10 text-[9px] text-[#8a90a2] hover:text-white"
                title="Shift back 10 ms"
              >
                ‹
              </button>
              <input
                type="number"
                step={10}
                value={Math.round(pos * 1000)}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v)) onUpdate({ start: Math.max(0, v / 1000 - offset) });
                }}
                className="!w-14 !py-0.5 !px-1 !text-[9px] !rounded-md text-center tabular bg-white/5 border-white/10"
                aria-label="Clip position in ms"
              />
              <button
                onClick={() => onUpdate({ start: pos + 0.01 - offset })}
                className="w-5 h-5 rounded bg-white/5 hover:bg-white/10 text-[9px] text-[#8a90a2] hover:text-white"
                title="Shift forward 10 ms"
              >
                ›
              </button>
              <button
                onClick={() => onUpdate({ start: pos + 0.1 - offset })}
                className="w-5 h-5 rounded bg-white/5 hover:bg-white/10 text-[9px] text-[#8a90a2] hover:text-white"
                title="Shift forward 100 ms"
              >
                »
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="px-3 pb-3">
          <div className="h-[86px] rounded-lg border border-dashed border-white/10 bg-black/25 flex flex-col items-center justify-center gap-2">
            <div className="text-[11px] text-[#6f778b]">Empty track — add audio to get started</div>
            <div className="flex items-center gap-2">
              <button className="btn btn-sm btn-danger" onClick={(e) => { e.stopPropagation(); onRecord(); }}>
                <IconMic size={12} /> Record
              </button>
              <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); onUpload(); }}>
                <IconUpload size={12} /> Upload audio / video
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
