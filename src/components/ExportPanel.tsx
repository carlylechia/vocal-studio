"use client";
import { useState } from "react";
import type { Track, MasterSettings } from "@/lib/audio/engine";
import { renderMix, audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { encodeMp3 } from "@/lib/export/mp3";
import { makeBundle } from "@/lib/export/zip";
import { trimBuffer } from "@/lib/audio/edit";
import { IconDownload, IconWave, IconFolder } from "./icons";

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

  const clip = (t: Track & { buffer: AudioBuffer }) => {
    const s = t.offset ?? 0;
    const e = t.trimEnd ?? t.buffer.duration;
    return s > 0.001 || e < t.buffer.duration - 0.001 ? trimBuffer(t.buffer, s, e) : t.buffer;
  };

  const run = async (mode: "wav" | "mp3" | "bundle", scope: "full" | "acapella" = "full") => {
    setBusy(true);
    setStatus("Rendering mix…");
    setProgress(0.02);
    try {
      const base = scope === "acapella" ? tracks.filter((t) => t.kind === "vocal") : tracks;
      const playable = base.filter((t) => t.buffer) as (Track & { buffer: AudioBuffer })[];
      if (playable.length === 0) throw new Error("No audio to export");
      const buf = await renderMix(playable, master);
      if (mode === "wav") {
        downloadBlob(audioBufferToWav(buf), scope === "acapella" ? "acapella.wav" : "mix.wav");
        setStatus("WAV downloaded.");
        setProgress(1);
      } else if (mode === "mp3") {
        setStatus("Encoding MP3 (ffmpeg.wasm)…");
        const wav = audioBufferToWav(buf);
        const mp3 = await encodeMp3(wav, (p) => setProgress(0.1 + p * 0.9));
        downloadBlob(mp3, scope === "acapella" ? "acapella.mp3" : "mix.mp3");
        setStatus("MP3 downloaded.");
        setProgress(1);
      } else {
        setStatus("Encoding master MP3…");
        const wav = audioBufferToWav(buf);
        const mp3 = await encodeMp3(wav, (p) => setProgress(0.1 + p * 0.5));
        const files: { name: string; blob: Blob }[] = [
          { name: "mix.wav", blob: wav },
          { name: "mix.mp3", blob: mp3 },
        ];
        setStatus("Bundling stems…");
        tracks.forEach((t, i) => {
          if (t.buffer) {
            const safe = t.name.replace(/[^a-z0-9\-_ ]/gi, "").trim() || `track_${i + 1}`;
            files.push({ name: `stem_${i + 1}_${safe}.wav`, blob: audioBufferToWav(clip(t as Track & { buffer: AudioBuffer })) });
          }
        });
        const zip = await makeBundle(files, (p) => setProgress(0.6 + p * 0.4));
        downloadBlob(zip, "techia-studio-bundle.zip");
        setStatus("Bundle downloaded.");
        setProgress(1);
      }
    } catch (e: any) {
      setStatus("Error: " + (e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const hasVocals = tracks.some((t) => t.kind === "vocal" && t.buffer);
  const empty = tracks.filter((t) => t.buffer).length === 0;

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <h2 className="text-base font-semibold tracking-tight">Export</h2>
        <p className="text-[11px] text-[#7f879b]">
          Rendered on your device with the master chain. Nothing is uploaded.
        </p>
      </div>

      <div className="grid sm:grid-cols-3 gap-2.5">
        {[
          { mode: "wav" as const, title: "WAV", desc: "Lossless 48 kHz / 16-bit", icon: <IconWave size={16} /> },
          { mode: "mp3" as const, title: "MP3", desc: "320 kbps, streaming ready", icon: <IconDownload size={16} /> },
          { mode: "bundle" as const, title: "Bundle", desc: "Master + every stem (ZIP)", icon: <IconFolder size={16} /> },
        ].map((o) => (
          <button
            key={o.mode}
            disabled={busy || empty}
            onClick={() => run(o.mode, "full")}
            className="panel-flat p-3 text-left hover:border-white/20 transition disabled:opacity-40 group"
          >
            <div className="text-[#b9a6ff] mb-1.5">{o.icon}</div>
            <div className="text-[13px] font-semibold">{o.title}</div>
            <div className="text-[10px] text-[#7f879b]">{o.desc}</div>
          </button>
        ))}
      </div>

      <div className="panel-flat p-3">
        <div className="text-[11px] uppercase tracking-wider text-[#7f879b] mb-2">Acapella (vocals only)</div>
        <div className="flex gap-2 flex-wrap">
          <button disabled={busy || !hasVocals} onClick={() => run("wav", "acapella")} className="btn btn-sm disabled:opacity-40">
            Acapella WAV
          </button>
          <button disabled={busy || !hasVocals} onClick={() => run("mp3", "acapella")} className="btn btn-sm disabled:opacity-40">
            Acapella MP3
          </button>
        </div>
      </div>

      {busy && (
        <div>
          <div className="flex justify-between text-[10px] text-[#8a90a2] mb-1 tabular">
            <span>{status}</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
          <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf] transition-all"
              style={{ width: `${Math.max(3, progress * 100)}%` }}
            />
          </div>
        </div>
      )}
      {!busy && status && <div className="text-[12px] text-[#5eead4]">{status}</div>}

      <p className="text-[10px] text-[#6f778b] leading-relaxed">
        MP3 uses ffmpeg.wasm locally — the first encode loads the engine once (~32 MB, cached afterwards).
      </p>
    </div>
  );
}
