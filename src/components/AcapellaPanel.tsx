"use client";
import { useState, useEffect, useRef } from "react";
import { Track } from "@/lib/audio/engine";
import { audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";

type BlendTake = {
  trackId: string;
  offset: number;
  gain: number;
  enabled: boolean;
  // comping region (seconds within the take)
  regionStart: number;
  regionEnd: number; // 0 = full
};

function WaveLane({
  buffer,
  color,
  zoom,
  regionStart,
  regionEnd,
}: {
  buffer: AudioBuffer | null;
  color: string;
  zoom: number;
  regionStart: number;
  regionEnd: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !buffer) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const dur = buffer.duration;
    const w = Math.max(100, Math.round(dur * zoom));
    c.width = w * dpr;
    c.height = 40 * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, 40);
    const data = buffer.getChannelData(0);
    const step = Math.max(1, Math.ceil(data.length / w));
    const mid = 20;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      let min = 1;
      let max = -1;
      for (let i = 0; i < step; i++) {
        const v = data[x * step + i] || 0;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      ctx.moveTo(x, mid + min * mid);
      ctx.lineTo(x, mid + max * mid);
    }
    ctx.stroke();
    // region overlay
    const rs = regionStart * zoom;
    const re = (regionEnd > 0 ? regionEnd : dur) * zoom;
    ctx.fillStyle = "rgba(124,92,255,0.15)";
    ctx.fillRect(rs, 0, re - rs, 40);
    ctx.strokeStyle = "rgba(124,92,255,0.6)";
    ctx.strokeRect(rs, 0, re - rs, 40);
  }, [buffer, color, zoom, regionStart, regionEnd]);
  return (
    <div className="overflow-x-auto scrollbar bg-black/20 rounded">
      <canvas ref={ref} style={{ height: 40 }} />
    </div>
  );
}

export function AcapellaPanel({ tracks }: { tracks: Track[]; engine: any }) {
  const [takes, setTakes] = useState<BlendTake[]>(
    tracks.map((t) => ({
      trackId: t.id,
      offset: 0,
      gain: 1,
      enabled: true,
      regionStart: 0,
      regionEnd: 0,
    }))
  );
  const [zoom, setZoom] = useState(80);
  const [status, setStatus] = useState("");

  useEffect(() => {
    setTakes(
      tracks.map((t) => ({
        trackId: t.id,
        offset: 0,
        gain: 1,
        enabled: true,
        regionStart: 0,
        regionEnd: 0,
      }))
    );
  }, [tracks.length]);

  const update = (i: number, patch: Partial<BlendTake>) => {
    setTakes((prev) => prev.map((t, idx) => (idx === i ? { ...t, ...patch } : t)));
  };

  const blend = async () => {
    setStatus("Blending…");
    const ctx = new AudioContext({ sampleRate: 48000 });
    const selected = takes.filter((b) => b.enabled);
    const sr = 48000;
    const maxDur =
      Math.max(
        ...selected.map((b) => {
          const t = tracks.find((x) => x.id === b.trackId);
          const regEnd = b.regionEnd > 0 ? b.regionEnd : t?.buffer?.duration ?? 0;
          return regEnd - b.regionStart + b.offset;
        }),
        0.1
      );
    const out = ctx.createBuffer(2, Math.ceil(maxDur * sr), sr);
    const L = out.getChannelData(0);
    const R = out.getChannelData(1);
    for (const b of selected) {
      const t = tracks.find((x) => x.id === b.trackId);
      if (!t?.buffer) continue;
      const buf = t.buffer;
      const regStart = Math.max(0, b.regionStart);
      const regEnd = b.regionEnd > 0 ? Math.min(buf.duration, b.regionEnd) : buf.duration;
      const startSample = Math.floor(regStart * buf.sampleRate);
      const endSample = Math.floor(regEnd * buf.sampleRate);
      const startOut = Math.floor(b.offset * sr);
      const g = b.gain * t.gain;
      const pan = t.pan;
      const lGain = g * (pan <= 0 ? 1 : 1 - pan);
      const rGain = g * (pan >= 0 ? 1 : 1 + pan);
      const ch0 = buf.getChannelData(0);
      const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
      const n = endSample - startSample;
      for (let i = 0; i < n; i++) {
        const idx = startOut + i;
        if (idx < 0 || idx >= out.length) continue;
        const srcIdx = startSample + i;
        if (srcIdx >= buf.length) break;
        L[idx] += (ch0[srcIdx] * lGain) / Math.max(1, selected.length);
        R[idx] += (ch1[srcIdx] * rGain) / Math.max(1, selected.length);
      }
    }
    // normalize peak
    let peak = 0;
    for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    if (peak > 0.95) {
      const sc = 0.95 / peak;
      for (let i = 0; i < out.length; i++) {
        L[i] *= sc;
        R[i] *= sc;
      }
    }
    downloadBlob(audioBufferToWav(out), "acapella-blend.wav");
    setStatus("Blended WAV downloaded.");
  };

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Acapella Blender (comping lanes)</h2>
        <label className="text-xs flex items-center gap-2">
          Zoom
          <input
            type="range"
            min={20}
            max={300}
            value={zoom}
            onChange={(e) => setZoom(parseInt(e.target.value))}
            className="w-32"
          />
          {zoom}px/s
        </label>
      </div>
      <p className="text-xs text-[#8a90a2]">
        Each take is a lane. Set per-take offset, level, and a comp region (start/end) to include only the best section. Blend exports a single WAV.
      </p>
      {tracks.length === 0 && <div className="text-[#8a90a2]">Record some takes first.</div>}
      {tracks.map((t, i) => {
        const b = takes[i];
        if (!b) return null;
        return (
          <div key={t.id} className="bg-[#141821] rounded-lg p-3 border border-white/5 space-y-2">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={b.enabled}
                onChange={(e) => update(i, { enabled: e.target.checked })}
              />
              <span className="w-3 h-3 rounded-full" style={{ background: t.color }} />
              <span className="text-sm flex-1">{t.name}</span>
              <label className="text-xs flex items-center gap-1">
                Offset(s)
                <input
                  type="number"
                  step={0.01}
                  value={b.offset}
                  onChange={(e) => update(i, { offset: parseFloat(e.target.value) || 0 })}
                  className="w-20 bg-[#0b0d12] border border-white/10 rounded px-1"
                />
              </label>
              <label className="text-xs flex items-center gap-1">
                Level
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.01}
                  value={b.gain}
                  onChange={(e) => update(i, { gain: parseFloat(e.target.value) })}
                  className="w-24"
                />
              </label>
            </div>
            <WaveLane
              buffer={t.buffer}
              color={t.color}
              zoom={zoom}
              regionStart={b.regionStart}
              regionEnd={b.regionEnd}
            />
            <div className="flex items-center gap-3 text-xs">
              <label className="flex items-center gap-1">
                Region start(s)
                <input
                  type="number"
                  step={0.01}
                  min={0}
                  value={b.regionStart}
                  onChange={(e) => update(i, { regionStart: parseFloat(e.target.value) || 0 })}
                  className="w-20 bg-[#0b0d12] border border-white/10 rounded px-1"
                />
              </label>
              <label className="flex items-center gap-1">
                Region end(s) (0=full)
                <input
                  type="number"
                  step={0.01}
                  min={0}
                  value={b.regionEnd}
                  onChange={(e) => update(i, { regionEnd: parseFloat(e.target.value) || 0 })}
                  className="w-20 bg-[#0b0d12] border border-white/10 rounded px-1"
                />
              </label>
            </div>
          </div>
        );
      })}
      <button
        disabled={tracks.length === 0}
        onClick={blend}
        className="px-4 py-2 rounded-md bg-[#7c5cff] hover:bg-[#6a4df0] disabled:opacity-50"
      >
        Blend & Download WAV
      </button>
      <div className="text-sm text-[#8a90a2]">{status}</div>
    </div>
  );
}
