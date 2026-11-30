"use client";
import { useEffect, useRef, useState } from "react";
import type { Note } from "@/lib/audio/pitch";
import { renderSynth, playSynthLive, notesToMidi } from "@/lib/audio/synth";
import { audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { getEngine } from "@/lib/audio/engine";
import { saveAsset } from "@/lib/storage/assets";

const MIN_MIDI = 48;
const MAX_MIDI = 84;
const PX_PER_SEC = 60;
const PX_PER_NOTE = 12;

export function PianoRoll() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [dragging, setDragging] = useState<{ idx: number; offsetX: number; offsetY: number } | null>(null);
  const [duration, setDuration] = useState(8);
  const [assetStatus, setAssetStatus] = useState("");
  const stopRef = useRef<(() => void) | null>(null);

  const pitchToY = (midi: number) => (MAX_MIDI - midi) * PX_PER_NOTE;
  const timeToX = (t: number) => t * PX_PER_SEC;
  const xToTime = (x: number) => Math.max(0, x / PX_PER_SEC);
  const yToPitch = (y: number) => Math.max(MIN_MIDI, Math.min(MAX_MIDI, MAX_MIDI - Math.floor(y / PX_PER_NOTE)));

  const draw = () => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const w = duration * PX_PER_SEC;
    const h = (MAX_MIDI - MIN_MIDI + 1) * PX_PER_NOTE;
    c.width = w;
    c.height = h;
    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(0, 0, w, h);
    // grid
    ctx.strokeStyle = "#1b2030";
    ctx.lineWidth = 1;
    for (let t = 0; t <= duration; t++) {
      ctx.beginPath();
      ctx.moveTo(t * PX_PER_SEC, 0);
      ctx.lineTo(t * PX_PER_SEC, h);
      ctx.stroke();
    }
    for (let m = MIN_MIDI; m <= MAX_MIDI; m++) {
      const y = pitchToY(m);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      if (m % 12 === 0) {
        ctx.fillStyle = "#8a90a2";
        ctx.font = "9px sans-serif";
        ctx.fillText(["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"][m%12] + Math.floor(m/12-1), 2, y + 9);
      }
    }
    // notes
    notes.forEach((n) => {
      const x = timeToX(n.start);
      const y = pitchToY(n.midi);
      const nw = Math.max(4, timeToX(n.end - n.start));
      ctx.fillStyle = "#7c5cff";
      ctx.fillRect(x, y, nw, PX_PER_NOTE);
      ctx.strokeStyle = "#2dd4bf";
      ctx.strokeRect(x, y, nw, PX_PER_NOTE);
    });
  };

  useEffect(() => { draw(); }, [notes, duration]);

  const findNote = (x: number, y: number) => {
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i];
      const nx = timeToX(n.start);
      const ny = pitchToY(n.midi);
      const nw = Math.max(4, timeToX(n.end - n.start));
      if (x >= nx && x <= nx + nw && y >= ny && y <= ny + PX_PER_NOTE) return i;
    }
    return -1;
  };

  const onMouseDown = (e: React.MouseEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const idx = findNote(x, y);
    if (idx >= 0) {
      setDragging({ idx, offsetX: x - timeToX(notes[idx].start), offsetY: y - pitchToY(notes[idx].midi) });
    } else {
      const pitch = yToPitch(y);
      const start = xToTime(x);
      const end = start + 0.25;
      setNotes((prev) => [...prev, { midi: pitch, start, end, freq: 440 * Math.pow(2, (pitch - 69) / 12) }]);
    }
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (!dragging) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setNotes((prev) => {
      const arr = [...prev];
      const n = arr[dragging.idx];
      const newStart = Math.max(0, xToTime(x - dragging.offsetX));
      const newPitch = yToPitch(y - dragging.offsetY);
      const dur = n.end - n.start;
      arr[dragging.idx] = { ...n, start: newStart, end: newStart + dur, midi: newPitch, freq: 440 * Math.pow(2, (newPitch - 69) / 12) };
      return arr;
    });
  };

  const onMouseUp = () => setDragging(null);

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const idx = findNote(x, y);
    if (idx >= 0) setNotes((prev) => prev.filter((_, i) => i !== idx));
  };

  const play = () => {
    const eng = getEngine();
    if (!eng || notes.length === 0) return;
    stopRef.current?.();
    stopRef.current = playSynthLive(eng.ctx, notes);
  };
  const stop = () => { stopRef.current?.(); stopRef.current = null; };

  const exportMidi = () => {
    if (notes.length === 0) return;
    downloadBlob(notesToMidi(notes), "piano-roll.mid");
  };
  const exportWav = async () => {
    if (notes.length === 0) return;
    const buf = await renderSynth(notes);
    downloadBlob(audioBufferToWav(buf), "piano-roll.wav");
  };
  const saveAsAsset = async () => {
    if (notes.length === 0) return;
    await saveAsset({
      id: Math.random().toString(36).slice(2, 10),
      name: `Piano roll · ${notes.length} notes`,
      type: "midi",
      data: notes,
      createdAt: Date.now(),
    });
    setAssetStatus("Saved to Assets — insert it into any project from the Assets tab.");
  };

  return (
    <div className="max-w-5xl space-y-4">
      <h2 className="text-lg font-semibold">MIDI Piano Roll</h2>
      <p className="text-xs text-[#8a90a2]">Click empty space to add a note, drag to move, right-click to delete. Snaps by time/pitch grid.</p>
      <div className="flex gap-2 items-center">
        <label className="text-xs flex items-center gap-1">
          Duration(s)
          <input type="number" min={1} max={60} value={duration} onChange={(e) => setDuration(parseInt(e.target.value) || 8)} className="w-16 bg-[#0b0d12] border border-white/10 rounded px-1" />
        </label>
        <button onClick={play} className="px-3 py-1.5 rounded-md bg-[#2dd4bf] text-black text-sm">Play</button>
        <button onClick={stop} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">Stop</button>
        <button onClick={exportMidi} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">Export MIDI</button>
        <button onClick={exportWav} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">Export WAV</button>
        <button onClick={saveAsAsset} className="px-3 py-1.5 rounded-md bg-[#7c5cff] text-sm">Save as asset</button>
        <button onClick={() => setNotes([])} className="px-3 py-1.5 rounded-md bg-red-500/20 text-red-300 text-sm">Clear</button>
      </div>
      <div className="overflow-auto scrollbar border border-white/5 rounded-lg bg-[#0b0d12]">
        <canvas
          ref={canvasRef}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={onMouseUp}
          onContextMenu={onContextMenu}
          style={{ cursor: "crosshair" }}
        />
      </div>
      <div className="text-xs text-[#8a90a2]">{notes.length} notes {assetStatus && <span className="text-[#5eead4]">· {assetStatus}</span>}</div>
    </div>
  );
}
