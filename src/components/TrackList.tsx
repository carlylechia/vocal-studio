"use client";
import { Track } from "@/lib/audio/engine";
import { Waveform } from "./Waveform";

export function TrackList({
  tracks,
  selectedId,
  onSelect,
  onRemove,
  onRename,
  onUpdate,
}: {
  tracks: Track[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onUpdate: (id: string, patch: Partial<Track>) => void;
}) {
  if (tracks.length === 0) {
    return (
      <div className="text-center py-20 text-[#8a90a2]">
        <div className="text-5xl mb-4">🎙️</div>
        <div className="text-lg font-medium text-white mb-2">No takes yet</div>
        <div>Press the red record button to capture your first take with your mic.</div>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {tracks.map((t) => (
        <div
          key={t.id}
          onClick={() => onSelect(t.id)}
          className={`p-3 rounded-lg border ${
            selectedId === t.id ? "border-[#7c5cff]/60 bg-[#7c5cff]/5" : "border-white/5 bg-[#141821]"
          }`}
        >
          <div className="flex items-center gap-3 mb-2">
            <span className="w-3 h-3 rounded-full" style={{ background: t.color }} />
            <input
              value={t.name}
              onChange={(e) => onRename(t.id, e.target.value)}
              className="bg-transparent text-sm font-medium flex-1 outline-none"
            />
            <span className="text-xs text-[#8a90a2]">{t.buffer?.duration.toFixed(2)}s</span>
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
          <Waveform buffer={t.buffer} color={t.color} />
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
          </div>
        </div>
      ))}
    </div>
  );
}
