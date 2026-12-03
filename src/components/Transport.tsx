"use client";
import { useRef } from "react";
import { MasterMeter } from "./LevelMeter";
import { MicInputSelect } from "./MicInputSelect";
import {
  IconPlay,
  IconPause,
  IconStop,
  IconUpload,
  IconPlus,
  IconHeadphones,
} from "./icons";

function fmt(t: number) {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const d = Math.floor((t % 1) * 10);
  return `${m}:${String(s).padStart(2, "0")}.${d}`;
}

export function Transport({
  isPlaying,
  isRecording,
  isPaused,
  playhead,
  duration,
  inputLevel,
  recordTargetName,
  selectedInputId,
  importBusy,
  recordWithBacking,
  metronomeEnabled,
  tempo,
  tapBpm,
  loopEnabled,
  loopStart,
  loopEnd,
  onPlay,
  onPause,
  onStop,
  onRecord,
  onPauseRecord,
  onResumeRecord,
  onStopRecord,
  onImport,
  onAddTrack,
  onToggleBacking,
  onToggleMetronome,
  onTapTempo,
  onSeek,
  onSetTempo,
  onToggleLoop,
  onSetLoopStart,
  onSetLoopEnd,
  onAddMarker,
  onSelectInput,
}: {
  isPlaying: boolean;
  isRecording: boolean;
  isPaused: boolean;
  playhead: number;
  duration: number;
  inputLevel: number;
  recordTargetName?: string | null;
  selectedInputId: string | null;
  importBusy: boolean;
  recordWithBacking: boolean;
  metronomeEnabled: boolean;
  tempo: number;
  tapBpm: number | null;
  loopEnabled: boolean;
  loopStart: number;
  loopEnd: number | null;
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  onRecord: () => void;
  onPauseRecord: () => void;
  onResumeRecord: () => void;
  onStopRecord: () => void;
  onImport: () => void;
  onAddTrack: () => void;
  onToggleBacking: () => void;
  onToggleMetronome: () => void;
  onTapTempo: () => void;
  onSeek: (sec: number) => void;
  onSetTempo: (bpm: number) => void;
  onToggleLoop: () => void;
  onSetLoopStart: (s: number) => void;
  onSetLoopEnd: (s: number | null) => void;
  onAddMarker: () => void;
  onSelectInput: (id: string | null) => void;
}) {
  const scrubRef = useRef<HTMLDivElement>(null);
  const pct = duration > 0 ? Math.min(100, (playhead / duration) * 100) : 0;

  const seekFromEvent = (clientX: number) => {
    const el = scrubRef.current;
    if (!el || duration <= 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  return (
    <div className="border-b border-white/5 bg-[#0a0c11]/80 backdrop-blur">
      <div className="flex items-center gap-2 md:gap-3 px-3 md:px-5 py-2.5 flex-wrap md:flex-nowrap">
        {/* transport cluster */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={isPlaying ? onPause : onPlay}
            className={`h-10 w-10 rounded-full flex items-center justify-center transition ${
              isPlaying
                ? "bg-[#2dd4bf] text-black shadow-[0_0_22px_-4px_rgba(45,212,191,0.8)]"
                : "bg-gradient-to-br from-[#8b6dff] to-[#6d4df6] text-white shadow-[0_0_22px_-6px_rgba(124,92,255,0.9)] hover:brightness-110"
            }`}
            title={isPlaying ? "Pause (space)" : "Play (space)"}
            aria-label={isPlaying ? "Pause" : "Play"}
          >
            {isPlaying ? <IconPause size={16} /> : <IconPlay size={16} />}
          </button>

          <button
            onClick={onStop}
            className="h-10 w-10 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 flex items-center justify-center text-[#c8cee0] transition"
            title="Stop and return to start"
            aria-label="Stop"
          >
            <IconStop size={14} />
          </button>

          <div className="w-px h-7 bg-white/10 mx-0.5" />

          {!isRecording ? (
            <button
              onClick={onRecord}
              className="h-10 pl-3 pr-3.5 rounded-full bg-[#ff5c7a]/15 hover:bg-[#ff5c7a]/25 border border-[#ff5c7a]/35 text-[#ff8fa3] flex items-center gap-1.5 font-semibold text-xs transition"
              title="Start recording"
            >
              <span className="w-2.5 h-2.5 rounded-full bg-[#ff5c7a]" />
              Record
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                onClick={isPaused ? onResumeRecord : onPauseRecord}
                className="h-9 px-3 rounded-full bg-[#f59e0b]/15 hover:bg-[#f59e0b]/25 border border-[#f59e0b]/35 text-[#fbbf24] flex items-center gap-1.5 font-semibold text-xs"
              >
                {isPaused ? <IconPlay size={12} /> : <IconPause size={12} />}
                {isPaused ? "Resume" : "Pause"}
              </button>
              <button
                onClick={onStopRecord}
                className="h-9 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 text-white flex items-center gap-1.5 font-semibold text-xs"
              >
                <IconStop size={11} /> Stop
              </button>
              <span className="flex items-center gap-1.5 text-[11px] text-[#ff8fa3] tabular px-1.5">
                <span className={`w-2 h-2 rounded-full bg-[#ff5c7a] ${isPaused ? "opacity-40" : "rec-pulse"}`} />
                {fmt(playhead)}
                <span className="text-[#8a90a2] hidden sm:inline truncate max-w-[120px]">
                  {recordTargetName ? `→ ${recordTargetName}` : "input"}
                </span>
              </span>
            </div>
          )}

          <MicInputSelect value={selectedInputId} onChange={onSelectInput} disabled={isRecording} />

          <button
            onClick={onToggleBacking}
            className={`h-8 px-2 rounded-lg text-[10px] flex items-center gap-1 border transition ${
              recordWithBacking
                ? "bg-[#2dd4bf]/10 border-[#2dd4bf]/30 text-[#5eead4]"
                : "bg-white/[0.03] border-white/10 text-[#6f778b]"
            }`}
            title="Play the other tracks while recording"
          >
            <IconHeadphones size={12} />
            <span className="hidden lg:inline">Backing</span>
          </button>
          <button
            onClick={onToggleMetronome}
            className={`h-8 px-2 rounded-lg text-[10px] flex items-center gap-1 border transition ${
              metronomeEnabled
                ? "bg-[#f59e0b]/15 border-[#f59e0b]/40 text-[#fbbf24]"
                : "bg-white/[0.03] border-white/10 text-[#6f778b]"
            }`}
            title="Audible recording click; excluded from the recording and mix"
            aria-label="Toggle recording metronome"
          >
            <span>♩</span>
            <span className="hidden lg:inline">Click</span>
          </button>
        </div>

        {/* time + scrub */}
        <div className="flex-1 min-w-[150px] order-last md:order-none basis-full md:basis-auto">
          <div className="flex items-center justify-between text-[10px] text-[#6f778b] tabular mb-1">
            <span className="text-[#c8cee0]">{fmt(playhead)}</span>
            <span>{fmt(duration)}</span>
          </div>
          <div
            ref={scrubRef}
            className="relative h-4 cursor-pointer group"
            onPointerDown={(e) => {
              try {
                (e.target as Element).setPointerCapture?.(e.pointerId);
              } catch {}
              seekFromEvent(e.clientX);
            }}
            onPointerMove={(e) => {
              if (e.buttons === 1) seekFromEvent(e.clientX);
            }}
            role="slider"
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(playhead)}
            tabIndex={0}
          >
            <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1 rounded-full bg-white/[0.08]" />
            <div
              className="absolute left-0 top-1/2 -translate-y-1/2 h-1 rounded-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf]"
              style={{ width: `${pct}%` }}
            />
            <div
              className="absolute top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white shadow opacity-0 group-hover:opacity-100 transition"
              style={{ left: `calc(${pct}% - 5px)` }}
            />
          </div>
        </div>

        {/* right cluster */}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto md:ml-0">
          <div className="hidden xl:flex items-center gap-2 mr-1">
            <span className="text-[9px] uppercase tracking-wider text-[#5f6779]">Out</span>
            <MasterMeter />
          </div>
          <div className="hidden md:flex items-center gap-1.5 mr-1">
            <label className="flex items-center gap-1 text-[10px] text-[#6f778b]">
              BPM
              <input
                type="number"
                min={40}
                max={240}
                step={1}
                value={tempo}
                onChange={(e) => onSetTempo(parseFloat(e.target.value) || 120)}
                className="!w-12 !py-0.5 !px-1 !text-[10px] !rounded-md text-center tabular"
              />
            </label>
            <button
              onClick={onTapTempo}
              className="h-8 px-2 rounded-lg text-[10px] flex items-center gap-1 border bg-white/[0.03] border-white/10 text-[#8a90a2] hover:text-white"
              title="Tap tempo — tap at beat speed to set the BPM (works with the recording click)"
              aria-label="Tap tempo"
            >
              <span>👆</span>
              <span className="hidden lg:inline">{tapBpm ? `Tap ${tapBpm}` : "Tap"}</span>
            </button>
            <button
              onClick={onToggleLoop}
              className={`h-8 px-2 rounded-lg text-[10px] flex items-center gap-1 border transition ${
                loopEnabled
                  ? "bg-[#f59e0b]/15 border-[#f59e0b]/40 text-[#fbbf24]"
                  : "bg-white/[0.03] border-white/10 text-[#6f778b]"
              }`}
              title="Loop a region"
            >
              🔁
              <span className="hidden lg:inline">Loop</span>
            </button>
            <button
              onClick={onAddMarker}
              className="h-8 px-2 rounded-lg text-[10px] flex items-center gap-1 border bg-white/[0.03] border-white/10 text-[#6f778b] hover:text-white"
              title="Add a marker (baseline) at the playhead"
            >
              ⚑<span className="hidden lg:inline">Mark</span>
            </button>
          </div>
          <button
            onClick={onImport}
            disabled={importBusy}
            className="btn !h-9"
            title="Import audio or video (mp3, wav, mp4, mov…)"
          >
            {importBusy ? (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-[#7c5cff]/30 border-t-[#7c5cff] animate-spin" />
            ) : (
              <IconUpload size={14} />
            )}
            <span className="hidden sm:inline">{importBusy ? "Importing…" : "Import"}</span>
          </button>
          <button onClick={onAddTrack} className="btn !h-9" title="Add a track">
            <IconPlus size={14} />
            <span className="hidden sm:inline">Track</span>
          </button>
        </div>
      </div>

      {/* mobile timing row — BPM / loop / marker available on phones too */}
      <div className="flex md:hidden items-center gap-2 px-3 pb-2 text-[10px] text-[#6f778b] flex-wrap">
        <label className="flex items-center gap-1">
          BPM
          <input
            type="number"
            min={40}
            max={240}
            step={1}
            value={tempo}
            onChange={(e) => onSetTempo(parseFloat(e.target.value) || 120)}
            className="!w-12 !py-0.5 !px-1 !text-[10px] !rounded-md text-center tabular"
          />
        </label>
        <button
          onClick={onToggleLoop}
          className={`h-7 px-2 rounded-md text-[10px] flex items-center gap-1 border transition ${
            loopEnabled
              ? "bg-[#f59e0b]/15 border-[#f59e0b]/40 text-[#fbbf24]"
              : "bg-white/[0.03] border-white/10 text-[#6f778b]"
          }`}
          title="Loop a region"
        >
          🔁 Loop
        </button>
        <button
          onClick={onTapTempo}
          className="h-7 px-2 rounded-md text-[10px] flex items-center gap-1 border bg-white/[0.03] border-white/10 text-[#6f778b]"
          title="Tap tempo — tap at beat speed to set the BPM"
        >
          👆 Tap {tapBpm ? tapBpm : ""}
        </button>
        <button
          onClick={onAddMarker}
          className="h-7 px-2 rounded-md text-[10px] border bg-white/[0.03] border-white/10 text-[#6f778b]"
          title="Add a marker at the playhead"
        >
          ⚑ Mark
        </button>
      </div>

      {loopEnabled && (
        <div className="flex items-center gap-2 px-4 pb-2 text-[10px] text-[#8a90a2]">
          <span className="text-[#fbbf24]">Loop</span>
          <label className="flex items-center gap-1">
            start
            <input
              type="number"
              step={0.01}
              min={0}
              value={(loopStart ?? 0).toFixed(2)}
              onChange={(e) => onSetLoopStart(parseFloat(e.target.value) || 0)}
              className="!w-16 !py-0.5 !px-1 !text-[10px] !rounded-md text-center tabular"
            />
          </label>
          <label className="flex items-center gap-1">
            end
            <input
              type="number"
              step={0.01}
              min={0}
              value={loopEnd != null ? loopEnd.toFixed(2) : ""}
              placeholder="auto"
              onChange={(e) => {
                const v = e.target.value;
                onSetLoopEnd(v === "" ? null : parseFloat(v) || null);
              }}
              className="!w-16 !py-0.5 !px-1 !text-[10px] !rounded-md text-center tabular"
            />
          </label>
          <span className="text-[#5f6779]">
            (leave end empty → longest track)
          </span>
        </div>
      )}
      {isRecording && (
        <div className="flex items-center gap-2 px-4 pb-2">
          <div className="h-1 flex-1 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#3ddc97] to-[#f59e0b] transition-all"
              style={{ width: `${Math.min(100, inputLevel * 130)}%` }}
            />
          </div>
          <span className="text-[10px] text-[#8a90a2] tabular w-16 text-right">
            In {(inputLevel * 100).toFixed(0)}%
          </span>
        </div>
      )}
    </div>
  );
}
