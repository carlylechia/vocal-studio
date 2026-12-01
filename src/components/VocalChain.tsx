"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Track } from "@/lib/audio/engine";
import {
  autoTuneBuffer,
  deEssBuffer,
  gateBuffer,
  levelerBuffer,
  warmthBuffer,
  exciterBuffer,
  widenBuffer,
  harmonyBuffer,
  tremoloBuffer,
  reverbBuffer,
  VOCAL_SCALES,
  HARMONY_INTERVALS,
} from "@/lib/audio/vocal";
import { bufferPeakDb } from "@/lib/audio/edit";
import { IconSparkles, IconPlay, IconPause, IconX } from "./icons";

type Settings = {
  autoTune: number;
  autoTuneScale: string;
  deEss: number;
  gate: number;
  leveler: number;
  warmth: number;
  exciter: number;
  widen: number;
  harmony: number;
  harmonyInterval: number;
  reverb: number;
  reverbRoom: number;
  tremolo: number;
  tremoloRate: number;
};

const DEFAULT: Settings = {
  autoTune: 0,
  autoTuneScale: "chromatic",
  deEss: 0,
  gate: 0,
  leveler: 0,
  warmth: 0,
  exciter: 0,
  widen: 0,
  harmony: 0,
  harmonyInterval: 3,
  reverb: 0,
  reverbRoom: 0.35,
  tremolo: 0,
  tremoloRate: 5,
};

const PRESETS: Record<string, Partial<Settings>> = {
  None: {},
  Natural: { autoTune: 0.3, deEss: 0.4, gate: 0.3, leveler: 0.4, warmth: 0.2, exciter: 0.15, widen: 0.1, reverb: 0.15 },
  Pop: { autoTune: 0.7, deEss: 0.6, gate: 0.4, leveler: 0.6, warmth: 0.3, exciter: 0.4, widen: 0.3, reverb: 0.25 },
  "R&B": { autoTune: 0.85, deEss: 0.5, gate: 0.3, leveler: 0.5, warmth: 0.4, exciter: 0.25, widen: 0.2, harmony: 0.15, reverb: 0.3, tremolo: 0.15 },
  Podcast: { autoTune: 0, deEss: 0.7, gate: 0.6, leveler: 0.7, warmth: 0.4, exciter: 0.2, widen: 0, reverb: 0.05 },
  Bright: { autoTune: 0.4, deEss: 0.5, gate: 0.2, leveler: 0.4, warmth: 0.1, exciter: 0.7, widen: 0.4, reverb: 0.2 },
  Cinematic: { autoTune: 0.2, deEss: 0.4, gate: 0.2, leveler: 0.3, warmth: 0.5, exciter: 0.3, widen: 0.5, harmony: 0.3, reverb: 0.5 },
  Vintage: { autoTune: 0, deEss: 0.3, gate: 0.2, leveler: 0.3, warmth: 0.8, exciter: 0.1, widen: 0.1, reverb: 0.2, tremolo: 0.3 },
};

function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  format,
  hint,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  format?: (v: number) => string;
  hint?: string;
}) {
  const text = format ? format(value) : value.toFixed(2);
  return (
    <label className="block">
      <div className="flex items-center justify-between text-[10px] leading-none mb-1">
        <span className="text-[#8a90a2]">{label}</span>
        <span className="text-[#c8cee0] tabular">{text}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} className="slider-mini" />
      {hint && <div className="text-[9px] text-[#5f6779] mt-0.5">{hint}</div>}
    </label>
  );
}

function Toggle({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex items-center justify-between gap-2 cursor-pointer">
      <span className="text-[11px] text-[#c8cee0]">{label}</span>
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      {hint && <span className="text-[9px] text-[#5f6779]">{hint}</span>}
    </label>
  );
}

export function VocalChain({
  tracks,
  selectedId,
  onSelectTrack,
  onUpdate,
  onToast,
}: {
  tracks: Track[];
  selectedId: string | null;
  onSelectTrack: (id: string) => void;
  onUpdate: (id: string, patch: Partial<Track>) => void;
  onToast?: (msg: string) => void;
}) {
  const [settings, setSettings] = useState<Settings>({ ...DEFAULT });
  const [preset, setPreset] = useState("None");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [savedPresets, setSavedPresets] = useState<{ name: string; settings: Settings }[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      return JSON.parse(localStorage.getItem("vocal-studio:vc-presets") || "[]");
    } catch {
      return [];
    }
  });
  const [presetName, setPresetName] = useState("");

  const persistPresets = (list: { name: string; settings: Settings }[]) => {
    setSavedPresets(list);
    try {
      localStorage.setItem("vocal-studio:vc-presets", JSON.stringify(list));
    } catch {}
  };

  const savePreset = () => {
    const name = presetName.trim() || `Preset ${savedPresets.length + 1}`;
    const list = [...savedPresets.filter((p) => p.name !== name), { name, settings: { ...settings } }];
    persistPresets(list);
    setPresetName("");
    onToast?.(`Saved vocal preset "${name}".`);
  };

  const loadPreset = (p: { name: string; settings: Settings }) => {
    setSettings({ ...DEFAULT, ...p.settings });
    setPreset("None");
  };

  const deletePreset = (name: string) => {
    persistPresets(savedPresets.filter((p) => p.name !== name));
  };
  const previewRef = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null);

  const selectedTrack = tracks.find((t) => t.id === selectedId) ?? tracks[0] ?? null;

  useEffect(() => {
    if (!selectedId && tracks.length > 0) onSelectTrack(tracks[0].id);
  }, [selectedId, tracks, onSelectTrack]);

  const applyPreset = (name: string) => {
    setPreset(name);
    if (name === "None") {
      setSettings({ ...DEFAULT });
      return;
    }
    setSettings((s) => ({ ...s, ...PRESETS[name] }));
  };

  const set = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }));

  const applyChain = useCallback(
    async (buf: AudioBuffer, onProg: (p: number, label: string) => void) => {
      let b = buf;
      const steps: { key: string; run: (x: AudioBuffer) => Promise<AudioBuffer> }[] = [];
      if (settings.autoTune > 0) steps.push({ key: "Auto-tune", run: (x) => autoTuneBuffer(x, settings.autoTuneScale, settings.autoTune, (p) => onProg(p, "Auto-tune")) });
      if (settings.deEss > 0) steps.push({ key: "De-ess", run: (x) => deEssBuffer(x, settings.deEss, (p) => onProg(p, "De-ess")) });
      if (settings.gate > 0) steps.push({ key: "Noise gate", run: (x) => gateBuffer(x, settings.gate, (p) => onProg(p, "Noise gate")) });
      if (settings.leveler > 0) steps.push({ key: "Leveler", run: (x) => levelerBuffer(x, settings.leveler, (p) => onProg(p, "Leveler")) });
      if (settings.warmth > 0) steps.push({ key: "Warmth", run: (x) => warmthBuffer(x, settings.warmth, (p) => onProg(p, "Warmth")) });
      if (settings.exciter > 0) steps.push({ key: "Exciter", run: (x) => exciterBuffer(x, settings.exciter, (p) => onProg(p, "Exciter")) });
      if (settings.widen > 0) steps.push({ key: "Widener", run: (x) => widenBuffer(x, settings.widen, (p) => onProg(p, "Widener")) });
      if (settings.harmony > 0) steps.push({ key: "Harmony", run: (x) => harmonyBuffer(x, settings.harmonyInterval, settings.harmony, (p) => onProg(p, "Harmony")) });
      if (settings.reverb > 0) steps.push({ key: "Reverb", run: (x) => reverbBuffer(x, settings.reverbRoom, 2, settings.reverb, (p) => onProg(p, "Reverb")) });
      if (settings.tremolo > 0) steps.push({ key: "Tremolo", run: (x) => tremoloBuffer(x, settings.tremoloRate, settings.tremolo, (p) => onProg(p, "Tremolo")) });
      if (steps.length === 0) return b;
      for (let i = 0; i < steps.length; i++) {
        setStatus(`${steps[i].key}…`);
        b = await steps[i].run(b);
      }
      return b;
    },
    [settings]
  );

  const handleApply = async (all = false) => {
    const targets = all ? tracks.filter((t) => t.buffer) : selectedTrack ? [selectedTrack] : [];
    if (targets.length === 0) {
      onToast?.("No audio to process.");
      return;
    }
    setBusy(true);
    setProgress(0);
    setStatus("Preparing…");
    try {
      for (let ti = 0; ti < targets.length; ti++) {
        const t = targets[ti];
        const buf = t.buffer!;
        const out = await applyChain(buf, (p, label) => {
          const base = (ti + p) / targets.length;
          setProgress(base);
          setStatus(`${label}… ${Math.round(p * 100)}%`);
        });
        onUpdate(t.id, { buffer: out, offset: 0, trimEnd: null });
      }
      setStatus("Voice chain applied.");
      onToast?.(`Voice chain applied to ${targets.length} track${targets.length > 1 ? "s" : ""}.`);
    } catch (e: any) {
      setStatus("Failed: " + (e?.message ?? e));
      onToast?.("Voice chain failed: " + (e?.message ?? e));
    } finally {
      setBusy(false);
      setProgress(0);
    }
  };

  const stopPreview = () => {
    try {
      previewRef.current?.src.stop();
      previewRef.current?.ctx.close();
    } catch {}
    previewRef.current = null;
    setPreviewing(false);
  };

  const handlePreview = async () => {
    if (!selectedTrack?.buffer) return;
    stopPreview();
    setBusy(true);
    setStatus("Rendering preview…");
    setProgress(0);
    try {
      const out = await applyChain(selectedTrack.buffer, (p, label) => {
        setProgress(p);
        setStatus(`${label}… ${Math.round(p * 100)}%`);
      });
      const ctx = new AudioContext();
      await ctx.resume();
      const src = ctx.createBufferSource();
      src.buffer = out;
      src.connect(ctx.destination);
      const len = Math.min(8, out.duration);
      src.start(0, 0, len);
      src.onended = () => {
        try { ctx.close(); } catch {}
        previewRef.current = null;
        setPreviewing(false);
      };
      previewRef.current = { ctx, src };
      setPreviewing(true);
      setStatus("Previewing (8s)…");
    } catch (e: any) {
      setStatus("Failed: " + (e?.message ?? e));
    } finally {
      setBusy(false);
      setProgress(0);
    }
  };

  useEffect(() => {
    return () => stopPreview();
  }, []);

  const peak = selectedTrack?.buffer ? bufferPeakDb(selectedTrack.buffer) : -Infinity;

  const Module = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div className="panel-flat p-3">
      <div className="text-[10px] uppercase tracking-[0.14em] text-[#b9a6ff] mb-2 font-semibold">{title}</div>
      {children}
    </div>
  );

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-base font-semibold tracking-tight flex items-center gap-2">
            <IconSparkles size={16} className="text-[#b9a6ff]" /> Vocal Chain
          </h2>
          <p className="text-[11px] text-[#7f879b]">
            Industry-style vocal processing. Pick a preset or dial each module. Applied destructively to the selected track (undo available).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedTrack?.id ?? ""}
            onChange={(e) => onSelectTrack(e.target.value)}
            className="!py-1.5 !px-2 !text-[11px]"
          >
            {tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          {selectedTrack?.buffer && (
            <span className="text-[10px] text-[#7f879b] tabular">
              peak {Number.isFinite(peak) ? peak.toFixed(1) : "-∞"} dBFS
            </span>
          )}
        </div>
      </div>

      {/* Manual Auto-Tune — always visible, no menu digging */}
      <div className="panel-flat p-3 border border-[#7c5cff]/25">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <IconSparkles size={14} className="text-[#b9a6ff]" />
            <span className="text-[11px] font-semibold tracking-wide">MANUAL AUTO-TUNE</span>
          </div>
          <span className="text-[10px] text-[#8a90a2]">
            {settings.autoTune <= 0.01 ? "Off — raise strength to tune" : `${Math.round(settings.autoTune * 100)}% snap`}
          </span>
        </div>
        <div className="grid md:grid-cols-2 gap-3 mt-2">
          <Slider
            label="Strength"
            value={settings.autoTune}
            onChange={(v) => set({ autoTune: v })}
            hint="0 = off, 0.5 = natural correction, 1 = hard snap."
          />
          <label className="block">
            <div className="text-[10px] text-[#8a90a2] mb-1">Scale / key</div>
            <select
              value={settings.autoTuneScale}
              onChange={(e) => set({ autoTuneScale: e.target.value })}
              className="w-full !py-1.5 !px-2 !text-[11px]"
            >
              {VOCAL_SCALES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Presets */}
      <div className="panel-flat p-3">
        <div className="text-[10px] uppercase tracking-[0.14em] text-[#7f879b] mb-2">Quick presets</div>
        <div className="flex flex-wrap gap-1.5">
          {Object.keys(PRESETS).map((name) => (
            <button
              key={name}
              onClick={() => applyPreset(name)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-medium border transition ${
                preset === name
                  ? "bg-[#7c5cff]/20 border-[#7c5cff]/45 text-white"
                  : "bg-white/[0.04] border-white/10 text-[#8a90a2] hover:text-white hover:border-white/20"
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="panel-flat p-3">
        <div className="text-[10px] uppercase tracking-[0.14em] text-[#7f879b] mb-2">My vocal edits (saved)</div>
        <div className="flex flex-wrap gap-2 mb-2">
          <input
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="Name this edit (e.g. Bright hook)"
            className="!py-1.5 !px-2 !text-[11px] flex-1 min-w-[120px]"
          />
          <button onClick={savePreset} className="btn btn-sm btn-primary">
            Save edit
          </button>
        </div>
        {savedPresets.length === 0 ? (
          <div className="text-[10px] text-[#5f6779]">No saved edits yet. Dial a chain, then save it to reuse on any track.</div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {savedPresets.map((p) => (
              <div key={p.name} className="flex items-center gap-1 bg-white/[0.04] border border-white/10 rounded-lg pl-2.5 pr-1 py-1">
                <button
                  onClick={() => loadPreset(p)}
                  className="text-[11px] text-[#c8cee0] hover:text-white"
                  title="Load preset"
                >
                  {p.name}
                </button>
                <button
                  onClick={() => deletePreset(p.name)}
                  className="icon-btn !w-5 !h-5 !text-[#8a90a2] hover:!text-[#ff8fa3]"
                  title="Delete preset"
                >
                  <IconX size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
        <Module title="Pitch">
          <Slider
            label="Auto-tune strength"
            value={settings.autoTune}
            onChange={(v) => set({ autoTune: v })}
            hint="Snaps the vocal to the nearest note in the scale."
          />
          <label className="block mt-2">
            <div className="text-[10px] text-[#8a90a2] mb-1">Scale</div>
            <select
              value={settings.autoTuneScale}
              onChange={(e) => set({ autoTuneScale: e.target.value })}
              className="w-full !py-1.5 !px-2 !text-[11px]"
            >
              {VOCAL_SCALES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </Module>

        <Module title="Dynamics">
          <Slider label="De-ess" value={settings.deEss} onChange={(v) => set({ deEss: v })} hint="Tames sibilance (s, sh, t)." />
          <div className="mt-2">
            <Slider label="Noise gate" value={settings.gate} onChange={(v) => set({ gate: v })} hint="Ducks breaths and room noise." />
          </div>
          <div className="mt-2">
            <Slider label="Vocal rider" value={settings.leveler} onChange={(v) => set({ leveler: v })} hint="Automatic gain riding for even levels." />
          </div>
        </Module>

        <Module title="Tone">
          <Slider label="Warmth" value={settings.warmth} onChange={(v) => set({ warmth: v })} hint="Tape-style saturation and body." />
          <div className="mt-2">
            <Slider label="Exciter / air" value={settings.exciter} onChange={(v) => set({ exciter: v })} hint="Adds presence and high-end sparkle." />
          </div>
        </Module>

        <Module title="Space">
          <Slider label="Reverb mix" value={settings.reverb} onChange={(v) => set({ reverb: v })} />
          <div className="mt-2">
            <Slider label="Room size" value={settings.reverbRoom} onChange={(v) => set({ reverbRoom: v })} />
          </div>
        </Module>

        <Module title="Stereo & harmony">
          <Slider label="Widener" value={settings.widen} onChange={(v) => set({ widen: v })} hint="Stereo width (mid-side)." />
          <div className="mt-2">
            <Slider label="Harmony mix" value={settings.harmony} onChange={(v) => set({ harmony: v })} hint="Adds a pitch-shifted doubling." />
          </div>
          <label className="block mt-2">
            <div className="text-[10px] text-[#8a90a2] mb-1">Harmony interval</div>
            <select
              value={settings.harmonyInterval}
              onChange={(e) => set({ harmonyInterval: parseFloat(e.target.value) })}
              className="w-full !py-1.5 !px-2 !text-[11px]"
            >
              {HARMONY_INTERVALS.map((h) => (
                <option key={h.value} value={h.value}>
                  {h.label}
                </option>
              ))}
            </select>
          </label>
        </Module>

        <Module title="Modulation">
          <Slider label="Tremolo" value={settings.tremolo} onChange={(v) => set({ tremolo: v })} />
          <div className="mt-2">
            <Slider label="Rate (Hz)" value={settings.tremoloRate} onChange={(v) => set({ tremoloRate: v })} min={0.5} max={12} step={0.1} format={(v) => `${v.toFixed(1)} Hz`} />
          </div>
        </Module>
      </div>

      {(busy || status) && (
        <div className="panel-flat p-3">
          {busy && (
            <>
              <div className="flex justify-between text-[11px] mb-1.5">
                <span className="text-[#5eead4]">{status}</span>
                <span className="text-[#8a90a2] tabular">{Math.round(progress * 100)}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full rounded-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf] transition-all" style={{ width: `${Math.max(3, progress * 100)}%` }} />
              </div>
            </>
          )}
          {!busy && status && <div className="text-[11px] text-[#5eead4]">{status}</div>}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => handleApply(false)}
          disabled={busy || !selectedTrack?.buffer}
          className="btn btn-primary !h-9"
        >
          <IconSparkles size={14} /> Apply to selected track
        </button>
        <button
          onClick={() => handleApply(true)}
          disabled={busy || tracks.filter((t) => t.buffer).length === 0}
          className="btn !h-9"
        >
          Apply to all tracks
        </button>
        <button
          onClick={handlePreview}
          disabled={busy || !selectedTrack?.buffer || previewing}
          className="btn !h-9"
        >
          {previewing ? <IconPause size={12} /> : <IconPlay size={12} />} Preview
        </button>
        {previewing && (
          <button onClick={stopPreview} className="btn btn-sm !h-9">
            <IconX size={12} /> Stop preview
          </button>
        )}
        <button
          onClick={() => {
            setSettings({ ...DEFAULT });
            setPreset("None");
          }}
          className="btn btn-ghost !h-9"
        >
          Reset
        </button>
      </div>

      <p className="text-[10px] text-[#6f778b] leading-relaxed">
        Processing runs locally in your browser. Heavy chains (reverb, harmony) may take a few seconds. Use Undo (⌘Z) to revert.
      </p>
    </div>
  );
}
