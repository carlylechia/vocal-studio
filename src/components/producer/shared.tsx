"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { IconPause, IconPlay } from "../icons";
import type { Track } from "@/lib/audio/engine";

export function useAudition() {
  const ref = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const stop = useCallback(() => {
    try {
      ref.current?.src.stop();
      ref.current?.ctx.close();
    } catch {}
    ref.current = null;
    setPlayingId(null);
  }, []);

  const play = useCallback(
    async (id: string, buffer: AudioBuffer, opts: { start?: number; length?: number } = {}) => {
      if (playingId === id) {
        stop();
        return;
      }
      stop();
      const ctx = new AudioContext();
      await ctx.resume();
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      const length = opts.length ?? buffer.duration;
      src.start(0, opts.start ?? 0, length);
      src.onended = () => {
        try {
          ctx.close();
        } catch {}
        ref.current = null;
        setPlayingId((cur) => (cur === id ? null : cur));
      };
      ref.current = { ctx, src };
      setPlayingId(id);
    },
    [playingId, stop]
  );

  useEffect(() => () => stop(), [stop]);

  return { play, stop, playingId };
}

export function ScoreRing({ score, size = 46 }: { score: number; size?: number }) {
  const r = (size - 5) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  const color = score >= 86 ? "#3ddc97" : score >= 72 ? "#2dd4bf" : score >= 60 ? "#f59e0b" : "#ff5c7a";
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} title={`Producer score ${score}/100`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth={4} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={4}
          strokeLinecap="round"
          strokeDasharray={`${c * pct} ${c}`}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[12px] font-semibold tabular" style={{ color }}>
        {score}
      </span>
    </div>
  );
}

export function MetricChip({ label, value, tone }: { label: string; value: string; tone?: "ok" | "warn" | "muted" }) {
  const color = tone === "ok" ? "text-[#3ddc97]" : tone === "warn" ? "text-[#f59e0b]" : "text-[#c8cee0]";
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-white/[0.045] border border-white/[0.06] px-1.5 py-0.5 text-[9.5px]">
      <span className="text-[#6f778b]">{label}</span>
      <span className={`tabular font-medium ${color}`}>{value}</span>
    </span>
  );
}

export function WaveBars({ buffer, count = 32 }: { buffer: AudioBuffer; count?: number }) {
  const heights = useRef<number[] | null>(null);
  if (!heights.current) {
    const data = buffer.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / count));
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      let peak = 0;
      const start = i * step;
      for (let j = start; j < Math.min(data.length, start + step); j += 8) {
        const v = Math.abs(data[j]);
        if (v > peak) peak = v;
      }
      out.push(peak);
    }
    const max = Math.max(0.001, ...out);
    heights.current = out.map((v) => Math.max(0.08, Math.min(1, v / max)));
  }
  return (
    <div className="flex items-center gap-[1.5px] h-7" aria-hidden>
      {heights.current.map((h, i) => (
        <span
          key={i}
          className="w-[3px] rounded-full bg-gradient-to-t from-[#7c5cff]/70 to-[#2dd4bf]/80"
          style={{ height: `${Math.round(h * 100)}%` }}
        />
      ))}
    </div>
  );
}

export function bufferCandidates(tracks: Track[]): Track[] {
  return tracks.filter((t) => t.buffer);
}

export function TrackPicker({
  tracks,
  selectedId,
  onSelect,
  label = "Source take",
  emptyHint,
}: {
  tracks: Track[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  label?: string;
  emptyHint?: string;
}) {
  const withAudio = bufferCandidates(tracks);
  if (withAudio.length === 0) {
    return (
      <div className="panel-flat p-3 text-[11px] text-[#8a90a2]">
        {emptyHint ?? "Record or import a take first, then the producer can go to work."}
      </div>
    );
  }
  return (
    <div>
      <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f778b] mb-1.5">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {withAudio.map((t) => (
          <button
            key={t.id}
            onClick={() => onSelect(t.id)}
            className={`px-2.5 py-1.5 rounded-lg border text-[11px] transition ${
              selectedId === t.id
                ? "border-[#7c5cff]/60 bg-[#7c5cff]/18 text-white"
                : "border-white/10 bg-white/[0.03] text-[#9aa1b4] hover:text-white hover:bg-white/[0.06]"
            }`}
          >
            {t.name}
            {t.buffer ? <span className="text-[#5f6779] ml-1 tabular">{t.buffer.duration.toFixed(1)}s</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Drawer({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[55] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto scrollbar bg-[#0f1219] border border-white/10 rounded-t-2xl sm:rounded-2xl p-4 shadow-2xl animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[13px] font-semibold">{title}</h3>
          <button className="btn btn-sm" onClick={onClose}>
            Done
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function PlayButton({
  active,
  onClick,
  label = "Play",
}: {
  active: boolean;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`btn btn-sm ${active ? "border-[#2dd4bf]/50 text-[#5eead4] bg-[#2dd4bf]/10" : ""}`}
      aria-label={active ? "Stop preview" : label}
    >
      {active ? <IconPause size={11} /> : <IconPlay size={11} />}
      {active ? "Stop" : label}
    </button>
  );
}
