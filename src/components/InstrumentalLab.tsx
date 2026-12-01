"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AudioEngine, Track } from "@/lib/audio/engine";
import {
  INSTRUMENTAL_PRESETS,
  clonePreset,
  separateInstrumentalBuffer,
  type InstrumentalOptions,
  type SeparationReport,
} from "@/lib/audio/instrumental";
import { peakDbOf } from "@/lib/audio/dsp";
import { audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { Waveform } from "./Waveform";
import {
  IconDownload,
  IconPause,
  IconPlay,
  IconSparkles,
  IconWave,
  IconX,
  IconCopy,
  IconSliders,
} from "./icons";

type Result = {
  buffer: AudioBuffer;
  report: SeparationReport;
  sourceId: string;
  sourceName: string;
  signature: string;
};

/** Keys of InstrumentalOptions whose value is a number (the slider controls). */
type NumericOptionKey = {
  [K in keyof InstrumentalOptions]: InstrumentalOptions[K] extends number ? K : never;
}[keyof InstrumentalOptions];

function fmtTime(s: number) {
  if (!Number.isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

function signatureOf(o: InstrumentalOptions) {
  return JSON.stringify(o);
}

export function InstrumentalLab({
  tracks,
  selectedId,
  onSelectTrack,
  engine,
  onStopPlayback,
  onAddTrack,
  onReplaceTrack,
  onToast,
}: {
  tracks: Track[];
  selectedId: string | null;
  onSelectTrack: (id: string) => void;
  engine: AudioEngine | null;
  onStopPlayback: () => void;
  onAddTrack: (buffer: AudioBuffer, name: string) => void;
  onReplaceTrack: (id: string, buffer: AudioBuffer) => void;
  onToast: (msg: string, kind?: "ok" | "err") => void;
}) {
  const sources = useMemo(() => tracks.filter((t) => t.buffer), [tracks]);
  const source = sources.find((t) => t.id === selectedId) ?? sources[0] ?? null;

  const [presetId, setPresetId] = useState(INSTRUMENTAL_PRESETS[0].id);
  const [options, setOptions] = useState<InstrumentalOptions>(() => clonePreset(INSTRUMENTAL_PRESETS[0]));
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [previewMode, setPreviewMode] = useState<"original" | "processed">("original");
  const [previewing, setPreviewing] = useState(false);
  const [previewPos, setPreviewPos] = useState(0);

  const previewRef = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode; start: number; duration: number } | null>(null);
  const rafRef = useRef(0);

  const sourceBuffer = source?.buffer ?? null;
  const duration = sourceBuffer?.duration ?? 0;
  const resultForSource = result && source && result.sourceId === source.id ? result : null;
  const dirty = !!resultForSource && signatureOf(options) !== resultForSource.signature;
  const activeBuffer =
    previewMode === "processed" && resultForSource ? resultForSource.buffer : sourceBuffer;

  // Pure audio teardown (no React state) so it is safe to run from effects.
  const stopAudio = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    const p = previewRef.current;
    previewRef.current = null;
    if (p) {
      try {
        p.src.stop();
      } catch {}
    }
  }, []);

  const stopPreview = useCallback(
    (reset = true) => {
      stopAudio();
      setPreviewing(false);
      if (reset) setPreviewPos(0);
    },
    [stopAudio]
  );

  // Stop any preview audio when the component unmounts.
  useEffect(() => stopAudio, [stopAudio]);

  // The source changed (e.g. its track was removed): silence the preview.
  // UI state is reset where the change originates — the source selector — so
  // this effect stays free of synchronous setState calls.
  useEffect(() => {
    stopAudio();
  }, [source?.id, stopAudio]);

  const startPreview = useCallback(
    async (mode: "original" | "processed", offset = previewPos) => {
      const buf = mode === "processed" && resultForSource ? resultForSource.buffer : sourceBuffer;
      if (!buf || !engine) return;
      stopPreview(false);
      onStopPlayback();
      try {
        await engine.ctx.resume();
      } catch {}
      const ctx = engine.ctx;
      const dur = buf.duration;
      const startOffset = Math.max(0, Math.min(dur - 0.02, offset));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = 0.85;
      src.connect(gain);
      gain.connect(ctx.destination);
      const startedAt = ctx.currentTime - startOffset;
      src.start(0, startOffset);
      previewRef.current = { ctx, src, start: startedAt, duration: dur };
      setPreviewing(true);
      setPreviewMode(mode);

      let lastShown = startOffset;
      const tick = () => {
        const p = previewRef.current;
        if (!p) return;
        const pos = p.ctx.currentTime - p.start;
        if (pos >= p.duration) {
          stopPreview();
          return;
        }
        if (pos - lastShown < 0.04) {
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        lastShown = pos;
        setPreviewPos(Math.max(0, pos));
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [engine, onStopPlayback, previewPos, resultForSource, sourceBuffer, stopPreview]
  );

  const toggleMode = useCallback(
    (mode: "original" | "processed") => {
      if (mode === "processed" && !resultForSource) {
        onToast("Extract the instrumental first.", "err");
        return;
      }
      if (previewing) {
        const pos = previewPos;
        void startPreview(mode, pos);
      } else {
        setPreviewMode(mode);
      }
    },
    [onToast, previewPos, previewing, resultForSource, startPreview]
  );

  const setPreset = (id: string) => {
    const p = INSTRUMENTAL_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPresetId(id);
    setOptions(clonePreset(p));
    if (resultForSource) onToast("Settings changed — press Extract to rebuild.");
  };

  const setOpt = <K extends keyof InstrumentalOptions>(key: K, value: InstrumentalOptions[K]) => {
    setOptions((prev) => ({ ...prev, [key]: value }));
    setPresetId("custom");
  };

  const setNumericOpt = (key: NumericOptionKey, value: number) => {
    setOptions((prev) => {
      const next: InstrumentalOptions = { ...prev };
      next[key] = value;
      return next;
    });
    setPresetId("custom");
  };

  const run = useCallback(async () => {
    if (!sourceBuffer || !source) {
      onToast("Select a track with audio first.", "err");
      return;
    }
    stopPreview();
    onStopPlayback();
    setBusy(true);
    setProgress(0);
    setStatus("Mapping the stereo field…");
    try {
      const { buffer, report } = await separateInstrumentalBuffer(sourceBuffer, options, (p) => {
        setProgress(p);
        if (p < 0.12) setStatus("Mapping the stereo field…");
        else if (p < 0.9) setStatus("Removing the centre vocal…");
        else if (p < 1) setStatus("Finishing bass, air and limiter…");
      });
      setResult({
        buffer,
        report,
        sourceId: source.id,
        sourceName: source.name,
        signature: signatureOf(options),
      });
      setPreviewMode("processed");
      setStatus("");
      onToast("Instrumental extracted — audition it against the original.");
    } catch (e) {
      setStatus("");
      const msg = e instanceof Error ? e.message : String(e);
      onToast("Extraction failed: " + msg, "err");
    } finally {
      setBusy(false);
      setProgress(0);
    }
  }, [onStopPlayback, onToast, options, source, sourceBuffer, stopPreview]);

  const addNew = () => {
    if (!resultForSource || !source) return;
    onAddTrack(resultForSource.buffer, `${source.name} (Instrumental)`);
    onToast("Added instrumental as a new track — the original is untouched.");
  };

  const replace = () => {
    if (!resultForSource || !source) return;
    if (!window.confirm("Replace this track's audio with the extracted instrumental? The original waveform will be replaced (use Undo to get it back).")) {
      return;
    }
    onReplaceTrack(source.id, resultForSource.buffer);
    onToast("Track replaced with the extracted instrumental.");
  };

  const exportWav = () => {
    if (!resultForSource || !source) return;
    const safe = (resultForSource.sourceName || "instrumental").replace(/[^a-z0-9\-_ ]/gi, "").trim();
    downloadBlob(audioBufferToWav(resultForSource.buffer), `${safe || "instrumental"}_instrumental.wav`);
    onToast("Instrumental WAV exported.");
  };

  const row = (
    label: string,
    key: NumericOptionKey,
    min: number,
    max: number,
    step: number,
    display: (v: number) => string
  ) => {
    const v = options[key];
    return (
      <div key={key} className="mb-3">
        <div className="flex justify-between text-[11px] mb-1">
          <span className="text-[#c7cbd8]">{label}</span>
          <span className="text-[#8a90a2] tabular">{display(v)}</span>
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={v}
          onChange={(e) => setNumericOpt(key, parseFloat(e.target.value))}
        />
      </div>
    );
  };

  if (!source) {
    return (
      <div className="max-w-2xl panel p-8 text-center">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-gradient-to-br from-[#7c5cff]/30 to-[#2dd4bf]/20 border border-white/10 flex items-center justify-center mb-4">
          <IconSparkles size={24} className="text-[#b9a6ff]" />
        </div>
        <h2 className="text-lg font-semibold mb-1.5">Instrumental Lab</h2>
        <p className="text-sm text-[#8a90a2] max-w-md mx-auto">
          Import a song first. The lab needs a stereo mix so it can separate the centre vocal from the instruments.
        </p>
      </div>
    );
  }

  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const db = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`;
  const selectedPreset = INSTRUMENTAL_PRESETS.find((p) => p.id === presetId);

  return (
    <div className="space-y-4">
      <div className="panel relative overflow-hidden p-4 md:p-5">
        <div className="absolute inset-0 bg-[radial-gradient(600px_220px_at_0%_0%,rgba(124,92,255,0.16),transparent_65%)] pointer-events-none" />
        <div className="relative flex flex-wrap items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#7c5cff] to-[#2dd4bf] flex items-center justify-center shadow-[0_10px_30px_-10px_rgba(124,92,255,0.9)]">
            <IconSparkles size={20} className="text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-semibold tracking-tight">Instrumental Lab</h1>
              <span className="text-[9.5px] uppercase tracking-[0.14em] text-[#5eead4] bg-[#2dd4bf]/10 border border-[#2dd4bf]/25 px-1.5 py-0.5 rounded">
                Local DSP
              </span>
            </div>
            <p className="text-[11.5px] text-[#8a90a2] mt-0.5 max-w-2xl">
              Coherence-aware centre suppression with protected bass, transient-safe attacks, natural ambience and a
              release-ready post chain. Your audio never leaves this device.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              className="btn btn-primary btn-sm md:btn"
              disabled={busy}
              onClick={run}
              title="Extract the instrumental using the current settings"
            >
              {busy ? (
                <span className="w-3.5 h-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
              ) : (
                <IconSparkles size={13} />
              )}
              {busy ? "Extracting…" : resultForSource ? "Re-extract" : "Extract instrumental"}
            </button>
          </div>
        </div>
        {busy && (
          <div className="relative mt-3">
            <div className="flex justify-between text-[10px] text-[#8a90a2] mb-1">
              <span>{status || "Rendering…"}</span>
              <span className="tabular">{Math.round(progress * 100)}%</span>
            </div>
            <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf] transition-all"
                style={{ width: `${Math.max(3, progress * 100)}%` }}
              />
            </div>
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-[1.02fr_1fr] gap-4 items-start">
        {/* ---------------------------------------------------------------- */}
        {/* Source + presets                                                 */}
        {/* ---------------------------------------------------------------- */}
        <div className="space-y-4">
          <section className="panel p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="text-[11px] uppercase tracking-wider text-[#7f879b]">Source</div>
              <span className="text-[10px] text-[#5f6779] tabular">
                {sourceBuffer ? `${duration.toFixed(2)}s · ${sourceBuffer.sampleRate} Hz · ${sourceBuffer.numberOfChannels}ch` : "no audio"}
              </span>
            </div>
            <select
              value={source.id}
              onChange={(e) => {
                stopPreview();
                setPreviewMode("original");
                onSelectTrack(e.target.value);
              }}
              className="w-full mb-2"
              aria-label="Choose source track"
            >
              {sources.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {t.kind}
                </option>
              ))}
            </select>
            {sourceBuffer && (
              <>
                <Waveform buffer={sourceBuffer} color="#7c5cff" height={58} />
                <div className="flex items-center justify-between mt-1.5 text-[10px] text-[#7f879b] tabular">
                  <span>Original mix</span>
                  <span>peak {peakDbOf(sourceBuffer).toFixed(1)} dBFS</span>
                </div>
              </>
            )}
          </section>

          <section className="panel p-3.5">
            <div className="flex items-center justify-between mb-2">
              <div className="text-[11px] uppercase tracking-wider text-[#7f879b]">Extraction style</div>
              {presetId === "custom" && (
                <span className="text-[9.5px] text-[#f59e0b] bg-[#f59e0b]/10 border border-[#f59e0b]/25 px-1.5 py-0.5 rounded">
                  Custom
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {INSTRUMENTAL_PRESETS.map((p) => {
                const active = p.id === presetId;
                return (
                  <button
                    key={p.id}
                    onClick={() => setPreset(p.id)}
                    className={`text-left rounded-xl border p-2.5 transition ${
                      active
                        ? "border-[#7c5cff]/60 bg-[#7c5cff]/12 shadow-[0_8px_24px_-16px_rgba(124,92,255,0.9)]"
                        : "border-white/8 bg-white/[0.02] hover:border-white/20 hover:bg-white/[0.04]"
                    }`}
                  >
                    <div className={`text-[12px] font-semibold ${active ? "text-white" : "text-[#c7cbd8]"}`}>{p.name}</div>
                    <div className="text-[9.5px] text-[#7f879b] mt-0.5">{p.tagline}</div>
                  </button>
                );
              })}
            </div>
            {(selectedPreset || presetId === "custom") && (
              <p className="text-[10.5px] text-[#7f879b] leading-relaxed mt-2">
                {selectedPreset?.description ??
                  "Your custom settings. The extractor protects bass and transients while removing the centre vocal."}
              </p>
            )}
          </section>

          <section className="panel p-3.5">
            <button
              className="w-full flex items-center justify-between text-[11px] uppercase tracking-wider text-[#7f879b]"
              onClick={() => setAdvanced((v) => !v)}
            >
              <span className="flex items-center gap-1.5">
                <IconSliders size={12} /> Fine control
              </span>
              <span className="text-[10px] normal-case tracking-normal text-[#5f6779]">
                {advanced ? "Hide" : "Show"}
              </span>
            </button>
            {advanced && (
              <div className="mt-3">
                {row("Vocal removal", "amount", 0, 1, 0.01, pct)}
                {row("Bass protection", "bassPreserve", 0, 1, 0.01, pct)}
                {row("Ambience / centre residue", "ambience", 0, 1, 0.01, pct)}
                {row("Transient protection", "transient", 0, 1, 0.01, pct)}
                <div className="h-px bg-white/5 my-3" />
                {row("Stereo width", "width", 0.8, 1.5, 0.01, (v) => `${v.toFixed(2)}×`)}
                {row("Air (10 kHz)", "air", -2, 4, 0.1, db)}
                {row("Presence (3 kHz)", "presence", -2, 3, 0.1, db)}
                {row("Bass (85 Hz)", "bass", -2, 3, 0.1, db)}
                {row("Glue", "glue", 0, 1, 0.01, pct)}
                {row("Ceiling", "ceiling", -2, -0.3, 0.1, (v) => `${v.toFixed(1)} dBTP`)}
                <label className="flex items-center gap-2 text-[11px] text-[#c7cbd8] mt-1">
                  <input
                    type="checkbox"
                    checked={options.normalize}
                    onChange={(e) => setOpt("normalize", e.target.checked)}
                  />
                  Normalize to ceiling
                </label>
              </div>
            )}
          </section>
        </div>

        {/* ---------------------------------------------------------------- */}
        {/* Preview + result                                                 */}
        {/* ---------------------------------------------------------------- */}
        <div className="space-y-4">
          <section className="panel p-3.5">
            <div className="flex items-center justify-between mb-2">
              <div className="text-[11px] uppercase tracking-wider text-[#7f879b]">A/B audition</div>
              <span className="text-[10px] text-[#5f6779] tabular">
                {fmtTime(previewPos)} / {fmtTime(duration)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 mb-3">
              <button
                onClick={() => toggleMode("original")}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  previewMode === "original"
                    ? "border-[#7c5cff]/60 bg-[#7c5cff]/12"
                    : "border-white/8 bg-white/[0.02] hover:border-white/20"
                }`}
              >
                <div className="text-[11.5px] font-semibold">Original</div>
                <div className="text-[9.5px] text-[#7f879b]">Full mix with vocal</div>
              </button>
              <button
                onClick={() => toggleMode("processed")}
                disabled={!resultForSource}
                className={`rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-40 ${
                  previewMode === "processed"
                    ? "border-[#2dd4bf]/60 bg-[#2dd4bf]/12"
                    : "border-white/8 bg-white/[0.02] hover:border-white/20"
                }`}
              >
                <div className="text-[11.5px] font-semibold">Instrumental</div>
                <div className="text-[9.5px] text-[#7f879b]">{resultForSource ? "Extracted result" : "Extract first"}</div>
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                className="btn btn-sm flex-1"
                onClick={() => (previewing ? stopPreview() : void startPreview(previewMode, previewPos))}
                disabled={!activeBuffer}
              >
                {previewing ? <IconPause size={12} /> : <IconPlay size={12} />}
                {previewing ? "Stop" : "Preview"}
              </button>
              <button
                className="btn btn-sm"
                onClick={() => {
                  stopPreview();
                  setPreviewPos(0);
                }}
                disabled={!previewing && previewPos === 0}
                title="Back to start"
              >
                <IconX size={12} />
              </button>
            </div>
            <div className="h-1 bg-white/10 rounded-full overflow-hidden mt-3">
              <div
                className="h-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf]"
                style={{ width: `${duration > 0 ? Math.min(100, (previewPos / duration) * 100) : 0}%` }}
              />
            </div>
            <div className="mt-2">
              {activeBuffer ? (
                <Waveform
                  buffer={activeBuffer}
                  color={previewMode === "processed" ? "#2dd4bf" : "#7c5cff"}
                  height={64}
                />
              ) : (
                <div className="h-16 rounded-lg bg-black/25 border border-white/5 flex items-center justify-center text-[10px] text-[#5f6779]">
                  No preview available
                </div>
              )}
            </div>
            <p className="text-[10px] text-[#6f778b] mt-2">
              A/B keeps the same playback position when you switch, so you can hear exactly what the vocal removal changes.
            </p>
          </section>

          <section className="panel p-3.5">
            <div className="flex items-center justify-between mb-2">
              <div className="text-[11px] uppercase tracking-wider text-[#7f879b]">Result</div>
              {resultForSource && (
                <span className="text-[10px] text-[#5eead4] bg-[#2dd4bf]/10 border border-[#2dd4bf]/25 px-1.5 py-0.5 rounded">
                  {resultForSource.report.stereo ? "Stereo separated" : "Mono source"}
                </span>
              )}
            </div>

            {!resultForSource ? (
              <div className="rounded-xl border border-dashed border-white/10 bg-black/15 p-5 text-center">
                <div className="mx-auto w-10 h-10 rounded-xl bg-[#7c5cff]/12 border border-[#7c5cff]/20 flex items-center justify-center mb-2">
                  <IconWave size={18} className="text-[#b9a6ff]" />
                </div>
                <div className="text-[12px] font-medium text-[#c7cbd8]">Nothing extracted yet</div>
                <p className="text-[10.5px] text-[#6f778b] mt-1 max-w-xs mx-auto">
                  Pick a style, then press Extract. The original track is never modified unless you explicitly replace it.
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2 mb-3">
                  <div className="rounded-lg bg-black/25 border border-white/5 p-2">
                    <div className="text-[9px] uppercase tracking-wider text-[#6f778b]">Vocal band</div>
                    <div className="text-[15px] font-semibold text-[#5eead4] tabular">
                      −{resultForSource.report.vocalBandReductionDb.toFixed(1)} dB
                    </div>
                  </div>
                  <div className="rounded-lg bg-black/25 border border-white/5 p-2">
                    <div className="text-[9px] uppercase tracking-wider text-[#6f778b]">Peak</div>
                    <div className="text-[15px] font-semibold text-[#e9ebf2] tabular">
                      {resultForSource.report.peakDb.toFixed(1)} dBFS
                    </div>
                  </div>
                </div>

                {dirty && (
                  <div className="mb-2 text-[10px] text-[#f59e0b] bg-[#f59e0b]/10 border border-[#f59e0b]/20 rounded-lg px-2 py-1.5">
                    Settings changed since this render. Press Re-extract to apply them.
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5">
                  <button className="btn btn-primary btn-sm" onClick={addNew}>
                    <IconCopy size={12} /> Add as new track
                  </button>
                  <button className="btn btn-sm" onClick={exportWav}>
                    <IconDownload size={12} /> Export WAV
                  </button>
                  <button className="btn btn-sm btn-ghost text-[#ff8fa3]" onClick={replace}>
                    Replace original
                  </button>
                </div>

                <ul className="mt-3 space-y-1">
                  {resultForSource.report.notes.map((n, i) => (
                    <li key={i} className="text-[10px] text-[#7f879b] leading-relaxed flex gap-1.5">
                      <span className="text-[#2dd4bf] mt-[1px]">•</span>
                      <span>{n}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
