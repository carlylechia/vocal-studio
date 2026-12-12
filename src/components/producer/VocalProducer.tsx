"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Track } from "@/lib/audio/engine";
import { produceVocalCandidates } from "@/lib/audio/producer/agent";
import type { VocalCandidate } from "@/lib/audio/producer/types";
import { CREDIT_COSTS, getBalance, onCreditsChange, refundCredits, spendCredits } from "@/lib/ai/credits";
import { IconSparkles, IconCheck } from "../icons";
import { CreditCost, openCreditsModal } from "./CreditsWidget";
import { MetricChip, PlayButton, ScoreRing, TrackPicker, WaveBars, useAudition } from "./shared";

export function VocalProducer({
  tracks,
  selectedId,
  onSelectTrack,
  onUpdateTrack,
  onToast,
}: {
  tracks: Track[];
  selectedId: string | null;
  onSelectTrack: (id: string) => void;
  onUpdateTrack: (id: string, patch: Partial<Track>) => void;
  onToast: (msg: string, kind?: "ok" | "err") => void;
}) {
  const withAudio = useMemo(() => tracks.filter((t) => t.buffer), [tracks]);
  const [sourceId, setSourceId] = useState<string | null>(selectedId ?? withAudio[0]?.id ?? null);
  const [takeCount, setTakeCount] = useState(3);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ stage: string; percent: number } | null>(null);
  const [candidates, setCandidates] = useState<VocalCandidate[]>([]);
  const [balance, setBalance] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [appliedId, setAppliedId] = useState<string | null>(null);
  const attemptRef = useRef(0);
  const audition = useAudition();

  const source = withAudio.find((t) => t.id === sourceId) ?? null;

  useEffect(() => {
    const sync = () => setBalance(getBalance());
    sync();
    return onCreditsChange(sync);
  }, []);

  useEffect(() => {
    if (!sourceId && withAudio[0]) setSourceId(withAudio[0].id);
    if (sourceId && !withAudio.some((t) => t.id === sourceId)) setSourceId(withAudio[0]?.id ?? null);
  }, [withAudio, sourceId]);

  const produce = async (retry = false) => {
    if (!source?.buffer || busy) return;
    const cost = CREDIT_COSTS.vocal * takeCount;
    if (getBalance() < cost) {
      onToast(`You need ${cost} credits for ${takeCount} vocal treatments.`, "err");
      openCreditsModal();
      return;
    }
    const spend = spendCredits("vocal", cost, `Vocal production · ${takeCount} directions`);
    if (!spend.ok) {
      openCreditsModal();
      return;
    }
    const nextAttempt = retry ? attemptRef.current + 1 : 0;
    attemptRef.current = nextAttempt;
    setAttempt(nextAttempt);
    setBusy(true);
    setCandidates([]);
    setAppliedId(null);
    setProgress({ stage: "Reading your performance", percent: 0 });
    try {
      const out = await produceVocalCandidates({
        buffer: source.buffer,
        takeCount,
        attempt: nextAttempt,
        onProgress: (p) => setProgress({ stage: p.stage, percent: p.percent }),
      });
      setCandidates(out);
      setProgress(null);
      onToast("Vocal directions ready — audition and keep the best.");
    } catch (e: any) {
      refundCredits(cost, "Vocal production failed — refund");
      setProgress(null);
      onToast("Vocal production failed: " + (e?.message ?? e), "err");
    } finally {
      setBusy(false);
    }
  };

  const apply = (c: VocalCandidate) => {
    if (!source) return;
    onUpdateTrack(source.id, { buffer: c.buffer, offset: 0, trimEnd: null });
    setAppliedId(c.id);
    onToast(`"${c.name}" applied to ${source.name}. Undo is available.`);
  };

  return (
    <div className="space-y-3.5">
      <div className="rounded-2xl border border-[#2dd4bf]/25 bg-gradient-to-br from-[#2dd4bf]/12 via-[#12151d] to-[#7c5cff]/10 p-4">
        <div className="inline-flex items-center gap-1.5 text-[9px] uppercase tracking-[0.16em] text-[#5eead4] mb-1.5">
          <IconSparkles size={12} /> AI vocal engineer
        </div>
        <h2 className="text-lg sm:text-xl font-semibold tracking-tight">Your voice, finished.</h2>
        <p className="text-[11.5px] text-[#9aa1b4] mt-1 max-w-xl leading-relaxed">
          Tuning, de-essing, levelling, warmth, air, harmonies and space — produced in several directions so you can
          hear the record and keep the one that feels right. Retry as many times as you need.
        </p>
      </div>

      <div className="panel p-3.5 sm:p-4 space-y-3.5">
        <TrackPicker
          tracks={withAudio}
          selectedId={sourceId}
          onSelect={(id) => {
            setSourceId(id);
            onSelectTrack(id);
          }}
          label="Vocal take"
          emptyHint="Record a vocal take first. The engineer needs your raw performance."
        />

        {source && (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] border border-white/[0.06] px-2.5 py-2">
            <div className="min-w-0">
              <div className="text-[11px] font-medium truncate">{source.name}</div>
              <div className="text-[9.5px] text-[#6f778b] tabular">
                {source.buffer?.duration.toFixed(1)}s · {source.buffer?.sampleRate.toLocaleString()} Hz
              </div>
            </div>
            <PlayButton
              active={audition.playingId === `orig_${source.id}`}
              onClick={() => source.buffer && audition.play(`orig_${source.id}`, source.buffer)}
              label="Hear original"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <span className="text-[9px] uppercase tracking-[0.14em] text-[#6f778b] mr-1">Directions</span>
            {[2, 3, 4].map((n) => (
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
          <div className="ml-auto flex items-center gap-2 text-[10px] text-[#8a90a2]">
            <CreditCost action="vocal" units={takeCount} />
            <span className="text-[#5f6779]">·</span>
            <span>{balance} available</span>
          </div>
        </div>

        <button
          onClick={() => produce(false)}
          disabled={busy || !source}
          className="btn btn-primary !h-10 w-full sm:w-auto disabled:opacity-40"
        >
          {busy ? (
            <span className="w-3.5 h-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
          ) : (
            <IconSparkles size={14} />
          )}
          {busy ? "Producing vocals…" : "Produce vocal directions"}
        </button>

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

      {candidates.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[12px] font-semibold">Choose your vocal</h3>
            <button onClick={() => produce(true)} disabled={busy} className="btn btn-sm">
              Retry · new directions
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {candidates.map((c, index) => (
              <div key={c.id} className={`panel p-3 ${index === 0 ? "ring-1 ring-[#2dd4bf]/35" : ""}`}>
                <div className="flex items-start gap-2.5">
                  <ScoreRing score={c.score} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h4 className="text-[12.5px] font-semibold truncate">{c.name}</h4>
                      {index === 0 && (
                        <span className="text-[8px] uppercase tracking-[0.1em] px-1.5 py-0.5 rounded-full bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/25 shrink-0">
                          Top pick
                        </span>
                      )}
                      {appliedId === c.id && (
                        <span className="text-[8px] uppercase tracking-[0.1em] px-1.5 py-0.5 rounded-full bg-[#3ddc97]/15 text-[#3ddc97] border border-[#3ddc97]/25 shrink-0 inline-flex items-center gap-0.5">
                          <IconCheck size={8} /> Applied
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-[#8a90a2] truncate">{c.tagline}</p>
                  </div>
                </div>

                <div className="mt-2.5">
                  <WaveBars buffer={c.buffer} count={40} />
                </div>

                <div className="mt-1.5 flex flex-wrap gap-1">
                  <MetricChip label="LUFS" value={Number.isFinite(c.metrics.lufs) ? c.metrics.lufs.toFixed(1) : "—"} tone="ok" />
                  <MetricChip label="Peak" value={`${c.metrics.peakDb.toFixed(1)} dB`} />
                  <MetricChip label="Crest" value={`${c.metrics.crestDb.toFixed(1)} dB`} />
                  <MetricChip label="Level" value={`${Math.round(c.metrics.levelConsistency * 100)}%`} />
                  <MetricChip label="Low" value={`${Math.round(c.metrics.lowPct * 100)}%`} />
                  <MetricChip label="Mid" value={`${Math.round(c.metrics.midPct * 100)}%`} />
                  <MetricChip label="High" value={`${Math.round(c.metrics.highPct * 100)}%`} />
                </div>

                <div className="mt-2 space-y-0.5">
                  {c.notes.map((n, i) => (
                    <p key={i} className="text-[10px] text-[#8a90a2]">· {n}</p>
                  ))}
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <PlayButton
                    active={audition.playingId === c.id}
                    onClick={() => audition.play(c.id, c.buffer)}
                    label="Audition"
                  />
                  <button onClick={() => apply(c)} className="btn btn-sm btn-accent">
                    Use this vocal
                  </button>
                  {source?.buffer && (
                    <PlayButton
                      active={audition.playingId === `cmp_${c.id}`}
                      onClick={() => audition.play(`cmp_${c.id}`, source.buffer!)}
                      label="Compare original"
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
