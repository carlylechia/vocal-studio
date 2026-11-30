"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getEngine, type AudioEngine, type Track, type MasterSettings, DEFAULT_MASTER } from "@/lib/audio/engine";
import { MicRecorder } from "@/lib/audio/recorder";
import { renderMix, audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { renderSynth } from "@/lib/audio/synth";
import { renderDrums } from "@/lib/audio/drums";
import { loadKeys, chatComplete, hasKey } from "@/lib/ai/keys";
import { encodeMp3 } from "@/lib/export/mp3";
import { TrackList } from "./TrackList";
import { TrackDetail } from "./TrackDetail";
import { Transport } from "./Transport";
import { Mixer } from "./Mixer";
import { MasterPanel } from "./MasterPanel";
import { ExportPanel } from "./ExportPanel";
import { AcapellaPanel } from "./AcapellaPanel";
import { VocalToMidi } from "./VocalToMidi";
import { BeatboxToDrums } from "./BeatboxToDrums";
import { PianoRoll } from "./PianoRoll";
import { SpectrumAnalyzer } from "./SpectrumAnalyzer";
import { AssetLibrary } from "./AssetLibrary";
import { AIPanel } from "./AIPanel";
import { CoachTips } from "./CoachTips";
import { saveProject, loadProject, listProjects, deleteProject, trackToProjectTrack, projectTrackToTrack, type Project } from "@/lib/storage/projects";
import { cloudPush, cloudPull, isCloudConfigured, exportProjectJSON } from "@/lib/storage/cloud";
import { SettingsModal } from "./SettingsModal";

const COLORS = ["#7c5cff", "#2dd4bf", "#ff5c7a", "#f59e0b", "#3ddc97", "#60a5fa", "#f472b6", "#a78bfa"];

function newId() {
  return Math.random().toString(36).slice(2, 10);
}

async function fileToAudioBuffer(file: File, ctx: AudioContext): Promise<AudioBuffer> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".mp4") || name.endsWith(".mov") || name.endsWith(".webm") || file.type.startsWith("video/")) {
    // use ffmpeg.wasm to extract audio
    const { loadFfmpeg } = await import("@/lib/export/mp3");
    // reuse ffmpeg loader by importing module
    const mod = await import("@/lib/export/mp3");
    // @ts-ignore
    const ffmpeg = await mod.loadFfmpeg();
    // @ts-ignore
    const { fetchFile } = await import(/* webpackIgnore: true */ "https://esm.sh/@ffmpeg/util@0.12.1");
    await ffmpeg.writeFile("input", await fetchFile(file));
    await ffmpeg.exec(["-i", "input", "-vn", "-acodec", "pcm_s16le", "-ar", "48000", "-ac", "2", "out.wav"]);
    const data = await ffmpeg.readFile("out.wav");
    const blob = new Blob([data.buffer], { type: "audio/wav" });
    const arr = await blob.arrayBuffer();
    return ctx.decodeAudioData(arr);
  }
  const arr = await file.arrayBuffer();
  return ctx.decodeAudioData(arr);
}

export default function Studio() {
  const engineRef = useRef<AudioEngine | null>(null);
  const recorderRef = useRef<MicRecorder | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [master, setMaster] = useState<MasterSettings>(DEFAULT_MASTER);
  const [tab, setTab] = useState<"tracks" | "mixer" | "master" | "export" | "acapella" | "midi" | "drums" | "piano" | "analyzer" | "assets" | "ai">("tracks");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("Untitled Project");
  const [level, setLevel] = useState(0);
  const [importStatus, setImportStatus] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [pendingUploadTrackId, setPendingUploadTrackId] = useState<string | null>(null);
  const [recordWithBacking, setRecordWithBacking] = useState(true);
  const backingSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const [detailTrackId, setDetailTrackId] = useState<string | null>(null);
  const [aiEngineerStatus, setAiEngineerStatus] = useState("");
  const [aiEngineerBusy, setAiEngineerBusy] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const historyRef = useRef<{ tracks: Track[]; master: MasterSettings; projectName: string }[]>([]);
  const historyIndexRef = useRef(-1);
  const isRestoringRef = useRef(false);
  const [recordingTargetId, setRecordingTargetId] = useState<string | null>(null);
  const recordingTargetRef = useRef<string | null>(null);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const playStartRef = useRef(0);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const eng = getEngine();
    if (!eng) return;
    engineRef.current = eng;
    recorderRef.current = new MicRecorder(eng.ctx);
    recorderRef.current.onStop = async (blob, dur) => {
      const buf = await recorderRef.current!.blobToBuffer(blob, eng.ctx);
      const target = recordingTargetRef.current;
      if (target) {
        setTracks((prev) =>
          prev.map((t) => {
            if (t.id !== target) return t;
            const next = { ...t, buffer: buf, kind: "vocal" as const };
            if (t.buffer) {
              // reuse graph
            } else {
              eng.createTrackGraph(next);
            }
            eng.updateTrack(next);
            return next;
          })
        );
      } else {
        const t: Track = {
          id: newId(),
          name: `Take ${tracks.length + 1}`,
          kind: "vocal",
          playing: true,
          buffer: buf,
          gain: 1,
          pan: 0,
          mute: false,
          solo: false,
          eqLow: 0,
          eqMid: 0,
          eqHigh: 0,
          reverb: 0.15,
          delay: 0,
          delayTime: 0.3,
          delayFeedback: 0.35,
          chorus: 0,
          chorusRate: 0.8,
          chorusDepth: 0.003,
          saturation: 0,
        limiterThreshold: -1,
        sidechain: false,
        sidechainAmount: 0.8,
        sidechainTrigger: "mix",
          recordedAt: Date.now(),
          color: COLORS[tracks.length % COLORS.length],
        };
        setTracks((prev) => [...prev, t]);
        eng.createTrackGraph(t);
      }
      setIsRecording(false);
      setIsPaused(false);
      setRecordingTargetId(null);
      recordingTargetRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isRecording) return;
    const iv = setInterval(() => setLevel(recorderRef.current?.getLevel() ?? 0), 50);
    return () => clearInterval(iv);
  }, [isRecording]);

  useEffect(() => {
    listProjects().then(async (ps) => {
      setProjects(ps);
      const last = typeof window !== "undefined" ? localStorage.getItem("vocal-studio:lastProject") : null;
      if (last && ps.some((p) => p.id === last)) {
        await loadProjectById(last);
      }
    }).catch(() => {});
  }, []);

  const playBacking = useCallback((excludeId?: string) => {
    const eng = engineRef.current;
    if (!eng) return;
    backingSourcesRef.current.forEach((s) => { try { s.stop(); } catch {} });
    backingSourcesRef.current = [];
    const ctx = eng.ctx;
    const start = ctx.currentTime + 0.05;
    tracks.forEach((t) => {
      if (!t.buffer || t.id === excludeId || t.mute || t.playing === false) return;
      const src = eng.playBuffer(t.buffer, t, start);
      backingSourcesRef.current.push(src);
    });
  }, [tracks]);

  const startRecord = useCallback(async (targetId?: string) => {
    await engineRef.current?.resume();
    recordingTargetRef.current = targetId || null;
    setRecordingTargetId(targetId || null);
    setIsRecording(true);
    setIsPaused(false);
    await recorderRef.current?.start();
    if (targetId && recordWithBacking) {
      playBacking(targetId);
    }
  }, [recordWithBacking, playBacking]);

  const pauseRecord = useCallback(() => {
    recorderRef.current?.pause();
    setIsPaused(true);
  }, []);

  const resumeRecord = useCallback(() => {
    recorderRef.current?.resumeRec();
    setIsPaused(false);
  }, []);

  const stopRecord = useCallback(() => {
    backingSourcesRef.current.forEach((s) => { try { s.stop(); } catch {} });
    backingSourcesRef.current = [];
    recorderRef.current?.stop();
  }, []);

  const play = useCallback(async () => {
    await engineRef.current?.resume();
    sourcesRef.current.forEach((s) => { try { s.stop(); } catch {} });
    sourcesRef.current = [];
    const ctx = engineRef.current!.ctx;
    const anySolo = tracks.some((t) => t.solo);
    const playable = tracks.filter((t) => t.buffer && t.playing !== false && !t.mute && !(anySolo && !t.solo));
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
      // sidechain ducking
      const eng = engineRef.current;
      if (eng) {
        tracks.forEach((t) => {
          if (!t.sidechain) return;
          const node = eng.trackNodes.get(t.id);
          if (!node?.sidechainGain) return;
          let analyser: AnalyserNode | null = null;
          if (t.sidechainTrigger === "mix") analyser = eng.masterAnalyser;
          else {
            const trigNode = eng.trackNodes.get(t.sidechainTrigger);
            analyser = trigNode?.analyser ?? eng.masterAnalyser;
          }
          const data = new Uint8Array(analyser.frequencyBinCount);
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) { const v = (data[i]-128)/128; sum += v*v; }
          const level = Math.sqrt(sum/data.length);
          const duck = 1 - t.sidechainAmount * Math.min(1, level * 3);
          node.sidechainGain.gain.setTargetAtTime(Math.max(0.1, duck), now, 0.02);
        });
      }
      const maxDur = Math.max(...tracks.map((t) => t.buffer?.duration ?? 0), 0);
      if (elapsed < maxDur) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        setIsPlaying(false);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [tracks]);

  const stop = useCallback(() => {
    sourcesRef.current.forEach((s) => { try { s.stop(); } catch {} });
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

  const addTrack = useCallback((kind: Track["kind"] = "vocal") => {
    const t: Track = {
      id: newId(),
      name: `Track ${tracks.length + 1}`,
      kind: kind,
      playing: true,
      buffer: null,
      gain: 1,
      pan: 0,
      mute: false,
      solo: false,
      eqLow: 0,
      eqMid: 0,
      eqHigh: 0,
      reverb: 0.15,
      delay: 0,
      delayTime: 0.3,
      delayFeedback: 0.35,
      chorus: 0,
      chorusRate: 0.8,
      chorusDepth: 0.003,
      saturation: 0,
      limiterThreshold: -1,
      sidechain: false,
      sidechainAmount: 0.8,
      sidechainTrigger: "mix",
      recordedAt: Date.now(),
      color: COLORS[tracks.length % COLORS.length],
    };
    setTracks((prev) => [...prev, t]);
    if (t.buffer) engineRef.current?.createTrackGraph(t);
  }, [tracks.length]);

  const reorderTracks = useCallback((from: number, to: number) => {
    setTracks((prev) => {
      const arr = [...prev];
      const [moved] = arr.splice(from, 1);
      arr.splice(to, 0, moved);
      return arr;
    });
  }, []);

  const importIntoTrack = useCallback(async (trackId: string, file: File) => {
    setImportBusy(true);
    setImportStatus("Importing " + file.name + "…");
    try {
      await engineRef.current?.resume();
      const buf = await fileToAudioBuffer(file, engineRef.current!.ctx);
      setTracks((prev) =>
        prev.map((t) => {
          if (t.id !== trackId) return t;
          const next = { ...t, buffer: buf, kind: "instrumental" as const, name: t.name === "Empty track" ? file.name.replace(/\.[^.]+$/, "") : t.name };
          if (!t.buffer) engineRef.current?.createTrackGraph(next);
          engineRef.current?.updateTrack(next);
          return next;
        })
      );
      setImportStatus("Imported " + file.name);
    } catch (e: any) {
      setImportStatus("Import failed: " + (e?.message ?? e));
    } finally {
      setImportBusy(false);
    }
  }, []);

  const importFile = useCallback(async (file: File) => {
    setImportBusy(true);
    setImportStatus("Importing " + file.name + "…");
    try {
      await engineRef.current?.resume();
      const buf = await fileToAudioBuffer(file, engineRef.current!.ctx);
      const t: Track = {
        id: newId(),
        name: file.name.replace(/\.[^.]+$/, ""),
        kind: "instrumental",
        playing: true,
        buffer: buf,
        gain: 1,
        pan: 0,
        mute: false,
        solo: false,
        eqLow: 0,
        eqMid: 0,
        eqHigh: 0,
        reverb: 0.15,
        delay: 0,
        delayTime: 0.3,
        delayFeedback: 0.35,
        chorus: 0,
        chorusRate: 0.8,
        chorusDepth: 0.003,
        saturation: 0,
        limiterThreshold: -1,
        sidechain: false,
        sidechainAmount: 0.8,
        sidechainTrigger: "mix",
        recordedAt: Date.now(),
        color: COLORS[tracks.length % COLORS.length],
      };
      setTracks((prev) => [...prev, t]);
      engineRef.current?.createTrackGraph(t);
      setImportStatus("Imported " + file.name);
    } catch (e: any) {
      setImportStatus("Import failed: " + (e?.message ?? e));
    } finally {
      setImportBusy(false);
    }
  }, [tracks.length]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    files.forEach((f) => importFile(f));
  }, [importFile]);

  const aiSoundEngineer = useCallback(async () => {
    setAiEngineerBusy(true);
    setAiEngineerStatus("AI Sound Engineer analyzing…");
    try {
      await engineRef.current?.resume();
      // Heuristic auto-mix
      const n = tracks.length || 1;
      setTracks((prev) =>
        prev.map((t, i) => {
          if (!t.buffer) return t;
          // gain stage to -12 dBFS-ish, pan spread
          const pan = n > 1 ? (i / (n - 1)) * 1.2 - 0.6 : 0;
          const next = { ...t, gain: 0.85, pan: Math.max(-1, Math.min(1, pan)), eqLow: -1, eqMid: 0, eqHigh: 1.5 };
          engineRef.current?.updateTrack(next);
          return next;
        })
      );
      // master chain: gentle
      setMaster((m) => ({
        ...m,
        inputGain: 1,
        lowCut: 30,
        eqLow: -0.5,
        eqMid: 0,
        eqHigh: 1.5,
        compThreshold: -16,
        compRatio: 2.5,
        compAttack: 0.005,
        compRelease: 0.12,
        limiterThreshold: -1,
        outputGain: 0,
        targetLufs: -14,
      }));
      // LLM suggestions (optional)
      const prov = hasKey("openai") ? "openai" : hasKey("anthropic") ? "anthropic" : null;
      if (prov) {
        setAiEngineerStatus("Consulting AI for genre polish…");
        const res = await chatComplete(prov as any, [
          { role: "system", content: "You are a mastering engineer. Reply with ONLY JSON keys: inputGain, lowCut, eqLow, eqMid, eqHigh, compThreshold, compRatio, compAttack, compRelease, limiterThreshold, outputGain, targetLufs." },
          { role: "user", content: `Polish a ${n}-track vocal production for streaming (target -14 LUFS).` },
        ]);
        try {
          const cleaned = res.replace(/```json|```/g, "").trim();
          const parsed = JSON.parse(cleaned);
          const clamp = (v: any, min: number, max: number, fallback: number) => {
            const x = typeof v === "number" ? v : parseFloat(v);
            if (isNaN(x)) return fallback;
            return Math.min(max, Math.max(min, x));
          };
          setMaster((m) => ({
            ...m,
            inputGain: clamp(parsed.inputGain, 0, 2, m.inputGain),
            lowCut: clamp(parsed.lowCut, 20, 200, m.lowCut),
            eqLow: clamp(parsed.eqLow, -12, 12, m.eqLow),
            eqMid: clamp(parsed.eqMid, -12, 12, m.eqMid),
            eqHigh: clamp(parsed.eqHigh, -12, 12, m.eqHigh),
            compThreshold: clamp(parsed.compThreshold, -40, 0, m.compThreshold),
            compRatio: clamp(parsed.compRatio, 1, 10, m.compRatio),
            compAttack: clamp(parsed.compAttack, 0.001, 0.1, m.compAttack),
            compRelease: clamp(parsed.compRelease, 0.05, 0.5, m.compRelease),
            limiterThreshold: clamp(parsed.limiterThreshold, -6, 0, m.limiterThreshold),
            outputGain: clamp(parsed.outputGain, -6, 6, m.outputGain),
            targetLufs: clamp(parsed.targetLufs, -20, -6, m.targetLufs),
          }));
        } catch {}
      }
      setAiEngineerStatus("AI Sound Engineer applied mix + master settings. Ready to export.");
    } catch (e: any) {
      setAiEngineerStatus("Error: " + (e?.message ?? e));
    } finally {
      setAiEngineerBusy(false);
    }
  }, [tracks.length]);

  const refreshProjects = useCallback(async () => {
    const ps = await listProjects();
    setProjects(ps);
  }, []);

  const saveCurrentProject = useCallback(async () => {
    const id = projectId || Math.random().toString(36).slice(2, 10);
    const now = Date.now();
    const existing = projects.find((p) => p.id === id);
    const proj: Project = {
      id,
      name: projectName,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      master,
      tracks: tracks.map(trackToProjectTrack),
    };
    await saveProject(proj);
    setProjectId(id);
    if (typeof window !== "undefined") localStorage.setItem("vocal-studio:lastProject", id);
    await refreshProjects();
    setImportStatus("Project saved.");
  }, [projectId, projectName, master, tracks, projects, refreshProjects]);

  const loadProjectById = useCallback(async (id: string) => {
    const proj = await loadProject(id);
    if (!proj) return;
    // remove old graphs
    tracks.forEach((t) => engineRef.current?.removeTrack(t.id));
    const ctx = engineRef.current!.ctx;
    const newTracks: Track[] = [];
    for (const pt of proj.tracks) {
      const t = await projectTrackToTrack(pt, ctx, engineRef.current);
      newTracks.push(t);
    }
    setTracks(newTracks);
    setMaster(proj.master);
    setProjectName(proj.name);
    setProjectId(proj.id);
    setProjectsOpen(false);
  }, [tracks]);

  const newProject = useCallback(() => {
    tracks.forEach((t) => engineRef.current?.removeTrack(t.id));
    setTracks([]);
    setMaster(DEFAULT_MASTER);
    setProjectName("Untitled Project");
    setProjectId(null);
  }, [tracks]);

  const restoreSnapshot = useCallback((snap: { tracks: Track[]; master: MasterSettings; projectName: string }) => {
    isRestoringRef.current = true;
    tracks.forEach((t) => engineRef.current?.removeTrack(t.id));
    const ctx = engineRef.current?.ctx;
    const restored: Track[] = snap.tracks.map((t) => ({ ...t }));
    if (ctx) {
      restored.forEach((t) => { if (t.buffer) engineRef.current?.createTrackGraph(t); });
    }
    setTracks(restored);
    setMaster(snap.master);
    setProjectName(snap.projectName);
    setTimeout(() => { isRestoringRef.current = false; }, 0);
  }, [tracks]);

  const pushHistory = useCallback(() => {
    if (isRestoringRef.current) return;
    const snap = { tracks: tracks.map((t) => ({ ...t })), master: { ...master }, projectName };
    // trim redo branch
    historyRef.current = historyRef.current.slice(0, historyIndexRef.current + 1);
    historyRef.current.push(snap);
    historyIndexRef.current = historyRef.current.length - 1;
  }, [tracks, master, projectName]);

  const undo = useCallback(() => {
    if (historyIndexRef.current <= 0) return;
    historyIndexRef.current -= 1;
    restoreSnapshot(historyRef.current[historyIndexRef.current]);
  }, [restoreSnapshot]);

  const redo = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    historyIndexRef.current += 1;
    restoreSnapshot(historyRef.current[historyIndexRef.current]);
  }, [restoreSnapshot]);

  // debounced history push
  useEffect(() => {
    if (isRestoringRef.current) return;
    const t = setTimeout(() => pushHistory(), 600);
    return () => clearTimeout(t);
  }, [tracks, master, projectName, pushHistory]);

  useEffect(() => {
    if (isRestoringRef.current) return;
    if (tracks.length === 0) return;
    const t = setTimeout(async () => {
      const id = projectId || Math.random().toString(36).slice(2, 10);
      if (!projectId) setProjectId(id);
      const existing = projects.find((p) => p.id === id);
      const proj: Project = { id, name: projectName, createdAt: existing?.createdAt ?? Date.now(), updatedAt: Date.now(), master, tracks: tracks.map(trackToProjectTrack) };
      await saveProject(proj);
      if (typeof window !== "undefined") localStorage.setItem("vocal-studio:lastProject", id);
      await refreshProjects();
    }, 1500);
    return () => clearTimeout(t);
  }, [tracks, master, projectName, projectId, projects, refreshProjects]);

  const insertAsset = useCallback(async (asset: any) => {
    try {
      await engineRef.current?.resume();
      let buf: AudioBuffer | null = null;
      if (asset.type === "midi") {
        buf = await renderSynth(asset.data);
      } else if (asset.type === "drums") {
        const dur = Math.max(...asset.data.map((h: any) => h.time), 1) + 1;
        buf = await renderDrums(asset.data, dur);
      }
      if (!buf) return;
      const t: Track = {
        id: newId(),
        name: asset.name,
        kind: "instrumental",
        playing: true,
        buffer: buf,
        gain: 1,
        pan: 0,
        mute: false,
        solo: false,
        eqLow: 0,
        eqMid: 0,
        eqHigh: 0,
        reverb: 0.15,
        delay: 0,
        delayTime: 0.3,
        delayFeedback: 0.35,
        chorus: 0,
        chorusRate: 0.8,
        chorusDepth: 0.003,
        saturation: 0,
        limiterThreshold: -1,
        sidechain: false,
        sidechainAmount: 0.8,
        sidechainTrigger: "mix",
        recordedAt: Date.now(),
        color: COLORS[tracks.length % COLORS.length],
      };
      setTracks((prev) => [...prev, t]);
      engineRef.current?.createTrackGraph(t);
      setImportStatus("Inserted asset: " + asset.name);
    } catch (e: any) {
      setImportStatus("Insert failed: " + (e?.message ?? e));
    }
  }, [tracks.length]);

  const exportWav = useCallback(async () => {
    const playable = tracks.filter((t) => t.buffer) as (Track & { buffer: AudioBuffer })[];
    const buf = await renderMix(playable, master);
    const wav = audioBufferToWav(buf);
    downloadBlob(wav, "mix.wav");
  }, [tracks, master]);

  const selected = tracks.find((t) => t.id === selectedId) ?? null;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex items-center justify-between px-6 py-3 border-b border-white/5 bg-black/30 backdrop-blur">
        <div className="flex items-center gap-3">
          <img src="/logo.svg" alt="teChia Studio" className="w-9 h-9" />
          <div>
            <div className="font-semibold leading-tight">teChia Studio (tS)</div>
            <div className="text-xs text-[#8a90a2]">Mouth → Master · production grade · free core, your API</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={undo} className="px-3 py-1.5 text-sm rounded-md bg-[#1b2030] hover:bg-[#232940] border border-white/10" title="Undo">↶ Undo</button>
          <button onClick={redo} className="px-3 py-1.5 text-sm rounded-md bg-[#1b2030] hover:bg-[#232940] border border-white/10" title="Redo">↷ Redo</button>
          <button
            onClick={aiSoundEngineer}
            disabled={aiEngineerBusy || tracks.length === 0}
            className="px-3 py-1.5 text-sm rounded-md bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf] text-black font-semibold disabled:opacity-50"
          >
            {aiEngineerBusy ? "Engineering…" : "🎛 AI Sound Engineer"}
          </button>
          <button
            onClick={() => setProjectsOpen(true)}
            className="px-3 py-1.5 text-sm rounded-md bg-[#1b2030] hover:bg-[#232940] border border-white/10"
          >
            📁 Projects
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className="px-3 py-1.5 text-sm rounded-md bg-[#1b2030] hover:bg-[#232940] border border-white/10"
          >
            ⚙ Settings / API keys
          </button>
        </div>
      </header>

      {aiEngineerStatus && (
        <div className="px-6 py-2 text-xs text-[#2dd4bf] bg-[#2dd4bf]/5 border-b border-white/5">{aiEngineerStatus}</div>
      )}

      <div className="flex items-center gap-3 px-6 py-3 border-b border-white/5 bg-[#0d1017]">
        {!isRecording && (
          <button
            onClick={() => startRecord()}
            className="px-4 py-2 rounded-full bg-red-600 hover:bg-red-500 text-white font-bold text-sm"
          >
            ● Record
          </button>
        )}
        {isRecording && !isPaused && (
          <button onClick={pauseRecord} className="px-4 py-2 rounded-full bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-sm">
            ❚❚ Pause
          </button>
        )}
        {isRecording && isPaused && (
          <button onClick={resumeRecord} className="px-4 py-2 rounded-full bg-green-500 hover:bg-green-400 text-black font-bold text-sm">
            ▶ Resume
          </button>
        )}
        {isRecording && (
          <button onClick={stopRecord} className="px-4 py-2 rounded-full bg-[#1b2030] hover:bg-[#232940] border border-white/10 text-white font-bold text-sm">
            ■ Stop
          </button>
        )}
        <button
          onClick={isPlaying ? stop : play}
          className="px-4 py-2 rounded-full bg-[#7c5cff] hover:bg-[#6a4df0] text-white font-bold text-sm"
        >
          {isPlaying ? "■ Stop" : "▶ Play"}
        </button>
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={importBusy}
          className="px-4 py-2 rounded-full bg-[#1b2030] hover:bg-[#232940] border border-white/10 text-white text-sm disabled:opacity-50"
        >
          {importBusy ? "Importing…" : "⬆ Import Instrumental"}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,video/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (pendingUploadTrackId) {
              files.forEach((f) => importIntoTrack(pendingUploadTrackId, f));
              setPendingUploadTrackId(null);
            } else {
              files.forEach((f) => importFile(f));
            }
            e.target.value = "";
          }}
        />
        <div className="relative">
          <button
            onClick={() => setAddMenuOpen((v) => !v)}
            className="px-3 py-2 rounded-full bg-[#1b2030] hover:bg-[#232940] border border-white/10 text-white text-sm"
            title="Add track"
          >
            + Track
          </button>
          {addMenuOpen && (
            <div className="absolute right-0 mt-2 w-48 bg-[#141821] border border-white/10 rounded-lg shadow-lg z-50">
              <button onClick={() => { addTrack("vocal"); setAddMenuOpen(false); }} className="block w-full text-left px-3 py-2 text-sm hover:bg-white/5">Add Vocal Track</button>
              <button onClick={() => { addTrack("instrumental"); setAddMenuOpen(false); }} className="block w-full text-left px-3 py-2 text-sm hover:bg-white/5">Add Instrumental Track</button>
              <button onClick={() => { fileInputRef.current?.click(); setAddMenuOpen(false); }} className="block w-full text-left px-3 py-2 text-sm hover:bg-white/5">Import Audio/Video</button>
            </div>
          )}
        </div>
        <input
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          className="bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-xs w-40"
        />
        <label className="flex items-center gap-1 text-xs text-[#8a90a2]">
          <input type="checkbox" checked={recordWithBacking} onChange={(e) => setRecordWithBacking(e.target.checked)} />
          Backing while recording
        </label>
        <div className="flex-1 text-xs text-[#8a90a2]">
          {isRecording ? (isPaused ? "Paused" : "Recording…") : importStatus || `Playhead: ${playhead.toFixed(2)}s · ${tracks.length} track(s)`}
        </div>
        <div className="text-xs text-[#8a90a2]">Input level: {(level * 100).toFixed(0)}%</div>
      </div>

      <div
        className="flex flex-1 min-h-0"
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
      >
        <aside className={`${sidebarOpen ? "block" : "hidden"} md:block w-64 border-r border-white/5 bg-[#0f1219] p-3 overflow-y-auto scrollbar absolute md:static z-30 h-full`}>
          <button onClick={() => setSidebarOpen(false)} className="md:hidden mb-2 text-xs text-[#8a90a2]">Close ✕</button>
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
              ["piano", "Piano Roll"],
              ["analyzer", "Spectrum"],
              ["assets", "Assets"],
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
              onReorder={reorderTracks}
              onRecordInto={(id) => startRecord(id)}
              onUploadInto={(id) => { setPendingUploadTrackId(id); fileInputRef.current?.click(); }}
              onOpenDetail={(id) => setDetailTrackId(id)}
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
          {tab === "piano" && <PianoRoll />}
          {tab === "analyzer" && <SpectrumAnalyzer />}
          {tab === "assets" && <AssetLibrary onInsert={insertAsset} />}
          {tab === "ai" && <AIPanel tracks={tracks} />}
        </main>
      </div>

      {projectsOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={() => setProjectsOpen(false)}>
          <div className="bg-[#141821] rounded-xl p-6 w-full max-w-lg border border-white/10" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-lg font-semibold">Projects</h2>
              <button onClick={() => setProjectsOpen(false)} className="text-[#8a90a2] hover:text-white">✕</button>
            </div>
            <div className="flex gap-2 mb-4 flex-wrap">
              <button onClick={newProject} className="px-3 py-1.5 text-sm rounded-md bg-[#1b2030] hover:bg-[#232940] border border-white/10">New</button>
              <button onClick={saveCurrentProject} className="px-3 py-1.5 text-sm rounded-md bg-[#7c5cff]">Save current</button>
              <button onClick={async () => {
                if (!isCloudConfigured()) { setImportStatus("Cloud not configured."); return; }
                try {
                  const id = projectId || Math.random().toString(36).slice(2,10);
                  const now = Date.now();
                  const existing = projects.find((p) => p.id === id);
                  const proj: Project = { id, name: projectName, createdAt: existing?.createdAt ?? now, updatedAt: now, master, tracks: tracks.map(trackToProjectTrack) };
                  await cloudPush(proj);
                  setImportStatus("Pushed to cloud.");
                } catch (e:any) { setImportStatus("Cloud push failed: " + (e?.message ?? e)); }
              }} className="px-3 py-1.5 text-sm rounded-md bg-[#2dd4bf] text-black">Push to cloud</button>
              <button onClick={async () => {
                if (!isCloudConfigured()) { setImportStatus("Cloud not configured."); return; }
                try {
                  const remote = await cloudPull();
                  // load first remote project
                  if (remote.length > 0) {
                    const proj = remote[0];
                    tracks.forEach((t) => engineRef.current?.removeTrack(t.id));
                    const ctx = engineRef.current!.ctx;
                    const newTracks = [];
                    for (const pt of proj.tracks) newTracks.push(await projectTrackToTrack(pt, ctx, engineRef.current));
                    setTracks(newTracks);
                    setMaster(proj.master);
                    setProjectName(proj.name);
                    setProjectId(proj.id);
                    setProjectsOpen(false);
                    setImportStatus("Pulled from cloud.");
                  }
                } catch (e:any) { setImportStatus("Cloud pull failed: " + (e?.message ?? e)); }
              }} className="px-3 py-1.5 text-sm rounded-md bg-white/5">Pull from cloud</button>
              <button onClick={() => {
                const proj: Project = { id: projectId || "export", name: projectName, createdAt: Date.now(), updatedAt: Date.now(), master, tracks: tracks.map(trackToProjectTrack) };
                const blob = exportProjectJSON(proj);
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a"); a.href = url; a.download = projectName + ".json"; a.click(); a.remove();
              }} className="px-3 py-1.5 text-sm rounded-md bg-white/5">Export JSON</button>
            </div>
            <div className="max-h-64 overflow-y-auto scrollbar space-y-2">
              {projects.length === 0 && <div className="text-[#8a90a2] text-sm">No saved projects.</div>}
              {projects.map((p) => (
                <div key={p.id} className="flex items-center gap-2 bg-[#0b0d12] rounded p-2 border border-white/10">
                  <div className="flex-1">
                    <div className="text-sm">{p.name}</div>
                    <div className="text-xs text-[#8a90a2]">{new Date(p.updatedAt).toLocaleString()} · {p.tracks.length} tracks</div>
                  </div>
                  <button onClick={() => loadProjectById(p.id)} className="px-2 py-1 text-xs rounded bg-[#7c5cff]">Load</button>
                  <button onClick={async () => { await deleteProject(p.id); await refreshProjects(); }} className="px-2 py-1 text-xs rounded bg-red-500/20 text-red-300">Del</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {detailTrackId && (
        <TrackDetail
          track={tracks.find((t) => t.id === detailTrackId)!}
          onUpdate={updateTrack}
          onClose={() => setDetailTrackId(null)}
        />
      )}
      <button
        onClick={aiSoundEngineer}
        disabled={aiEngineerBusy || tracks.length === 0}
        className="fixed bottom-6 right-6 z-40 px-4 py-3 rounded-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf] text-black font-bold shadow-lg disabled:opacity-50"
        title="AI Sound Engineer"
      >
        {aiEngineerBusy ? "…" : "🎛 AI Engineer"}
      </button>
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
