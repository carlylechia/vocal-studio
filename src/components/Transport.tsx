"use client";

export function Transport({
  isRecording,
  isPlaying,
  level,
  playhead,
  onRecord,
  onPlay,
  onStop,
  trackCount,
}: {
  isRecording: boolean;
  isPlaying: boolean;
  level: number;
  playhead: number;
  onRecord: () => void;
  onPlay: () => void;
  onStop: () => void;
  trackCount: number;
}) {
  return (
    <div className="flex items-center gap-4 px-6 py-3 border-b border-white/5 bg-[#0d1017]">
      <button
        onClick={onRecord}
        className={`w-11 h-11 rounded-full flex items-center justify-center text-white font-bold transition ${
          isRecording ? "bg-red-500 animate-pulse" : "bg-red-600 hover:bg-red-500"
        }`}
        title="Record"
      >
        ●
      </button>
      <button
        onClick={isPlaying ? onStop : onPlay}
        className="w-11 h-11 rounded-full bg-[#7c5cff] hover:bg-[#6a4df0] flex items-center justify-center text-white font-bold"
        title={isPlaying ? "Stop" : "Play"}
      >
        {isPlaying ? "■" : "▶"}
      </button>
      <div className="flex-1">
        <div className="h-2 bg-[#1b2030] rounded-full overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf] transition-all"
            style={{ width: `${Math.min(100, level * 400)}%` }}
          />
        </div>
        <div className="text-xs text-[#8a90a2] mt-1">
          {isRecording ? "Recording… speak/sing/beatbox into your mic" : `Playhead: ${playhead.toFixed(2)}s · ${trackCount} track(s)`}
        </div>
      </div>
      <div className="text-xs text-[#8a90a2]">
        Input level: {(level * 100).toFixed(0)}%
      </div>
    </div>
  );
}
