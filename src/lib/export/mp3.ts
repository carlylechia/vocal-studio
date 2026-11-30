"use client";

// Self-hosted ffmpeg.wasm (UMD) loader.
// Files live in /public/ffmpeg so the worker + core are same-origin and satisfy
// the COOP/COEP headers required for SharedArrayBuffer.

const BASE = "/ffmpeg";

type FFmpegLike = {
  loaded: boolean;
  load: (opts?: Record<string, unknown>) => Promise<void>;
  exec: (args: string[]) => Promise<number>;
  writeFile: (name: string, data: Uint8Array) => Promise<boolean>;
  readFile: (name: string) => Promise<Uint8Array | string>;
  deleteFile: (name: string) => Promise<boolean>;
  on: (ev: string, cb: (e: any) => void) => void;
  off: (ev: string, cb: (e: any) => void) => void;
  terminate: () => void;
};

let ffmpegInstance: FFmpegLike | null = null;
let loadingPromise: Promise<FFmpegLike> | null = null;
let scriptPromise: Promise<void> | null = null;

function absolute(path: string) {
  if (typeof window === "undefined") return path;
  return new URL(path, window.location.origin).href;
}

function loadScript(src: string): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser only"));
  if ((window as any).FFmpegWASM?.FFmpeg) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-ts-ffmpeg="1"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("ffmpeg.js failed to load")));
      return;
    }
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.dataset.tsFfmpeg = "1";
    const timer = window.setTimeout(() => reject(new Error("Timed out loading ffmpeg.js")), 30000);
    s.onload = () => {
      window.clearTimeout(timer);
      resolve();
    };
    s.onerror = () => {
      window.clearTimeout(timer);
      scriptPromise = null;
      reject(new Error("Could not load /ffmpeg/ffmpeg.js"));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error(message)), ms);
    p.then(
      (v) => {
        window.clearTimeout(t);
        resolve(v);
      },
      (e) => {
        window.clearTimeout(t);
        reject(e);
      }
    );
  });
}

export async function loadFfmpeg(
  onProgress?: (p: number) => void,
  onLog?: (line: string) => void
): Promise<FFmpegLike> {
  if (ffmpegInstance?.loaded) return ffmpegInstance;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    await loadScript(`${BASE}/ffmpeg.js`);
    const Ctor = (window as any).FFmpegWASM?.FFmpeg;
    if (!Ctor) throw new Error("ffmpeg engine unavailable — check /ffmpeg/ffmpeg.js");

    const ff = new Ctor() as FFmpegLike;
    ff.on("progress", ({ progress }: { progress: number }) => {
      if (Number.isFinite(progress)) onProgress?.(Math.max(0, Math.min(1, progress)));
    });
    ff.on("log", ({ message }: { message: string }) => onLog?.(message));

    await withTimeout(
      // NOTE: no classWorkerURL — the UMD build resolves its own classic worker
      // from the script's publicPath (/ffmpeg/814.ffmpeg.js). Passing
      // classWorkerURL forces a module worker and can hang on some hosts.
      ff.load({
        coreURL: absolute(`${BASE}/ffmpeg-core.js`),
        wasmURL: absolute(`${BASE}/ffmpeg-core.wasm`),
      }),
      180000,
      "Audio engine took too long to start. Check your connection and try again."
    );

    ffmpegInstance = ff;
    return ff;
  })().catch((e) => {
    loadingPromise = null;
    try {
      ffmpegInstance?.terminate();
    } catch {}
    ffmpegInstance = null;
    throw e;
  });

  return loadingPromise;
}

export function isFfmpegReady() {
  return !!ffmpegInstance?.loaded;
}

export async function fileToBytes(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

function extensionFor(file: File): string {
  const m = /\.([a-z0-9]+)$/i.exec(file.name);
  if (m) return m[1].toLowerCase();
  if (file.type.includes("mp4")) return "mp4";
  if (file.type.includes("quicktime")) return "mov";
  if (file.type.includes("webm")) return "webm";
  if (file.type.includes("mpeg")) return "mp3";
  if (file.type.includes("wav")) return "wav";
  if (file.type.includes("ogg")) return "ogg";
  return "bin";
}

function bytesToBlob(data: Uint8Array | string, type: string): Blob {
  if (typeof data === "string") return new Blob([data], { type });
  const copy = new Uint8Array(data.length);
  copy.set(data);
  return new Blob([copy.buffer], { type });
}

/** Extract / convert any audio or video file into a WAV blob using ffmpeg.wasm. */
export async function mediaToWav(
  file: File,
  onProgress?: (p: number) => void,
  onLog?: (line: string) => void
): Promise<Blob> {
  const ff = await loadFfmpeg(onProgress, onLog);
  const input = `in.${extensionFor(file)}`;
  const output = "out.wav";
  try {
    await ff.writeFile(input, await fileToBytes(file));
    const code = await ff.exec([
      "-hide_banner",
      "-i",
      input,
      "-vn",
      "-sn",
      "-dn",
      "-ac",
      "2",
      "-ar",
      "48000",
      "-c:a",
      "pcm_s16le",
      "-f",
      "wav",
      output,
    ]);
    if (code !== 0) throw new Error("This file has no readable audio track (or uses an unsupported codec).");
    const data = await ff.readFile(output);
    return bytesToBlob(data, "audio/wav");
  } finally {
    await ff.deleteFile(input).catch(() => {});
    await ff.deleteFile(output).catch(() => {});
  }
}

export async function encodeMp3(wavBlob: Blob, onProgress?: (p: number) => void): Promise<Blob> {
  const ff = await loadFfmpeg(onProgress);
  try {
    await ff.writeFile("input.wav", await fileToBytes(wavBlob));
    const code = await ff.exec([
      "-hide_banner",
      "-i",
      "input.wav",
      "-codec:a",
      "libmp3lame",
      "-b:a",
      "320k",
      "output.mp3",
    ]);
    if (code !== 0) throw new Error("MP3 encoding failed");
    const data = await ff.readFile("output.mp3");
    return bytesToBlob(data, "audio/mpeg");
  } finally {
    await ff.deleteFile("input.wav").catch(() => {});
    await ff.deleteFile("output.mp3").catch(() => {});
  }
}

export function resetFfmpeg() {
  try {
    ffmpegInstance?.terminate();
  } catch {}
  ffmpegInstance = null;
  loadingPromise = null;
}
