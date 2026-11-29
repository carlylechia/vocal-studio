"use client";
import { useState } from "react";
import { Track } from "@/lib/audio/engine";
import { trimBuffer, cutRegion, denoiseBuffer } from "@/lib/audio/edit";

export function TrackDetail({
  track,
  onUpdate,
  onClose,
}: {
  track: Track;
  onUpdate: (id: string, patch: Partial<Track>) => void;
  onClose: () => void;
}) {
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(track.buffer?.duration ?? 0);
  const [cutStart, setCutStart] = useState(0);
  const [cutEnd, setCutEnd] = useState(track.buffer?.duration ?? 0);
  const [status, setStatus] = useState("");

  const applyTrim = () => {
    if (!track.buffer) return;
    const newBuf = trimBuffer(track.buffer, trimStart, trimEnd);
    onUpdate(track.id, { buffer: newBuf });
    setStatus("Trimmed.");
  };
  const applyCut = () => {
    if (!track.buffer) return;
    const newBuf = cutRegion(track.buffer, cutStart, cutEnd);
    onUpdate(track.id, { buffer: newBuf });
    setStatus("Region cut.");
  };
  const applyDenoise = () => {
    if (!track.buffer) return;
    const newBuf = denoiseBuffer(track.buffer);
    onUpdate(track.id, { buffer: newBuf });
    setStatus("Denoised (noise gate).");
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={onClose}>
      <div className="bg-[#141821] rounded-xl p-6 w-full max-w-2xl border border-white/10 max-h-[90vh] overflow-y-auto scrollbar" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-lg font-semibold">Track Details — {track.name}</h2>
          <button onClick={onClose} className="text-[#8a90a2] hover:text-white">✕</button>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="bg-[#0b0d12] rounded p-3 border border-white/10">
            <div className="text-sm font-medium mb-2">Trim</div>
            <label className="text-xs block mb-1">Start (s) <input type="number" step={0.01} value={trimStart} onChange={(e) => setTrimStart(parseFloat(e.target.value) || 0)} className="w-full bg-[#141821] border border-white/10 rounded px-2 py-1" /></label>
            <label className="text-xs block mb-2">End (s) <input type="number" step={0.01} value={trimEnd} onChange={(e) => setTrimEnd(parseFloat(e.target.value) || 0)} className="w-full bg-[#141821] border border-white/10 rounded px-2 py-1" /></label>
            <button onClick={applyTrim} disabled={!track.buffer} className="px-3 py-1.5 rounded-md bg-[#7c5cff] text-sm disabled:opacity-50">Apply Trim</button>
          </div>
          <div className="bg-[#0b0d12] rounded p-3 border border-white/10">
            <div className="text-sm font-medium mb-2">Cut Region</div>
            <label className="text-xs block mb-1">Start (s) <input type="number" step={0.01} value={cutStart} onChange={(e) => setCutStart(parseFloat(e.target.value) || 0)} className="w-full bg-[#141821] border border-white/10 rounded px-2 py-1" /></label>
            <label className="text-xs block mb-2">End (s) <input type="number" step={0.01} value={cutEnd} onChange={(e) => setCutEnd(parseFloat(e.target.value) || 0)} className="w-full bg-[#141821] border border-white/10 rounded px-2 py-1" /></label>
            <button onClick={applyCut} disabled={!track.buffer} className="px-3 py-1.5 rounded-md bg-[#7c5cff] text-sm disabled:opacity-50">Cut Region</button>
          </div>
        </div>

        <div className="mt-4 bg-[#0b0d12] rounded p-3 border border-white/10">
          <div className="text-sm font-medium mb-2">Denoise</div>
          <p className="text-xs text-[#8a90a2] mb-2">Noise gate based on estimated noise floor from the first 0.1s.</p>
          <button onClick={applyDenoise} disabled={!track.buffer} className="px-3 py-1.5 rounded-md bg-[#2dd4bf] text-black text-sm disabled:opacity-50">Apply Denoise</button>
        </div>

        <div className="mt-4 bg-[#0b0d12] rounded p-3 border border-white/10">
          <div className="text-sm font-medium mb-2">Metadata</div>
          <div className="text-xs text-[#8a90a2]">Duration: {track.buffer?.duration.toFixed(2) ?? "—"}s · Kind: {track.kind} · Color: {track.color}</div>
        </div>

        {status && <div className="mt-3 text-xs text-[#2dd4bf]">{status}</div>}
      </div>
    </div>
  );
}
