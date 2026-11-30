"use client";
import { useEffect, useRef, useState } from "react";
import type { Track } from "@/lib/audio/engine";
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
  const audibleStart = offset;
  const audibleEnd = end;
  const inBuf = playhead - (track.start ?? 0);
  const playheadInBuffer =
    isPlaying && inBuf >= audibleStart - 0.001 && inBuf <= audibleEnd + 0.001 ? inBuf : -1;

  const applySelection = (action: "cut" | "silence" | "fadeIn" | "fadeOut" | "denoise" | "normalize") => {
    if (!selection) return;
    onEditSelection(action, selection.start, selection.end);
    setSelection(null);
  };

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
            <button className="icon-btn" title="Record into this track" onClick={(e) => { e.stopPropagation(); onRecord(); }}>
              <IconMic size={14} />
            </button>
            <button className="icon-btn" title="Upload / replace audio" onClick={(e) => { e.stopPropagation(); onUpload(); }}>
              <IconUpload size={14} />
            </button>
            <button className="icon-btn" title="Trim, cut & repair" onClick={(e) => { e.stopPropagation(); onOpenDetail(); }}>
              <IconScissors size={14} />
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
                  ↻ {track.loop ? "Unloop track" : "Loop track"}
                </button>
                <button className="menu-item" onClick={() => { setMenuOpen(false); onVoiceChain(); }}>
                  <IconSparkles size={14} /> Voice beautify…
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
          <div
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", "move");
              (window as any).__tsMove = { id: track.id, base: track.start ?? 0, x: e.clientX };
            }}
            onDrag={(e) => {
              const m = (window as any).__tsMove;
              if (!m || e.clientX === 0) return;
              const delta = (e.clientX - m.x) / 60;
              onUpdate({ start: Math.max(0, m.base + delta) });
            }}
            onDragEnd={() => {
              delete (window as any).__tsMove;
            }}
            className="mb-1.5 flex items-center gap-2 px-2 py-1 rounded-md bg-white/[0.03] border border-white/5 cursor-grab active:cursor-grabbing select-none hover:bg-white/[0.06] transition"
            title="Drag to reposition this clip on the timeline"
          >
            <span className="text-[#5b6378]">⋮⋮</span>
            <span className="text-[9px] uppercase tracking-wider text-[#7f879b]">Position</span>
            <span className="text-[10px] text-[#c8cee0] tabular ml-auto">
              {Math.round((track.start ?? 0) * 1000)} ms
            </span>
            <span className="text-[9px] text-[#5f6779]">drag →</span>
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
            onSeek={(s) => onSeek(Math.max(0, Math.min(clipLen, s - offset)))}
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
              <button className="btn btn-sm" onClick={() => { if (selection) onLoopSelection(selection.start, selection.end); }}>Loop selection</button>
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
                title="Loop this track's region"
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
                onClick={() => onUpdate({ start: Math.max(0, (track.start ?? 0) - 0.1) })}
                className="w-5 h-5 rounded bg-white/5 hover:bg-white/10 text-[9px] text-[#8a90a2] hover:text-white"
                title="Shift back 100 ms"
              >
                «
              </button>
              <button
                onClick={() => onUpdate({ start: Math.max(0, (track.start ?? 0) - 0.01) })}
                className="w-5 h-5 rounded bg-white/5 hover:bg-white/10 text-[9px] text-[#8a90a2] hover:text-white"
                title="Shift back 10 ms"
              >
                ‹
              </button>
              <input
                type="number"
                step={10}
                value={Math.round((track.start ?? 0) * 1000)}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (Number.isFinite(v)) onUpdate({ start: Math.max(0, v / 1000) });
                }}
                className="!w-14 !py-0.5 !px-1 !text-[9px] !rounded-md text-center tabular bg-white/5 border-white/10"
                aria-label="Clip position in ms"
              />
              <button
                onClick={() => onUpdate({ start: (track.start ?? 0) + 0.01 })}
                className="w-5 h-5 rounded bg-white/5 hover:bg-white/10 text-[9px] text-[#8a90a2] hover:text-white"
                title="Shift forward 10 ms"
              >
                ›
              </button>
              <button
                onClick={() => onUpdate({ start: (track.start ?? 0) + 0.1 })}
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
