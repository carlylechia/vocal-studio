"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Track } from "@/lib/audio/engine";
import { STYLE_PRESETS, styleById } from "@/lib/audio/producer/arrange";
import { produceInstrumentalTakes, parseBrief } from "@/lib/audio/producer/agent";
import { renderArrangement } from "@/lib/audio/producer/render";
import { stemsToBuffers } from "@/lib/audio/producer/agent";
import type { InstrumentalVariant, ProducerMood, ProducerOptions, StyleId } from "@/lib/audio/producer/types";
import { CREDIT_COSTS, getBalance, onCreditsChange, refundCredits, spendCredits } from "@/lib/ai/credits";
import { audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { hasKey } from "@/lib/ai/keys";
import { IconSparkles, IconArrowRight } from "../icons";
import { CreditCost, openCreditsModal } from "./CreditsWidget";
import { Drawer, MetricChip, PlayButton, ScoreRing, TrackPicker, WaveBars, useAudition } from "./shared";

const MOODS: { id: ProducerMood; label: string }[] = [
  { id: "energetic", label: "Energetic" },
  { id: "dark", label: "Dark" },
  { id: "warm", label: "Warm" },
  { id: "bright", label: "Bright" },
  { id: "intimate", label: "Intimate" },
  { id: "nostalgic", label: "Nostalgic" },
];

export function InstrumentalProducer({
  tracks,
  selectedId,
  onSelectTrack,
  onAddTrack,
  onToast,
  onGoRecord,
}: {
  tracks: Track[];
  selectedId: string | null;
  onSelectTrack: (id: string) => void;
  onAddTrack: (buffer: AudioBuffer, name: string) => void;
  onToast: (msg: string, kind?: "ok" | "err") => void;
  onGoRecord: () => void;
}) {
  const withAudio = useMemo(() => tracks.filter((t) => t.buffer), [tracks]);
  const [sourceId, setSourceId] = useState<string | null>(selectedId ?? withAudio[0]?.id ?? null);
  const [style, setStyle] = useState<StyleId>("afrobeats");
  const [mood, setMood] = useState<ProducerMood>("warm");
  const [brief, setBrief] = useState("");
  const [bars, setBars] = useState(16);
  const [energy, setEnergy] = useState(0.72);
  const [swing, setSwing] = useState(0.16);
  const [keepMelody, setKeepMelody] = useState(true);
  const [arrangementOn, setArrangementOn] = useState(true);
  const [takeCount, setTakeCount] = useState(2);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ stage: string; percent: number } | null>(null);
  const [variants, setVariants] = useState<InstrumentalVariant[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [balance, setBalance] = useState(0);
  const [stemsFor, setStemsFor] = useState<InstrumentalVariant | null>(null);
  const [stemBusy, setStemBusy] = useState(false);
  const attemptRef = useRef(0);
  const audition = useAudition();

  useEffect(() => {
    const sync = () => setBalance(getBalance());
    sync();
    return onCreditsChange(sync);
  }, []);

  useEffect(() => {
    if (!sourceId && withAudio[0]) setSourceId(withAudio[0].id);
    if (sourceId && !withAudio.some((t) => t.id === sourceId)) setSourceId(withAudio[0]?.id ?? null);
  }, [withAudio, sourceId]);

  useEffect(() => {
    const preset = styleById(style);
    setSwing(preset.swing);
    setMood(preset.mode === "minor" ? "dark" : "warm");
  }, [style]);

  const generate = async (retry = false) => {
    const track = withAudio.find((t) => t.id === sourceId);
    if (!track?.buffer) {
      onToast("Record or import a hum or beatbox take first.", "err");
      return;
    }
    if (busy) return;
    const cost = CREDIT_COSTS.instrumental * takeCount;
    if (getBalance() < cost) {
      onToast(`You need ${cost} credits for ${takeCount} takes.`, "err");
      openCreditsModal();
      return;
    }
    const spend = spendCredits("instrumental", cost, `Instrumental · ${takeCount} take${takeCount > 1 ? "s" : ""}`);
    if (!spend.ok) {
      openCreditsModal();
      return;
    }
    setBusy(true);
    setVariants([]);
    setNotes([]);
    setProgress({ stage: "Getting ready", percent: 0 });
    attemptRef.current = retry ? attemptRef.current + 1 : 0;
    try {
      const direction = retry && !brief.trim() ? "" : brief;
      const parsed = await parseBrief(direction, { style, mood }, { useAI: hasKey("openai") || hasKey("anthropic") });
      const options: ProducerOptions = {
        style: parsed.style,
        bpm: parsed.bpm,
        bars,
        keyRoot: parsed.keyRoot ?? undefined,
        keyMode: parsed.keyMode ?? "auto",
        swing,
        energy,
        keepMelody,
        arrangement: arrangementOn,
        seed: (retry ? 7919 * (attemptRef.current + 2) : 7919) + Math.round(energy * 100),
        mood: parsed.mood,
        brief: direction,
      };
      const res = await produceInstrumentalTakes({
        buffer: track.buffer,
        options,
        brief: parsed,
        takeCount,
        onProgress: (p) => setProgress({ stage: p.stage, percent: p.percent }),
      });
      setVariants(res.variants);
      setNotes([...new Set(res.variants.flatMap((v) => v.arrangement.notes))].slice(0, 5));
      setProgress(null);
      onToast(`${res.variants.length} finished take${res.variants.length > 1 ? "s" : ""} produced.`);
    } catch (e: any) {
      refundCredits(cost, "Instrumental generation failed — refund");
      setProgress(null);
      onToast("Production failed: " + (e?.message ?? e), "err");
    } finally {
      setBusy(false);
    }
  };

  const useVariant = (v: InstrumentalVariant) => {
    onAddTrack(v.mix, `${v.arrangement.styleName} ${v.arrangement.bpm} · ${v.arrangement.keyLabel}`);
    onToast("Added to your session. Hum your vocal over it.");
  };

  const downloadMix = (v: InstrumentalVariant) => {
    downloadBlob(
      audioBufferToWav(v.mix),
      `${v.arrangement.styleName}-${v.arrangement.bpm}bpm-${v.arrangement.keyLabel.replace(" ", "")}.wav`
    );
  };

  const downloadStems = async (v: InstrumentalVariant) => {
    setStemBusy(true);
    try {
      if (!v.stems) {
        v.stems = await renderArrangement(v.arrangement, { masterIt: false });
      }
      for (const stem of stemsToBuffers(v.stems)) {
        downloadBlob(
          audioBufferToWav(stem.buffer),
          `${v.arrangement.styleName}-${stem.name.replace(/\s+/g, "-").toLowerCase()}.wav`
        );
        await new Promise((r) => setTimeout(r, 250));
      }
      onToast("Stems downloaded.");
    } catch (e: any) {
      onToast("Stems failed: " + (e?.message ?? e), "err");
    } finally {
      setStemBusy(false);
    }
  };

  const totalCost = CREDIT_COSTS.instrumental * takeCount;

  return (
    <div className="space-y-3.5">
      <div className="rounded-2xl border border-[#7c5cff]/25 bg-gradient-to-br from-[#7c5cff]/16 via-[#12151d] to-[#2dd4bf]/8 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[9px] uppercase tracking-[0.16em] text-[#b9a6ff] mb-1.5">
              <IconSparkles size={12} /> Signature AI producer
            </div>
            <h2 className="text-lg sm:text-xl font-semibold tracking-tight">Hum it. Get a finished record.</h2>
            <p className="text-[11.5px] text-[#9aa1b4] mt-1 max-w-xl leading-relaxed">
              Beatbox or hum your idea. The producer reads your groove and key, then writes drums, bass, chords and a
              topline — mixed and mastered for release.
            </p>
          </div>
          <div className="hidden sm:flex flex-col items-end shrink-0 text-right">
            <span className="text-[9px] uppercase tracking-[0.14em] text-[#6f778b]">Balance</span>
            <span className="text-lg font-semibold tabular">{balance}</span>
            <button onClick={openCreditsModal} className="text-[10px] text-[#5eead4] hover:underline">
              + Buy credits
            </button>
          </div>
        </div>
      </div>

      <div className="panel p-3.5 sm:p-4 space-y-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="h-5 w-5 rounded-md bg-white/[0.06] border border-white/10 text-[10px] flex items-center justify-center text-[#b9a6ff]">
              1
            </span>
            <h3 className="text-[12px] font-semibold">Your idea</h3>
            <span className="text-[10px] text-[#6f778b]">hum, beatbox or any take</span>
          </div>
          <TrackPicker
            tracks={withAudio}
            selectedId={sourceId}
            onSelect={(id) => {
              setSourceId(id);
              onSelectTrack(id);
            }}
            label="Source performance"
            emptyHint="Nothing recorded yet. Record a hum or beatbox take, or import a voice memo."
          />
          {withAudio.length === 0 && (
            <button className="btn btn-primary btn-sm mt-2" onClick={onGoRecord}>
              Record your idea <IconArrowRight size={12} />
            </button>
          )}
        </div>

        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="h-5 w-5 rounded-md bg-white/[0.06] border border-white/10 text-[10px] flex items-center justify-center text-[#b9a6ff]">
              2
            </span>
            <h3 className="text-[12px] font-semibold">The direction</h3>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5">
            {STYLE_PRESETS.map((s) => (
              <button
                key={s.id}
                onClick={() => setStyle(s.id)}
                className={`text-left rounded-lg border px-2 py-1.5 transition ${
                  style === s.id
                    ? "border-[#7c5cff]/60 bg-[#7c5cff]/18 text-white"
                    : "border-white/10 bg-white/[0.025] text-[#9aa1b4] hover:bg-white/[0.05] hover:text-white"
                }`}
                title={s.tagline}
              >
                <span className="block text-[11px] font-medium leading-tight">{s.name}</span>
                <span className="block text-[9px] text-[#6f778b] tabular">{s.bpm} BPM</span>
              </button>
            ))}
          </div>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {MOODS.map((m) => (
              <button
                key={m.id}
                onClick={() => setMood(m.id)}
                className={`px-2 py-1 rounded-full border text-[10px] transition ${
                  mood === m.id
                    ? "border-[#2dd4bf]/50 bg-[#2dd4bf]/12 text-[#5eead4]"
                    : "border-white/10 bg-white/[0.03] text-[#8a90a2] hover:text-white"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <textarea
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            rows={2}
            placeholder="Describe the record — e.g. “summer afrobeats, warm log drums, catchy sung hook, 104 BPM”"
            className="mt-2.5 w-full rounded-lg bg-white/[0.04] border border-white/10 focus:border-[#7c5cff]/60 px-2.5 py-2 text-[11.5px] text-white placeholder:text-[#5f6779] outline-none resize-none"
          />
          <div className="mt-1 text-[9px] text-[#5f6779]">
            {hasKey("openai") || hasKey("anthropic")
              ? "AI direction is on — your words are translated into a production brief."
              : "Add an AI key in Settings for smarter direction. The local producer works without it."}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <label className="block">
            <span className="text-[9px] uppercase tracking-[0.14em] text-[#6f778b]">Length</span>
            <div className="flex items-center gap-1.5 mt-1">
              <input type="range" min={8} max={48} step={4} value={bars} onChange={(e) => setBars(parseInt(e.target.value, 10))} />
              <span className="text-[10px] tabular text-[#c8cee0] w-10 text-right">{bars} bars</span>
            </div>
          </label>
          <label className="block">
            <span className="text-[9px] uppercase tracking-[0.14em] text-[#6f778b]">Energy</span>
            <div className="flex items-center gap-1.5 mt-1">
              <input type="range" min={0} max={1} step={0.05} value={energy} onChange={(e) => setEnergy(parseFloat(e.target.value))} />
              <span className="text-[10px] tabular text-[#c8cee0] w-8 text-right">{Math.round(energy * 100)}%</span>
            </div>
          </label>
          <button
            onClick={() => setKeepMelody((v) => !v)}
            className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
              keepMelody ? "border-[#7c5cff]/50 bg-[#7c5cff]/14" : "border-white/10 bg-white/[0.025]"
            }`}
          >
            <span className="block text-[10px] text-[#c8cee0]">Keep my melody</span>
            <span className={`block text-[9px] ${keepMelody ? "text-[#5eead4]" : "text-[#6f778b]"}`}>
              {keepMelody ? "On · hum becomes the hook" : "Off · producer writes the topline"}
            </span>
          </button>
          <button
            onClick={() => setAdvanced((v) => !v)}
            className="rounded-lg border border-white/10 bg-white/[0.025] px-2.5 py-1.5 text-left hover:bg-white/[0.05]"
          >
            <span className="block text-[10px] text-[#c8cee0]">Advanced</span>
            <span className="block text-[9px] text-[#6f778b]">swing, sections, takes</span>
          </button>
        </div>

        {advanced && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 panel-flat p-2.5 animate-pop">
            <label className="block">
              <span className="text-[9px] uppercase tracking-[0.14em] text-[#6f778b]">Swing</span>
              <div className="flex items-center gap-1.5 mt-1">
                <input type="range" min={0} max={0.4} step={0.02} value={swing} onChange={(e) => setSwing(parseFloat(e.target.value))} />
                <span className="text-[10px] tabular text-[#c8cee0] w-8 text-right">{Math.round(swing * 100)}%</span>
              </div>
            </label>
            <button
              onClick={() => setArrangementOn((v) => !v)}
              className={`rounded-lg border px-2 py-1.5 text-left ${
                arrangementOn ? "border-[#2dd4bf]/40 bg-[#2dd4bf]/10" : "border-white/10"
              }`}
            >
              <span className="block text-[10px] text-[#c8cee0]">Arrangement</span>
              <span className="block text-[9px] text-[#6f778b]">{arrangementOn ? "Sections, fills, drops" : "Straight loop"}</span>
            </button>
            <label className="block">
              <span className="text-[9px] uppercase tracking-[0.14em] text-[#6f778b]">Takes</span>
              <div className="flex items-center gap-1 mt-1">
                {[1, 2, 3].map((n) => (
                  <button
                    key={n}
                    onClick={() => setTakeCount(n)}
                    className={`h-7 w-7 rounded-md text-[10px] border ${
                      takeCount === n
                        ? "border-[#7c5cff]/60 bg-[#7c5cff]/20 text-white"
                        : "border-white/10 text-[#8a90a2]"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </label>
            <div className="flex items-end">
              <div className="text-[9px] leading-relaxed text-[#5f6779]">
                More takes = more directions. Keep the one that hits.
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
          <button
            onClick={() => generate(false)}
            disabled={busy || withAudio.length === 0}
            className="btn btn-primary !h-10 w-full sm:w-auto disabled:opacity-40"
          >
            {busy ? (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
            ) : (
              <IconSparkles size={14} />
            )}
            {busy ? "Producing…" : `Produce ${takeCount} take${takeCount > 1 ? "s" : ""}`}
          </button>
          <div className="flex items-center gap-2 text-[10px] text-[#8a90a2]">
            <CreditCost action="instrumental" units={takeCount} />
            <span className="text-[#5f6779]">·</span>
            <span>{balance} available</span>
            {balance < totalCost && (
              <button onClick={openCreditsModal} className="text-[#5eead4] hover:underline">
                Buy credits
              </button>
            )}
          </div>
        </div>

        {progress && (
          <div className="rounded-lg border border-[#7c5cff]/25 bg-[#7c5cff]/8 px-3 py-2">
            <div className="flex items-center justify-between text-[10px] text-[#c8cee0] mb-1.5">
              <span className="truncate">{progress.stage}</span>
              <span className="tabular text-[#b9a6ff]">{Math.round(progress.percent * 100)}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf] transition-all duration-300"
                style={{ width: `${Math.max(3, progress.percent * 100)}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {variants.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[12px] font-semibold flex items-center gap-1.5">
              <IconSparkles size={13} className="text-[#b9a6ff]" /> Your takes
            </h3>
            <button onClick={() => generate(true)} disabled={busy} className="btn btn-sm">
              Another angle
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {variants.map((v, index) => (
              <div
                key={v.id}
                className={`panel p-3 ${index === 0 ? "ring-1 ring-[#2dd4bf]/35" : ""}`}
              >
                <div className="flex items-start gap-2.5">
                  <ScoreRing score={v.score} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h4 className="text-[12.5px] font-semibold truncate">{v.name}</h4>
                      {index === 0 && (
                        <span className="text-[8px] uppercase tracking-[0.1em] px-1.5 py-0.5 rounded-full bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/25 shrink-0">
                          Top pick
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-[#8a90a2] truncate">{v.tagline}</p>
                    <div className="mt-1 flex flex-wrap gap-1 text-[9px] text-[#8a90a2]">
                      <span className="rounded bg-white/[0.05] px-1.5 py-0.5 tabular">{v.arrangement.bpm} BPM</span>
                      <span className="rounded bg-white/[0.05] px-1.5 py-0.5">{v.arrangement.keyLabel}</span>
                      <span className="rounded bg-white/[0.05] px-1.5 py-0.5">{v.arrangement.bars} bars</span>
                    </div>
                  </div>
                </div>

                <div className="mt-2.5">
                  <WaveBars buffer={v.mix} count={40} />
                </div>

                <div className="mt-1.5 flex flex-wrap gap-1">
                  <MetricChip label="LUFS" value={Number.isFinite(v.metrics.lufs) ? v.metrics.lufs.toFixed(1) : "—"} tone="ok" />
                  <MetricChip label="Peak" value={`${v.metrics.peakDb.toFixed(1)} dB`} />
                  <MetricChip label="Crest" value={`${v.metrics.crestDb.toFixed(1)} dB`} />
                  <MetricChip label="Low" value={`${Math.round(v.metrics.lowPct * 100)}%`} />
                  <MetricChip label="Mid" value={`${Math.round(v.metrics.midPct * 100)}%`} />
                  <MetricChip label="High" value={`${Math.round(v.metrics.highPct * 100)}%`} />
                </div>

                <details className="mt-2 group">
                  <summary className="text-[10px] text-[#8a90a2] cursor-pointer hover:text-white select-none">
                    Producer notes & sections
                  </summary>
                  <div className="mt-1.5 space-y-1 text-[10px] text-[#8a90a2] leading-relaxed">
                    {v.arrangement.notes.slice(0, 3).map((n, i) => (
                      <p key={i}>· {n}</p>
                    ))}
                    <p className="text-[9px] text-[#5f6779]">
                      {v.arrangement.sections.map((s) => s.label).join(" → ")}
                    </p>
                  </div>
                </details>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <PlayButton
                    active={audition.playingId === v.id}
                    onClick={() => audition.play(v.id, v.mix)}
                    label="Preview"
                  />
                  <button onClick={() => useVariant(v)} className="btn btn-sm btn-accent">
                    Use this take
                  </button>
                  <button onClick={() => downloadMix(v)} className="btn btn-sm">
                    WAV
                  </button>
                  <button onClick={() => setStemsFor(v)} className="btn btn-sm">
                    Stems
                  </button>
                </div>
              </div>
            ))}
          </div>

          {notes.length > 0 && (
            <div className="panel-flat p-3">
              <div className="text-[9px] uppercase tracking-[0.14em] text-[#6f778b] mb-1.5">What the producer heard</div>
              <div className="space-y-1">
                {notes.map((n, i) => (
                  <p key={i} className="text-[10.5px] text-[#9aa1b4] leading-relaxed">· {n}</p>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {stemsFor && (
        <Drawer
          title={`Stems · ${stemsFor.arrangement.styleName}`}
          onClose={() => {
            setStemsFor(null);
          }}
        >
          <p className="text-[11px] text-[#8a90a2] mb-2">
            Download the separate stems for your DAW, or the finished instrumental.
          </p>
          <div className="space-y-1.5">
            <button
              onClick={() => downloadStems(stemsFor)}
              disabled={stemBusy}
              className="btn btn-primary w-full disabled:opacity-50"
            >
              {stemBusy ? "Rendering stems…" : "Download all stems"}
            </button>
            <button onClick={() => downloadMix(stemsFor)} className="btn w-full">
              Download full instrumental (WAV)
            </button>
          </div>
        </Drawer>
      )}
    </div>
  );
}
