"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Track } from "@/lib/audio/engine";
import {
  cutRegion,
  silenceRegion,
  denoiseBuffer,
  normalizeBuffer,
  fadeBuffer,
  bufferPeakDb,
} from "@/lib/audio/edit";
import { DEFAULT_INSTRUMENTAL_OPTIONS, separateInstrumentalBuffer } from "@/lib/audio/instrumental";
import { WaveformEditor, type Selection } from "./WaveformEditor";
import { IconX, IconScissors, IconWave, IconSparkles, IconSliders, IconPlay, IconPause, IconTrim } from "./icons";

type Action = "cut" | "silence" | "fadeIn" | "fadeOut" | "denoise" | "normalize" | "instrumental";

export function TrackDetail({
  track,
  onUpdate,
  onClose,
  onOpenFX,
  onVoiceChain,
  onToast,
}: {
  track: Track;
  onUpdate: (id: string, patch: Partial<Track>) => void;
  onClose: () => void;
  onOpenFX?: () => void;
  onVoiceChain?: () => void;
  onToast?: (msg: string) => void;
}) {
  const [selection, setSelection] = useState<Selection>(null);
  const [trimStart, setTrimStart] = useState(track.offset ?? 0);
  const [trimEndVal, setTrimEndVal] = useState(track.trimEnd ?? track.buffer?.duration ?? 0);
  const [denoiseStrength, setDenoiseStrength] = useState(0.55);
  const [fadeIn, setFadeIn] = useState(0.05);
  const [fadeOut, setFadeOut] = useState(0.3);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<string>("");
  const [previewing, setPreviewing] = useState(false);
  const previewRef = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null);

  const buffer = track.buffer;
  const duration = buffer?.duration ?? 0;
  const peakDb = useMemo(() => (buffer ? bufferPeakDb(buffer) : -Infinity), [buffer]);

  useEffect(() => {
    setTrimStart(track.offset ?? 0);
    setTrimEndVal(track.trimEnd ?? track.buffer?.duration ?? 0);
  }, [track.id, track.offset, track.trimEnd, track.buffer]);

  useEffect(() => {
    return () => {
      try {
        previewRef.current?.src.stop();
        previewRef.current?.ctx.close();
      } catch {}
    };
  }, []);

  const stopPreview = () => {
    try {
      previewRef.current?.src.stop();
      previewRef.current?.ctx.close();
    } catch {}
    previewRef.current = null;
    setPreviewing(false);
  };

  const preview = async (buf: AudioBuffer) => {
    stopPreview();
    const ctx = new AudioContext();
    await ctx.resume();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const start = track.offset ?? 0;
    const len = Math.min(12, Math.max(0.2, (track.trimEnd ?? buf.duration) - start));
    src.start(0, start, len);
    src.onended = () => {
      try {
        ctx.close();
      } catch {}
      previewRef.current = null;
      setPreviewing(false);
    };
    previewRef.current = { ctx, src };
    setPreviewing(true);
  };

  const replaceBuffer = (buf: AudioBuffer, label: string) => {
    onUpdate(track.id, { buffer: buf, offset: 0, trimEnd: null });
    setSelection(null);
    setTrimStart(0);
    setTrimEndVal(buf.duration);
    setStatus(label);
    onToast?.(label);
  };

  const run = async (label: string, fn: () => Promise<AudioBuffer> | AudioBuffer) => {
    setBusy(label);
    setProgress(0);
    setStatus("");
    try {
      await new Promise((r) => setTimeout(r, 30));
      const out = await fn();
      replaceBuffer(out, label + " applied");
    } catch (e: any) {
      setStatus("Failed: " + (e?.message ?? e));
    } finally {
      setBusy(null);
      setProgress(0);
    }
  };

  const selected = selection && selection.end - selection.start > 0.005 ? selection : null;

  const applyTrim = () => {
    if (!buffer) return;
    const s = Math.max(0, Math.min(duration, trimStart));
    const e = Math.max(s + 0.02, Math.min(duration, trimEndVal));
    onUpdate(track.id, { offset: s, trimEnd: e >= duration - 0.001 ? null : e });
    setStatus("Trim set (non-destructive — drag the waveform handles any time).");
  };

  const resetTrim = () => {
    onUpdate(track.id, { offset: 0, trimEnd: null });
    setTrimStart(0);
    setTrimEndVal(duration);
    setStatus("Trim reset.");
  };

  const edit = (action: Action) => {
    if (!buffer) return;
    const start = selected ? selected.start : track.offset ?? 0;
    const end = selected ? selected.end : track.trimEnd ?? duration;
    switch (action) {
      case "cut":
        return run("Cut", () => cutRegion(buffer, start, end));
      case "silence":
        return run("Silence", () => silenceRegion(buffer, start, end));
      case "fadeIn":
        return run("Fade in", () => fadeBuffer(buffer, Math.max(0.01, end - start), 0));
      case "fadeOut":
        return run("Fade out", () => fadeBuffer(buffer, 0, Math.max(0.01, end - start)));
      case "normalize":
        return run("Normalize", () => normalizeBuffer(buffer, -1));
      case "denoise":
        return run("Denoise", () =>
          denoiseBuffer(buffer, denoiseStrength, (p) => setProgress(p))
        );
      case "instrumental":
        return run("Instrumental", async () => {
          const { buffer: out, report } = await separateInstrumentalBuffer(
            buffer,
            DEFAULT_INSTRUMENTAL_OPTIONS,
            (p) => setProgress(p)
          );
          onToast?.(
            report.stereo
              ? `Instrumental extracted · vocal band −${report.vocalBandReductionDb.toFixed(1)} dB`
              : "Mono source — open Instrumental Lab for a detailed report."
          );
          return out;
        });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-6"
      onClick={onClose}
    >
      <div
        className="bg-[#0f1219] w-full md:max-w-4xl max-h-[94vh] md:max-h-[90vh] overflow-y-auto scrollbar rounded-t-2xl md:rounded-2xl border border-white/10 shadow-2xl animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* header */}
        <div className="sticky top-0 z-10 flex items-center gap-3 px-4 md:px-5 py-3 border-b border-white/5 bg-[#0f1219]/95 backdrop-blur">
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: track.color }} />
          <div className="min-w-0">
            <div className="text-sm font-semibold truncate">{track.name}</div>
            <div className="text-[10px] text-[#7f879b]">
              {track.kind} · {buffer ? `${duration.toFixed(2)}s · ${buffer.sampleRate} Hz · ${buffer.numberOfChannels}ch` : "no audio"}
            </div>
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            {buffer && (
              <button
                className="btn btn-sm"
                onClick={() => (previewing ? stopPreview() : preview(buffer))}
              >
                {previewing ? <IconPause size={12} /> : <IconPlay size={12} />}
                {previewing ? "Stop" : "Preview"}
              </button>
            )}
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <IconX size={16} />
            </button>
          </div>
        </div>

        <div className="p-4 md:p-5 space-y-4">
          {buffer ? (
            <>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] uppercase tracking-wider text-[#7f879b]">
                    Waveform — drag the handles to trim, drag across to select
                  </span>
                  <span className="text-[10px] text-[#7f879b] tabular">
                    peak {Number.isFinite(peakDb) ? peakDb.toFixed(1) : "-∞"} dBFS
                  </span>
                </div>
                <WaveformEditor
                  buffer={buffer}
                  color={track.color}
                  height={110}
                  offset={track.offset ?? 0}
                  trimEnd={track.trimEnd ?? null}
                  playhead={0}
                  selection={selection}
                  onSelectionChange={setSelection}
                  onTrimChange={(o, te) => {
                    onUpdate(track.id, { offset: o, trimEnd: te });
                    setTrimStart(o);
                    setTrimEndVal(te ?? duration);
                  }}
                />
                {selected && (
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    <span className="text-[10px] text-[#8a90a2] tabular mr-1">
                      {(selected.end - selected.start).toFixed(2)}s
                    </span>
                    <button className="btn btn-sm" onClick={() => edit("cut")}>
                      <IconScissors size={11} /> Ripple delete
                    </button>
                    <button className="btn btn-sm" onClick={() => edit("silence")}>Cut (leave gap)</button>
                    <button className="btn btn-sm" onClick={() => edit("fadeIn")}>Fade in</button>
                    <button className="btn btn-sm" onClick={() => edit("fadeOut")}>Fade out</button>
                    <button className="btn btn-sm" onClick={() => edit("denoise")}>
                      <IconWave size={11} /> Denoise
                    </button>
                    <button className="btn btn-sm btn-ghost" onClick={() => setSelection(null)}>
                      <IconX size={11} />
                    </button>
                  </div>
                )}
              </div>

              <div className="grid md:grid-cols-2 gap-3">
                {/* Trim */}
                <section className="panel-flat p-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold mb-2">
                    <IconTrim size={14} className="text-[#b9a6ff]" /> Trim
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[10px] text-[#8a90a2]">
                      Start (s)
                      <input
                        type="number"
                        step={0.01}
                        value={trimStart.toFixed(2)}
                        onChange={(e) => setTrimStart(parseFloat(e.target.value) || 0)}
                        className="w-full mt-0.5"
                      />
                    </label>
                    <label className="text-[10px] text-[#8a90a2]">
                      End (s)
                      <input
                        type="number"
                        step={0.01}
                        value={trimEndVal.toFixed(2)}
                        onChange={(e) => setTrimEndVal(parseFloat(e.target.value) || 0)}
                        className="w-full mt-0.5"
                      />
                    </label>
                  </div>
                  <div className="flex gap-1.5 mt-2">
                    <button className="btn btn-sm btn-primary" onClick={applyTrim}>Apply trim</button>
                    <button className="btn btn-sm" onClick={resetTrim}>Reset</button>
                  </div>
                  <p className="text-[10px] text-[#6f778b] mt-2 leading-relaxed">
                    Trim is non-destructive: the audio file is untouched, only the played region changes.
                  </p>
                </section>

                {/* Repair */}
                <section className="panel-flat p-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold mb-2">
                    <IconWave size={14} className="text-[#5eead4]" /> Repair & clean
                  </div>
                  <label className="text-[10px] text-[#8a90a2] block">
                    Denoise strength · {Math.round(denoiseStrength * 100)}%
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={denoiseStrength}
                      onChange={(e) => setDenoiseStrength(parseFloat(e.target.value))}
                      className="mt-1"
                    />
                  </label>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <button className="btn btn-sm btn-accent" disabled={!!busy} onClick={() => edit("denoise")}>
                      Denoise
                    </button>
                    <button className="btn btn-sm" disabled={!!busy} onClick={() => edit("normalize")}>
                      Normalize
                    </button>
                    <button className="btn btn-sm" disabled={!!busy} onClick={() => edit("instrumental")}>
                      <IconSparkles size={11} /> Instrumental
                    </button>
                  </div>
                  <p className="text-[10px] text-[#6f778b] mt-2 leading-relaxed">
                    Spectral repair removes hiss, hum and room noise while keeping the voice natural. Preview first.
                  </p>
                </section>

                {/* Fades */}
                <section className="panel-flat p-3">
                  <div className="text-xs font-semibold mb-2">Fades</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[10px] text-[#8a90a2]">
                      In (s)
                      <input type="number" step={0.05} min={0} value={fadeIn} onChange={(e) => setFadeIn(parseFloat(e.target.value) || 0)} className="w-full mt-0.5" />
                    </label>
                    <label className="text-[10px] text-[#8a90a2]">
                      Out (s)
                      <input type="number" step={0.05} min={0} value={fadeOut} onChange={(e) => setFadeOut(parseFloat(e.target.value) || 0)} className="w-full mt-0.5" />
                    </label>
                  </div>
                  <button
                    className="btn btn-sm mt-2"
                    disabled={!!busy}
                    onClick={() => run("Fade", () => fadeBuffer(buffer, fadeIn, fadeOut))}
                  >
                    Apply fades
                  </button>
                </section>

                {/* Level & tone */}
                <section className="panel-flat p-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold mb-2">
                    <IconSliders size={14} className="text-[#fbbf24]" /> Level & tone
                  </div>
                  <label className="text-[10px] text-[#8a90a2] block">
                    Volume
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.01}
                      value={track.gain}
                      onChange={(e) => onUpdate(track.id, { gain: parseFloat(e.target.value) })}
                      className="mt-1"
                    />
                  </label>
                  <label className="text-[10px] text-[#8a90a2] block mt-1">
                    Pan
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.01}
                      value={track.pan}
                      onChange={(e) => onUpdate(track.id, { pan: parseFloat(e.target.value) })}
                      className="mt-1"
                    />
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 mt-2">
                    {(["eqLow", "eqMid", "eqHigh"] as const).map((k) => (
                      <label key={k} className="text-[10px] text-[#8a90a2]">
                        {k === "eqLow" ? "Low" : k === "eqMid" ? "Mid" : "High"}
                        <input
                          type="number"
                          step={0.5}
                          value={track[k]}
                          onChange={(e) => onUpdate(track.id, { [k]: parseFloat(e.target.value) || 0 } as any)}
                          className="w-full mt-0.5"
                        />
                      </label>
                    ))}
                  </div>
                  {onOpenFX && (
                    <button className="btn btn-sm mt-2 w-full" onClick={onOpenFX}>
                      Open full plugin rack
                    </button>
                  )}
                  {onVoiceChain && (
                    <button className="btn btn-sm mt-2 w-full btn-primary" onClick={onVoiceChain}>
                      ✨ Voice beautify (auto-tune, de-ess…)
                    </button>
                  )}
                </section>
              </div>

              {(busy || status || progress > 0) && (
                <div className="panel-flat p-3">
                  {busy && (
                    <>
                      <div className="flex items-center justify-between text-[11px] mb-1.5">
                        <span className="text-[#5eead4]">{busy}…</span>
                        <span className="text-[#8a90a2] tabular">{Math.round(progress * 100)}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf] transition-all"
                          style={{ width: `${Math.max(3, progress * 100)}%` }}
                        />
                      </div>
                    </>
                  )}
                  {!busy && status && <div className="text-[11px] text-[#5eead4]">{status}</div>}
                </div>
              )}
            </>
          ) : (
            <div className="text-sm text-[#8a90a2] py-10 text-center">This track has no audio yet.</div>
          )}
        </div>
      </div>
    </div>
  );
}
