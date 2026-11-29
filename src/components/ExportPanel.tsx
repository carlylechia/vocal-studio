"use client";
import { useState } from "react";
import { Track } from "@/lib/audio/engine";
import { MasterSettings } from "@/lib/audio/engine";
import { renderMix, audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { encodeMp3 } from "@/lib/export/mp3";
import { makeBundle } from "@/lib/export/zip";

export function ExportPanel({
  tracks,
  master,
}: {
  tracks: Track[];
  master: MasterSettings;
  onWav: () => void;
}) {
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);

  const run = async (mode: "wav" | "mp3" | "bundle", scope: "full" | "acapella" = "full") => {
    setBusy(true);
    setStatus("Rendering mix…");
    setProgress(0);
    try {
      const base = scope === "acapella" ? tracks.filter((t) => t.kind === "vocal") : tracks;
      const playable = base.filter((t) => t.buffer) as (Track & { buffer: AudioBuffer })[];
      const buf = await renderMix(playable, master);
      if (mode === "wav") {
        downloadBlob(audioBufferToWav(buf), scope === "acapella" ? "acapella.wav" : "mix.wav");
        setStatus("WAV downloaded.");
      } else if (mode === "mp3") {
        setStatus("Encoding MP3…");
        const wav = audioBufferToWav(buf);
        const mp3 = await encodeMp3(wav, (p) => setProgress(p));
        downloadBlob(mp3, scope === "acapella" ? "acapella.mp3" : "mix.mp3");
        setStatus("MP3 downloaded.");
      } else {
        setStatus("Building bundle…");
        const wav = audioBufferToWav(buf);
        const mp3 = await encodeMp3(wav, (p) => setProgress(p * 0.5));
        const files: { name: string; blob: Blob }[] = [
          { name: "mix.wav", blob: wav },
          { name: "mix.mp3", blob: mp3 },
        ];
        tracks.forEach((t, i) => {
          if (t.buffer) files.push({ name: `stem_${i + 1}_${t.name}.wav`, blob: audioBufferToWav(t.buffer) });
        });
        const zip = await makeBundle(files, (p) => setProgress(0.5 + p * 0.5));
        downloadBlob(zip, "vocal-studio-bundle.zip");
        setStatus("Bundle downloaded.");
      }
    } catch (e: any) {
      setStatus("Error: " + (e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-xl space-y-4">
      <h2 className="text-lg font-semibold">Export</h2>
      <div className="flex gap-2 flex-wrap">
        <button
          disabled={busy || tracks.length === 0}
          onClick={() => run("wav", "full")}
          className="px-4 py-2 rounded-md bg-[#1b2030] hover:bg-[#232940] border border-white/10 disabled:opacity-50"
        >
          Download WAV
        </button>
        <button
          disabled={busy || tracks.length === 0}
          onClick={() => run("mp3", "full")}
          className="px-4 py-2 rounded-md bg-[#7c5cff] hover:bg-[#6a4df0] disabled:opacity-50"
        >
          Download MP3
        </button>
        <button
          disabled={busy || tracks.length === 0}
          onClick={() => run("bundle", "full")}
          className="px-4 py-2 rounded-md bg-[#2dd4bf] text-black hover:opacity-90 disabled:opacity-50"
        >
          Download Bundle (ZIP)
        </button>
      </div>
      <div className="text-xs uppercase tracking-wide text-[#8a90a2] mt-2">Acapella output (vocals only)</div>
      <div className="flex gap-2 flex-wrap">
        <button disabled={busy || tracks.filter(t=>t.kind==="vocal" && t.buffer).length===0} onClick={() => run("wav","acapella")} className="px-4 py-2 rounded-md bg-[#1b2030] hover:bg-[#232940] border border-white/10 disabled:opacity-50">Acapella WAV</button>
        <button disabled={busy || tracks.filter(t=>t.kind==="vocal" && t.buffer).length===0} onClick={() => run("mp3","acapella")} className="px-4 py-2 rounded-md bg-[#7c5cff] hover:bg-[#6a4df0] disabled:opacity-50">Acapella MP3</button>
      </div>
      {busy && (
        <div className="h-2 bg-[#1b2030] rounded-full overflow-hidden">
          <div className="h-full bg-[#7c5cff]" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      <div className="text-sm text-[#8a90a2]">{status}</div>
      <p className="text-xs text-[#8a90a2]">
        MP3 encoding uses ffmpeg.wasm in your browser (first run downloads ~30MB core). Bundle includes mix, master MP3, and per-track stems.
      </p>
    </div>
  );
}
