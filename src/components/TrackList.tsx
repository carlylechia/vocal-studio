"use client";
import { useState } from "react";
import type { Track } from "@/lib/audio/engine";
import { TrackCard } from "./TrackCard";
import { IconMic, IconUpload, IconPlus, IconHeadphones } from "./icons";

export function TrackList({
  tracks,
  selectedId,
  playhead,
  isPlaying,
  projectDuration = 0,
  markers = [],
  recordingTargetId,
  busyTrackId,
  busyLabel,
  onSelect,
  onRemove,
  onRename,
  onUpdate,
  onReorder,
  onRecordInto,
  onUploadInto,
  onOpenDetail,
  onOpenFX,
  onDuplicate,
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
  onToggleTrackPlay,
  onDropFilesInto,
  onAddTrack,
  onRecord,
  onImport,
}: {
  tracks: Track[];
  selectedId: string | null;
  playhead: number;
  isPlaying: boolean;
  projectDuration?: number;
  markers?: { name: string; time: number }[];
  recordingTargetId: string | null;
  busyTrackId?: string | null;
  busyLabel?: string | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onUpdate: (id: string, patch: Partial<Track>) => void;
  onReorder: (from: number, to: number) => void;
  onRecordInto: (id: string) => void;
  onUploadInto: (id: string) => void;
  onOpenDetail: (id: string) => void;
  onOpenFX: (id: string) => void;
  onDuplicate: (id: string) => void;
  onExportStem: (id: string) => void;
  onMakeInstrumental: (id: string) => void;
  onDenoise: (id: string) => void;
  onVoiceChain: (id: string) => void;
  onSplitAtPlayhead: (id: string) => void;
  onSplitSelection: (id: string, start: number, end: number) => void;
  onToggleLoop: (id: string) => void;
  onLoopSelection: (id: string, start: number, end: number) => void;
  onEditSelection: (id: string, action: "cut" | "silence" | "fadeIn" | "fadeOut" | "denoise" | "normalize", start: number, end: number) => void;
  onSeek: (sec: number) => void;
  onToggleTrackPlay: (id: string) => void;
  onDropFilesInto: (id: string, files: File[]) => void;
  onAddTrack: () => void;
  onRecord: () => void;
  onImport: () => void;
}) {
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const markerTargets = markers.map((m) => m.time);
  const hiddenCount = tracks.filter((t) => t.hidden).length;
  const visibleTracks = showHidden ? tracks : tracks.filter((t) => !t.hidden);

  if (tracks.length === 0) {
    return (
      <div className="max-w-2xl mx-auto mt-10 md:mt-20 text-center panel p-8 md:p-12">
        <div className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-[#7c5cff]/30 to-[#2dd4bf]/20 border border-white/10 flex items-center justify-center mb-5">
          <IconHeadphones size={30} className="text-[#b9a6ff]" />
        </div>
        <h2 className="text-xl font-semibold mb-2">Your studio is empty</h2>
        <p className="text-sm text-[#8a90a2] max-w-md mx-auto mb-6">
          Start with an instrumental, or record straight from your mic. Drop an audio or video file anywhere on this page.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button className="btn btn-danger" onClick={onRecord}>
            <IconMic size={15} /> Record
          </button>
          <button className="btn btn-primary" onClick={onImport}>
            <IconUpload size={15} /> Import instrumental
          </button>
          <button className="btn" onClick={onAddTrack}>
            <IconPlus size={15} /> Add empty track
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {hiddenCount > 0 && (
        <button
          onClick={() => setShowHidden((s) => !s)}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg border border-dashed border-white/10 text-[11px] text-[#7f879b] hover:text-white hover:border-white/20 transition"
        >
          {showHidden ? "Hide hidden tracks" : `Show ${hiddenCount} hidden track${hiddenCount > 1 ? "s" : ""}`}
        </button>
      )}
      {visibleTracks.map((t) => {
        const idx = tracks.indexOf(t);
        return (
        <TrackCard
          key={t.id}
          track={t}
          index={idx}
          selected={selectedId === t.id}
          isPlaying={isPlaying}
          playhead={playhead}
          projectDuration={projectDuration}
          markers={markers}
          snapTargets={[
            ...markerTargets,
            ...tracks
              .filter((x) => x.id !== t.id && x.buffer && !x.hidden)
              .flatMap((x) => [
                (x.start ?? 0) + (x.offset ?? 0),
                (x.start ?? 0) + (x.trimEnd ?? x.buffer!.duration),
              ]),
          ]}
          recordingTarget={recordingTargetId === t.id}
          busy={busyTrackId === t.id ? busyLabel ?? "Processing…" : null}
          dragging={dragIdx === idx}
          dropTarget={overIdx === idx && dragIdx !== null && dragIdx !== idx}
          onSelect={() => onSelect(t.id)}
          onUpdate={(patch) => onUpdate(t.id, patch)}
          onRemove={() => onRemove(t.id)}
          onDuplicate={() => onDuplicate(t.id)}
          onRecord={() => onRecordInto(t.id)}
          onUpload={() => onUploadInto(t.id)}
          onOpenDetail={() => onOpenDetail(t.id)}
          onOpenFX={() => onOpenFX(t.id)}
          onExportStem={() => onExportStem(t.id)}
          onMakeInstrumental={() => onMakeInstrumental(t.id)}
          onDenoise={() => onDenoise(t.id)}
          onVoiceChain={() => onVoiceChain(t.id)}
          onToggleLoop={() => onToggleLoop(t.id)}
          onSplitAtPlayhead={() => onSplitAtPlayhead(t.id)}
          onSplitSelection={(st, en) => onSplitSelection(t.id, st, en)}
          onLoopSelection={(s, e) => onLoopSelection(t.id, s, e)}
          onEditSelection={(action, start, end) => onEditSelection(t.id, action, start, end)}
          onSeek={onSeek}
          onTogglePlay={() => onToggleTrackPlay(t.id)}
          onDragStart={() => setDragIdx(idx)}
          onDragOverCard={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (overIdx !== idx) setOverIdx(idx);
          }}
          onDropCard={() => {
            if (dragIdx !== null && dragIdx !== idx) onReorder(dragIdx, idx);
            setDragIdx(null);
            setOverIdx(null);
          }}
          onDragEnd={() => {
            setDragIdx(null);
            setOverIdx(null);
          }}
          onDropFiles={(files) => onDropFilesInto(t.id, files)}
        />
        );
      })}

      <button
        onClick={onAddTrack}
        className="w-full py-2.5 rounded-xl border border-dashed border-white/10 text-[#7f879b] hover:text-white hover:border-white/25 hover:bg-white/[0.03] transition text-xs flex items-center justify-center gap-1.5"
      >
        <IconPlus size={13} /> Add track
      </button>
    </div>
  );
}
