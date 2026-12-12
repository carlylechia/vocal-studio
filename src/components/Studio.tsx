"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getEngine, type AudioEngine, type Track, type MasterSettings, DEFAULT_MASTER } from "@/lib/audio/engine";
import { MicRecorder } from "@/lib/audio/recorder";
import { renderMix, audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { renderSynth } from "@/lib/audio/synth";
import { renderDrums } from "@/lib/audio/drums";
import { loadKeys, chatComplete, hasKey } from "@/lib/ai/keys";
import { encodeMp3 } from "@/lib/export/mp3";
import { TrackList } from "./TrackList";
import { VocalChain } from "./VocalChain";
import { Timeline } from "./Timeline";
import { TrackDetail } from "./TrackDetail";
import { Transport } from "./Transport";
import { NewProjectModal } from "./NewProjectModal";
import { Mixer } from "./Mixer";
import { MasterPanel } from "./MasterPanel";
import { ExportPanel } from "./ExportPanel";
import { AcapellaPanel } from "./AcapellaPanel";
import { VocalToMidi } from "./VocalToMidi";
import { BeatboxToDrums } from "./BeatboxToDrums";
import { PianoRoll } from "./PianoRoll";
import { SpectrumAnalyzer } from "./SpectrumAnalyzer";
import { trimBuffer, cutRegion, silenceRegion, denoiseBuffer, normalizeBuffer, fadeBuffer } from "@/lib/audio/edit";
import { analyzeBuffer, quickTrackMetrics } from "@/lib/audio/analysis";
import {
  applyCreativeProfile,
  deriveMasterProfile,
  mixAdjustment,
  profileToSettings,
  settingsToProfile,
  type EngineerReport,
  type PlatformId,
} from "@/lib/audio/mastering";
import { InstrumentalLab } from "./InstrumentalLab";
import { IconMenu, IconX, IconUndo, IconRedo, IconFolder, IconSettings, IconSparkles, IconWave, IconGrid, IconPiano, IconDrum, IconSliders, IconSave, IconDownload, IconMic, IconTrim, IconUpload, IconPlus } from "./icons";
import { AssetLibrary } from "./AssetLibrary";
import { AIPanel } from "./AIPanel";
import { ProducerHub } from "./producer/ProducerHub";
import { CreditsPill, CreditsModal } from "./producer/CreditsWidget";
import { CoachTips } from "./CoachTips";
import { saveProject, loadProject, listProjects, deleteProject, trackToProjectTrack, projectTrackToTrack, normalizeProjectName, DEFAULT_PROJECT_NAME, type Project, type ProjectTrack } from "@/lib/storage/projects";
import { cloudPush, cloudPull, isCloudConfigured, exportProjectFileBlob, loadCloudConfig } from "@/lib/storage/cloud";
import { SettingsModal } from "./SettingsModal";

const COLORS = ["#7c5cff", "#2dd4bf", "#ff5c7a", "#f59e0b", "#3ddc97", "#60a5fa", "#f472b6", "#a78bfa"];

function newId() {
  return Math.random().toString(36).slice(2, 10);
}

async function fileToAudioBuffer(
  file: File,
  ctx: AudioContext,
  onProgress?: (p: number) => void
): Promise<AudioBuffer> {
  const isVideo =
    file.type.startsWith("video/") || /\.(mp4|m4v|mov|webm|mkv|avi|flv|wmv)$/i.test(file.name);

  if (isVideo) {
    const { mediaToWav } = await import("@/lib/export/mp3");
    const wav = await mediaToWav(file, onProgress);
    return ctx.decodeAudioData(await wav.arrayBuffer());
  }

  try {
    return await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    // containers the browser cannot decode natively (some m4a/ogg/flac files)
    const { mediaToWav } = await import("@/lib/export/mp3");
    const wav = await mediaToWav(file, onProgress);
    return ctx.decodeAudioData(await wav.arrayBuffer());
  }
}

const INPUT_DEVICE_KEY = "vocal-studio:inputDevice";
const CLOUD_BACKUPS_KEY = "vocal-studio:cloudBackups";

type CloudBackup = { at: number; sig: string };

/**
 * Content fingerprint of everything a cloud push uploads. Comparing this with
 * the fingerprint captured at push time tells us whether the open project has
 * changes that only exist on this device, without relying on save timestamps
 * (which keep moving even when the audio is unchanged).
 */
function projectSignature(tracks: Track[], master: MasterSettings, name: string): string {
  return JSON.stringify({
    name: normalizeProjectName(name),
    master,
    tracks: tracks.map(({ buffer, ...rest }) => ({
      ...rest,
      buffer: buffer ? `${buffer.length}:${buffer.numberOfChannels}:${buffer.sampleRate}` : null,
    })),
  });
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
  const [tab, setTab] = useState<"tracks" | "timeline" | "vocal" | "instrumental" | "producer" | "mixer" | "master" | "export" | "acapella" | "midi" | "drums" | "piano" | "analyzer" | "assets" | "ai">("tracks");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const projectIdRef = useRef<string | null>(null);
  const [projectName, setProjectName] = useState(DEFAULT_PROJECT_NAME);
  const [level, setLevel] = useState(0);
  const [importStatus, setImportStatus] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [pendingUploadTrackId, setPendingUploadTrackId] = useState<string | null>(null);
  const [recordWithBacking, setRecordWithBacking] = useState(true);
  const [metronomeEnabled, setMetronomeEnabled] = useState(false);
  const backingSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const metronomeTimerRef = useRef<number | null>(null);
  const metronomeBeatRef = useRef(0);
  const tapTimesRef = useRef<number[]>([]);
  const [tapBpm, setTapBpm] = useState<number | null>(null);
  const [detailTrackId, setDetailTrackId] = useState<string | null>(null);
  const [aiEngineerStatus, setAiEngineerStatus] = useState("");
  const [aiEngineerBusy, setAiEngineerBusy] = useState(false);
  const [engineerReport, setEngineerReport] = useState<EngineerReport | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const historyRef = useRef<{ tracks: Track[]; master: MasterSettings; projectName: string }[]>([]);
  const historyIndexRef = useRef(-1);
  const isRestoringRef = useRef(false);
  const [recordingTargetId, setRecordingTargetId] = useState<string | null>(null);
  const recordingTargetRef = useRef<string | null>(null);
  /** microphone chosen for recording; null means the system default */
  const [selectedInputId, setSelectedInputId] = useState<string | null>(null);
  const selectedInputIdRef = useRef<string | null>(null);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const playStartRef = useRef(0);
  const playBaseRef = useRef(0);
  const playheadRef = useRef(0);
  /** Stop means restart: the next Play always begins at 0, pause resumes. */
  const restartOnPlayRef = useRef(true);
  const isPlayingRef = useRef(false);
  const tracksRef = useRef<Track[]>([]);
  const projectsRef = useRef<Project[]>([]);
  const rafRef = useRef<number>(0);
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const recStartRef = useRef(0);
  const recPausedAtRef = useRef(0);
  const recPausedTotalRef = useRef(0);
  /** timeline position where the current punch-in take began */
  const punchStartRef = useRef(0);
  /** true when pausing the take also paused the transport */
  const recordPausedTransportRef = useRef(false);
  /** guards against double-arming while the mic permission prompt is open */
  const recordArmingRef = useRef(false);
  /** stable access to callbacks defined later in this component */
  const startFromRef = useRef<(pos: number) => void>(() => {});
  const pauseRef = useRef<() => void>(() => {});
  const [busyTrackId, setBusyTrackId] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [cloudSync, setCloudSync] = useState<{ state: "off" | "busy" | "ok" | "err"; last?: string; message?: string }>({ state: "off" });
  // Read cloud config after mount only: reading localStorage during render
  // makes the server and client markup disagree and triggers hydration errors.
  const [cloudConfigured, setCloudConfigured] = useState(false);
  useEffect(() => {
    setCloudConfigured(isCloudConfigured());
  }, []);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectBusy, setNewProjectBusy] = useState(false);
  const reopenNewProjectRef = useRef(false);
  /** projectId -> updatedAt timestamp of the last successful cloud push */
  const [cloudBackups, setCloudBackups] = useState<Record<string, CloudBackup>>({});

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  const notify = useCallback((msg: string, kind: "ok" | "err" = "ok") => {
    setToast({ msg, kind });
  }, []);

  const setActiveProjectId = useCallback((id: string | null) => {
    projectIdRef.current = id;
    setProjectId(id);
  }, []);

  const stopMetronome = useCallback(() => {
    if (metronomeTimerRef.current != null) window.clearTimeout(metronomeTimerRef.current);
    metronomeTimerRef.current = null;
  }, []);

  const clickMetronome = useCallback((time: number, accent: boolean) => {
    const ctx = engineRef.current?.ctx;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = accent ? 1500 : 950;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.16 : 0.09, time + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
    osc.connect(gain);
    // Monitoring only: this node never connects to the master mix graph.
    gain.connect(ctx.destination);
    osc.start(time);
    osc.stop(time + 0.06);
  }, []);

  const startMetronome = useCallback((projectPosition: number) => {
    stopMetronome();
    const ctx = engineRef.current?.ctx;
    if (!ctx) return;
    const beatLength = 60 / Math.max(40, Math.min(240, master.tempo ?? 120));
    let nextBeat = Math.ceil((Math.max(0, projectPosition) - 0.0001) / beatLength) * beatLength;
    if (nextBeat < projectPosition) nextBeat += beatLength;
    metronomeBeatRef.current = Math.round(nextBeat / beatLength);
    const tick = () => {
      if (!recorderRef.current || recorderRef.current.state === "idle") return;
      const nowPosition = isPlayingRef.current
        ? playBaseRef.current + (ctx.currentTime - playStartRef.current)
        : playheadRef.current;
      const delay = Math.max(0, (nextBeat - nowPosition) * 1000);
      metronomeTimerRef.current = window.setTimeout(() => {
        const beat = metronomeBeatRef.current;
        clickMetronome(ctx.currentTime + 0.01, beat % 4 === 0);
        metronomeBeatRef.current = beat + 1;
        nextBeat += beatLength;
        tick();
      }, delay);
    };
    tick();
  }, [clickMetronome, master.tempo, stopMetronome]);

  const toggleMetronome = useCallback(() => {
    if (metronomeEnabled) stopMetronome();
    else if (isRecording && !isPaused) startMetronome(playheadRef.current);
    setMetronomeEnabled((v) => !v);
  }, [isPaused, isRecording, metronomeEnabled, startMetronome, stopMetronome]);

  // Tap tempo: consecutive taps within the window set the BPM from the
  // average interval between the last two taps.
  const handleTapTempo = useCallback(() => {
    const now = performance.now();
    const taps = tapTimesRef.current;
    const last = taps.length ? taps[taps.length - 1] : null;
    const next = (!last || now - last > 2000 ? [now] : [...taps, now]).slice(-4);
    tapTimesRef.current = next;
    if (next.length < 2) return;
    const t1 = next[next.length - 2];
    const t2 = next[next.length - 1];
    const bpm = Math.round(60000 / Math.max(1, t2 - t1));
    const clamped = Math.max(40, Math.min(240, bpm));
    setTapBpm(clamped);
    setMaster((m) => ({ ...m, tempo: clamped }));
    notify(`Tap tempo → ${clamped} BPM`, "ok");
  }, [notify]);

  useEffect(() => {
    if (isRecording && metronomeEnabled && !isPaused) startMetronome(playheadRef.current);
  }, [isPaused, isRecording, metronomeEnabled, startMetronome, master.tempo]);

  // Auto-calibrate the recording latency (mic -> headphones/speakers) with a
  // loopback probe: play a short tone through the mix while capturing the mic,
  // then measure the delay between the scheduled tone and the captured onset.
  const measureRecordingLatency = useCallback(async (): Promise<number> => {
    const eng = engineRef.current;
    const rec = recorderRef.current;
    if (!eng || !rec?.stream) return 0;
    try {
      const ctx = eng.ctx;
      const src = ctx.createMediaStreamSource(rec.stream);
      const dest = ctx.createMediaStreamDestination();
      src.connect(dest);
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
      const mr = new MediaRecorder(dest.stream, { mimeType: mime });
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      const stopped = new Promise<void>((res) => { mr.onstop = () => res(); });
      mr.start(100);
      const t0 = ctx.currentTime;
      const toneDur = 0.12;
      const toneStart = ctx.currentTime + 0.2;
      const osc = ctx.createOscillator();
      osc.frequency.value = 1400;
      const g = ctx.createGain();
      g.gain.value = 0.2;
      osc.connect(g);
      g.connect(ctx.destination);
      g.connect(dest);
      osc.start(toneStart);
      osc.stop(toneStart + toneDur);
      await new Promise<void>((res) => {
        const iv = window.setInterval(() => { if (ctx.currentTime >= toneStart + toneDur + 0.25) { window.clearInterval(iv); res(); } }, 10);
      });
      mr.stop();
      await stopped;
      try { osc.stop(toneStart + 0.01); } catch {}
      src.disconnect();
      const blob = new Blob(chunks, { type: mime });
      const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
      const data = audio.getChannelData(0);
      const sr = audio.sampleRate;
      const win = 128;
      let maxRms = 0;
      const rms: number[] = [];
      for (let i = 0; i < data.length; i += win) {
        const end = Math.min(data.length, i + win);
        let s = 0;
        for (let j = i; j < end; j++) { const v = data[j]; s += v * v; }
        const r = Math.sqrt(s / Math.max(1, end - i));
        rms.push(r);
        if (r > maxRms) maxRms = r;
      }
      const thresh = maxRms * 0.25;
      let onsetIdx = 0;
      for (let i = 0; i < rms.length; i++) { if (rms[i] > thresh) { onsetIdx = i * win; break; } }
      const latencySec = Math.max(0, onsetIdx / sr - (toneStart - t0));
      return latencySec;
    } catch {
      return 0;
    }
  }, []);

  useEffect(() => {
    const eng = getEngine();
    if (!eng) return;
    engineRef.current = eng;
    recorderRef.current = new MicRecorder(eng.ctx);
    recorderRef.current.onStop = async (blob, _dur) => {
      stopMetronome();
      const buf = await recorderRef.current!.blobToBuffer(blob, eng.ctx);
      const target = recordingTargetRef.current;
      const punchStart = punchStartRef.current;
      const prev = tracksRef.current;
      let recorded: Track | null = null;

      if (target) {
        const existing = prev.find((t) => t.id === target);
        if (existing) {
          recorded = {
            ...existing,
            buffer: buf,
            kind: "vocal",
            offset: 0,
            trimEnd: null,
            start: punchStart,
            playing: true,
          };
          const next = prev.map((t) => (t.id === target ? recorded! : t));
          tracksRef.current = next;
          setTracks(next);
          if (!existing.buffer) eng.createTrackGraph(recorded);
          eng.updateTrack(recorded);
          eng.applyMix(next);
        }
      }

      if (!recorded) {
        const t: Track = {
          id: newId(),
          name: `Take ${prev.length + 1}`,
          kind: "vocal",
          playing: true,
          buffer: buf,
          gain: 1,
          pan: 0,
          mute: false,
          solo: false,
          loop: false,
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
          offset: 0,
          trimEnd: null,
          start: punchStart,
          recordedAt: Date.now(),
          color: COLORS[prev.length % COLORS.length],
        };
        recorded = t;
        const next = [...prev, t];
        tracksRef.current = next;
        setTracks(next);
        eng.createTrackGraph(t);
        eng.applyMix(next);
      }

      // Punch-in: if the transport is still rolling, drop the take into the
      // mix at its true timeline position instead of restarting the whole song.
      if (isPlayingRef.current && recorded.buffer) {
        const pos = Math.max(0, playBaseRef.current + (eng.ctx.currentTime - playStartRef.current));
        const aStart = recorded.start ?? 0;
        const aEnd = aStart + recorded.buffer.duration;
        if (pos < aEnd - 0.01) {
          const when = eng.ctx.currentTime + 0.03;
          const bufferOffset = Math.max(0, pos - aStart);
          const scheduleAt = when + Math.max(0, aStart - pos);
          const remaining = aEnd - Math.max(pos, aStart);
          if (remaining > 0.01) {
            eng.playTrack({ ...recorded, playing: true }, scheduleAt, bufferOffset, remaining);
          }
        }
      } else {
        const end = punchStart + buf.duration;
        playheadRef.current = end;
        setPlayhead(end);
      }

      setIsRecording(false);
      setIsPaused(false);
      setRecordingTargetId(null);
      recordingTargetRef.current = null;
      recStartRef.current = 0;
      recPausedAtRef.current = 0;
      recPausedTotalRef.current = 0;
      punchStartRef.current = 0;
      recordPausedTransportRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopMetronome]);

  useEffect(() => {
    if (!isRecording) return;
    const iv = setInterval(() => {
      setLevel(recorderRef.current?.getLevel() ?? 0);
      if (!isPaused && !isPlayingRef.current) {
        const elapsed =
          (performance.now() - recStartRef.current - recPausedTotalRef.current) / 1000;
        const pos = punchStartRef.current + Math.max(0, elapsed);
        playheadRef.current = pos;
        setPlayhead(pos);
      }
    }, 80);
    return () => clearInterval(iv);
  }, [isRecording, isPaused]);

  useEffect(() => {
    listProjects().then(async (ps) => {
      setProjects(ps);
      const last = typeof window !== "undefined" ? localStorage.getItem("vocal-studio:lastProject") : null;
      if (last && ps.some((p) => p.id === last)) {
        await loadProjectById(last);
      }
    }).catch(() => {});
  }, []);

  const handleSelectInput = useCallback((id: string | null) => {
    setSelectedInputId(id);
    selectedInputIdRef.current = id;
    try {
      if (id) localStorage.setItem(INPUT_DEVICE_KEY, id);
      else localStorage.removeItem(INPUT_DEVICE_KEY);
    } catch {}
  }, []);

  // Restore the saved input after mount (not during render) to avoid a
  // server/client hydration mismatch.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(INPUT_DEVICE_KEY);
      if (saved) {
        setSelectedInputId(saved);
        selectedInputIdRef.current = saved;
      }
    } catch {}
  }, []);

  // Track which project versions made it to the cloud, so leaving a project
  // can warn before unsynced work is left behind.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(CLOUD_BACKUPS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;
      const normalized: Record<string, CloudBackup> = {};
      for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === "number") normalized[id] = { at: value, sig: "" };
        else if (value && typeof value === "object") {
          const v = value as { at?: unknown; sig?: unknown };
          normalized[id] = { at: typeof v.at === "number" ? v.at : 0, sig: typeof v.sig === "string" ? v.sig : "" };
        }
      }
      setCloudBackups(normalized);
    } catch {}
  }, []);

  const markCloudBackup = useCallback((id: string | null, sig: string) => {
    if (!id) return;
    setCloudBackups((prev) => {
      const next = { ...prev, [id]: { at: Date.now(), sig } };
      try {
        localStorage.setItem(CLOUD_BACKUPS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const startRecord = useCallback(async (targetId?: string) => {
    const eng = engineRef.current;
    if (!eng) return;
    if (recordArmingRef.current) return;
    if (recorderRef.current && recorderRef.current.state !== "idle") return;
    recordArmingRef.current = true;
    await eng.resume();
    recordingTargetRef.current = targetId || null;
    setRecordingTargetId(targetId || null);
    const fail = (err: any) => {
      recordArmingRef.current = false;
      recordingTargetRef.current = null;
      setRecordingTargetId(null);
      notify("Microphone access failed: " + (err?.message ?? err), "err");
    };
    const wantedInput = selectedInputIdRef.current;
    try {
      await recorderRef.current?.start(wantedInput);
    } catch (e: any) {
      const name = e?.name as string | undefined;
      const unavailable =
        !!wantedInput &&
        (name === "OverconstrainedError" ||
          name === "NotFoundError" ||
          name === "ConstraintNotSatisfiedError");
      if (!unavailable) {
        fail(e);
        return;
      }
      // The saved device (e.g. an iPhone that walked away) is gone. Fall back
      // to the system default instead of blocking the take.
      handleSelectInput(null);
      notify("That microphone is unavailable — using the system default.", "err");
      try {
        await recorderRef.current?.start(null);
      } catch (e2) {
        fail(e2);
        return;
      }
    }
    recordArmingRef.current = false;
    let latencySec = 0;
    if (recordWithBacking) {
      // Auto-calibrate latency with a loopback probe so a take recorded
      // over an instrumental lands on the true timeline automatically.
      latencySec = await measureRecordingLatency();
    }
    // Capture the punch point *after* the mic is actually rolling, so a slow
    // permission prompt cannot shift the take early on the timeline.
    const wasPlaying = isPlayingRef.current;
    const punchStart = wasPlaying
      ? Math.max(0, playBaseRef.current + (eng.ctx.currentTime - playStartRef.current))
      : Math.max(0, playheadRef.current);
    // When a backing instrumental is playing/scheduled, shift the take by the
    // auto-measured latency so the vocal lands on the true timeline instead of
    // the (delayed) heard position.
    const takeStart = recordWithBacking ? Math.max(0, punchStart + latencySec) : punchStart;
    punchStartRef.current = takeStart;
    recordPausedTransportRef.current = false;
    recStartRef.current = performance.now();
    recPausedAtRef.current = 0;
    recPausedTotalRef.current = 0;
    playheadRef.current = takeStart;
    setPlayhead(takeStart);
    setIsRecording(true);
    setIsPaused(false);
    if (metronomeEnabled) startMetronome(takeStart);
    if (!wasPlaying && recordWithBacking) {
      // Start the existing mix at the punch point so the performance is heard
      // in context (no separate playback from zero).
      startFromRef.current(punchStart);
    }
  }, [metronomeEnabled, recordWithBacking, measureRecordingLatency, notify, startMetronome, handleSelectInput]);

  const pauseRecord = useCallback(() => {
    recorderRef.current?.pause();
    stopMetronome();
    recPausedAtRef.current = performance.now();
    setIsPaused(true);
    // Pause the transport with the mic so the take and the song stay aligned.
    if (isPlayingRef.current) {
      recordPausedTransportRef.current = true;
      pauseRef.current();
    }
  }, [stopMetronome]);

  const resumeRecord = useCallback(() => {
    recorderRef.current?.resumeRec();
    if (recPausedAtRef.current) recPausedTotalRef.current += performance.now() - recPausedAtRef.current;
    recPausedAtRef.current = 0;
    setIsPaused(false);
    if (metronomeEnabled) startMetronome(playheadRef.current);
    if (recordPausedTransportRef.current) {
      recordPausedTransportRef.current = false;
      startFromRef.current(playheadRef.current);
    }
  }, [metronomeEnabled, startMetronome]);

  const stopRecord = useCallback(() => {
    stopMetronome();
    backingSourcesRef.current.forEach((s) => { try { s.stop(); } catch {} });
    backingSourcesRef.current = [];
    recorderRef.current?.stop();
  }, [stopMetronome]);

  const trackAudibleStart = useCallback((t: Track) => (t.start ?? 0) + (t.offset ?? 0), []);
  const trackAudibleEnd = useCallback((t: Track) => (t.start ?? 0) + (t.trimEnd ?? t.buffer!.duration), []);
  const clipLength = useCallback((t: Track) => (t.buffer ? Math.max(0, (t.trimEnd ?? t.buffer.duration) - (t.offset ?? 0)) : 0), []);

  const loopEnabled = master.loopEnabled ?? false;
  const loopStart = master.loopStart ?? 0;
  const loopEnd = master.loopEnd ?? null;
  const tempo = master.tempo ?? 120;

  const effectiveEnd = useCallback(() => {
    // Longest audible end across every track. A looping track still defines the
    // session length so the loop keeps repeating while the rest of the song plays.
    const maxAll = tracksRef.current.length
      ? Math.max(0, ...tracksRef.current.map((t) => (t.buffer ? trackAudibleEnd(t) : 0)))
      : 0;
    if (loopEnabled && loopEnd != null) return Math.max(loopStart + 0.01, loopEnd);
    return maxAll > 0 ? maxAll : 30;
  }, [loopEnabled, loopStart, loopEnd, trackAudibleEnd]);

  const projectDuration = useCallback(() => effectiveEnd(), [effectiveEnd]);

  const currentPos = useCallback(() => {
    const eng = engineRef.current;
    if (!eng || !isPlayingRef.current) return playheadRef.current;
    return Math.max(0, playBaseRef.current + (eng.ctx.currentTime - playStartRef.current));
  }, []);

  const runSidechain = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const now = eng.ctx.currentTime;
    const buf = new Uint8Array(eng.masterAnalyser.frequencyBinCount);
    tracksRef.current.forEach((t) => {
      if (!t.sidechain) return;
      const node = eng.trackNodes.get(t.id);
      if (!node?.sidechainGain) return;
      const analyser =
        t.sidechainTrigger === "mix"
          ? eng.masterAnalyser
          : eng.trackNodes.get(t.sidechainTrigger)?.analyser ?? eng.masterAnalyser;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const level = Math.sqrt(sum / buf.length);
      const duck = 1 - t.sidechainAmount * Math.min(1, level * 3);
      node.sidechainGain.gain.setTargetAtTime(Math.max(0.08, duck), now, 0.02);
    });
  }, []);

  const startRaf = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    const tick = () => {
      const eng = engineRef.current;
      if (!eng || !isPlayingRef.current) return;
      const pos = Math.max(0, playBaseRef.current + (eng.ctx.currentTime - playStartRef.current));
      playheadRef.current = pos;
      setPlayhead(pos);
      runSidechain();
      const end = projectDuration();
      if (pos >= end - 0.02) {
        if (loopEnabled && end > loopStart) {
          startFrom(loopStart);
          return;
        }
        engineRef.current?.stopAllSources();
        isPlayingRef.current = false;
        setIsPlaying(false);
        playheadRef.current = 0;
        setPlayhead(0);
        restartOnPlayRef.current = true;
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [projectDuration, runSidechain]);

  const startFrom = useCallback(
    (pos: number) => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.stopAllSources();
      const anySolo = tracksRef.current.some((t) => t.solo);
      const when = eng.ctx.currentTime + 0.045;
      playBaseRef.current = pos;
      playStartRef.current = when;
      tracksRef.current.forEach((t) => {
        if (!t.buffer) return;
        const audible = t.playing !== false && !t.mute && (!anySolo || t.solo);
        if (!audible) return;
        const aStart = trackAudibleStart(t);
        const aEnd = trackAudibleEnd(t);
        if (!t.loop && pos >= aEnd) return;
        const off = t.offset ?? 0;
        if (t.loop) {
          // Enter the loop at the right point even when playback starts after
          // the clip (or after the loop region) on the timeline.
          const ls = Math.max(off, t.loopStart ?? off);
          const le = Math.max(ls + 0.01, Math.min(t.trimEnd ?? t.buffer.duration, t.loopEnd ?? t.trimEnd ?? t.buffer.duration));
          const len = Math.max(0.01, le - ls);
          const bufferPos = Math.max(off, pos - (t.start ?? 0));
          const bufferOffset = bufferPos <= ls ? Math.min(bufferPos, ls) : ls + ((bufferPos - ls) % len);
          const scheduleAt = when + Math.max(0, aStart - pos);
          eng.playTrack(t, scheduleAt, bufferOffset, undefined);
          return;
        }
        const remaining = aEnd - Math.max(pos, aStart);
        if (remaining <= 0.01) return;
        const bufferOffset = off + Math.max(0, pos - aStart);
        const scheduleAt = when + Math.max(0, aStart - pos);
        eng.playTrack(t, scheduleAt, bufferOffset, remaining);
      });
      isPlayingRef.current = true;
      setIsPlaying(true);
      restartOnPlayRef.current = false;
      startRaf();
    },
    [startRaf]
  );

  useEffect(() => {
    startFromRef.current = startFrom;
  }, [startFrom]);

  const play = useCallback(async () => {
    await engineRef.current?.resume();
    const dur = projectDuration();
    let pos = restartOnPlayRef.current ? 0 : playheadRef.current;
    if (dur <= 0.02) {
      notify("Add or record audio first.", "err");
      return;
    }
    if (pos >= dur - 0.05) pos = 0;
    startFrom(pos);
  }, [projectDuration, startFrom, notify]);

  const pause = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const pos = Math.min(projectDuration(), currentPos());
    eng.stopAllSources();
    isPlayingRef.current = false;
    setIsPlaying(false);
    cancelAnimationFrame(rafRef.current);
    playheadRef.current = pos;
    setPlayhead(pos);
    restartOnPlayRef.current = false;
  }, [currentPos, projectDuration]);

  useEffect(() => {
    pauseRef.current = pause;
  }, [pause]);

  const stop = useCallback(() => {
    engineRef.current?.stopAllSources();
    isPlayingRef.current = false;
    setIsPlaying(false);
    cancelAnimationFrame(rafRef.current);
    playheadRef.current = 0;
    setPlayhead(0);
    restartOnPlayRef.current = true;
  }, []);

  const seek = useCallback(
    (sec: number) => {
      const dur = projectDuration();
      const pos = Math.max(0, Math.min(dur > 0 ? dur : sec, sec));
      playheadRef.current = pos;
      setPlayhead(pos);
      restartOnPlayRef.current = false;
      if (isPlayingRef.current) startFrom(pos);
    },
    [projectDuration, startFrom]
  );

  const toggleTrackPlay = useCallback(
    (id: string) => {
      const t = tracksRef.current.find((x) => x.id === id);
      if (!t) return;
      // If the transport is stopped, a track's play button starts the session
      // instead of silently flipping a flag the user cannot hear.
      if (!isPlayingRef.current) {
        if (!t.playing) {
          const next = tracksRef.current.map((x) => (x.id === id ? { ...x, playing: true } : x));
          tracksRef.current = next;
          setTracks(next);
        }
        play();
        return;
      }
      const turningOn = t.playing === false;
      const next = tracksRef.current.map((x) => (x.id === id ? { ...x, playing: turningOn } : x));
      tracksRef.current = next;
      setTracks(next);
      const eng = engineRef.current;
      if (!eng) return;
      eng.applyMix(next);
      if (!isPlayingRef.current) return;
      if (turningOn) {
        if (!t.buffer) return;
        // Resume this clip at the *project* position, using its timeline start
        // and trim offset. The old code treated the playhead as a buffer offset,
        // which is why a re-enabled track jumped to a random spot.
        const pos = currentPos();
        const anySolo = next.some((x) => x.solo);
        if (t.mute || (anySolo && !t.solo)) return;
        const when = eng.ctx.currentTime + 0.03;
        const off = t.offset ?? 0;
        const aStart = (t.start ?? 0) + off;
        const aEnd = (t.start ?? 0) + (t.trimEnd ?? t.buffer.duration);
        if (t.loop) {
          const ls = Math.max(off, t.loopStart ?? off);
          const le = Math.max(
            ls + 0.01,
            Math.min(t.trimEnd ?? t.buffer.duration, t.loopEnd ?? t.trimEnd ?? t.buffer.duration)
          );
          const len = Math.max(0.01, le - ls);
          const bufferPos = Math.max(off, pos - (t.start ?? 0));
          const bufferOffset = bufferPos <= ls ? Math.min(bufferPos, ls) : ls + ((bufferPos - ls) % len);
          const scheduleAt = when + Math.max(0, aStart - pos);
          eng.playTrack({ ...t, playing: true }, scheduleAt, bufferOffset, undefined);
        } else {
          if (pos >= aEnd - 0.01) return;
          const remaining = aEnd - Math.max(pos, aStart);
          if (remaining <= 0.01) return;
          const bufferOffset = off + Math.max(0, pos - aStart);
          const scheduleAt = when + Math.max(0, aStart - pos);
          eng.playTrack({ ...t, playing: true }, scheduleAt, bufferOffset, remaining);
        }
      } else {
        eng.stopTrack(id);
      }
    },
    [currentPos, play]
  );

  const removeTrack = useCallback(
    (id: string) => {
      engineRef.current?.removeTrack(id);
      setTracks((prev) => {
        const next = prev.filter((t) => t.id !== id);
        tracksRef.current = next;
        if (next.length === 0) stop();
        return next;
      });
      if (detailTrackId === id) setDetailTrackId(null);
      notify("Track deleted");
    },
    [detailTrackId, stop, notify]
  );

  useEffect(() => {
    if (typeof window !== "undefined") (window as any).__tsDeleteTrack = (id: string) => removeTrack(id);
  }, [removeTrack]);

  const updateTrack = useCallback((id: string, patch: Partial<Track>) => {
    setTracks((prev) => {
      const next = prev.map((t) => (t.id === id ? { ...t, ...patch } : t));
      tracksRef.current = next;
      const eng = engineRef.current;
      const updated = next.find((t) => t.id === id);
      if (eng && updated) eng.updateTrack(updated);
      eng?.applyMix(next);
      return next;
    });
  }, []);

  const renameTrack = useCallback((id: string, name: string) => updateTrack(id, { name }), [updateTrack]);

  const addTrack = useCallback((kind: Track["kind"] = "vocal", buffer: AudioBuffer | null = null, name?: string) => {
    const t: Track = {
      id: newId(),
      name: name ?? `Track ${tracks.length + 1}`,
      kind: kind,
      playing: true,
      buffer,
      gain: 1,
      pan: 0,
      mute: false,
      solo: false,
      loop: false,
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
      offset: 0,
      trimEnd: null,
      start: 0,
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

  const applyBufferEdit = useCallback(
    async (
      id: string,
      label: string,
      fn: (buf: AudioBuffer, progress: (p: number) => void) => Promise<AudioBuffer> | AudioBuffer,
      preview?: { start: number; end: number }
    ) => {
      const t = tracksRef.current.find((x) => x.id === id);
      if (!t?.buffer) return;
      setBusyTrackId(id);
      setBusyLabel(label);
      try {
        await new Promise((r) => setTimeout(r, 40));
        const out = await fn(t.buffer, (p) => setBusyLabel(`${label} ${Math.round(p * 100)}%`));
        updateTrack(id, { buffer: out, offset: 0, trimEnd: null });
        if (isPlayingRef.current) {
          const pos = currentPos();
          startFrom(pos);
        } else {
          // Instant audition: play the edited region through this track's FX so
          // the change is heard immediately instead of editing blind.
          const eng = engineRef.current;
          if (eng) {
            await eng.resume();
            const from = Math.max(0, Math.min(preview?.start ?? 0, Math.max(0, out.duration - 0.05)));
            const want = preview ? Math.max(0.35, preview.end - preview.start) : Math.min(6, out.duration);
            const dur = Math.max(0.2, Math.min(want, out.duration - from));
            const when = eng.ctx.currentTime + 0.04;
            const anySolo = tracksRef.current.some((x) => x.solo);
            const audibleGain = !t.mute && t.playing !== false && (!anySolo || t.solo) ? t.gain : 0;
            const node = eng.trackNodes.get(id);
            // Force the fader open for the audition even if the track is
            // paused/muted, then restore its real mix state afterwards.
            if (node) {
              window.setTimeout(() => {
                node.gain.gain.setTargetAtTime(t.gain, eng.ctx.currentTime, 0.01);
              }, 30);
            }
            eng.playTrack(
              { ...t, buffer: out, offset: 0, trimEnd: null, loop: false, playing: true, mute: false },
              when,
              from,
              dur
            );
            if (node) {
              window.setTimeout(() => {
                node.gain.gain.setTargetAtTime(audibleGain, eng.ctx.currentTime, 0.03);
              }, (dur + 0.12) * 1000);
            }
            // Park the playhead at the edit so the timeline stays honest.
            const timelinePos = (t.start ?? 0) + from;
            playheadRef.current = timelinePos;
            setPlayhead(timelinePos);
          }
        }
        notify(label + " applied");
      } catch (e: any) {
        notify(label + " failed: " + (e?.message ?? e), "err");
      } finally {
        setBusyTrackId(null);
        setBusyLabel(null);
      }
    },
    [updateTrack, notify, currentPos, startFrom]
  );

  const editSelection = useCallback(
    (id: string, action: "cut" | "silence" | "fadeIn" | "fadeOut" | "denoise" | "normalize", start: number, end: number) => {
      const labels: Record<string, string> = {
        cut: "Cut",
        silence: "Silence",
        fadeIn: "Fade in",
        fadeOut: "Fade out",
        denoise: "Denoise",
        normalize: "Normalize",
      };
      applyBufferEdit(id, labels[action] ?? "Edit", (buf, progress) => {
        switch (action) {
          case "cut":
            return cutRegion(buf, start, end);
          case "silence":
            return silenceRegion(buf, start, end);
          case "fadeIn":
            return fadeBuffer(buf, Math.max(0.01, end - start), 0);
          case "fadeOut":
            return fadeBuffer(buf, 0, Math.max(0.01, end - start));
          case "normalize":
            return normalizeBuffer(buf, -1);
          case "denoise":
            return denoiseBuffer(buf, 0.6, progress);
        }
      }, { start, end });
    },
    [applyBufferEdit]
  );

  const splitAt = useCallback(
    // Single cut at a point: separates the clip into two clips that stay in
    // the same timeline row (same clipGroup) so each can be moved / edited
    // independently. Does NOT force the pieces onto separate track rows.
    (id: string, splitTime: number) => {
      const t = tracksRef.current.find((x) => x.id === id);
      if (!t?.buffer) return;
      const start = t.start ?? 0;
      const off = t.offset ?? 0;
      const end = t.trimEnd ?? t.buffer.duration;
      const aStart = start + off;
      const aEnd = start + end;
      if (splitTime <= aStart + 0.02 || splitTime >= aEnd - 0.02) {
        notify("Split point is outside this clip.", "err");
        return;
      }
      const splitBuf = splitTime - start;
      const bufA = trimBuffer(t.buffer, off, splitBuf);
      const bufB = trimBuffer(t.buffer, splitBuf, end);
      // Both pieces share a clipGroup so the timeline renders them in one row.
      const group = t.clipGroup ?? newId();
      const colorA = t.color;
      const trackA: Track = {
        ...t,
        id: newId(),
        name: `${t.name} · A`,
        buffer: bufA,
        offset: 0,
        trimEnd: null,
        start: aStart,
        clipGroup: group,
        loop: false,
        loopStart: undefined,
        loopEnd: undefined,
        color: colorA,
      };
      const trackB: Track = {
        ...t,
        id: newId(),
        name: `${t.name} · B`,
        buffer: bufB,
        offset: 0,
        trimEnd: null,
        start: start + splitBuf,
        clipGroup: group,
        loop: false,
        loopStart: undefined,
        loopEnd: undefined,
        color: t.color,
      };
      setTracks((prev) => {
        const idx = prev.findIndex((x) => x.id === id);
        const next = [...prev];
        if (idx >= 0) next.splice(idx, 1, trackA, trackB);
        else next.push(trackA, trackB);
        tracksRef.current = next;
        return next;
      });
      engineRef.current?.removeTrack(id);
      engineRef.current?.createTrackGraph(trackA);
      engineRef.current?.createTrackGraph(trackB);
      engineRef.current?.applyMix(tracksRef.current);
      notify("Split into two clips — drag each independently in the timeline.");
    },
    [notify]
  );

  // Double cut (range selection): cuts out [cutStart, cutEnd] into its own
  // clip, leaving a left and right piece. All three share a clipGroup.
  const splitRange = useCallback(
    (id: string, cutStart: number, cutEnd: number) => {
      const t = tracksRef.current.find((x) => x.id === id);
      if (!t?.buffer) return;
      const start = t.start ?? 0;
      const off = t.offset ?? 0;
      const end = t.trimEnd ?? t.buffer.duration;
      const aStart = start + off;
      const aEnd = start + end;
      if (cutEnd <= cutStart + 0.02) {
        notify("Selection too small to cut.", "err");
        return;
      }
      if (cutStart <= aStart + 0.02 || cutEnd >= aEnd - 0.02) {
        notify("Cut range is outside this clip.", "err");
        return;
      }
      const cutBufStart = cutStart - start;
      const cutBufEnd = cutEnd - start;
      const bufLeft = trimBuffer(t.buffer, off, cutBufStart);
      const bufMid = trimBuffer(t.buffer, cutBufStart, cutBufEnd);
      const bufRight = trimBuffer(t.buffer, cutBufEnd, end);
      const group = t.clipGroup ?? newId();
      const color = t.color;
      const trackLeft: Track = {
        ...t,
        id: newId(),
        name: `${t.name} · L`,
        buffer: bufLeft,
        offset: 0,
        trimEnd: null,
        start: aStart,
        clipGroup: group,
        loop: false,
        loopStart: undefined,
        loopEnd: undefined,
        color,
      };
      const trackMid: Track = {
        ...t,
        id: newId(),
        name: `${t.name} · M`,
        buffer: bufMid,
        offset: 0,
        trimEnd: null,
        start: cutStart,
        clipGroup: group,
        loop: false,
        loopStart: undefined,
        loopEnd: undefined,
        color,
      };
      const trackRight: Track = {
        ...t,
        id: newId(),
        name: `${t.name} · R`,
        buffer: bufRight,
        offset: 0,
        trimEnd: null,
        start: cutEnd,
        clipGroup: group,
        loop: false,
        loopStart: undefined,
        loopEnd: undefined,
        color,
      };
      setTracks((prev) => {
        const idx = prev.findIndex((x) => x.id === id);
        const next = [...prev];
        if (idx >= 0) next.splice(idx, 1, trackLeft, trackMid, trackRight);
        else next.push(trackLeft, trackMid, trackRight);
        tracksRef.current = next;
        return next;
      });
      engineRef.current?.removeTrack(id);
      [trackLeft, trackMid, trackRight].forEach((tr) => engineRef.current?.createTrackGraph(tr));
      engineRef.current?.applyMix(tracksRef.current);
      notify("Cut range into three clips — drag each independently.");
    },
    [notify]
  );

  const splitAtPlayhead = useCallback(
    (id: string) => {
      const t = tracksRef.current.find((x) => x.id === id);
      if (!t?.buffer) return;
      if (!isPlayingRef.current && playheadRef.current === 0) {
        // allow split at 0? require a playhead; if 0, split at middle as fallback
      }
      splitAt(id, playheadRef.current || (t.start ?? 0) + (t.offset ?? 0) + (t.buffer.duration - (t.offset ?? 0)) / 2);
    },
    [splitAt]
  );

  const splitSelection = useCallback(
    (id: string, s: number, e: number) => {
      const t = tracksRef.current.find((x) => x.id === id);
      if (!t?.buffer) return;
      const base = t.start ?? 0;
      splitRange(id, base + s, base + e);
    },
    [splitRange]
  );

  const denoiseTrack = useCallback(
    (id: string) => {
      const t = tracksRef.current.find((x) => x.id === id);
      if (!t?.buffer) return;
      editSelection(id, "denoise", t.offset ?? 0, t.trimEnd ?? t.buffer.duration);
    },
    [editSelection]
  );

  const openInstrumentalLab = useCallback((id?: string) => {
    if (id) setSelectedId(id);
    setTab("instrumental");
    setMobileNav(false);
  }, []);

  const replaceTrackBuffer = useCallback(
    (id: string, buffer: AudioBuffer) => {
      updateTrack(id, { buffer, offset: 0, trimEnd: null });
    },
    [updateTrack]
  );

  const duplicateTrack = useCallback((id: string) => {
    const t = tracksRef.current.find((x) => x.id === id);
    if (!t) return;
    const copy: Track = {
      ...t,
      id: newId(),
      name: t.name + " copy",
      offset: t.offset ?? 0,
      trimEnd: t.trimEnd ?? null,
      start: t.start ?? 0,
      loop: t.loop ?? false,
      color: COLORS[(tracksRef.current.length + 1) % COLORS.length],
    };
    const next = [...tracksRef.current, copy];
    tracksRef.current = next;
    setTracks(next);
    if (copy.buffer) engineRef.current?.createTrackGraph(copy);
    engineRef.current?.applyMix(next);
    notify("Track duplicated");
  }, [notify]);

  const exportStem = useCallback(
    (id: string) => {
      const t = tracksRef.current.find((x) => x.id === id);
      if (!t?.buffer) return;
      const s = t.offset ?? 0;
      const e = t.trimEnd ?? t.buffer.duration;
      const buf = s > 0.001 || e < t.buffer.duration - 0.001 ? trimBuffer(t.buffer, s, e) : t.buffer;
      downloadBlob(audioBufferToWav(buf), `${t.name.replace(/[^a-z0-9\-_ ]/gi, "") || "stem"}.wav`);
      notify("Stem exported");
    },
    [notify]
  );

  const importIntoTrack = useCallback(async (trackId: string, file: File) => {
    setImportBusy(true);
    setImportStatus("Importing " + file.name + "…");
    notify("Importing " + file.name + "…");
    try {
      await engineRef.current?.resume();
      const buf = await fileToAudioBuffer(file, engineRef.current!.ctx);
      setTracks((prev) =>
        prev.map((t) => {
          if (t.id !== trackId) return t;
          const next = {
            ...t,
            buffer: buf,
            kind: "instrumental" as const,
            offset: 0,
            trimEnd: null,
            name: /^(Empty track|Track \d+)$/.test(t.name) ? file.name.replace(/\.[^.]+$/, "") : t.name,
          };
          if (!t.buffer) engineRef.current?.createTrackGraph(next);
          engineRef.current?.updateTrack(next);
          return next;
        })
      );
      setImportStatus("Imported " + file.name);
      notify("Imported " + file.name);
    } catch (e: any) {
      setImportStatus("Import failed: " + (e?.message ?? e));
      notify("Import failed: " + (e?.message ?? e), "err");
    } finally {
      setImportBusy(false);
    }
  }, [notify]);

  const importFile = useCallback(async (file: File) => {
    setImportBusy(true);
    setImportStatus("Importing " + file.name + "…");
    notify("Importing " + file.name + "…");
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
        loop: false,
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
        offset: 0,
        trimEnd: null,
        start: 0,
        recordedAt: Date.now(),
        color: COLORS[tracks.length % COLORS.length],
      };
      setTracks((prev) => [...prev, t]);
      engineRef.current?.createTrackGraph(t);
      setImportStatus("Imported " + file.name);
      notify("Imported " + file.name);
    } catch (e: any) {
      setImportStatus("Import failed: " + (e?.message ?? e));
      notify("Import failed: " + (e?.message ?? e), "err");
    } finally {
      setImportBusy(false);
    }
  }, [tracks.length, notify]);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer.files || []);
      const media = files.filter(
        (f) => f.type.startsWith("audio/") || f.type.startsWith("video/") || /\.(mp3|wav|m4a|aac|flac|ogg|mp4|mov|webm|mkv|avi)$/i.test(f.name)
      );
      if (media.length === 0) {
        if (files.length) notify("Drop an audio or video file (mp3, wav, m4a, mp4, mov…)", "err");
        return;
      }
      media.forEach((f) => importFile(f));
    },
    [importFile, notify]
  );

  const aiSoundEngineer = useCallback(async () => {
    const sourceTracks = tracksRef.current.filter((t) => !!t.buffer);
    if (sourceTracks.length === 0) {
      notify("Add or record some audio first.", "err");
      return;
    }
    setAiEngineerBusy(true);
    setEngineerReport(null);
    setAiEngineerStatus("Measuring every track…");
    try {
      await engineRef.current?.resume();

      // 1. Deterministic mix balance. This always runs, with or without a model.
      const adjusted = tracksRef.current.map((t) => {
        if (!t.buffer) return t;
        const metrics = quickTrackMetrics(t.buffer);
        const adj = mixAdjustment(metrics, t.kind);
        const tuned: Track = {
          ...t,
          gain: adj.gain,
          eqLow: adj.eqLow,
          eqMid: adj.eqMid,
          eqHigh: adj.eqHigh,
        };
        engineRef.current?.updateTrack(tuned);
        return tuned;
      });
      tracksRef.current = adjusted;
      setTracks(adjusted);
      engineRef.current?.applyMix(adjusted);
      const playable = adjusted.filter((t) => !!t.buffer) as (Track & { buffer: AudioBuffer })[];

      // 2. Render a clean pass so the analysis sees the real mix, not a
      //    pre-mastered version of itself.
      setAiEngineerStatus("Rendering an analysis pass…");
      const neutral: MasterSettings = {
        ...DEFAULT_MASTER,
        inputGain: 1,
        lowCut: 20,
        eqLow: 0,
        eqMid: 0,
        eqHigh: 0,
        compThreshold: 0,
        compRatio: 1,
        compAttack: 0.01,
        compRelease: 0.15,
        limiterThreshold: -0.1,
        ceiling: -0.1,
        outputGain: 0,
        targetLufs: -14,
        width: 1,
        saturation: 0,
        intensity: 0,
      };
      const raw = await renderMix(playable, neutral, 48000, { post: false });
      const before = await analyzeBuffer(raw, (p) =>
        setAiEngineerStatus(`Analysing the mix… ${Math.round(p * 100)}%`)
      );

      // 3. Deterministic master profile from measurement.
      setAiEngineerStatus("Choosing a mastering profile…");
      const baseProfile = deriveMasterProfile(before, {
        platform: (master.platform as PlatformId) ?? "spotify",
        targetLufs: master.targetLufs ?? -14,
        intensity: master.intensity ?? 0.62,
      });
      const notes = [...baseProfile.notes];
      let profile = baseProfile;
      let providerLabel = "Local analysis engine";

      // 4. Optional creative direction. The model cannot set raw audio values:
      //    its reply is mapped through a narrow, clamped vocabulary.
      const prov = hasKey("openai") ? "openai" : hasKey("anthropic") ? "anthropic" : null;
      if (prov) {
        setAiEngineerStatus(`Consulting ${prov === "openai" ? "OpenAI" : "Anthropic"} for creative direction…`);
        try {
          const res = await chatComplete(prov, [
            {
              role: "system",
              content:
                'You are a creative mastering director. Reply with ONLY a JSON object, no markdown: {"tone":"warm|bright|punchy|neutral","punch":0..1,"energy":0..1,"width":0..1,"notes":["short reason"]}. Never output EQ, compression, limiter or loudness numbers — the local engine owns those.',
            },
            {
              role: "user",
              content: `Mix report: ${before.integratedLufs.toFixed(1)} LUFS integrated, ${before.truePeakDb.toFixed(1)} dBTP true peak, crest ${before.crestDb.toFixed(1)} dB, stereo width ${before.stereo.width.toFixed(2)} (correlation ${before.stereo.correlation.toFixed(2)}), low ${Math.round((before.spectral.sub + before.spectral.bass) * 100)}%, mid ${Math.round((before.spectral.lowMid + before.spectral.mid) * 100)}%, high ${Math.round((before.spectral.highMid + before.spectral.presence + before.spectral.air) * 100)}%. Target ${baseProfile.targetLufs.toFixed(0)} LUFS. Give creative direction only.`,
            },
          ]);
          const cleaned = res.replace(/```json|```/g, "").trim();
          const parsed = JSON.parse(cleaned);
          profile = applyCreativeProfile(baseProfile, parsed);
          providerLabel = `Local engine + ${prov === "openai" ? "OpenAI" : "Anthropic"}`;
        } catch {
          notes.push("The connected model could not be used — the local mastering engine delivered the master.");
        }
      }

      // 5. Apply the profile and render the real delivery master.
      const settings = profileToSettings(profile, master);
      setMaster(settings);
      setAiEngineerStatus("Rendering the final master…");
      const final = await renderMix(playable, settings);
      setAiEngineerStatus("Verifying loudness and true peak…");
      const after = await analyzeBuffer(final);
      setEngineerReport({
        before,
        after,
        profile,
        notes,
        provider: providerLabel,
        targetLufs: profile.targetLufs,
        ceiling: profile.ceiling,
        createdAt: Date.now(),
      });
      setAiEngineerStatus(
        `Master ready · ${after.integratedLufs.toFixed(1)} LUFS · ${after.truePeakDb.toFixed(1)} dBTP · ${profile.width.toFixed(2)}× width`
      );
      notify("AI master ready — export it from the Export tab.");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setAiEngineerStatus("Error: " + msg);
      notify("AI mastering failed: " + msg, "err");
    } finally {
      setAiEngineerBusy(false);
    }
  }, [master, notify]);

  const analyzeMixOnly = useCallback(async () => {
    const playable = tracksRef.current.filter((t) => !!t.buffer) as (Track & { buffer: AudioBuffer })[];
    if (playable.length === 0) {
      notify("Add or record some audio first.", "err");
      return;
    }
    setAiEngineerBusy(true);
    setAiEngineerStatus("Rendering an analysis pass…");
    try {
      const neutral: MasterSettings = {
        ...DEFAULT_MASTER,
        lowCut: 20,
        eqLow: 0,
        eqMid: 0,
        eqHigh: 0,
        compThreshold: 0,
        compRatio: 1,
        limiterThreshold: -0.1,
        ceiling: -0.1,
        targetLufs: -14,
        width: 1,
        saturation: 0,
        intensity: 0,
      };
      const raw = await renderMix(playable, neutral, 48000, { post: false });
      const a = await analyzeBuffer(raw, (p) =>
        setAiEngineerStatus(`Analysing the mix… ${Math.round(p * 100)}%`)
      );
      const profile = settingsToProfile(master);
      setEngineerReport({
        before: a,
        after: a,
        profile,
        notes: [
          "This is the current mix before mastering. Press Master it to balance the tracks and build the delivery master.",
        ],
        provider: "Local analysis engine",
        targetLufs: master.targetLufs ?? -14,
        ceiling: master.ceiling ?? master.limiterThreshold ?? -1,
        createdAt: Date.now(),
      });
      setAiEngineerStatus(
        `Mix analysed · ${a.integratedLufs.toFixed(1)} LUFS · ${a.truePeakDb.toFixed(1)} dBTP · ${a.stereo.width.toFixed(2)}× width`
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setAiEngineerStatus("Error: " + msg);
      notify("Analysis failed: " + msg, "err");
    } finally {
      setAiEngineerBusy(false);
    }
  }, [master, notify]);

  const refreshProjects = useCallback(async () => {
    const ps = await listProjects();
    setProjects(ps);
  }, []);

  const saveCurrentProject = useCallback(async () => {
    const id = projectIdRef.current || projectId || Math.random().toString(36).slice(2, 10);
    const wasUnassigned = !projectIdRef.current && !projectId;
    const now = Date.now();
    const existing = projectsRef.current.find((p) => p.id === id);
    const proj: Project = {
      id,
      name: normalizeProjectName(projectName),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      master,
      tracks: tracks.map((t) => trackToProjectTrack(t)),
    };
    setSaveState("saving");
    if (wasUnassigned) setActiveProjectId(id);
    await saveProject(proj);
    // A slower save for a previous project must not steal the active session.
    if (projectIdRef.current !== id) return;
    setSaveState("saved");
    if (typeof window !== "undefined") localStorage.setItem("vocal-studio:lastProject", id);
    await refreshProjects();
    if (projectIdRef.current !== id) return;
    setImportStatus("Project saved.");
    // Auto-sync to cloud if configured
    try {
      const cc = loadCloudConfig();
      if (cc.url && cc.key) {
        if (cc.autoSync) {
          setCloudSync({ state: "busy" });
          cloudPush(proj)
            .then((warnings) => {
              if (warnings.length) {
                // Partial cloud copy — keep showing it as not fully backed up.
                setCloudSync({ state: "err", message: `${warnings.length} track${warnings.length === 1 ? "" : "s"} had no readable audio` });
                return;
              }
              markCloudBackup(proj.id, projectSignature(tracks, master, projectName));
              setCloudSync({ state: "ok", last: new Date().toLocaleTimeString(), message: "Auto-synced to cloud" });
            })
            .catch((e) => setCloudSync({ state: "err", message: (e?.message ?? e) }));
        } else {
          setCloudSync({ state: "off" });
        }
      }
    } catch {}
  }, [projectId, projectName, master, tracks, refreshProjects, markCloudBackup, setActiveProjectId]);

  // Keep a ref to the latest save so the unload flush never captures stale state.
  const saveRef = useRef<() => void>(() => {});
  useEffect(() => {
    saveRef.current = saveCurrentProject;
  });

  // Flush pending local saves when the tab is hidden or closed so a delay
  // without usage never loses the latest project state.
  useEffect(() => {
    const flush = () => {
      try {
        saveRef.current();
      } catch {}
    };
    const onVis = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("beforeunload", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("beforeunload", flush);
    };
  }, []);

  const handleCloudPush = useCallback(async (): Promise<boolean> => {
    if (!isCloudConfigured()) {
      setCloudSync({ state: "err", message: "Cloud not configured" });
      notify("Cloud sync not configured.", "err");
      return false;
    }
    if (cloudBusy) return false;
    setCloudBusy(true);
    setCloudSync({ state: "busy" });
    try {
      const id = projectId || Math.random().toString(36).slice(2, 10);
      const now = Date.now();
      const existing = projectsRef.current.find((p) => p.id === id);
      // Send the in-memory AudioBuffers straight to the cloud serializer.
      // Encoding to WAV here would force a decode round-trip and can fail for
      // legacy/corrupt buffers; serializeProjectForCloud already handles
      // AudioBuffer, Blob and legacy payloads.
      const cloudTracks = tracks.map((t) => ({
        ...trackToProjectTrack(t, /* encodeAudio */ false),
        buffer: (t.buffer ?? null) as any,
      }));
      const proj: Project = { id, name: projectName, createdAt: existing?.createdAt ?? now, updatedAt: now, master, tracks: cloudTracks };
      const warnings = await cloudPush(proj);
      if (!projectId) {
        // Keep local state pointing at the id we just wrote to the cloud so
        // the "backed up" badge and the next autosave agree, and keep a local
        // copy so "Push" never leaves the project cloud-only.
        await saveProject({ id, name: projectName, createdAt: now, updatedAt: now, master, tracks: tracks.map((t) => trackToProjectTrack(t)) });
        setActiveProjectId(id);
        if (typeof window !== "undefined") localStorage.setItem("vocal-studio:lastProject", id);
        await refreshProjects();
      }
      if (warnings.length) {
        // Metadata went up but some tracks have no readable audio in the cloud.
        // Don't mark this project as backed up, and don't switch away from it.
        const who = warnings.join(", ");
        setCloudSync({ state: "ok", last: new Date().toLocaleTimeString(), message: `${warnings.length} track${warnings.length === 1 ? "" : "s"} had no readable audio` });
        notify(`Pushed, but no readable audio for: ${who}. Re-import or re-record those tracks.`, "err");
        return false;
      }
      // Only mark backed up when every track's audio actually reached the cloud.
      markCloudBackup(id, projectSignature(tracks, master, projectName));
      setCloudSync({ state: "ok", last: new Date().toLocaleTimeString(), message: "Pushed to cloud" });
      notify("Pushed to cloud");
      return true;
    } catch (e: any) {
      setCloudSync({ state: "err", message: (e?.message ?? e) });
      notify("Cloud push failed: " + (e?.message ?? e), "err");
      return false;
    } finally {
      setCloudBusy(false);
    }
  }, [cloudBusy, projectId, projectName, master, tracks, notify, markCloudBackup, refreshProjects, setActiveProjectId]);

  const handleCloudPull = useCallback(async () => {
    if (!isCloudConfigured()) {
      setCloudSync({ state: "err", message: "Cloud not configured" });
      notify("Cloud sync not configured.", "err");
      return;
    }
    if (cloudBusy) return;
    setCloudBusy(true);
    setCloudSync({ state: "busy" });
    try {
      // 1. Back up the current project before touching anything.
      //    Use a fresh id so the auto-save below can never overwrite this snapshot with pulled data.
      if (tracks.length > 0) {
        const now = Date.now();
        const backup: Project = {
          id: "backup-" + Math.random().toString(36).slice(2, 10),
          name: projectName + " (backup)",
          createdAt: now,
          updatedAt: now,
          master,
          tracks: tracks.map((t) => trackToProjectTrack(t)),
        };
        await saveProject(backup);
      }

      const currentName = normalizeProjectName(projectName);
      const remote = await cloudPull();
      // A pull is scoped to THIS project. Never choose `remote[0]`, and never
      // merge tracks across projects: id + name must agree before any data moves.
      const nameMatches = remote.filter((p) => normalizeProjectName(p?.name) === currentName);
      const proj = projectId
        ? nameMatches.find((p) => p?.id === projectId)
        : nameMatches.length === 1
          ? nameMatches[0]
          : undefined;
      if (!proj) {
        const message = `No cloud project matching “${currentName}”${projectId ? " for this project" : ""}. Nothing was pulled; rename/push the matching project first.`;
        setCloudSync({ state: "err", message });
        notify(message, "err");
        return;
      }
      const remoteTracks: ProjectTrack[] = Array.isArray(proj?.tracks) ? proj.tracks : [];
      // Local audio/local-only tracks may only supplement the SAME saved project.
      const canMergeLocal = !!projectId && proj.id === projectId;

      // 2. Merge remote metadata with local audio by track id for this same project.
      //    Legacy cloud rows stored Blobs as `{}`, so keep the
      //    audio that still lives on this device.
      const localById = new Map(canMergeLocal ? tracks.map((t) => [t.id, t]) : []);
      const remoteIds = new Set<string>();
      let missingAudio = 0;
      let remoteAudioTracks = 0;
      const localAudioTracks = canMergeLocal ? tracks.filter((t) => !!t.buffer).length : 0;
      const merged: ProjectTrack[] = [];
      for (const pt of remoteTracks) {
        remoteIds.add(pt.id);
        const local = localById.get(pt.id);
        let buffer = pt.buffer ?? null;
        if (buffer) remoteAudioTracks++;
        if (!buffer && local?.buffer) buffer = audioBufferToWav(local.buffer);
        if (!buffer) missingAudio++;
        merged.push({ ...pt, buffer });
      }
      // Keep tracks that only exist on this device for this same project.
      let keptLocal = 0;
      if (canMergeLocal) {
        for (const t of tracks) {
          if (remoteIds.has(t.id)) continue;
          merged.push(trackToProjectTrack(t));
          keptLocal++;
        }
      }

      // A legacy row can contain perfectly valid metadata but
      // no audio at all (`buffer: {}`). Never call that a
      // successful pull or replace a session with silence.
      if (remoteTracks.length > 0 && remoteAudioTracks === 0 && localAudioTracks === 0) {
        throw new Error("This cloud copy contains track metadata but no audio files. Your current project was not changed. Re-import or push from the device that still has the recordings.");
      }

      // 3. Convert everything (and only then swap state) so a
      //    bad row can never wipe the session.
      const ctx = engineRef.current!.ctx;
      const decodeOnly = { createTrackGraph: () => {} };
      const newTracks: Track[] = [];
      for (const pt of merged) newTracks.push(await projectTrackToTrack(pt, ctx, decodeOnly));

      // 4. Swap in the rebuilt session.
      stop();
      tracks.forEach((t) => engineRef.current?.removeTrack(t.id));
      newTracks.forEach((t) => { if (t.buffer) engineRef.current?.createTrackGraph(t); });
      tracksRef.current = newTracks;
      setTracks(newTracks);
      setMaster(proj.master ?? master);
      setProjectName(normalizeProjectName(proj.name));
      setActiveProjectId(proj.id);
      if (typeof window !== "undefined" && proj.id) localStorage.setItem("vocal-studio:lastProject", proj.id);
      await refreshProjects();
      setProjectsOpen(false);

      const bits = ["Pulled from cloud"];
      if (missingAudio > 0) bits.push(`${missingAudio} track${missingAudio === 1 ? "" : "s"} had no audio there — your local audio was kept`);
      if (keptLocal > 0) bits.push(`${keptLocal} local-only track${keptLocal === 1 ? "" : "s"} kept`);
      bits.push("previous project saved as a backup");
      if (missingAudio > 0) bits.push("press Push to cloud to repair the cloud copy");
      notify(bits.join(" · "), missingAudio > 0 ? "err" : "ok");
      setCloudSync({ state: "ok", last: new Date().toLocaleTimeString(), message: "Pulled from cloud" });
      if (missingAudio === 0 && keptLocal === 0 && proj.id) {
        markCloudBackup(proj.id, projectSignature(newTracks, proj.master ?? master, normalizeProjectName(proj.name)));
      }
    } catch (e: any) {
      setCloudSync({ state: "err", message: (e?.message ?? e) });
      notify("Cloud pull failed: " + (e?.message ?? e) + " — your local project was not changed.", "err");
    } finally {
      setCloudBusy(false);
    }
  }, [cloudBusy, master, notify, projectId, projectName, refreshProjects, stop, tracks, markCloudBackup, setActiveProjectId]);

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
    setMaster(proj.master ?? DEFAULT_MASTER);
    setProjectName(normalizeProjectName(proj.name));
    setActiveProjectId(proj.id);
    if (typeof window !== "undefined") localStorage.setItem("vocal-studio:lastProject", proj.id);
    historyRef.current = [];
    historyIndexRef.current = -1;
    setProjectsOpen(false);
  }, [tracks, setActiveProjectId]);

  const openNewProject = useCallback(() => {
    if (isRecording) {
      notify("Stop recording before starting a new project.", "err");
      return;
    }
    setNewProjectOpen(true);
  }, [isRecording, notify]);

  const createFreshProject = useCallback(async (name: string) => {
    setNewProjectBusy(true);
    try {
      const normalizedName = normalizeProjectName(name);
      stop();
      setSelectedId(null);
      setDetailTrackId(null);
      setRecordingTargetId(null);
      recordingTargetRef.current = null;
      setIsPaused(false);
      tracks.forEach((t) => engineRef.current?.removeTrack(t.id));
      tracksRef.current = [];
      setTracks([]);
      setMaster(DEFAULT_MASTER);
      setProjectName(normalizedName);
      playheadRef.current = 0;
      setPlayhead(0);
      setAiEngineerStatus("");
      setEngineerReport(null);
      historyRef.current = [];
      historyIndexRef.current = -1;
      // Persist the empty project immediately so a reload restores this fresh
      // studio (the autosave effect intentionally ignores empty sessions).
      const id = Math.random().toString(36).slice(2, 10);
      const now = Date.now();
      const proj: Project = { id, name: normalizedName, createdAt: now, updatedAt: now, master: DEFAULT_MASTER, tracks: [] };
      await saveProject(proj);
      setActiveProjectId(id);
      if (typeof window !== "undefined") localStorage.setItem("vocal-studio:lastProject", id);
      await refreshProjects();
      setSaveState("saved");
      setCloudSync({ state: "off" });
      setTab("tracks");
      setProjectsOpen(false);
      setNewProjectOpen(false);
      notify(`Started “${normalizedName}”`);
    } catch (e: any) {
      notify("Could not create project: " + (e?.message ?? e), "err");
    } finally {
      setNewProjectBusy(false);
    }
  }, [tracks, stop, notify, refreshProjects, setActiveProjectId]);

  const handlePushAndCreate = useCallback(async (name: string) => {
    setNewProjectBusy(true);
    try {
      const ok = await handleCloudPush();
      if (!ok) return;
      await createFreshProject(name);
    } finally {
      setNewProjectBusy(false);
    }
  }, [handleCloudPush, createFreshProject]);

  const restoreSnapshot = useCallback((snap: { tracks: Track[]; master: MasterSettings; projectName: string }) => {
    stop();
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
  }, [tracks, stop]);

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
    // An untouched, default-named empty session has nothing to remember yet.
    // Once a project id exists OR the user names an empty project, persist it
    // so the name and empty timeline survive reload.
    if (tracks.length === 0 && !projectId && normalizeProjectName(projectName) === DEFAULT_PROJECT_NAME) return;
    const t = setTimeout(async () => {
      const id = projectId || Math.random().toString(36).slice(2, 10);
      if (!projectId) setActiveProjectId(id);
      const existing = projectsRef.current.find((p) => p.id === id);
      const proj: Project = { id, name: normalizeProjectName(projectName), createdAt: existing?.createdAt ?? Date.now(), updatedAt: Date.now(), master, tracks: tracks.map((t) => trackToProjectTrack(t)) };
      setSaveState("saving");
      await saveProject(proj);
      if (projectIdRef.current !== id) return;
      setSaveState("saved");
      await refreshProjects();
      if (projectIdRef.current === id && typeof window !== "undefined") localStorage.setItem("vocal-studio:lastProject", id);
    }, 1500);
    return () => clearTimeout(t);
  }, [tracks, master, projectName, projectId, refreshProjects, setActiveProjectId]);

  const insertAsset = useCallback(async (asset: any) => {
    try {
      await engineRef.current?.resume();
      if (asset.type === "preset") {
        const targetId = selectedId || tracks[0]?.id;
        if (!targetId) { setImportStatus("Select a track to apply the preset."); return; }
        updateTrack(targetId, asset.data);
        setImportStatus("Applied preset: " + asset.name);
        return;
      }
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
        loop: false,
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
        offset: 0,
        trimEnd: null,
        start: 0,
        recordedAt: Date.now(),
        color: COLORS[tracks.length % COLORS.length],
      };
      setTracks((prev) => [...prev, t]);
      engineRef.current?.createTrackGraph(t);
      setImportStatus("Inserted asset: " + asset.name);
    } catch (e: any) {
      setImportStatus("Insert failed: " + (e?.message ?? e));
    }
  }, [tracks.length, selectedId]);

  const exportWav = useCallback(async () => {
    const playable = tracks.filter((t) => t.buffer) as (Track & { buffer: AudioBuffer })[];
    const buf = await renderMix(playable, master);
    const wav = audioBufferToWav(buf);
    downloadBlob(wav, "mix.wav");
  }, [tracks, master]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing =
        !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (typing || mod) return;
      if (e.code === "Space") {
        e.preventDefault();
        if (isRecording) return;
        if (isPlaying) pause();
        else play();
      } else if (e.key === "Escape") {
        if (detailTrackId) setDetailTrackId(null);
        else if (projectsOpen) setProjectsOpen(false);
        else if (isRecording) stopRecord();
        else if (isPlaying) stop();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isPlaying, isRecording, pause, play, stop, undo, redo, detailTrackId, projectsOpen, stopRecord]);

  const duration = Math.max(0, ...tracks.map(clipLength));
  const timelineEnd = Math.max(
    0,
    ...tracks.map((t) => (t.buffer ? trackAudibleEnd(t) : 0)),
    loopEnabled && loopEnd != null ? loopEnd : 0
  );
  const recordTargetName = tracks.find((t) => t.id === recordingTargetId)?.name ?? null;
  const canUndo = historyIndexRef.current > 0;
  const canRedo = historyIndexRef.current < historyRef.current.length - 1;
  const currentProjectSig = useMemo(
    () => projectSignature(tracks, master, projectName),
    [tracks, master, projectName]
  );
  const activeBackup = projectId ? cloudBackups[projectId] : undefined;
  const projectHasWork = tracks.length > 0;
  const projectUnsynced =
    projectHasWork && (!cloudConfigured || !activeBackup || activeBackup.sig !== currentProjectSig);
  const isProjectBackedUp = (p: Project) =>
    p.id === projectId
      ? cloudConfigured && !!activeBackup && activeBackup.sig === currentProjectSig
      : cloudConfigured && (cloudBackups[p.id]?.at ?? 0) >= p.updatedAt;

  const NAV: { group: string; items: { key: typeof tab; label: string; icon: React.ReactNode }[] }[] = [
    {
      group: "Studio",
      items: [
        { key: "tracks", label: "Tracks", icon: <IconGrid size={15} /> },
        { key: "timeline", label: "Timeline", icon: <IconTrim size={15} /> },
        { key: "mixer", label: "Mixer", icon: <IconSliders size={15} /> },
        { key: "master", label: "Master", icon: <IconSparkles size={15} /> },
        { key: "export", label: "Export", icon: <IconDownload size={15} /> },
      ],
    },
    {
      group: "Create",
      items: [
        { key: "producer", label: "AI Producer", icon: <IconSparkles size={15} /> },
        { key: "instrumental", label: "Instrumental Lab", icon: <IconSparkles size={15} /> },
        { key: "vocal", label: "Vocal Chain", icon: <IconSparkles size={15} /> },
        { key: "piano", label: "Piano Roll", icon: <IconPiano size={15} /> },
        { key: "drums", label: "Beatbox → Drums", icon: <IconDrum size={15} /> },
        { key: "midi", label: "Vocal → MIDI", icon: <IconWave size={15} /> },
        { key: "acapella", label: "Acapella", icon: <IconMic size={15} /> },
      ],
    },
    {
      group: "Library",
      items: [
        { key: "assets", label: "Assets", icon: <IconFolder size={15} /> },
        { key: "analyzer", label: "Spectrum", icon: <IconWave size={15} /> },
      ],
    },
    {
      group: "Assist",
      items: [{ key: "ai", label: "AI Assist", icon: <IconSparkles size={15} /> }],
    },
  ];

  const goTab = (k: typeof tab) => {
    setTab(k);
    setMobileNav(false);
  };

  return (
    <div className="h-dvh flex flex-col overflow-hidden">
      {/* ---------------------------------------------------------------- */}
      {/* Header                                                           */}
      {/* ---------------------------------------------------------------- */}
      <header className="glass shrink-0 z-40 pt-[env(safe-area-inset-top)]">
        <div className="flex items-center gap-2 px-2.5 sm:px-3 md:px-5 h-14">
          <button
            className="icon-btn md:hidden shrink-0"
            onClick={() => setMobileNav(true)}
            aria-label="Open menu"
          >
            <IconMenu size={18} />
          </button>

          <a href="#" className="flex items-center gap-2 shrink-0" onClick={(e) => e.preventDefault()}>
            <img src="/logo.svg" alt="teChia Studio" className="w-8 h-8 rounded-lg" />
            <div className="hidden sm:block leading-none">
              <div className="text-[13px] font-semibold tracking-tight">
                teChia <span className="text-[#8a90a2] font-normal">Studio</span>
              </div>
              <div className="text-[9px] uppercase tracking-[0.18em] text-[#6f778b] mt-0.5">
                Mouth → Master
              </div>
            </div>
          </a>

          <div className="hidden md:block w-px h-6 bg-white/10 mx-1.5" />

          <input
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            onBlur={() => setProjectName((name) => normalizeProjectName(name))}
            className="!bg-transparent !border-transparent hover:!border-white/10 focus:!border-[#7c5cff]/60 !px-2 !py-1 text-[13px] font-medium w-[146px] sm:w-[190px] rounded-md min-w-0 shrink truncate"
            aria-label="Project name"
          />

          <button
            onClick={openNewProject}
            disabled={isRecording}
            className="btn !h-8 !px-2 sm:!px-2.5 shrink-0 disabled:opacity-40"
            title="Start a new project"
            aria-label="New project"
          >
            <IconPlus size={14} />
            <span className="hidden sm:inline text-[11px]">New</span>
          </button>

          <span className="hidden lg:flex items-center gap-1.5 text-[10px] text-[#6f778b]">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                saveState === "saving" ? "bg-[#f59e0b] animate-pulse" : "bg-[#3ddc97]"
              }`}
            />
            {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved locally" : "Autosave on"}
          </span>

          <div className="ml-auto flex items-center gap-1">
            <div
              className="flex items-center gap-1.5 pl-2.5 pr-2 py-1 rounded-full bg-white/[0.04] border border-white/10"
              role="status"
              aria-live="polite"
              title={cloudSync.message || (cloudConfigured ? "Cloud sync" : "Cloud sync not configured")}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  cloudSync.state === "busy" ? "bg-[#f59e0b] animate-pulse" : cloudSync.state === "ok" ? "bg-[#3ddc97]" : cloudSync.state === "err" ? "bg-[#ff5c7a]" : "bg-[#5f6779]"
                }`}
              />
              <span className="hidden md:inline text-[10px] text-[#8a90a2] truncate max-w-[110px]">
                Cloud {cloudSync.state === "off" ? "off" : cloudSync.state === "busy" ? "syncing" : cloudSync.state === "ok" ? `synced${cloudSync.last ? ` · ${cloudSync.last}` : ""}` : "error"}
                {cloudSync.state === "err" && cloudSync.message ? ` · ${cloudSync.message}` : ""}
              </span>
              <button
                onClick={handleCloudPush}
                disabled={cloudBusy}
                className="icon-btn !h-7 !w-7 disabled:opacity-40"
                title="Push project to cloud"
                aria-label="Push to cloud"
              >
                <IconUpload size={13} />
              </button>
              <button
                onClick={handleCloudPull}
                disabled={cloudBusy}
                className="icon-btn !h-7 !w-7 disabled:opacity-40"
                title="Pull project from cloud"
                aria-label="Pull from cloud"
              >
                <IconDownload size={13} />
              </button>
            </div>

            <div className="hidden sm:flex items-center gap-0.5 mr-1">
              <button
                onClick={undo}
                disabled={!canUndo}
                className="icon-btn disabled:opacity-30"
                title="Undo"
                aria-label="Undo"
              >
                <IconUndo size={15} />
              </button>
              <button
                onClick={redo}
                disabled={!canRedo}
                className="icon-btn disabled:opacity-30"
                title="Redo"
                aria-label="Redo"
              >
                <IconRedo size={15} />
              </button>
            </div>

            <button
              onClick={() => setTab("producer")}
              disabled={tracks.length === 0}
              className="btn btn-primary !h-9 hidden sm:flex"
              title="AI Producer — turn a hum or beatbox into a finished record"
            >
              <IconSparkles size={14} />
              <span className="hidden md:inline">AI Producer</span>
            </button>

            <button
              onClick={() => setTab("producer")}
              disabled={tracks.length === 0}
              className="icon-btn sm:hidden disabled:opacity-40"
              title="AI Producer"
              aria-label="AI Producer"
            >
              <IconSparkles size={16} className="text-[#b9a6ff]" />
            </button>

            <CreditsPill compact />

            <button
              onClick={() => setProjectsOpen(true)}
              className="btn !h-9 !px-2.5"
              title="Projects"
              aria-label="Projects"
            >
              <IconFolder size={15} />
              <span className="hidden lg:inline">Projects</span>
            </button>
            <button
              onClick={() => setSettingsOpen(true)}
              className="icon-btn"
              title="Settings & API keys"
              aria-label="Settings"
            >
              <IconSettings size={16} />
            </button>
          </div>
        </div>
      </header>

      {aiEngineerStatus && (
        <div className="shrink-0 px-3 md:px-4 py-1.5 text-[11px] text-[#5eead4] bg-[#2dd4bf]/5 border-b border-white/5 flex items-center gap-2">
          <IconSparkles size={12} className="shrink-0" />
          <span className="truncate">{aiEngineerStatus}</span>
        </div>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* Transport (pinned under the header so it stays reachable)         */}
      {/* ---------------------------------------------------------------- */}
      <div className="shrink-0 relative z-30">
        <Transport
        isPlaying={isPlaying}
        isRecording={isRecording}
        isPaused={isPaused}
        playhead={playhead}
        duration={duration}
        inputLevel={level}
        recordTargetName={recordTargetName}
        selectedInputId={selectedInputId}
        importBusy={importBusy}
        recordWithBacking={recordWithBacking}
        metronomeEnabled={metronomeEnabled}
        tempo={tempo}
        loopEnabled={loopEnabled}
        loopStart={loopStart}
        loopEnd={loopEnd}
        onPlay={play}
        onPause={pause}
        onStop={stop}
        onRecord={() => {
          const sel = tracks.find((t) => t.id === selectedId);
          startRecord(sel && !sel.buffer ? sel.id : undefined);
        }}
        onPauseRecord={pauseRecord}
        onResumeRecord={resumeRecord}
        onStopRecord={stopRecord}
        onImport={() => fileInputRef.current?.click()}
        onAddTrack={() => addTrack("vocal")}
        onToggleBacking={() => setRecordWithBacking((v) => !v)}
        onToggleMetronome={toggleMetronome}
        onTapTempo={handleTapTempo}
        tapBpm={tapBpm}
        onSeek={seek}
        onSetTempo={(bpm) => setMaster((m) => ({ ...m, tempo: bpm }))}
        onToggleLoop={() => setMaster((m) => ({ ...m, loopEnabled: !(m.loopEnabled ?? false) }))}
        onSetLoopStart={(s) => setMaster((m) => ({ ...m, loopStart: s }))}
        onSetLoopEnd={(s) => setMaster((m) => ({ ...m, loopEnd: s }))}
        onSelectInput={handleSelectInput}
        onAddMarker={() => {
          const t = Math.round(playheadRef.current * 100) / 100;
          setMaster((m) => ({
            ...m,
            markers: [...(m.markers ?? []), { name: `Marker ${(m.markers?.length ?? 0) + 1}`, time: t }],
          }));
          notify(`Marker added at ${t.toFixed(2)}s`);
        }}
      />
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,video/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.mp4,.mov,.webm,.mkv"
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

      {/* ---------------------------------------------------------------- */}
      {/* Body                                                             */}
      {/* ---------------------------------------------------------------- */}
      <div
        className="flex flex-1 min-h-0 relative overflow-hidden"
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
      >
        {mobileNav && (
          <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-30 md:hidden" onClick={() => setMobileNav(false)} />
        )}

        <aside
          className={`${
            mobileNav ? "flex" : "hidden"
          } md:flex flex-col w-[248px] md:w-[232px] shrink-0 border-r border-white/5 bg-[#0a0c11] md:bg-[#0a0c11]/60 fixed md:static inset-y-0 left-0 z-40 md:z-auto pt-[env(safe-area-inset-top)] md:pt-0 overflow-hidden`}
        >
          <div className="flex items-center justify-between px-3 h-14 md:hidden border-b border-white/5 shrink-0">
            <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#8a90a2]">Menu</span>
            <button className="icon-btn" onClick={() => setMobileNav(false)} aria-label="Close menu">
              <IconX size={16} />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain scrollbar px-2.5 py-3">
            <button
              onClick={() => { setMobileNav(false); openNewProject(); }}
              disabled={isRecording}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg mb-3 border border-[#7c5cff]/30 bg-[#7c5cff]/12 text-[12.5px] text-white hover:bg-[#7c5cff]/20 disabled:opacity-40 transition"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-[#7c5cff] to-[#2dd4bf] text-black">
                <IconPlus size={13} />
              </span>
              New project
            </button>
            {NAV.map((g) => (
              <div key={g.group} className="mb-4">
                <div className="text-[9px] uppercase tracking-[0.16em] text-[#5f6779] px-2 mb-1.5">
                  {g.group}
                </div>
                {g.items.map((item) => (
                  <button
                    key={item.key}
                    onClick={() => goTab(item.key)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-[7px] rounded-lg mb-0.5 text-[12.5px] transition ${
                      tab === item.key
                        ? "bg-gradient-to-r from-[#7c5cff]/22 to-transparent text-white border border-[#7c5cff]/25"
                        : "text-[#8a90a2] hover:text-white hover:bg-white/[0.05] border border-transparent"
                    }`}
                  >
                    <span className={tab === item.key ? "text-[#b9a6ff]" : "text-[#6f778b]"}>{item.icon}</span>
                    {item.label}
                  </button>
                ))}
              </div>
            ))}
            <div className="mt-2">
              <CoachTips />
            </div>
          </div>

          <div className="shrink-0 px-3 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] border-t border-white/5 text-[9.5px] text-[#5f6779] leading-relaxed">
            <div className="flex items-center gap-1.5 mb-0.5">
              <IconSave size={11} /> Local-first · auto-saved
            </div>
            {projects.length > 0 && <div>{projects.length} project{projects.length > 1 ? "s" : ""} on this device</div>}
          </div>
        </aside>

        <main className="flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-contain scrollbar">
          <div className="max-w-5xl mx-auto px-3 md:px-5 py-3 md:py-4 pb-[calc(7rem+env(safe-area-inset-bottom))]">
            {tab === "timeline" && (
              <Timeline
                tracks={tracks}
                playhead={playhead}
                isPlaying={isPlaying}
                tempo={tempo}
                markers={master.markers ?? []}
                onUpdate={updateTrack}
                onSeek={seek}
                onSplit={(id, time) => splitAt(id, time)}
                onSplitRange={(id, s, e) => splitRange(id, s, e)}
                onDelete={removeTrack}
                onMarkersChange={(m) => setMaster((mm) => ({ ...mm, markers: m }))}
              />
            )}
            {tab === "producer" && (
              <ProducerHub
                tracks={tracks}
                selectedId={selectedId}
                onSelectTrack={setSelectedId}
                onAddTrack={(buffer, name) => addTrack("instrumental", buffer, name)}
                onUpdateTrack={updateTrack}
                master={master}
                onChangeMaster={(patch) => setMaster((m) => ({ ...m, ...patch }))}
                onToast={notify}
                onGoRecord={() => {
                  setTab("tracks");
                  setMobileNav(false);
                }}
              />
            )}
            <div className={tab === "instrumental" ? "" : "hidden"}>
              <InstrumentalLab
                tracks={tracks}
                selectedId={selectedId}
                onSelectTrack={setSelectedId}
                engine={engineRef.current}
                onStopPlayback={stop}
                onAddTrack={(buffer, name) => addTrack("instrumental", buffer, name)}
                onReplaceTrack={replaceTrackBuffer}
                onToast={notify}
              />
            </div>
            {tab === "vocal" && (
              <VocalChain tracks={tracks} selectedId={selectedId} onSelectTrack={setSelectedId} onUpdate={updateTrack} onToast={notify} />
            )}
            {tab === "tracks" && (
              <>
                <div className="flex items-end justify-between mb-3">
                  <div>
                    <h1 className="text-base md:text-lg font-semibold tracking-tight">Session</h1>
                    <p className="text-[11px] text-[#7f879b]">
                      {tracks.length} track{tracks.length === 1 ? "" : "s"} · drag the mini-timeline bar to reposition · drag the waveform to select · shift-drag to move · handles trim
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button className="btn btn-sm" onClick={() => addTrack("vocal")}>
                      + Vocal
                    </button>
                    <button className="btn btn-sm" onClick={() => addTrack("instrumental")}>
                      + Instrumental
                    </button>
                  </div>
                </div>
                <TrackList
                  tracks={tracks}
                  selectedId={selectedId}
                  playhead={playhead}
                  isPlaying={isPlaying}
                  projectDuration={timelineEnd}
                  markers={master.markers ?? []}
                  recordingTargetId={recordingTargetId}
                  busyTrackId={busyTrackId}
                  busyLabel={busyLabel}
                  onSelect={setSelectedId}
                  onRemove={removeTrack}
                  onRename={renameTrack}
                  onUpdate={updateTrack}
                  onReorder={reorderTracks}
                  onRecordInto={(id) => startRecord(id)}
                  onUploadInto={(id) => {
                    setPendingUploadTrackId(id);
                    fileInputRef.current?.click();
                  }}
                  onOpenDetail={(id) => setDetailTrackId(id)}
                  onOpenFX={(id) => {
                    setSelectedId(id);
                    setTab("mixer");
                  }}
                  onDuplicate={duplicateTrack}
                  onExportStem={exportStem}
                  onMakeInstrumental={openInstrumentalLab}
                  onDenoise={denoiseTrack}
                  onVoiceChain={(id) => { setSelectedId(id); setTab("vocal"); }}
                  onSplitAtPlayhead={splitAtPlayhead}
                  onSplitSelection={splitSelection}
                  onToggleLoop={(id) => updateTrack(id, { loop: !tracks.find((t) => t.id === id)?.loop })}
                  onLoopSelection={(id, s, e) => {
                    const a = Math.min(s, e);
                    const b = Math.max(s, e);
                    if (b - a < 0.05) {
                      notify("Select a longer region to loop.", "err");
                      return;
                    }
                    updateTrack(id, { loop: true, loopStart: a, loopEnd: b });
                    notify("Looping that region on this track — other tracks keep playing.");
                  }}
                  onEditSelection={editSelection}
                  onSeek={seek}
                  onToggleTrackPlay={toggleTrackPlay}
                  onDropFilesInto={(id, files) => {
                    const media = files.filter(
                      (f) => f.type.startsWith("audio/") || f.type.startsWith("video/") || /\.(mp3|wav|m4a|aac|flac|ogg|mp4|mov|webm|mkv|avi)$/i.test(f.name)
                    );
                    if (media.length === 0) {
                      notify("That file isn't audio or video.", "err");
                      return;
                    }
                    importIntoTrack(id, media[0]);
                  }}
                  onAddTrack={() => addTrack("vocal")}
                  onRecord={() => startRecord()}
                  onImport={() => fileInputRef.current?.click()}
                />
              </>
            )}
            {tab === "mixer" && <Mixer tracks={tracks} onUpdate={updateTrack} master={master} />}
            {tab === "master" && (
              <MasterPanel
                master={master}
                onChange={setMaster}
                tracks={tracks}
                report={engineerReport}
                aiBusy={aiEngineerBusy}
                aiStatus={aiEngineerStatus}
                onAIEngineer={aiSoundEngineer}
                onAnalyzeMix={analyzeMixOnly}
                onDownloadMaster={exportWav}
              />
            )}
            {tab === "export" && <ExportPanel tracks={tracks} master={master} onWav={exportWav} />}
            {tab === "acapella" && <AcapellaPanel tracks={tracks} engine={engineRef.current!} />}
            {tab === "midi" && <VocalToMidi tracks={tracks} />}
            {tab === "drums" && <BeatboxToDrums tracks={tracks} />}
            {tab === "piano" && <PianoRoll />}
            {tab === "analyzer" && <SpectrumAnalyzer />}
            {tab === "assets" && <AssetLibrary onInsert={insertAsset} />}
            {tab === "ai" && <AIPanel tracks={tracks} />}
          </div>
        </main>
      </div>

      {/* ---------------------------------------------------------------- */}
      {/* Projects                                                         */}
      {/* ---------------------------------------------------------------- */}
      {projectsOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-3" onClick={() => setProjectsOpen(false)}>
          <div className="bg-[#0f1219] rounded-2xl p-4 md:p-5 w-full max-w-lg border border-white/10 shadow-2xl max-h-[88vh] overflow-y-auto scrollbar animate-slide-up" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4">
              <div>
                <h2 className="text-base font-semibold">Projects</h2>
                <p className="text-[10px] text-[#7f879b]">Saved in this browser (IndexedDB). Restored automatically on refresh.</p>
              </div>
              <button className="icon-btn" onClick={() => setProjectsOpen(false)} aria-label="Close">
                <IconX size={16} />
              </button>
            </div>
            <button
              onClick={() => { setProjectsOpen(false); openNewProject(); }}
              disabled={isRecording}
              className="w-full flex items-center gap-3 rounded-xl border border-[#7c5cff]/35 bg-[#7c5cff]/12 p-3 mb-4 hover:bg-[#7c5cff]/20 disabled:opacity-40 transition text-left"
            >
              <span className="h-9 w-9 shrink-0 rounded-xl bg-gradient-to-br from-[#7c5cff] to-[#2dd4bf] text-black flex items-center justify-center">
                <IconPlus size={17} />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[12.5px] font-semibold text-white">New project</span>
                <span className="block text-[10px] text-[#9aa1b4]">Clean studio, empty timeline</span>
              </span>
              <span className="text-[#b9a6ff] text-sm shrink-0">→</span>
            </button>
            <div className="flex gap-1.5 mb-4 flex-wrap">
              <button onClick={saveCurrentProject} className="btn btn-sm btn-primary">Save current</button>
              <button onClick={handleCloudPush} disabled={cloudBusy} className="btn btn-sm btn-accent">
                {cloudBusy ? "Pushing…" : "Push to cloud"}
              </button>
              <button onClick={handleCloudPull} disabled={cloudBusy} className="btn btn-sm">
                {cloudBusy ? "Pulling…" : "Pull from cloud"}
              </button>
              <button
                onClick={async () => {
                  try {
                    const proj: Project = { id: projectId || "export", name: projectName, createdAt: Date.now(), updatedAt: Date.now(), master, tracks: tracks.map((t) => trackToProjectTrack(t)) };
                    const blob = await exportProjectFileBlob(proj);
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `${projectName || "project"}-backup.json`;
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  } catch (e: any) {
                    notify("Export failed: " + (e?.message ?? e), "err");
                  }
                }}
                className="btn btn-sm"
              >
                Export backup
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto scrollbar space-y-1.5">
              {projects.length === 0 && <div className="text-[#8a90a2] text-sm py-6 text-center">No saved projects yet.</div>}
              {projects.map((p) => (
                <div
                  key={p.id}
                  className={`flex items-center gap-2 rounded-lg p-2.5 border ${
                    p.id === projectId ? "border-[#7c5cff]/40 bg-[#7c5cff]/8" : "border-white/8 bg-white/[0.02]"
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-[12.5px] truncate">
                      {p.name} {p.id === projectId && <span className="text-[10px] text-[#b9a6ff]">· open</span>}
                    </div>
                    <div className="text-[10px] text-[#7f879b] flex items-center gap-1.5 flex-wrap">
                      <span>{new Date(p.updatedAt).toLocaleString()} · {p.tracks.length} track{p.tracks.length === 1 ? "" : "s"}</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${
                          isProjectBackedUp(p)
                            ? "bg-[#3ddc97]/12 text-[#8fe3bd]"
                            : "bg-[#f59e0b]/12 text-[#fcd34d]"
                        }`}
                      >
                        <span className={`w-1 h-1 rounded-full ${isProjectBackedUp(p) ? "bg-[#3ddc97]" : "bg-[#fbbf24]"}`} />
                        {isProjectBackedUp(p) ? "Cloud" : "Local only"}
                      </span>
                    </div>
                  </div>
                  <button onClick={() => loadProjectById(p.id)} className="btn btn-sm btn-primary">Open</button>
                  <button
                    onClick={async () => {
                      await deleteProject(p.id);
                      await refreshProjects();
                    }}
                    className="icon-btn hover:!text-[#ff8fa3]"
                    aria-label="Delete project"
                  >
                    <IconX size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {detailTrackId && tracks.find((t) => t.id === detailTrackId) && (
        <TrackDetail
          track={tracks.find((t) => t.id === detailTrackId)!}
          onUpdate={updateTrack}
          onClose={() => setDetailTrackId(null)}
          onOpenFX={() => {
            setDetailTrackId(null);
            setTab("mixer");
          }}
          onVoiceChain={() => {
            setDetailTrackId(null);
            setSelectedId(detailTrackId);
            setTab("vocal");
          }}
          onToast={notify}
        />
      )}

      {/* AI floating action */}
      <button
        onClick={() => setTab("producer")}
        disabled={tracks.length === 0}
        className="fixed bottom-[calc(1.25rem+env(safe-area-inset-bottom))] right-3 md:bottom-6 md:right-6 z-30 h-12 pl-4 pr-4 rounded-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf] text-black font-semibold text-[12.5px] shadow-[0_12px_40px_-10px_rgba(124,92,255,0.9)] disabled:opacity-40 flex items-center gap-2 hover:brightness-110 transition"
        title="AI Producer — hum it, get a finished record"
      >
        <IconSparkles size={16} />
        <span className="hidden sm:inline">Producer</span>
      </button>

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-6 left-1/2 -translate-x-1/2 z-[70] px-4 py-2.5 rounded-xl text-[12px] font-medium shadow-2xl border animate-slide-up max-w-[90vw] text-center ${
            toast.kind === "err"
              ? "bg-[#2a1118] border-[#ff5c7a]/40 text-[#ffb3c0]"
              : "bg-[#0f1a18] border-[#2dd4bf]/35 text-[#8ff5e4]"
          }`}
        >
          {toast.msg}
        </div>
      )}

      {newProjectOpen && (
        <NewProjectModal
          currentName={projectName}
          hasWork={projectHasWork}
          unsynced={projectUnsynced}
          cloudConfigured={cloudConfigured}
          busy={newProjectBusy}
          onClose={() => { if (!newProjectBusy) setNewProjectOpen(false); }}
          onCreate={(name) => { void createFreshProject(name); }}
          onPushAndCreate={(name) => { void handlePushAndCreate(name); }}
          onOpenSettings={() => {
            reopenNewProjectRef.current = true;
            setNewProjectOpen(false);
            setSettingsOpen(true);
          }}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          setCloudConfigured(isCloudConfigured());
          if (reopenNewProjectRef.current) {
            reopenNewProjectRef.current = false;
            setNewProjectOpen(true);
          }
        }}
      />

      <CreditsModal />
    </div>
  );
}
