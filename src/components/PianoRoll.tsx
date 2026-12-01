"use client";
import { useEffect, useRef, useState, useCallback } from "react";
import type { Note } from "@/lib/audio/pitch";
import { renderSynth, playSynthLive, notesToMidi } from "@/lib/audio/synth";
import { audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { getEngine } from "@/lib/audio/engine";
import { saveAsset } from "@/lib/storage/assets";

const MIN_MIDI = 36;
const MAX_MIDI = 96;
const PX_PER_SEC = 72;
const PX_PER_NOTE = 11;
const NOTE_LENS = [0.125, 0.25, 0.5, 1, 2];

const KEY_MAP: Record<string, number> = {
  z: 0, s: 1, x: 2, d: 3, c: 4, v: 5, g: 6, b: 7, h: 8, n: 9, j: 10, m: 11,
  q: 12, "2": 13, w: 14, "3": 15, e: 16, r: 17, "5": 18, t: 19, "6": 20, y: 21, "7": 22, u: 23,
};

function midiName(m: number) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return names[m % 12] + (Math.floor(m / 12) - 1);
}

export function PianoRoll() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [dragging, setDragging] = useState<{ idx: number; offsetX: number; offsetY: number } | null>(null);
  const [duration, setDuration] = useState(8);
  const [assetStatus, setAssetStatus] = useState("");
  const stopRef = useRef<(() => void) | null>(null);

  const [octave, setOctave] = useState(4);
  const [noteLen, setNoteLen] = useState(0.25);
  const [recordMode, setRecordMode] = useState(false);
  const [sustain, setSustain] = useState(false);
  const [pressed, setPressed] = useState<Set<number>>(new Set());
  const [hoverPitch, setHoverPitch] = useState<number | null>(null);
  const [cursorTime, setCursorTime] = useState(0);
  const [previewOnHover, setPreviewOnHover] = useState(true);

  const cursorRef = useRef(cursorTime);
  useEffect(() => { cursorRef.current = cursorTime; }, [cursorTime]);

  const voicesRef = useRef<Map<number, { osc: OscillatorNode; gain: GainNode }>>(new Map());
  const engineRef = useRef<ReturnType<typeof getEngine>>(null);

  const pitchToY = (midi: number) => (MAX_MIDI - midi) * PX_PER_NOTE;
  const timeToX = (t: number) => t * PX_PER_SEC;
  const xToTime = (x: number) => Math.max(0, x / PX_PER_SEC);
  const yToPitch = (y: number) => Math.max(MIN_MIDI, Math.min(MAX_MIDI, MAX_MIDI - Math.floor(y / PX_PER_NOTE)));

  const ensureEngine = () => {
    if (!engineRef.current) engineRef.current = getEngine();
    engineRef.current?.resume();
    return engineRef.current;
  };

  const startVoice = useCallback((midi: number) => {
    const eng = ensureEngine();
    if (!eng) return;
    if (voicesRef.current.has(midi)) return;
    const osc = eng.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
    const g = eng.ctx.createGain();
    g.gain.setValueAtTime(0, eng.ctx.currentTime);
    g.gain.linearRampToValueAtTime(0.25, eng.ctx.currentTime + 0.008);
    osc.connect(g);
    g.connect(eng.ctx.destination);
    osc.start();
    voicesRef.current.set(midi, { osc, gain: g });
    setPressed((p) => new Set(p).add(midi));
  }, []);

  const stopVoice = useCallback((midi: number) => {
    const v = voicesRef.current.get(midi);
    if (!v) return;
    const eng = engineRef.current;
    if (eng) {
      v.gain.gain.cancelScheduledValues(eng.ctx.currentTime);
      v.gain.gain.linearRampToValueAtTime(0, eng.ctx.currentTime + 0.08);
      try { v.osc.stop(eng.ctx.currentTime + 0.1); } catch {}
    }
    voicesRef.current.delete(midi);
    if (!sustain) setPressed((p) => { const n = new Set(p); n.delete(midi); return n; });
  }, [sustain]);

  const playNoteOnce = useCallback((midi: number, dur = 0.18) => {
    const eng = ensureEngine();
    if (!eng) return;
    const osc = eng.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
    const g = eng.ctx.createGain();
    const t0 = eng.ctx.currentTime;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.28, t0 + 0.008);
    g.gain.linearRampToValueAtTime(0, t0 + dur);
    osc.connect(g);
    g.connect(eng.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }, []);

  const lastHoverRef = useRef(0);
  const hoverPlay = useCallback((midi: number | null) => {
    setHoverPitch(midi);
    if (!previewOnHover || midi == null) return;
    const now = performance.now();
    if (now - lastHoverRef.current < 90) return;
    lastHoverRef.current = now;
    playNoteOnce(midi, 0.12);
  }, [previewOnHover, playNoteOnce]);

  const draw = useCallback(() => {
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
      const isBlack = [1, 3, 6, 8, 10].includes(m % 12);
      if (isBlack) {
        ctx.fillStyle = "rgba(255,255,255,0.025)";
        ctx.fillRect(0, y, w, PX_PER_NOTE);
      }
      ctx.strokeStyle = "#1b2030";
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      if (m % 12 === 0) {
        ctx.fillStyle = "#8a90a2";
        ctx.font = "9px sans-serif";
        ctx.fillText(midiName(m), 2, y + 9);
      }
    }
    if (hoverPitch != null) {
      const y = pitchToY(hoverPitch);
      ctx.fillStyle = "rgba(45,212,191,0.18)";
      ctx.fillRect(0, y, w, PX_PER_NOTE);
    }
    pressed.forEach((m) => {
      const y = pitchToY(m);
      ctx.fillStyle = "rgba(124,92,255,0.35)";
      ctx.fillRect(0, y, w, PX_PER_NOTE);
    });
    notes.forEach((n) => {
      const x = timeToX(n.start);
      const y = pitchToY(n.midi);
      const nw = Math.max(4, timeToX(n.end - n.start));
      const active = pressed.has(n.midi);
      ctx.fillStyle = active ? "#2dd4bf" : "#7c5cff";
      ctx.fillRect(x, y, nw, PX_PER_NOTE);
      ctx.strokeStyle = "#0b0d12";
      ctx.strokeRect(x, y, nw, PX_PER_NOTE);
    });
    const cx = timeToX(cursorTime);
    ctx.strokeStyle = "#2dd4bf";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, h);
    ctx.stroke();
    ctx.lineWidth = 1;
  }, [notes, duration, hoverPitch, pressed, cursorTime]);

  useEffect(() => { draw(); }, [draw]);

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
      const end = start + noteLen;
      setNotes((prev) => [...prev, { midi: pitch, start, end, freq: 440 * Math.pow(2, (pitch - 69) / 12) }]);
      playNoteOnce(pitch, 0.18);
    }
  };

  const onMouseMove = (e: React.MouseEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    hoverPlay(yToPitch(y));
    if (!dragging) return;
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
  const onMouseLeave = () => { setHoverPitch(null); };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const idx = findNote(x, y);
    if (idx >= 0) setNotes((prev) => prev.filter((_, i) => i !== idx));
  };

  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
    };
    const onDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (e.key === "Escape") { setPressed(new Set()); voicesRef.current.forEach((_, m) => stopVoice(m)); return; }
      if (e.key === "[") { setOctave((o) => Math.max(1, o - 1)); e.preventDefault(); return; }
      if (e.key === "]") { setOctave((o) => Math.min(7, o + 1)); e.preventDefault(); return; }
      if (e.key === " ") { e.preventDefault(); setSustain((s) => !s); return; }
      const low = e.key.toLowerCase();
      if (KEY_MAP[low] == null) return;
      e.preventDefault();
      if (e.repeat) return;
      const noteMidi = (octave + 1) * 12 + KEY_MAP[low];
      const clamped = Math.max(MIN_MIDI, Math.min(MAX_MIDI, noteMidi));
      startVoice(clamped);
      if (recordMode) {
        const start = cursorRef.current;
        const end = start + noteLen;
        setNotes((prev) => [...prev, { midi: clamped, start, end, freq: 440 * Math.pow(2, (clamped - 69) / 12) }]);
        setCursorTime(end);
        cursorRef.current = end;
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const low = e.key.toLowerCase();
      if (KEY_MAP[low] == null) return;
      const noteMidi = (octave + 1) * 12 + KEY_MAP[low];
      const clamped = Math.max(MIN_MIDI, Math.min(MAX_MIDI, noteMidi));
      if (!sustain) stopVoice(clamped);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, [octave, recordMode, noteLen, sustain, startVoice, stopVoice]);

  useEffect(() => {
    if (sustain) return;
    voicesRef.current.forEach((_, m) => {
      if (!pressed.has(m)) stopVoice(m);
    });
  }, [sustain]);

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

  const whiteKeys: number[] = [];
  const blackKeys: number[] = [];
  for (let m = (octave + 1) * 12; m < (octave + 3) * 12; m++) {
    if ([1, 3, 6, 8, 10].includes(m % 12)) blackKeys.push(m);
    else whiteKeys.push(m);
  }

  const pressKey = (m: number) => {
    startVoice(m);
    if (recordMode) {
      const start = cursorRef.current;
      const end = start + noteLen;
      setNotes((prev) => [...prev, { midi: m, start, end, freq: 440 * Math.pow(2, (m - 69) / 12) }]);
      setCursorTime(end);
      cursorRef.current = end;
    }
  };
  const releaseKey = (m: number) => { if (!sustain) stopVoice(m); };

  return (
    <div className="max-w-5xl space-y-4">
      <h2 className="text-lg font-semibold">MIDI Piano Roll</h2>
      <p className="text-xs text-[#8a90a2]">
        Click the grid to place a note (it auditions). Drag to move, right-click to delete. Use the on-screen keyboard or your computer keyboard to test ideas before committing — toggle <strong>Record</strong> to write key presses into the roll.
      </p>

      <div className="bg-[#0b0d12] border border-white/5 rounded-lg p-2 select-none">
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <label className="text-xs flex items-center gap-1">
            Octave
            <button onClick={() => setOctave((o) => Math.max(1, o - 1))} className="px-2 py-0.5 rounded bg-white/5 text-xs">−</button>
            <span className="w-6 text-center">{octave}</span>
            <button onClick={() => setOctave((o) => Math.min(7, o + 1))} className="px-2 py-0.5 rounded bg-white/5 text-xs">+</button>
          </label>
          <label className="text-xs flex items-center gap-1">
            Note length
            <select value={noteLen} onChange={(e) => setNoteLen(parseFloat(e.target.value))} className="bg-[#0b0d12] border border-white/10 rounded px-1 text-xs">
              {NOTE_LENS.map((l) => <option key={l} value={l}>{l}s</option>)}
            </select>
          </label>
          <label className="text-xs flex items-center gap-2">
            <input type="checkbox" checked={recordMode} onChange={(e) => setRecordMode(e.target.checked)} />
            Record key presses
          </label>
          <label className="text-xs flex items-center gap-2">
            <input type="checkbox" checked={sustain} onChange={(e) => setSustain(e.target.checked)} />
            Sustain (Space)
          </label>
          <label className="text-xs flex items-center gap-2">
            <input type="checkbox" checked={previewOnHover} onChange={(e) => setPreviewOnHover(e.target.checked)} />
            Preview on hover
          </label>
          <span className="text-[10px] text-[#6f778b]">cursor {cursorTime.toFixed(2)}s · keys Z…M / Q…U · [ ] octave</span>
        </div>
        <div className="relative h-24">
          <div className="flex absolute inset-0">
            {whiteKeys.map((m) => (
              <button
                key={m}
                onMouseDown={() => pressKey(m)}
                onMouseUp={() => releaseKey(m)}
                onMouseLeave={() => releaseKey(m)}
                className={`flex-1 border border-white/10 rounded-sm text-[9px] flex items-end justify-center pb-1 transition ${
                  pressed.has(m) ? "bg-[#7c5cff] text-white" : "bg-white text-black hover:bg-[#e6e8ef]"
                }`}
              >
                {midiName(m)}
              </button>
            ))}
          </div>
          <div className="absolute inset-0 flex pointer-events-none">
            {Array.from({ length: (octave + 3) * 12 - (octave + 1) * 12 }).map((_, i) => {
              const m = (octave + 1) * 12 + i;
              if (![1, 3, 6, 8, 10].includes(m % 12)) return <div key={m} className="flex-1" />;
              return (
                <div key={m} className="flex-1 relative">
                  <button
                    onMouseDown={() => pressKey(m)}
                    onMouseUp={() => releaseKey(m)}
                    onMouseLeave={() => releaseKey(m)}
                    className={`absolute top-0 left-1/2 -translate-x-1/2 w-[60%] h-14 rounded-sm text-[8px] flex items-end justify-center pb-1 pointer-events-auto transition ${
                      pressed.has(m) ? "bg-[#2dd4bf] text-black" : "bg-[#1a1d26] text-[#e6e8ef] hover:bg-[#2a2f3d]"
                    }`}
                  >
                    {midiName(m)}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex gap-2 items-center flex-wrap">
        <label className="text-xs flex items-center gap-1">
          Duration(s)
          <input type="number" min={1} max={60} value={duration} onChange={(e) => setDuration(parseInt(e.target.value) || 8)} className="w-16 bg-[#0b0d12] border border-white/10 rounded px-1" />
        </label>
        <button onClick={play} className="px-3 py-1.5 rounded-md bg-[#2dd4bf] text-black text-sm">Play</button>
        <button onClick={stop} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">Stop</button>
        <button onClick={exportMidi} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">Export MIDI</button>
        <button onClick={exportWav} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">Export WAV</button>
        <button onClick={saveAsAsset} className="px-3 py-1.5 rounded-md bg-[#7c5cff] text-sm">Save as asset</button>
        <button
          onClick={() => {
            try {
              const raw = localStorage.getItem("piano-roll:import");
              if (!raw) { setAssetStatus("No Vocal→MIDI data found. Convert in Vocal → MIDI tab first."); return; }
              const imp = JSON.parse(raw);
              if (Array.isArray(imp)) { setNotes(imp); setAssetStatus(`Imported ${imp.length} notes from Vocal→MIDI.`); }
            } catch (e: any) { setAssetStatus("Import failed: " + (e?.message ?? e)); }
          }}
          className="px-3 py-1.5 rounded-md bg-white/5 text-sm"
        >
          Import from Vocal→MIDI
        </button>
        <button onClick={() => { setNotes([]); setCursorTime(0); cursorRef.current = 0; }} className="px-3 py-1.5 rounded-md bg-red-500/20 text-red-300 text-sm">Clear</button>
        <button onClick={() => { setCursorTime(0); cursorRef.current = 0; }} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">Reset cursor</button>
      </div>

      <div className="overflow-auto scrollbar border border-white/5 rounded-lg bg-[#0b0d12]">
        <canvas
          ref={canvasRef}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={onMouseUp}
          onMouseLeave={onMouseLeave}
          onContextMenu={onContextMenu}
          style={{ cursor: "crosshair" }}
        />
      </div>
      <div className="text-xs text-[#8a90a2]">{notes.length} notes · hover previews the row · right-click note to delete {assetStatus && <span className="text-[#5eead4]">· {assetStatus}</span>}</div>
    </div>
  );
}
