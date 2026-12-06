"use client";

import { getEngine } from "@/lib/audio/engine";
import { normalizeProjectName } from "@/lib/storage/projects";

export type CloudConfig = { url: string; key: string; table: string; autoSync?: boolean };

const KEY = "vocal-studio:cloud";

export function loadCloudConfig(): CloudConfig {
  if (typeof window === "undefined") return { url: "", key: "", table: "projects", autoSync: false };
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
    return { url: parsed.url || "", key: parsed.key || "", table: parsed.table || "projects", autoSync: !!parsed.autoSync };
  } catch {
    return { url: "", key: "", table: "projects", autoSync: false };
  }
}

export function saveCloudConfig(c: CloudConfig) {
  localStorage.setItem(KEY, JSON.stringify(c));
}

export function isCloudConfigured(): boolean {
  const c = loadCloudConfig();
  return !!c.url && !!c.key;
}

async function headers() {
  const c = loadCloudConfig();
  return {
    "Content-Type": "application/json",
    apikey: c.key,
    Authorization: `Bearer ${c.key}`,
    Prefer: "resolution=merge-duplicates",
  };
}

/* ------------------------------------------------------------------ */
/* Cloud-safe audio encoding                                           */
/*                                                                     */
/* IndexedDB can store Blobs/AudioBuffer directly, but JSON (and       */
/* therefore Supabase jsonb) cannot. Older builds pushed `{}` for every */
/* buffer, which made cloud pulls fail. We now encode each AudioBuffer */
/* as 16-bit mono PCM (downsampled to 22050 Hz), gzip it, then base64. */
/* This typically shrinks a vocal recording 8-12× versus raw WAV       */
/* base64, so normal projects fit under the payload limit.             */
/*                                                                     */
/* Local IndexedDB always keeps full-quality audio. The cloud copy is a */
/* smaller, perfectly usable backup/sync copy.                         */
/* ------------------------------------------------------------------ */

const CLOUD_SAMPLE_RATE = 22050; // mono, 16-bit PCM target for cloud storage

function arrayBufferToBase64(buf: ArrayBufferLike): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as unknown as number[]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Downmix to mono, downsample to CLOUD_SAMPLE_RATE, convert to Int16 PCM. */
function audioBufferToPcm16Mono(buffer: AudioBuffer): { sampleRate: number; channels: number; length: number; data: Int16Array } {
  const src = buffer.getChannelData(0);
  const srcCh2 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const srcRate = buffer.sampleRate;
  const ratio = srcRate / CLOUD_SAMPLE_RATE;
  const outLen = Math.floor(buffer.length / ratio);
  const out = new Int16Array(outLen);
  let srcIdx = 0;
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(srcIdx);
    const end = Math.min(src.length, Math.floor(srcIdx + ratio));
    let sumL = 0;
    let count = 0;
    for (let j = start; j < end; j++) { sumL += src[j]; count++; }
    let sumR = 0;
    if (srcCh2) {
      for (let j = start; j < end; j++) { sumR += srcCh2[j]; count++; }
    }
    const mono = count > 0 ? (sumL + sumR) / count : 0;
    // Clamp to [-1,1] then to int16 range
    const v = Math.max(-1, Math.min(1, mono));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    srcIdx += ratio;
  }
  return { sampleRate: CLOUD_SAMPLE_RATE, channels: 1, length: outLen, data: out };
}

/** Rebuild an AudioBuffer from Int16 mono PCM. */
function pcm16MonoToAudioBuffer(ctx: AudioContext, pcm: Int16Array, sampleRate: number): AudioBuffer {
  const buf = ctx.createBuffer(1, pcm.length, sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
  return buf;
}

/* Compress raw PCM bytes (gzip over base64). */
async function gzipBytes(bytes: Uint8Array): Promise<string> {
  try {
    const cs = new CompressionStream("gzip");
    const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(cs);
    const buf = await new Response(stream).arrayBuffer();
    return arrayBufferToBase64(buf);
  } catch {
    return arrayBufferToBase64(bytes.buffer);
  }
}

async function gunzipBytes(b64: string): Promise<Uint8Array<ArrayBuffer>> {
  const bin = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ds = new DecompressionStream("gzip");
  const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  const out = new Uint8Array(buf.byteLength);
  out.set(new Uint8Array(buf));
  return out;
}

/** Resolve any supported buffer form into a real AudioBuffer (or null). */
async function toAudioBuffer(buffer: any): Promise<AudioBuffer | null> {
  if (!buffer) return null;
  // Already an AudioBuffer (what Studio holds in memory).
  if (typeof buffer.getChannelData === "function" && typeof buffer.sampleRate === "number") return buffer;
  // ArrayBuffer / Blob — decode the container (WAV etc.) if possible.
  const isAb = buffer instanceof ArrayBuffer;
  const hasArrayBuffer = typeof buffer.arrayBuffer === "function";
  if (!isAb && !hasArrayBuffer) return null;
  let raw: ArrayBuffer;
  try {
    raw = isAb ? buffer : await buffer.arrayBuffer();
  } catch {
    return null;
  }
  if (!raw || raw.byteLength === 0) return null;
  const eng = getEngine();
  const ctx = eng?.ctx ?? (typeof window !== "undefined" ? new AudioContext() : null);
  if (!ctx) return null;
  try {
    return await ctx.decodeAudioData(raw.slice(0));
  } catch {
    return null;
  }
}

function hasCloudAudio(buffer: any): boolean {
  return !!(
    buffer &&
    ((typeof buffer.getChannelData === "function" && typeof buffer.sampleRate === "number" && buffer.length > 0) ||
      (typeof buffer.arrayBuffer === "function") ||
      buffer instanceof ArrayBuffer ||
      (typeof buffer.__pcm16 === "string" && buffer.__pcm16.length > 0) ||
      (typeof buffer.__wavBase64 === "string" && buffer.__wavBase64.length > 0))
  );
}

/** Convert a buffer to PCM16+gzip, or fall back to gzip'd container bytes. */
async function encodeCloudBuffer(buffer: any): Promise<any | null> {
  if (!buffer) return null;
  // Already encoded (legacy or current) — leave untouched.
  if (typeof buffer === "string" && buffer.startsWith("data:")) return buffer;
  if (typeof buffer === "object" && typeof buffer.__pcm16 === "string" && buffer.__pcm16.length > 0) return buffer;
  if (typeof buffer === "object" && typeof buffer.__wavBase64 === "string" && buffer.__wavBase64.length > 0) return buffer;

  let audioBuf: AudioBuffer | null = null;
  try {
    audioBuf = await toAudioBuffer(buffer);
  } catch {
    audioBuf = null;
  }
  if (audioBuf && typeof audioBuf.getChannelData === "function" && audioBuf.length > 0) {
    try {
      const pcm = audioBufferToPcm16Mono(audioBuf);
      const bytes = new Uint8Array(pcm.data.buffer);
      return {
        __pcm16: await gzipBytes(bytes),
        sampleRate: pcm.sampleRate,
        channels: pcm.channels,
        length: pcm.length,
        encoding: "gzip-pcm16",
      };
    } catch {
      /* fall through to the raw-bytes fallback */
    }
  }

  // Last-resort fallback: preserve the original container bytes. This can
  // happen for exotic Blob formats the browser refuses to decode here, and it
  // is far better than silently losing the recording.
  try {
    let raw: ArrayBuffer | null = null;
    if (buffer instanceof ArrayBuffer) raw = buffer;
    else if (typeof buffer.arrayBuffer === "function") raw = await buffer.arrayBuffer();
    if (raw && raw.byteLength > 0) {
      return {
        __wavBase64: await gzipBytes(new Uint8Array(raw)),
        encoding: "gzip",
        type: (buffer as any).type || "audio/wav",
      };
    }
  } catch {
    /* fall through */
  }

  // Unknown/empty object (for example a legacy `{}` row). There is no audio
  // to preserve, so drop it rather than failing the whole upload.
  return null;
}

export async function serializeProjectForCloud(project: any): Promise<any> {
  const skipped: string[] = [];
  const tracks = await Promise.all(
    (project?.tracks ?? []).map(async (t: any) => {
      const buffer = t?.buffer ?? null;
      const encoded = await encodeCloudBuffer(buffer);
      if (buffer && !encoded) skipped.push(t?.name || t?.id || "unknown");
      return { ...t, buffer: encoded };
    })
  );
  const name = normalizeProjectName(project?.name);
  const out: any = { ...project, id: project?.id, name, tracks };
  if (skipped.length) out.__skippedAudio = skipped;
  return out;
}

export async function deserializeProjectFromCloud(data: any, ctx?: AudioContext | null): Promise<any> {
  if (!data || typeof data !== "object") throw new Error("Cloud project data is missing");
  const name = normalizeProjectName(data.name);
  const tracks = await Promise.all(
    (data.tracks ?? []).map(async (t: any) => {
      let buffer = t?.buffer ?? null;
      if (buffer && typeof buffer === "object" && typeof buffer.__pcm16 === "string") {
        const bytes = buffer.encoding === "gzip-pcm16" ? await gunzipBytes(buffer.__pcm16) : base64ToBytes(buffer.__pcm16);
        const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
        // Rebuild AudioBuffer at the stored sample rate so timing matches.
        const sampleRate = buffer.sampleRate ?? CLOUD_SAMPLE_RATE;
        const audioCtx = ctx ?? (typeof window !== "undefined" ? new AudioContext() : null);
        if (!audioCtx) {
          // No audio context available: keep as a Blob fallback.
          buffer = new Blob([bytes], { type: "audio/wav" });
        } else {
          const ab = pcm16MonoToAudioBuffer(audioCtx, pcm, sampleRate);
          buffer = ab as unknown as Blob; // Tracks hold AudioBuffer; typed as Blob in ProjectTrack
        }
      } else if (buffer && typeof buffer === "object" && typeof buffer.__wavBase64 === "string") {
        // Legacy WAV base64 payload (pre-PCM16). Decode to Blob.
        const rawB64 = buffer.__wavBase64;
        const bytes = buffer.encoding === "gzip" ? await gunzipBytes(rawB64) : base64ToBytes(rawB64);
        buffer = new Blob([bytes], { type: buffer.type || "audio/wav" });
      } else if (typeof buffer === "string" && buffer.startsWith("data:")) {
        const res = await fetch(buffer);
        buffer = await res.blob();
      } else if (!(buffer instanceof Blob)) {
        // Older cloud copies stored Blobs as `{}`. Keep the track metadata;
        // the pull flow will merge in local audio by track id.
        buffer = null;
      }
      return { ...t, buffer };
    })
  );
  return { ...data, name, tracks };
}

function cloudErrorText(res: Response, fallback: string): Promise<string> {
  return res.text().then((t) => {
    try {
      const j = JSON.parse(t);
      const code = j?.code ? ` (code ${j.code})` : "";
      const msg = j?.message || j?.error_description || t;
      return `${msg}${code}`;
    } catch {
      return t || fallback;
    }
  });
}

const CLOUD_FETCH_TIMEOUT_MS = 25000;

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CLOUD_FETCH_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function cloudPushOnce(project: any): Promise<string[]> {
  const c = loadCloudConfig();
  if (!c.url) throw new Error("Cloud not configured");
  const url = `${c.url.replace(/\/$/, "")}/rest/v1/${c.table}`;
  const payload = await serializeProjectForCloud(project);
  const skipped: string[] = Array.isArray(payload?.__skippedAudio) ? payload.__skippedAudio : [];
  if (skipped.length) {
    console.warn(
      `Cloud push: ${skipped.length} track${skipped.length === 1 ? "" : "s"} had no readable audio and was sent without it: ${skipped.join(", ")}`
    );
  }
  const sourceAudioTracks = (project?.tracks ?? []).filter((t: any) => hasCloudAudio(t?.buffer)).length;
  const encodedAudioTracks = (payload?.tracks ?? []).filter((t: any) => hasCloudAudio(t?.buffer)).length;
  if (sourceAudioTracks !== encodedAudioTracks) {
    throw new Error(`Cloud upload stopped: ${sourceAudioTracks} audio track${sourceAudioTracks === 1 ? "" : "s"} became ${encodedAudioTracks} before upload`);
  }
  if (encodedAudioTracks === 0) {
    const existingUrl = `${url}?id=eq.${encodeURIComponent(project.id)}&select=id,name,data&limit=1`;
    const existingRes = await fetchWithTimeout(existingUrl, { headers: await headers() });
    if (!existingRes.ok) throw new Error(`Cloud upload preflight failed: ${await existingRes.text()}`);
    const existingRows = await existingRes.json();
    const existingTracks = Array.isArray(existingRows?.[0]?.data?.tracks) ? existingRows[0].data.tracks : [];
    const existingAudioTracks = existingTracks.filter((t: any) => hasCloudAudio(t?.buffer)).length;
    if (existingAudioTracks > 0) {
      throw new Error("Cloud upload stopped: this project has no readable local audio, so the existing cloud recordings were protected");
    }
  }
  const id = typeof project.id === "string" && project.id ? project.id : "";
  const name = normalizeProjectName(project.name);
  // Keep the relational row and the embedded project record on the same id/name.
  const body = JSON.stringify([{
    id,
    name,
    data: { ...payload, id, name, __skippedAudio: undefined },
    updated_at: new Date(project.updatedAt || Date.now()).toISOString(),
  }]);
  const bodySizeMB = new Blob([body]).size / 1024 / 1024;
  if (bodySizeMB > 25) {
    throw new Error(`Cloud upload stopped: project payload is ${bodySizeMB.toFixed(2)} MB (too large for a single sync). Trim or split the project, or remove some tracks/audio before pushing.`);
  }
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: await headers(),
    body,
  });
  if (!res.ok) throw new Error(await cloudErrorText(res, "Cloud push failed"));

  // Do not trust a successful POST alone. Read the row back and verify the
  // name is identical in both places AND every audio payload survived JSONB.
  const verifyUrl = `${url}?id=eq.${encodeURIComponent(id)}&select=id,name,data&limit=1`;
  const verifyRes = await fetchWithTimeout(verifyUrl, { headers: await headers() });
  if (!verifyRes.ok) throw new Error(`Cloud upload was sent but could not be verified: ${await cloudErrorText(verifyRes, "verify failed")}`);
  const rows = await verifyRes.json();
  const storedRow = rows?.[0];
  const storedName = normalizeProjectName(storedRow?.name, "");
  const storedDataName = normalizeProjectName(storedRow?.data?.name, "");
  if (storedName !== name || storedDataName !== name) {
    throw new Error(`Cloud upload verification failed for project name "${name}"`);
  }
  if (encodedAudioTracks > 0) {
    const storedTracks = Array.isArray(storedRow?.data?.tracks) ? storedRow.data.tracks : [];
    const storedById = new Map<string, any>(storedTracks.map((t: any) => [t?.id, t] as [string, any]));
    for (const uploaded of payload.tracks ?? []) {
      const encoded = uploaded?.buffer;
      if (!encoded || typeof encoded.__pcm16 !== "string" && typeof encoded.__wavBase64 !== "string") continue;
      const stored = storedById.get(uploaded.id)?.buffer;
      const storedEnc = stored && (typeof stored.__pcm16 === "string" ? stored.__pcm16 : typeof stored.__wavBase64 === "string" ? stored.__wavBase64 : null);
      const upEnc = encoded.__pcm16 ?? encoded.__wavBase64;
      if (!stored || storedEnc !== upEnc) {
        throw new Error(`Cloud upload verification failed for track "${uploaded.name || uploaded.id}"`);
      }
    }
  }
  return skipped;
}

// Push with bounded retries: transient server-side cancels / network drops
// (e.g. Postgres 57014 query_canceled) are retried with backoff. The upsert is
// idempotent (merge-duplicates by primary key), so retries are safe.
export async function cloudPush(project: any, attempt = 0): Promise<string[]> {
  const MAX_ATTEMPTS = 3;
  const RETRYABLE = /57014|fetch|network|timeout|timed out|503|504|429|ECONN|ENOTFOUND|socket|reset/i;
  try {
    return await cloudPushOnce(project);
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    const retryable = RETRYABLE.test(msg);
    if (retryable && attempt < MAX_ATTEMPTS - 1) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      return cloudPush(project, attempt + 1);
    }
    throw e;
  }
}

async function cloudPullOnce(): Promise<any[]> {
  const c = loadCloudConfig();
  if (!c.url) throw new Error("Cloud not configured");
  // `name` is a column on the row AND part of the project JSON. Pull both so
  // a stale/missing copy can never silently rename or mix in another project.
  const url = `${c.url.replace(/\/$/, "")}/rest/v1/${c.table}?select=id,name,data,updated_at&order=updated_at.desc`;
  const res = await fetchWithTimeout(url, { headers: await headers() });
  if (!res.ok) throw new Error(await res.text());
  const rows = await res.json();
  const eng = getEngine();
  const ctx = eng?.ctx ?? null;
  const out: any[] = [];
  for (const r of rows) {
    try {
      const data = r?.data && typeof r.data === "object" ? r.data : {};
      const name = normalizeProjectName(r?.name, normalizeProjectName(data.name));
      const id = typeof r?.id === "string" && r.id ? r.id : data.id;
      out.push(await deserializeProjectFromCloud({ ...data, id, name }, ctx));
    } catch {
      // Skip a malformed row instead of failing the whole pull.
    }
  }
  return out;
}

// Pull with bounded retries for transient cloud errors (e.g. Postgres 57014).
export async function cloudPull(attempt = 0): Promise<any[]> {
  const MAX_ATTEMPTS = 3;
  const RETRYABLE = /57014|fetch|network|timeout|timed out|503|504|429|ECONN|ENOTFOUND|socket|reset/i;
  try {
    return await cloudPullOnce();
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    const retryable = RETRYABLE.test(msg);
    if (retryable && attempt < MAX_ATTEMPTS - 1) {
      await new Promise((r) => setTimeout(r, 2000));
      return cloudPull(attempt + 1);
    }
    throw e;
  }
}

export async function cloudTest(): Promise<{ ok: boolean; message: string }> {
  const c = loadCloudConfig();
  if (!c.url || !c.key) return { ok: false, message: "URL and anon key required." };
  const table = c.table || "projects";
  const url = `${c.url.replace(/\/$/, "")}/rest/v1/${table}?select=id&limit=1`;
  try {
    const res = await fetchWithTimeout(url, { headers: { apikey: c.key, Authorization: `Bearer ${c.key}` } });
    if (res.ok) return { ok: true, message: `Connected. ${table} table reachable.` };
    const text = await res.text();
    return { ok: false, message: `HTTP ${res.status}: ${text.slice(0, 200)}` };
  } catch (e: any) {
    return { ok: false, message: e?.message ?? String(e) };
  }
}
export async function cloudPushAsset(asset: any) {
  const c = loadCloudConfig();
  if (!c.url) throw new Error("Cloud not configured");
  const table = "assets";
  const url = `${c.url.replace(/\/$/, "")}/rest/v1/${table}`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: await headers(),
    body: JSON.stringify([{ id: asset.id, name: asset.name, type: asset.type, data: asset.data, created_at: new Date(asset.createdAt).toISOString() }]),
  });
  if (!res.ok) throw new Error(await cloudErrorText(res, "Cloud push asset failed"));
  return true;
}

export async function cloudPullAssets(): Promise<any[]> {
  const c = loadCloudConfig();
  if (!c.url) throw new Error("Cloud not configured");
  const table = "assets";
  const url = `${c.url.replace(/\/$/, "")}/rest/v1/${table}?select=id,name,type,data,created_at&order=created_at.desc`;
  const res = await fetchWithTimeout(url, { headers: await headers() });
  if (!res.ok) throw new Error(await res.text());
  const rows = await res.json();
  return rows.map((r: any) => ({ id: r.id, name: r.name, type: r.type, data: r.data, createdAt: r.created_at ? new Date(r.created_at).getTime() : Date.now() }));
}
export function exportProjectJSON(project: any): Blob {
  return new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
}

/**
 * Full project backup payload: cloud-safe audio encoding (base64) so the
 * downloaded file can be re-imported into any teChia Studio instance.
 */
export async function exportProjectFileBlob(project: any): Promise<Blob> {
  let json: any = project;
  try {
    json = await serializeProjectForCloud(project);
  } catch {
    // fall through with the raw project (metadata-only backups are still useful)
  }
  const payload = { app: "teChia-studio", version: 1, exportedAt: new Date().toISOString(), ...json };
  return new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
}

export async function importProjectJSON(file: File): Promise<any> {
  const text = await file.text();
  return JSON.parse(text);
}
