"use client";
import { useEffect, useMemo, useState } from "react";

/**
 * Lightweight peak cache for timeline waveforms.
 *
 * The timeline can ask for the same track many times (zoom, re-render, drag),
 * so we scan each AudioBuffer once and keep a min/max pair every 128 samples.
 * That is ~2.9 ms at 44.1 kHz — fine detail for thumbnails, cheap to sample.
 */
type Peaks = {
  mins: Float32Array;
  maxs: Float32Array;
  bucket: number;
  count: number;
};

const BUCKET = 128;
const peakCache = new WeakMap<AudioBuffer, Peaks>();

function getCachedPeaks(buffer: AudioBuffer): Peaks | null {
  return peakCache.get(buffer) ?? null;
}

function buildPeaks(buffer: AudioBuffer): Peaks {
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  const count = Math.max(1, Math.ceil(buffer.length / BUCKET));
  const mins = new Float32Array(count);
  const maxs = new Float32Array(count);
  for (let b = 0; b < count; b++) {
    const start = b * BUCKET;
    const end = Math.min(buffer.length, start + BUCKET);
    let mn = 0;
    let mx = 0;
    for (let i = start; i < end; i++) {
      for (let c = 0; c < channels.length; c++) {
        const v = channels[c][i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    mins[b] = mn;
    maxs[b] = mx;
  }
  const peaks = { mins, maxs, bucket: BUCKET, count };
  peakCache.set(buffer, peaks);
  return peaks;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Draws the actual audio waveform for the audible slice of a clip.
 * It is purely decorative: the SVG has pointer-events: none so every drag,
 * trim, slice and context-menu interaction stays on the clip element.
 */
export function TimelineWaveform({
  buffer,
  start,
  end,
  width,
  height,
}: {
  buffer: AudioBuffer | null;
  /** seconds into the buffer where this clip becomes audible */
  start: number;
  /** seconds into the buffer where this clip stops being audible */
  end: number;
  /** CSS width of the clip in pixels */
  width: number;
  /** CSS height of the clip in pixels */
  height: number;
}) {
  // Peaks are built after paint so opening a project with several long
  // recordings never blocks the first render of the timeline.
  const [entry, setEntry] = useState<{ buffer: AudioBuffer; peaks: Peaks } | null>(() => {
    if (!buffer) return null;
    const cached = getCachedPeaks(buffer);
    return cached ? { buffer, peaks: cached } : null;
  });

  useEffect(() => {
    if (!buffer) return;
    let cancelled = false;
    const id = window.setTimeout(() => {
      if (cancelled) return;
      setEntry({ buffer, peaks: getCachedPeaks(buffer) ?? buildPeaks(buffer) });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [buffer]);

  const peaks = entry && entry.buffer === buffer ? entry.peaks : null;

  const cols = clamp(Math.ceil(width * 1.5), 16, 6000);

  const path = useMemo(() => {
    if (!peaks || !buffer || cols < 2) return null;
    const sr = buffer.sampleRate;
    const total = Math.max(1, buffer.length);
    const a = clamp(Math.floor(start * sr), 0, total - 1);
    const b = clamp(Math.ceil(end * sr), a + 1, total);
    const span = b - a;

    const mins = new Float32Array(cols);
    const maxs = new Float32Array(cols);
    let peak = 0;

    for (let x = 0; x < cols; x++) {
      const s0 = a + Math.floor((x / cols) * span);
      const s1 = a + Math.ceil(((x + 1) / cols) * span);
      const b0 = Math.floor(s0 / peaks.bucket);
      const b1 = Math.min(peaks.count, Math.max(b0 + 1, Math.ceil(s1 / peaks.bucket)));
      let mn = 0;
      let mx = 0;
      for (let i = b0; i < b1; i++) {
        if (peaks.mins[i] < mn) mn = peaks.mins[i];
        if (peaks.maxs[i] > mx) mx = peaks.maxs[i];
      }
      mins[x] = mn;
      maxs[x] = mx;
      const abs = Math.max(Math.abs(mn), Math.abs(mx));
      if (abs > peak) peak = abs;
    }

    // Normalise quiet takes so the shape is readable, but never exaggerate
    // silence/noise by more than 4x.
    const norm = clamp(0.95 / Math.max(0.08, peak), 0.65, 4);
    const mid = height / 2;
    const amp = (height / 2) * 0.92;

    const top: string[] = [];
    const bottom: string[] = [];
    for (let x = 0; x < cols; x++) {
      const hi = clamp(maxs[x] * norm, -1, 1);
      const lo = clamp(mins[x] * norm, -1, 1);
      const y1 = (mid - hi * amp).toFixed(2);
      const y2 = (mid - lo * amp).toFixed(2);
      top.push(`${x},${y1}`);
      bottom.push(`${x},${y2}`);
    }

    const area = `M${top.join(" L")} L${[...bottom].reverse().join(" L")} Z`;
    const topLine = `M${top.join(" L")}`;
    const bottomLine = `M${bottom.join(" L")}`;
    return { area, topLine, bottomLine, mid };
  }, [peaks, buffer, start, end, cols, height]);

  if (!buffer) return null;

  return (
    <svg
      className="pointer-events-none absolute inset-0 z-0 h-full w-full"
      viewBox={`0 0 ${cols} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      {/* dark wash keeps the waves readable on every track colour */}
      <rect x={0} y={0} width={cols} height={height} fill="rgba(7,9,14,0.30)" />
      {path && (
        <>
          <path d={path.area} fill="rgba(255,255,255,0.20)" />
          <path d={path.topLine} fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth={0.9} vectorEffect="non-scaling-stroke" />
          <path d={path.bottomLine} fill="none" stroke="rgba(255,255,255,0.82)" strokeWidth={0.9} vectorEffect="non-scaling-stroke" />
          <line x1={0} y1={path.mid} x2={cols} y2={path.mid} stroke="rgba(255,255,255,0.22)" strokeWidth={0.7} vectorEffect="non-scaling-stroke" />
        </>
      )}
    </svg>
  );
}
