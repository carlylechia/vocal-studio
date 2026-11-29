"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getEngine, type AudioEngine, type Track, type MasterSettings, DEFAULT_MASTER } from "@/lib/audio/engine";
import { MicRecorder } from "@/lib/audio/recorder";
import { renderMix, audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { loadKeys } from "@/lib/ai/keys";
import { TrackList } from "./TrackList";
import { Transport } from "./Transport";
import { Mixer } from "./Mixer";
import { MasterPanel } from "./MasterPanel";
import { ExportPanel } from "./ExportPanel";
import { AcapellaPanel } from "./AcapellaPanel";
import { VocalToMidi } from "./VocalToMidi";
import { BeatboxToDrums } from "./BeatboxToDrums";
import { AIPanel } from "./AIPanel";
import { CoachTips } from "./CoachTips";
import { SettingsModal } from "./SettingsModal";

const COLORS = ["#7c5cff", "#2dd4bf", "#ff5c7a", "#f59e0b", "#3ddc97", "#60a5fa", "#f472b6"];

function newId() {
  return Math.random().toString(36).slice(2, 10);
}

export default function Studio() {
  const engineRef = useRef<AudioEngine | null>(null);
  const recorderRef = useRef<MicRecorder | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [master, setMaster] = useState<MasterSettings>(DEFAULT_MASTER);
  const [tab, setTab] = useState<"tracks" | "mixer" | "master" | "export" | "acapella" | "midi" | "drums" | "ai">("tracks");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [level, setLevel] = useState(0);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const playStartRef = useRef(0);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const eng = getEngine();
    if (!eng) return;
    engineRef.current = eng;
    recorderRef.current = new MicRecorder(eng.ctx);
    recorderRef.current.onStop = async (blob, dur) => {
      const buf = await recorderRef.current!.blobToBuffer(blob, engineRef.current!.ctx);
      const t: Track = {
        id: newId(),
        name: `Take ${tracks.length + 1}`,
        buffer: buf,
        gain: 1,
        pan: 0,
        mute: false,
        solo: false,
        eqLow: 0,
        eqMid: 0,
        eqHigh: 0,
        recordedAt: Date.now(),
        color: COLORS[tracks.length % COLORS.length],
      };
      setTracks((prev) => [...prev, t]);
      engineRef.current!.createTrackGraph(t);
      setIsRecording(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isRecording) return;
    const iv = setInterval(() => setLevel(recorderRef.current?.getLevel() ?? 0), 50);
    return () => clearInterval(iv);
  }, [isRecording]);

  const toggleRecord = useCallback(async () => {
    await engineRef.current?.resume();
    if (isRecording) {
      recorderRef.current?.stop();
    } else {
      setIsRecording(true);
      await recorderRef.current?.start();
    }
  }, [isRecording]);

  const play = useCallback(async () => {
    await engineRef.current?.resume();
    // stop existing
    sourcesRef.current.forEach((s) => {
      try {
        s.stop();
      } catch {}
    });
    sourcesRef.current = [];
    const ctx = engineRef.current!.ctx;
    const anySolo = tracks.some((t) => t.solo);
    const playable = tracks.filter((t) => t.buffer && !t.mute && !(anySolo && !t.solo));
    const start = ctx.currentTime + 0.05;
    playStartRef.current = start;
    for (const t of playable) {
      if (!t.buffer) continue;
      const src = engineRef.current!.playBuffer(t.buffer, t, start);
      sourcesRef.current.push(src);
    }
    setIsPlaying(true);
    const tick = () => {
      const now = ctx.currentTime;
      const elapsed = now - playStartRef.current;
      setPlayhead(Math.max(0, elapsed));
      if (elapsed < Math.max(...tracks.map((t) => t.buffer?.duration ?? 0), 0)) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        setIsPlaying(false);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [tracks]);

  const stop = useCallback(() => {
    sourcesRef.current.forEach((s) => {
      try {
        s.stop();
      } catch {}
    });
    sourcesRef.current = [];
    cancelAnimationFrame(rafRef.current);
    setIsPlaying(false);
    setPlayhead(0);
  }, []);

  const removeTrack = useCallback((id: string) => {
    engineRef.current?.removeTrack(id);
    setTracks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const updateTrack = useCallback((id: string, patch: Partial<Track>) => {
    setTracks((prev) =>
      prev.map((t) => {
        if (t.id !== id) return t;
        const next = { ...t, ...patch };
        engineRef.current?.updateTrack(next);
        return next;
      })
    );
  }, []);

  const renameTrack = useCallback((id: string, name: string) => updateTrack(id, { name }), [updateTrack]);

  const selected = tracks.find((t) => t.id === selectedId) ?? null;

  const exportWav = useCallback(async () => {
    const playable = tracks.filter((t) => t.buffer) as (Track & { buffer: AudioBuffer })[];
    const buf = await renderMix(playable, master);
    const wav = audioBufferToWav(buf);
    downloadBlob(wav, "mix.wav");
  }, [tracks, master]);

  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex items-center justify-between px-6 py-3 border-b border-white/5 bg-black/30 backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#7c5cff] to-[#2dd4bf] flex items-center justify-center font-bold text-black">
            VS
          </div>
          <div>
            <div className="font-semibold leading-tight">Vocal Studio</div>
            <div className="text-xs text-[#8a90a2]">
            Mouth → Master · free core, your API
            {typeof window !== "undefined" && (window as any).__TAURI__ ? " · Desktop" : ""}
          </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSettingsOpen(true)}
            className="px-3 py-1.5 text-sm rounded-md bg-[#1b2030] hover:bg-[#232940] border border-white/10"
          >
            ⚙ Settings / API keys
          </button>
        </div>
      </header>

      <Transport
        isRecording={isRecording}
        isPlaying={isPlaying}
        level={level}
        playhead={playhead}
        onRecord={toggleRecord}
        onPlay={play}
        onStop={stop}
        trackCount={tracks.length}
      />

      <div className="flex flex-1 min-h-0">
        <aside className="w-64 border-r border-white/5 bg-[#0f1219] p-3 overflow-y-auto scrollbar">
          <div className="text-xs uppercase tracking-wide text-[#8a90a2] mb-2">Workspace</div>
          {(
            [
              ["tracks", "Tracks"],
              ["mixer", "Mixer"],
              ["master", "Master"],
              ["export", "Export"],
              ["acapella", "Acapella"],
              ["midi", "Vocal→MIDI"],
              ["drums", "Beatbox→Drums"],
              ["ai", "AI Assist"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`w-full text-left px-3 py-2 rounded-md mb-1 text-sm ${
                tab === k ? "bg-[#7c5cff]/20 text-white" : "hover:bg-white/5 text-[#8a90a2]"
              }`}
            >
              {label}
            </button>
          ))}
          <div className="mt-4">
            <CoachTips />
          </div>
        </aside>

        <main className="flex-1 min-w-0 overflow-y-auto scrollbar p-4">
          {tab === "tracks" && (
            <TrackList
              tracks={tracks}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onRemove={removeTrack}
              onRename={renameTrack}
              onUpdate={updateTrack}
            />
          )}
          {tab === "mixer" && <Mixer tracks={tracks} onUpdate={updateTrack} master={master} />}
          {tab === "master" && <MasterPanel master={master} onChange={setMaster} />}
          {tab === "export" && (
            <ExportPanel tracks={tracks} master={master} onWav={exportWav} />
          )}
          {tab === "acapella" && <AcapellaPanel tracks={tracks} engine={engineRef.current!} />}
          {tab === "midi" && <VocalToMidi tracks={tracks} />}
          {tab === "drums" && <BeatboxToDrums tracks={tracks} />}
          {tab === "ai" && <AIPanel tracks={tracks} />}
        </main>
      </div>

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
