"use client";
import { useState } from "react";
import { Track } from "@/lib/audio/engine";
import { detectDrums, renderDrums, type DrumHit } from "@/lib/audio/drums";
import { audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { saveAsset } from "@/lib/storage/assets";
import { hasKey, loadKeys, replicatePredict, hfInfer } from "@/lib/ai/keys";

export function BeatboxToDrums({ tracks }: { tracks: Track[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(tracks[0]?.id ?? null);
  const [hits, setHits] = useState<DrumHit[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiProvider, setAiProvider] = useState<"replicate" | "huggingface">("replicate");
  const [aiModel, setAiModel] = useState("");
  const [aiStatus, setAiStatus] = useState("");
  const [aiBusy, setAiBusy] = useState(false);

  const convert = () => {
    const t = tracks.find((x) => x.id === selectedId);
    if (!t?.buffer) return;
    setBusy(true);
    setStatus("Detecting onsets…");
    setTimeout(() => {
      try {
        const h = detectDrums(t.buffer!);
        setHits(h);
        setStatus(`Detected ${h.length} hits.`);
      } catch (e: any) {
        setStatus("Error: " + (e?.message ?? e));
      } finally {
        setBusy(false);
      }
    }, 10);
  };

  const convertAi = async () => {
    const t = tracks.find((x) => x.id === selectedId);
    if (!t?.buffer) return;
    if (!aiModel.trim()) { setAiStatus("Enter a model id."); return; }
    setAiBusy(true);
    setAiStatus("Preparing audio…");
    try {
      const wav = audioBufferToWav(t.buffer);
      const arr = await wav.arrayBuffer();
      const b64 = btoa(String.fromCharCode(...new Uint8Array(arr)));
      const dataUri = `data:audio/wav;base64,${b64}`;
      let output: any;
      if (aiProvider === "replicate") {
        output = await replicatePredict(aiModel.trim(), { audio: dataUri }, (s) => setAiStatus(`Replicate: ${s}`));
      } else {
        const blob = new Blob([arr], { type: "audio/wav" });
        output = await hfInfer(aiModel.trim(), blob, (s) => setAiStatus(`HF: ${s}`));
      }
      const url = Array.isArray(output) ? output[0] : output;
      if (typeof url === "string" && url.startsWith("http")) {
        const r = await fetch(url);
        const blob = await r.blob();
        downloadBlob(blob, "ai-drums.wav");
        setAiStatus("AI drum audio downloaded.");
      } else if (output instanceof Blob) {
        downloadBlob(output, "ai-drums.wav");
        setAiStatus("AI drum audio downloaded.");
      } else {
        setAiStatus("Result: " + JSON.stringify(output).slice(0, 300));
      }
    } catch (e: any) {
      setAiStatus("Error: " + (e?.message ?? e));
    } finally {
      setAiBusy(false);
    }
  };

  const saveAsAsset = async () => {
    if (hits.length === 0) return;
    await saveAsset({
      id: Math.random().toString(36).slice(2, 10),
      name: `Drum pattern · ${hits.length} hits`,
      type: "drums",
      data: hits,
      createdAt: Date.now(),
    });
    setStatus("Saved to Assets — insert it into any project from the Assets tab.");
  };

  const exportWav = async () => {
    const t = tracks.find((x) => x.id === selectedId);
    if (!t?.buffer || hits.length === 0) return;
    setStatus("Rendering drums…");
    const buf = await renderDrums(hits, t.buffer.duration);
    downloadBlob(audioBufferToWav(buf), "beatbox-drums.wav");
    setStatus("Drum WAV downloaded.");
  };

  return (
    <div className="max-w-2xl space-y-4">
      <h2 className="text-lg font-semibold">Beatbox → Drums</h2>
      <p className="text-xs text-[#8a90a2]">
        Detects onsets in a beatbox take and maps them to kick/snare/hat by spectral brightness, then renders a drum track. Free, in-browser.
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
        <button
          onClick={convert}
          disabled={busy || !selectedId}
          className="px-4 py-2 rounded-md bg-[#7c5cff] hover:bg-[#6a4df0] disabled:opacity-50 text-sm"
        >
          {busy ? "Working…" : "Convert to Drums"}
        </button>
        <button
          onClick={exportWav}
          disabled={hits.length === 0}
          className="px-4 py-2 rounded-md bg-[#2dd4bf] text-black text-sm disabled:opacity-50"
        >
          Export drum WAV
        </button>
        <button
          onClick={saveAsAsset}
          disabled={hits.length === 0}
          className="px-4 py-2 rounded-md bg-[#7c5cff] text-sm disabled:opacity-50"
        >
          Save as asset
        </button>
      </div>
      {hits.length > 0 && (
        <div className="max-h-64 overflow-y-auto scrollbar bg-[#141821] rounded-lg p-3 border border-white/5">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[#8a90a2]">
                <th className="text-left">Time</th>
                <th className="text-left">Type</th>
              </tr>
            </thead>
            <tbody>
              {hits.map((h, i) => (
                <tr key={i}>
                  <td>{h.time.toFixed(2)}s</td>
                  <td>{h.type}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="text-sm text-[#8a90a2]">{status}</div>

      <div className="bg-[#141821] rounded-lg p-4 border border-white/5 space-y-2">
        <div className="text-sm font-medium">AI drum conversion (via your Replicate/HF key)</div>
        <p className="text-xs text-[#8a90a2]">
          Optional higher-quality drum transcription using a model you choose. Your audio leaves this device.
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={aiProvider}
            onChange={(e) => setAiProvider(e.target.value as any)}
            className="bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-sm"
          >
            <option value="replicate">Replicate</option>
            <option value="huggingface">Hugging Face</option>
          </select>
          <input
            value={aiModel}
            onChange={(e) => setAiModel(e.target.value)}
            placeholder={aiProvider === "replicate" ? "replicate model version id" : "hf model id"}
            className="flex-1 min-w-[220px] bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-sm"
          />
          <button
            onClick={convertAi}
            disabled={aiBusy || !aiModel.trim() || !selectedId}
            className="px-4 py-2 rounded-md bg-[#7c5cff] hover:bg-[#6a4df0] disabled:opacity-50 text-sm"
          >
            {aiBusy ? "Working…" : "Convert with AI"}
          </button>
        </div>
        <div className="text-xs text-[#8a90a2]">
          Keys: {aiProvider === "replicate" ? (hasKey("replicate") ? "✓ Replicate" : "✗ Replicate (add in Settings)") : (hasKey("huggingface") ? "✓ HF" : "✗ HF (add in Settings)")}
        </div>
        {aiStatus && <div className="text-xs text-[#5eead4]">{aiStatus}</div>}
      </div>
    </div>
  );
}
