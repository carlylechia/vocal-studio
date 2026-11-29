"use client";
import { useState } from "react";
import { Track } from "@/lib/audio/engine";
import { Waveform } from "./Waveform";

export function TrackList({
  tracks,
  selectedId,
  onSelect,
  onRemove,
  onRename,
  onUpdate,
  onReorder,
  onRecordInto,
  onUploadInto,
  onOpenDetail,
}: {
  tracks: Track[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onUpdate: (id: string, patch: Partial<Track>) => void;
  onReorder: (from: number, to: number) => void;
  onRecordInto: (id: string) => void;
  onUploadInto: (id: string) => void;
  onOpenDetail: (id: string) => void;
}) {
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  if (tracks.length === 0) {
    return (
      <div className="text-center py-20 text-[#8a90a2]">
        <div className="text-5xl mb-4">🎙️</div>
        <div className="text-lg font-medium text-white mb-2">No tracks yet</div>
        <div>Press Record, Import an instrumental, or + Track. Drag & drop audio/video files here.</div>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {tracks.map((t, idx) => (
        <div
          key={t.id}
          draggable
          onDragStart={() => setDragIdx(idx)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (dragIdx !== null && dragIdx !== idx) onReorder(dragIdx, idx);
            setDragIdx(null);
          }}
          onDragEnd={() => setDragIdx(null)}
          onClick={() => onSelect(t.id)}
          onDoubleClick={() => onOpenDetail(t.id)}
          className={`p-3 rounded-lg border cursor-move ${
            selectedId === t.id ? "border-[#7c5cff]/60 bg-[#7c5cff]/5" : "border-white/5 bg-[#141821]"
          } ${dragIdx === idx ? "opacity-50" : ""}`}
        >
          <div className="flex items-center gap-3 mb-2">
            <span className="text-[#8a90a2]">⋮⋮</span>
            <span className="w-3 h-3 rounded-full" style={{ background: t.color }} />
            <input
              value={t.name}
              onChange={(e) => onRename(t.id, e.target.value)}
              onClick={(e) => e.stopPropagation()}
              className="bg-transparent text-sm font-medium flex-1 outline-none"
            />
            {t.buffer && <span className="text-xs text-[#8a90a2]">{t.buffer.duration.toFixed(2)}s</span>}
            {!t.buffer && <span className="text-xs text-[#f59e0b]">empty</span>}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRecordInto(t.id);
              }}
              className="text-xs px-2 py-0.5 rounded bg-red-600/20 text-red-300 hover:bg-red-600/40"
              title="Record into this track"
            >
              ● rec
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRemove(t.id);
              }}
              className="text-xs text-red-400 hover:text-red-300"
            >
              delete
            </button>
          </div>
          {t.buffer ? (
            <Waveform buffer={t.buffer} color={t.color} />
          ) : (
            <div className="h-12 rounded bg-black/30 flex items-center justify-center gap-2 text-xs">
              <button onClick={(e) => { e.stopPropagation(); onRecordInto(t.id); }} className="px-2 py-1 rounded bg-red-600/20 text-red-300 hover:bg-red-600/40">● Record</button>
              <button onClick={(e) => { e.stopPropagation(); onUploadInto(t.id); }} className="px-2 py-1 rounded bg-white/5 hover:bg-white/10">⬆ Upload</button>
            </div>
          )}
          {t.buffer && (
            <div className="flex items-center gap-3 mt-2 text-xs">
              <label className="flex items-center gap-1">
                Gain
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.01}
                  value={t.gain}
                  onChange={(e) => onUpdate(t.id, { gain: parseFloat(e.target.value) })}
                  className="w-24"
                />
                {t.gain.toFixed(2)}
              </label>
              <label className="flex items-center gap-1">
                Pan
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.01}
                  value={t.pan}
                  onChange={(e) => onUpdate(t.id, { pan: parseFloat(e.target.value) })}
                  className="w-20"
                />
              </label>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onUpdate(t.id, { mute: !t.mute });
                }}
                className={`px-2 py-0.5 rounded ${t.mute ? "bg-red-500/30 text-red-300" : "bg-white/5"}`}
              >
                M
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onUpdate(t.id, { solo: !t.solo });
                }}
                className={`px-2 py-0.5 rounded ${t.solo ? "bg-yellow-500/30 text-yellow-300" : "bg-white/5"}`}
              >
                S
              </button>
              <label className="flex items-center gap-1 text-xs" onClick={(e)=>e.stopPropagation()}>
                <input type="checkbox" checked={t.playing !== false} onChange={(e) => onUpdate(t.id, { playing: e.target.checked })} />
                Play
              </label>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
