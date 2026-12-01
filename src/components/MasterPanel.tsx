"use client";

import type { MasterSettings, Track } from "@/lib/audio/engine";
import { PLATFORM_PRESETS, type EngineerReport, type PlatformId } from "@/lib/audio/mastering";
import { fmtDb } from "@/lib/audio/analysis";
import { IconDownload, IconSparkles, IconSliders, IconWave } from "./icons";

function Stat({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="rounded-lg bg-black/25 border border-white/5 p-2">
      <div className="text-[9px] uppercase tracking-[0.12em] text-[#6f778b]">{label}</div>
      <div className="text-[14px] font-semibold tabular mt-0.5" style={accent ? { color: accent } : undefined}>
        {value}
      </div>
    </div>
  );
}

function AnalysisCard({ title, a }: { title: string; a: EngineerReport["before"] }) {
  return (
    <div className="rounded-xl border border-white/8 bg-white/[0.02] p-2.5">
      <div className="text-[9.5px] uppercase tracking-[0.14em] text-[#7f879b] mb-2">{title}</div>
      <div className="grid grid-cols-2 gap-1.5">
        <Stat label="Loudness" value={`${a.integratedLufs.toFixed(1)} LUFS`} accent="#5eead4" />
        <Stat label="True peak" value={`${fmtDb(a.truePeakDb)} dBTP`} accent="#e9ebf2" />
        <Stat label="Crest" value={`${fmtDb(a.crestDb)} dB`} />
        <Stat label="Width" value={`${a.stereo.width.toFixed(2)}×`} />
        <Stat label="Correlation" value={a.stereo.correlation.toFixed(2)} />
        <Stat label="LRA" value={`${a.loudnessRange.toFixed(1)} LU`} />
      </div>
      <div className="mt-1.5 grid grid-cols-3 gap-1.5">
        <Stat label="Low" value={`${Math.round((a.spectral.sub + a.spectral.bass) * 100)}%`} />
        <Stat label="Mid" value={`${Math.round((a.spectral.lowMid + a.spectral.mid) * 100)}%`} />
        <Stat label="High" value={`${Math.round((a.spectral.highMid + a.spectral.presence + a.spectral.air) * 100)}%`} />
      </div>
    </div>
  );
}

export function MasterPanel({
  master,
  onChange,
  tracks,
  report,
  aiBusy,
  aiStatus,
  onAIEngineer,
  onAnalyzeMix,
  onDownloadMaster,
}: {
  master: MasterSettings;
  onChange: (m: MasterSettings) => void;
  tracks?: Track[];
  report?: EngineerReport | null;
  aiBusy?: boolean;
  aiStatus?: string;
  onAIEngineer?: () => void;
  onAnalyzeMix?: () => void;
  onDownloadMaster?: () => void;
}) {
  const set = (k: keyof MasterSettings, v: number | string) => onChange({ ...master, [k]: v });
  const defaults: Partial<Record<keyof MasterSettings, number>> = {
    width: 1,
    saturation: 0,
    ceiling: -1,
    intensity: 0.6,
  };
  const value = (k: keyof MasterSettings, fallback = defaults[k] ?? 0) => {
    const n = Number(master[k]);
    return Number.isFinite(n) ? n : fallback;
  };

  const row = (label: string, key: keyof MasterSettings, min: number, max: number, step = 0.1, unit = "") => (
    <div className="mb-3" key={key}>
      <div className="flex justify-between text-[11.5px] mb-1">
        <span className="text-[#c7cbd8]">{label}</span>
        <span className="text-[#8a90a2] tabular">
          {value(key).toFixed(step < 0.01 ? 3 : 2)}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value(key)}
        onChange={(e) => set(key, parseFloat(e.target.value))}
      />
    </div>
  );

  const choosePlatform = (p: (typeof PLATFORM_PRESETS)[number]) => {
    onChange({
      ...master,
      platform: p.id as PlatformId,
      targetLufs: p.targetLufs,
      ceiling: p.ceiling,
      limiterThreshold: p.ceiling,
    });
  };

  return (
    <div className="max-w-5xl space-y-4">
      <div className="panel relative overflow-hidden p-4 md:p-5">
        <div className="absolute inset-0 bg-[radial-gradient(620px_240px_at_100%_0%,rgba(45,212,191,0.12),transparent_60%)] pointer-events-none" />
        <div className="relative flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#2dd4bf] to-[#7c5cff] flex items-center justify-center shadow-[0_10px_30px_-10px_rgba(45,212,191,0.8)]">
            <IconSparkles size={20} className="text-white" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-semibold tracking-tight">Mastering Suite</h1>
              <span className="text-[9.5px] uppercase tracking-[0.14em] text-[#b9a6ff] bg-[#7c5cff]/10 border border-[#7c5cff]/25 px-1.5 py-0.5 rounded">
                Model-agnostic
              </span>
            </div>
            <p className="text-[11.5px] text-[#8a90a2] mt-0.5 max-w-2xl">
              Every master is measured, mastered and normalised on this device. A connected AI model can only guide the
              creative direction — the local engine owns the EQ, dynamics, limiter and loudness delivery.
            </p>
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <div className="space-y-4">
          {/* AI engineer */}
          <section className="panel p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-[#7f879b]">AI Sound Engineer</div>
                <div className="text-[10px] text-[#5f6779] mt-0.5">
                  Analyse → local master → optional creative polish
                </div>
              </div>
              <div className="flex gap-1.5">
                {onAnalyzeMix && (
                  <button className="btn btn-sm" onClick={onAnalyzeMix} disabled={aiBusy || !tracks?.length}>
                    <IconWave size={12} /> Analyze
                  </button>
                )}
                {onAIEngineer && (
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={onAIEngineer}
                    disabled={aiBusy || !tracks?.length}
                    title="Analyse, mix, master and normalise this session"
                  >
                    {aiBusy ? (
                      <span className="w-3.5 h-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                    ) : (
                      <IconSparkles size={12} />
                    )}
                    {aiBusy ? "Working…" : "Master it"}
                  </button>
                )}
              </div>
            </div>

            {aiStatus && (
              <div className="text-[10.5px] text-[#8a90a2] bg-black/20 border border-white/5 rounded-lg px-2 py-1.5 mb-2">
                {aiStatus}
              </div>
            )}

            {report ? (
              <>
                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  <span className="text-[9.5px] text-[#5eead4] bg-[#2dd4bf]/10 border border-[#2dd4bf]/25 px-1.5 py-0.5 rounded">
                    {report.provider}
                  </span>
                  <span className="text-[9.5px] text-[#8a90a2] bg-white/[0.04] border border-white/8 px-1.5 py-0.5 rounded">
                    Target {report.targetLufs.toFixed(0)} LUFS
                  </span>
                  <span className="text-[9.5px] text-[#8a90a2] bg-white/[0.04] border border-white/8 px-1.5 py-0.5 rounded">
                    Ceiling {report.ceiling.toFixed(1)} dBTP
                  </span>
                </div>
                <div className="grid sm:grid-cols-2 gap-2">
                  {report.before === report.after ? (
                    <div className="sm:col-span-2">
                      <AnalysisCard title="Current mix" a={report.before} />
                    </div>
                  ) : (
                    <>
                      <AnalysisCard title="Before" a={report.before} />
                      <AnalysisCard title="After" a={report.after} />
                    </>
                  )}
                </div>
                <ul className="mt-2.5 space-y-1">
                  {report.notes.slice(0, 6).map((n, i) => (
                    <li key={i} className="text-[10px] text-[#7f879b] leading-relaxed flex gap-1.5">
                      <span className="text-[#2dd4bf] mt-[1px]">•</span>
                      <span>{n}</span>
                    </li>
                  ))}
                </ul>
                {onDownloadMaster && (
                  <button className="btn btn-sm mt-2.5" onClick={onDownloadMaster}>
                    <IconDownload size={12} /> Render master WAV
                  </button>
                )}
              </>
            ) : (
              <div className="rounded-xl border border-dashed border-white/10 bg-black/15 p-4 text-center">
                <div className="text-[12px] font-medium text-[#c7cbd8]">No master analysed yet</div>
                <p className="text-[10.5px] text-[#6f778b] mt-1 max-w-sm mx-auto">
                  Analyze to see LUFS, true peak, crest and stereo balance, or press Master it to let the engineer balance
                  the mix and build a release-ready master.
                </p>
              </div>
            )}
          </section>

          {/* Platform targets */}
          <section className="panel p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-[#7f879b] mb-2">Delivery target</div>
            <div className="grid grid-cols-2 gap-1.5">
              {PLATFORM_PRESETS.map((p) => {
                const active = master.platform === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => choosePlatform(p)}
                    className={`text-left rounded-lg border px-2 py-1.5 transition ${
                      active
                        ? "border-[#7c5cff]/60 bg-[#7c5cff]/12"
                        : "border-white/8 bg-white/[0.02] hover:border-white/20"
                    }`}
                  >
                    <div className={`text-[11px] font-semibold ${active ? "text-white" : "text-[#c7cbd8]"}`}>{p.label}</div>
                    <div className="text-[9px] text-[#6f778b] mt-0.5">{p.detail}</div>
                  </button>
                );
              })}
            </div>
            <p className="text-[10px] text-[#6f778b] mt-2 leading-relaxed">
              Loudness normalisation happens in the final render, so the exported WAV/MP3 lands on target instead of just
              showing a number.
            </p>
          </section>
        </div>

        {/* Controls */}
        <div className="space-y-4">
          <section className="panel p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#7f879b] mb-2">
              <IconSliders size={12} /> Tone & space
            </div>
            {row("Input gain", "inputGain", 0, 2, 0.01)}
            {row("Low cut (Hz)", "lowCut", 20, 120, 1, " Hz")}
            {row("Low shelf", "eqLow", -8, 8, 0.1, " dB")}
            {row("Mid", "eqMid", -8, 8, 0.1, " dB")}
            {row("High shelf", "eqHigh", -8, 8, 0.1, " dB")}
            {row("Stereo width", "width", 0.8, 1.4, 0.01, "×")}
            {row("Saturation", "saturation", 0, 0.6, 0.01)}
          </section>

          <section className="panel p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-[#7f879b] mb-2">Dynamics & loudness</div>
            {row("Comp threshold", "compThreshold", -36, 0, 0.5, " dB")}
            {row("Comp ratio", "compRatio", 1, 6, 0.1, ":1")}
            {row("Comp attack", "compAttack", 0.001, 0.08, 0.001, " s")}
            {row("Comp release", "compRelease", 0.05, 0.4, 0.01, " s")}
            {row("Limiter", "limiterThreshold", -6, 0, 0.1, " dB")}
            {row("Ceiling", "ceiling", -3, -0.1, 0.1, " dBTP")}
            {row("Output gain", "outputGain", -6, 6, 0.1, " dB")}
            {row("Target LUFS", "targetLufs", -20, -6, 0.5)}
            {row("Intensity", "intensity", 0, 1, 0.01)}
          </section>

          <p className="text-[10px] text-[#6f778b] leading-relaxed px-1">
            Final delivery always runs a true-peak-safe limiter and loudness normalisation. The exported file is the
            master — not a preview with different settings.
          </p>
        </div>
      </div>
    </div>
  );
}
