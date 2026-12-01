"use client";
import { useState, useEffect } from "react";
import { Track } from "@/lib/audio/engine";
import { detectPitch, midiToName, type Note } from "@/lib/audio/pitch";
import { detectWithBasicPitch } from "@/lib/audio/basicPitch";
import { renderSynth, playSynthLive, notesToMidi, DEFAULT_SYNTH } from "@/lib/audio/synth";
import { audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { getEngine } from "@/lib/audio/engine";
import { hasKey, loadKeys, replicatePredict, hfInfer } from "@/lib/ai/keys";

export function VocalToMidi({ tracks }: { tracks: Track[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(tracks[0]?.id ?? null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [synthType, setSynthType] = useState<OscillatorType>("sawtooth");
  const [method, setMethod] = useState<"basic" | "yin">("basic");
  const stopRef = { current: null as null | (() => void) };
  const [sendStatus, setSendStatus] = useState("");
  const [consent, setConsent] = useState(false);
  const [timbreProvider, setTimbreProvider] = useState<"replicate" | "huggingface">("replicate");
  const [modelId, setModelId] = useState("");
  const [timbreStatus, setTimbreStatus] = useState("");
  const [timbreBusy, setTimbreBusy] = useState(false);

  useEffect(() => {
    try { setConsent(localStorage.getItem("vocal-studio:timbre-consent") === "1"); } catch {}
  }, []);
  const setConsentPersist = (v: boolean) => {
    setConsent(v);
    try { localStorage.setItem("vocal-studio:timbre-consent", v ? "1" : "0"); } catch {}
  };

  const convert = async () => {
    const t = tracks.find((x) => x.id === selectedId);
    if (!t?.buffer) return;
    setBusy(true);
    setNotes([]);
    try {
      if (method === "basic") {
        setStatus("Loading Basic Pitch model…");
        const bp = await detectWithBasicPitch(t.buffer!, (p) => setStatus(`Basic Pitch: ${Math.round(p * 100)}%`));
        if (bp && bp.length > 0) {
          setNotes(bp);
          setStatus(`Basic Pitch detected ${bp.length} notes.`);
          return;
        }
        setStatus("Basic Pitch unavailable/empty. Falling back to YIN…");
      }
      const n = detectPitch(t.buffer!);
      setNotes(n);
      setStatus(`YIN detected ${n.length} notes.`);
    } catch (e: any) {
      setStatus("Error: " + (e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const play = () => {
    const eng = getEngine();
    if (!eng || notes.length === 0) return;
    stopRef.current?.();
    stopRef.current = playSynthLive(eng.ctx, notes, { ...DEFAULT_SYNTH, waveform: synthType });
  };
  const stop = () => {
    stopRef.current?.();
    stopRef.current = null;
  };

  const exportMidi = () => {
    if (notes.length === 0) return;
    downloadBlob(notesToMidi(notes), "vocal-midi.mid");
  };

  const exportWav = async () => {
    if (notes.length === 0) return;
    setStatus("Rendering synth…");
    const buf = await renderSynth(notes, { ...DEFAULT_SYNTH, waveform: synthType });
    downloadBlob(audioBufferToWav(buf), "vocal-synth.wav");
    setStatus("Synth WAV downloaded.");
  };

  const sendToPianoRoll = () => {
    if (notes.length === 0) return;
    try {
      localStorage.setItem("piano-roll:import", JSON.stringify(notes));
      setSendStatus("Sent. Open the Piano Roll tab and click 'Import from Vocal→MIDI'.");
    } catch (e: any) {
      setSendStatus("Failed: " + (e?.message ?? e));
    }
  };

  const convertTimbre = async () => {
    const t = tracks.find((x) => x.id === selectedId);
    if (!t?.buffer) return;
    if (!consent) { setTimbreStatus("Explicit consent required before sending audio."); return; }
    setTimbreBusy(true);
    setTimbreStatus("Preparing audio…");
    try {
      const wav = audioBufferToWav(t.buffer);
      const arr = await wav.arrayBuffer();
      const b64 = btoa(String.fromCharCode(...new Uint8Array(arr)));
      const dataUri = `data:audio/wav;base64,${b64}`;
      let output: any;
      if (timbreProvider === "replicate") {
        output = await replicatePredict(
          modelId.trim(),
          { audio: dataUri },
          (s) => setTimbreStatus(`Replicate: ${s}`)
        );
      } else {
        const blob = new Blob([arr], { type: "audio/wav" });
        output = await hfInfer(modelId.trim(), blob, (s) => setTimbreStatus(`HF: ${s}`));
      }
      // output may be a URL or array of URLs
      const url = Array.isArray(output) ? output[0] : output;
      if (typeof url === "string" && url.startsWith("http")) {
        const r = await fetch(url);
        const blob = await r.blob();
        downloadBlob(blob, "voice-timbre.wav");
        setTimbreStatus("Converted audio downloaded.");
      } else if (output instanceof Blob) {
        downloadBlob(output, "voice-timbre.wav");
        setTimbreStatus("Converted audio downloaded.");
      } else {
        setTimbreStatus("Result: " + JSON.stringify(output).slice(0, 300));
      }
    } catch (e: any) {
      setTimbreStatus("Error: " + (e?.message ?? e));
    } finally {
      setTimbreBusy(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <h2 className="text-lg font-semibold">Vocal → Instrument (MIDI)</h2>
      <p className="text-xs text-[#8a90a2]">
        Detects pitch from a recorded take and converts it to notes, rendered through a synth. Free, runs in your browser. Quality depends on clean, monophonic vocals.
      </p>
      <div className="flex items-center gap-2">
        <select
          value={selectedId ?? ""}
          onChange={(e) => setSelectedId(e.target.value)}
          className="bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-sm"
        >
          {tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select
          value={method}
          onChange={(e) => setMethod(e.target.value as any)}
          className="bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-sm"
        >
          <option value="basic">Basic Pitch (AI, better)</option>
          <option value="yin">YIN (fast, local)</option>
        </select>
        <button
          onClick={convert}
          disabled={busy || !selectedId}
          className="px-4 py-2 rounded-md bg-[#7c5cff] hover:bg-[#6a4df0] disabled:opacity-50 text-sm"
        >
          {busy ? "Working…" : "Convert to MIDI"}
        </button>
        <select
          value={synthType}
          onChange={(e) => setSynthType(e.target.value as OscillatorType)}
          className="bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-sm"
        >
          <option value="sawtooth">Saw</option>
          <option value="square">Square</option>
          <option value="triangle">Triangle</option>
          <option value="sine">Sine</option>
        </select>
      </div>
      {notes.length > 0 && (
        <>
          <div className="flex gap-2">
            <button onClick={play} className="px-3 py-1.5 rounded-md bg-[#2dd4bf] text-black text-sm">
              Play synth
            </button>
            <button onClick={stop} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">
              Stop
            </button>
            <button onClick={exportMidi} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">
              Export MIDI
            </button>
            <button onClick={exportWav} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">
              Export synth WAV
            </button>
            <button onClick={sendToPianoRoll} className="px-3 py-1.5 rounded-md bg-[#7c5cff] text-sm">
              Send to Piano Roll
            </button>
          </div>
          <div className="max-h-64 overflow-y-auto scrollbar bg-[#141821] rounded-lg p-3 border border-white/5">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[#8a90a2]">
                  <th className="text-left">Note</th>
                  <th className="text-left">MIDI</th>
                  <th className="text-left">Start</th>
                  <th className="text-left">End</th>
                </tr>
              </thead>
              <tbody>
                {notes.map((n, i) => (
                  <tr key={i}>
                    <td>{midiToName(n.midi)}</td>
                    <td>{n.midi}</td>
                    <td>{n.start.toFixed(2)}s</td>
                    <td>{n.end.toFixed(2)}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="text-sm text-[#8a90a2]">{status}</div>
      {sendStatus && <div className="text-xs text-[#5eead4]">{sendStatus}</div>}

      <div className="bg-[#141821] rounded-lg p-4 border border-white/5 space-y-2">
        <div className="text-sm font-medium">Voice → Instrument (timbre conversion)</div>
        <p className="text-xs text-[#8a90a2]">
          Converts your vocal take into another instrument timbre via a third-party model. Your audio leaves this device. Gated behind explicit consent.
        </p>
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" checked={consent} onChange={(e) => setConsentPersist(e.target.checked)} className="mt-0.5" />
          <span>I consent to sending my vocal audio to the selected provider for timbre conversion.</span>
        </label>
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={timbreProvider}
            onChange={(e) => setTimbreProvider(e.target.value as any)}
            className="bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-sm"
          >
            <option value="replicate">Replicate</option>
            <option value="huggingface">Hugging Face</option>
          </select>
          <input
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            placeholder={timbreProvider === "replicate" ? "replicate model version id" : "hf model id"}
            className="flex-1 min-w-[220px] bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-sm"
          />
          <button
            onClick={convertTimbre}
            disabled={timbreBusy || !consent || !modelId.trim() || !selectedId}
            className="px-4 py-2 rounded-md bg-[#7c5cff] hover:bg-[#6a4df0] disabled:opacity-50 text-sm"
          >
            {timbreBusy ? "Working…" : "Convert timbre"}
          </button>
        </div>
        <div className="text-xs text-[#8a90a2]">
          Keys: {timbreProvider === "replicate" ? (hasKey("replicate") ? "✓ Replicate" : "✗ Replicate (add in Settings)") : (hasKey("huggingface") ? "✓ HF" : "✗ HF (add in Settings)")}
        </div>
        {timbreStatus && <div className="text-xs text-[#5eead4]">{timbreStatus}</div>}
      </div>
    </div>
  );
}