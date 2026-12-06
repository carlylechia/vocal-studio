"use client";
import { Track, MasterSettings } from "@/lib/audio/engine";
import { audioBufferToWav } from "@/lib/audio/mixdown";

export type ProjectTrack = {
  id: string;
  name: string;
  kind: Track["kind"];
  playing: boolean;
  offset: number;
  trimEnd: number | null;
  start: number;
  loop: boolean;
  loopStart?: number;
  loopEnd?: number;
  color: string;
  gain: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  hidden?: boolean;
  /** clips sharing this group render in one timeline row */
  clipGroup?: string;
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  reverb: number;
  delay: number;
  delayTime: number;
  delayFeedback: number;
  chorus: number;
  chorusRate: number;
  chorusDepth: number;
  saturation: number;
  limiterThreshold: number;
  sidechain: boolean;
  sidechainAmount: number;
  sidechainTrigger: string;
  buffer: Blob | null;
};

export type Project = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  master: MasterSettings;
  tracks: ProjectTrack[];
};

export const DEFAULT_PROJECT_NAME = "Untitled Project";

/** Canonical persisted project name. `name` is data, not transient header text. */
export function normalizeProjectName(name: unknown, fallback = DEFAULT_PROJECT_NAME): string {
  if (typeof name !== "string") return fallback;
  const trimmed = name.trim();
  return trimmed || fallback;
}

const DB_NAME = "teChia-studio";
const STORE = "projects";

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveProject(project: Project) {
  const db = await openDB();
  const value: Project = { ...project, name: normalizeProjectName(project.name) };
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const getReq = store.get(value.id);
    getReq.onsuccess = () => {
      const existing = getReq.result as Project | undefined;
      // Do not let an older async snapshot overwrite a newer project name/data.
      if (existing && Number(existing.updatedAt ?? 0) > Number(value.updatedAt ?? 0)) {
        return;
      }
      store.put(value);
    };
    getReq.onerror = () => reject(getReq.error);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadProject(id: string): Promise<Project | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => {
      const project = req.result as Project | null;
      resolve(project ? { ...project, name: normalizeProjectName(project.name) } : null);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function listProjects(): Promise<Project[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => {
      const projects = (req.result || []) as Project[];
      resolve(projects.map((project) => ({ ...project, name: normalizeProjectName(project.name) })));
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteProject(id: string) {
  const db = await openDB();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function trackToProjectTrack(t: Track, encodeAudio = true): ProjectTrack {
  return {
    id: t.id,
    name: t.name,
    kind: t.kind,
    playing: t.playing,
    offset: t.offset ?? 0,
    trimEnd: t.trimEnd ?? null,
    start: t.start ?? 0,
    loop: t.loop ?? false,
    loopStart: t.loopStart,
    loopEnd: t.loopEnd,
    color: t.color,
    gain: t.gain,
    pan: t.pan,
    mute: t.mute,
    solo: t.solo,
    hidden: t.hidden ?? false,
    eqLow: t.eqLow,
    eqMid: t.eqMid,
    eqHigh: t.eqHigh,
    reverb: t.reverb,
    delay: t.delay,
    delayTime: t.delayTime,
    delayFeedback: t.delayFeedback,
    chorus: t.chorus,
    chorusRate: t.chorusRate,
    chorusDepth: t.chorusDepth,
    saturation: t.saturation,
    limiterThreshold: t.limiterThreshold,
    sidechain: t.sidechain,
    sidechainAmount: t.sidechainAmount,
    sidechainTrigger: t.sidechainTrigger,
    buffer: encodeAudio && t.buffer ? audioBufferToWav(t.buffer) : ((t.buffer ?? null) as unknown as Blob | null),
    clipGroup: t.clipGroup ?? undefined,
  };
}

export async function projectTrackToTrack(pt: ProjectTrack, ctx: AudioContext, engine: any): Promise<Track> {
  let buffer: AudioBuffer | null = null;
  if (pt.buffer) {
    try {
      // Cloud pull already decodes PCM16 into an AudioBuffer; IndexedDB
      // stores Blobs (WAV) which need decoding.
      if (typeof (pt.buffer as any).getChannelData === "function") {
        buffer = pt.buffer as unknown as AudioBuffer;
      } else if (typeof (pt.buffer as any).arrayBuffer === "function") {
        const arr = await (pt.buffer as Blob).arrayBuffer();
        buffer = await ctx.decodeAudioData(arr);
      }
    } catch (e) {
      // Never let one unreadable clip take down the whole project. Keep the
      // track metadata so the user can re-import or re-record the audio.
      console.warn("Could not decode audio for track", pt.name, e);
      buffer = null;
    }
  }
  const t: Track = {
    id: pt.id,
    name: pt.name,
    kind: pt.kind,
    playing: pt.playing,
    offset: pt.offset ?? 0,
    trimEnd: pt.trimEnd ?? null,
    start: pt.start ?? 0,
    loop: pt.loop ?? false,
    loopStart: pt.loopStart,
    loopEnd: pt.loopEnd,
    buffer,
    gain: pt.gain,
    pan: pt.pan,
    mute: pt.mute,
    solo: pt.solo,
    hidden: pt.hidden ?? false,
    clipGroup: pt.clipGroup,
    eqLow: pt.eqLow,
    eqMid: pt.eqMid,
    eqHigh: pt.eqHigh,
    reverb: pt.reverb,
    delay: pt.delay,
    delayTime: pt.delayTime,
    delayFeedback: pt.delayFeedback,
    chorus: pt.chorus,
    chorusRate: pt.chorusRate,
    chorusDepth: pt.chorusDepth,
    saturation: pt.saturation,
    limiterThreshold: pt.limiterThreshold,
    sidechain: pt.sidechain,
    sidechainAmount: pt.sidechainAmount,
    sidechainTrigger: pt.sidechainTrigger,
    recordedAt: Date.now(),
    color: pt.color,
  };
  if (buffer) engine.createTrackGraph(t);
  return t;
}
