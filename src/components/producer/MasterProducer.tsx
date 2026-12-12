"use client";

import { useEffect, useMemo, useState } from "react";
import type { MasterSettings, Track } from "@/lib/audio/engine";
import { PLATFORM_PRESETS, type PlatformId } from "@/lib/audio/mastering";
import { produceMasterCandidates } from "@/lib/audio/producer/agent";
import type { MasterCandidate } from "@/lib/audio/producer/types";
import { renderMix, audioBufferToWav, downloadBlob } from "@/lib/audio/mixdown";
import { CREDIT_COSTS, getBalance, onCreditsChange, refundCredits, spendCredits } from "@/lib/ai/credits";
import { IconSparkles, IconDownload } from "../icons";
import { CreditCost, openCreditsModal } from "./CreditsWidget";
import { MetricChip, PlayButton, ScoreRing, TrackPicker, WaveBars, useAudition } from "./shared";

type Source = "mix" | string;

export function MasterProducer({
  tracks,
  master,
  onChangeMaster,
  onAddTrack,
  onToast,
}: {
  tracks: Track[];
  master: MasterSettings;
  onChangeMaster: (patch: Partial<MasterSettings>) => void;
  onAddTrack: (buffer: AudioBuffer, name: string) => void;
  onToast: (msg: string, kind?: "ok" | "err") => void;
}) {
  const withAudio = useMemo(() => tracks.filter((t) => t.buffer), [tracks]);
  const [source, setSource] = useState<Source>("mix");
  const [platform, setPlatform] = useState<PlatformId>("spotify");
  const [count, setCount] = useState(3);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<string>("");
  const [progress, setProgress] = useState(0);
  const [candidates, setCandidates] = useState<MasterCandidate[]>([]);
  const [balance, setBalance] = useState(0);
  const [appliedId, setAppliedId] = useState<string | null>(null);
  const audition = useAudition();

  useEffect(() => {
    const sync = () => setBalance(getBalance());
    sync();
    return onCreditsChange(sync);
  }, []);

  const run = async () => {
    if (withAudio.length === 0) {
      onToast("Add audio to the session first.", "err");
      return;
    }
    if (busy) return;
    const cost = CREDIT_COSTS.master * count;
    if (getBalance() < cost) {
      onToast(`You need ${cost} credits for ${count} masters.`, "err");
      openCreditsModal();
      return;
    }
    const spend = spendCredits("master", cost, `Auto master · ${count} directions`);
    if (!spend.ok) {
      openCreditsModal();
      return;
    }
    setBusy(true);
    setCandidates([]);
    setAppliedId(null);
    setStage("Rendering the mix");
    setProgress(0.03);
    try {
      let buffer: AudioBuffer;
      if (source === "mix") {
        buffer = await renderMix(withAudio as (Track & { buffer: AudioBuffer })[], master, 48000, { post: false });
      } else {
        const t = withAudio.find((x) => x.id === source);
        if (!t?.buffer) throw new Error("That track has no audio.");
        buffer = t.buffer;
      }
      setStage("Measuring and mastering");
      setProgress(0.18);
      const out = await produceMasterCandidates({
        buffer,
        platformId: platform,
        count,
        onProgress: (p) => {
          setStage(p.stage);
          setProgress(0.2 + p.percent * 0.75);
        },
      });
      setCandidates(out);
      setStage("");
      setProgress(0);
      onToast("Masters ready — compare and keep the one that translates.");
    } catch (e: any) {
      refundCredits(cost, "Mastering failed — refund");
      setStage("");
      setProgress(0);
      onToast("Mastering failed: " + (e?.message ?? e), "err");
    } finally {
      setBusy(false);
    }
  };

  const useSettings = (c: MasterCandidate) => {
    onChangeMaster({
      ...c.settings,
      targetLufs: c.targetLufs,
      ceiling: c.ceiling,
      limiterThreshold: c.ceiling,
      platform: c.platform,
    });
    setAppliedId(c.id);
    onToast("Full mastering chain applied to the project.");
  };

  const download = (c: MasterCandidate) => {
    const name = platformName(c.platform);
    downloadBlob(audioBufferToWav(c.buffer), `master-${name}-${c.targetLufs.toFixed(0)}lufs.wav`);
  };

  const addToSession = (c: MasterCandidate) => {
    onAddTrack(c.buffer, `Master · ${platformName(c.platform)}`);
    onToast("Mastered mix added to the session.");
  };

  const total = CREDIT_COSTS.master * count;

  return (
    <div className="space-y-3.5">
      <div className="rounded-2xl border border-[#f59e0b]/25 bg-gradient-to-br from-[#f59e0b]/12 via-[#12151d] to-[#7c5cff]/10 p-4">
        <div className="inline-flex items-center gap-1.5 text-[9px] uppercase tracking-[0.16em] text-[#fbbf24] mb-1.5">
          <IconSparkles size={12} /> Release-ready mastering
        </div>
        <h2 className="text-lg sm:text-xl font-semibold tracking-tight">Finished. Loud. Ready.</h2>
        <p className="text-[11.5px] text-[#9aa1b4] mt-1 max-w-xl leading-relaxed">
          The engineer measures your mix, makes the calls and prints several release masters. Compare them by feel and
          by the numbers, then keep the one that translates everywhere.
        </p>
      </div>

      <div className="panel p-3.5 sm:p-4 space-y-3.5">
        <div>
          <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f778b] mb-1.5">Source</div>
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setSource("mix")}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] transition ${
                source === "mix"
                  ? "border-[#7c5cff]/60 bg-[#7c5cff]/18 text-white"
                  : "border-white/10 bg-white/[0.03] text-[#9aa1b4] hover:text-white"
              }`}
            >
              Full mix
              <span className="text-[#5f6779] ml-1">{withAudio.length} tracks</span>
            </button>
            {withAudio.map((t) => (
              <button
                key={t.id}
                onClick={() => setSource(t.id)}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] transition ${
                  source === t.id
                    ? "border-[#7c5cff]/60 bg-[#7c5cff]/18 text-white"
                    : "border-white/10 bg-white/[0.03] text-[#9aa1b4] hover:text-white"
                }`}
              >
                {t.name}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f778b] mb-1.5">Target</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {PLATFORM_PRESETS.map((p) => (
              <button
                key={p.id}
                onClick={() => setPlatform(p.id)}
                title={p.detail}
                className={`text-left rounded-lg border px-2 py-1.5 transition ${
                  platform === p.id
                    ? "border-[#2dd4bf]/50 bg-[#2dd4bf]/12 text-white"
                    : "border-white/10 bg-white/[0.025] text-[#9aa1b4] hover:bg-white/[0.05]"
                }`}
              >
                <span className="block text-[11px] font-medium leading-tight">{p.label}</span>
                <span className="block text-[9px] text-[#6f778b] tabular">
                  {p.targetLufs} LUFS · {p.ceiling} dBTP
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <span className="text-[9px] uppercase tracking-[0.14em] text-[#6f778b] mr-1">Versions</span>
            {[2, 3].map((n) => (
              <button
                key={n}
                onClick={() => setCount(n)}
                className={`h-7 w-7 rounded-md text-[10px] border ${
                  count === n ? "border-[#7c5cff]/60 bg-[#7c5cff]/20 text-white" : "border-white/10 text-[#8a90a2]"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-2 text-[10px] text-[#8a90a2]">
            <CreditCost action="master" units={count} />
            <span className="text-[#5f6779]">·</span>
            <span>{balance} available</span>
          </div>
        </div>

        <button onClick={run} disabled={busy || withAudio.length === 0} className="btn btn-primary !h-10 w-full sm:w-auto disabled:opacity-40">
          {busy ? (
            <span className="w-3.5 h-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
          ) : (
            <IconSparkles size={14} />
          )}
          {busy ? "Mastering…" : "Master my record"}
        </button>

        {busy && (
          <div className="rounded-lg border border-[#7c5cff]/25 bg-[#7c5cff]/8 px-3 py-2">
            <div className="flex items-center justify-between text-[10px] text-[#c8cee0] mb-1.5">
              <span className="truncate">{stage || "Working…"}</span>
              <span className="tabular text-[#b9a6ff]">{Math.round(progress * 100)}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#7c5cff] to-[#2dd4bf] transition-all duration-300"
                style={{ width: `${Math.max(3, progress * 100)}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {candidates.length > 0 && (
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
                      <span className="text-[8px] uppercase tracking-[0.1em] px-1.5 py-0.5 rounded-full bg-[#3ddc97]/15 text-[#3ddc97] border border-[#3ddc97]/25 shrink-0">
                        Applied
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-[#8a90a2]">{c.tagline}</p>
                  <p className="text-[9px] text-[#6f778b] mt-0.5">
                    {platformName(c.platform)} · {c.targetLufs.toFixed(0)} LUFS · {c.ceiling.toFixed(1)} dBTP
                  </p>
                </div>
              </div>

              <div className="mt-2.5">
                <WaveBars buffer={c.buffer} count={40} />
              </div>

              <div className="mt-1.5 flex flex-wrap gap-1">
                <MetricChip
                  label="LUFS"
                  value={`${Number.isFinite(c.before.lufs) ? c.before.lufs.toFixed(1) : "—"} → ${c.after.lufs.toFixed(1)}`}
                  tone="ok"
                />
                <MetricChip
                  label="Peak"
                  value={`${Number.isFinite(c.before.peakDb) ? c.before.peakDb.toFixed(1) : "—"} → ${c.after.peakDb.toFixed(1)}`}
                />
                <MetricChip label="Crest" value={`${c.before.crestDb.toFixed(1)} → ${c.after.crestDb.toFixed(1)}`} />
              </div>

              <div className="mt-2 space-y-0.5">
                {c.notes.slice(0, 3).map((n, i) => (
                  <p key={i} className="text-[10px] text-[#8a90a2]">· {n}</p>
                ))}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <PlayButton active={audition.playingId === c.id} onClick={() => audition.play(c.id, c.buffer)} label="Preview" />
                <button onClick={() => useSettings(c)} className="btn btn-sm btn-accent">
                  Use settings
                </button>
                <button onClick={() => addToSession(c)} className="btn btn-sm">
                  Add master
                </button>
                <button onClick={() => download(c)} className="btn btn-sm">
                  <IconDownload size={11} /> WAV
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {candidates.length === 0 && withAudio.length === 0 && (
        <div className="panel-flat p-3 text-[11px] text-[#8a90a2]">
          Add audio first, then the engineer can master the record.
        </div>
      )}
    </div>
  );
}

function platformName(id: string): string {
  return PLATFORM_PRESETS.find((p) => p.id === id)?.label ?? id;
}
