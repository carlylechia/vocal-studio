"use client";

import { useState } from "react";
import type { MasterSettings, Track } from "@/lib/audio/engine";
import { CreditsPill } from "./CreditsWidget";
import { InstrumentalProducer } from "./InstrumentalProducer";
import { VocalProducer } from "./VocalProducer";
import { MasterProducer } from "./MasterProducer";
import { IconSparkles, IconMic, IconSliders } from "../icons";

type Mode = "instrumental" | "vocal" | "master";

const MODES: { id: Mode; label: string; hint: string; icon: React.ReactNode }[] = [
  { id: "instrumental", label: "Instrumental", hint: "Hum → full production", icon: <IconSparkles size={13} /> },
  { id: "vocal", label: "Vocals", hint: "Tune, mix and finish", icon: <IconMic size={13} /> },
  { id: "master", label: "Master", hint: "Release-ready loudness", icon: <IconSliders size={13} /> },
];

export function ProducerHub({
  tracks,
  selectedId,
  onSelectTrack,
  onAddTrack,
  onUpdateTrack,
  master,
  onChangeMaster,
  onToast,
  onGoRecord,
}: {
  tracks: Track[];
  selectedId: string | null;
  onSelectTrack: (id: string) => void;
  onAddTrack: (buffer: AudioBuffer, name: string) => void;
  onUpdateTrack: (id: string, patch: Partial<Track>) => void;
  master: MasterSettings;
  onChangeMaster: (patch: Partial<MasterSettings>) => void;
  onToast: (msg: string, kind?: "ok" | "err") => void;
  onGoRecord: () => void;
}) {
  const [mode, setMode] = useState<Mode>("instrumental");

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-xl bg-white/[0.04] border border-white/[0.06] p-1 overflow-x-auto scrollbar">
          {MODES.map((m) => (
            <button
              key={m.id}
              onClick={() => setMode(m.id)}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] font-medium transition whitespace-nowrap ${
                mode === m.id ? "bg-[#7c5cff] text-white shadow-[0_4px_16px_-6px_rgba(124,92,255,0.9)]" : "text-[#8a90a2] hover:text-white"
              }`}
              title={m.hint}
            >
              {m.icon}
              {m.label}
            </button>
          ))}
        </div>
        <div className="shrink-0">
          <CreditsPill />
        </div>
      </div>

      {mode === "instrumental" && (
        <InstrumentalProducer
          tracks={tracks}
          selectedId={selectedId}
          onSelectTrack={onSelectTrack}
          onAddTrack={onAddTrack}
          onToast={onToast}
          onGoRecord={onGoRecord}
        />
      )}
      {mode === "vocal" && (
        <VocalProducer
          tracks={tracks}
          selectedId={selectedId}
          onSelectTrack={onSelectTrack}
          onUpdateTrack={onUpdateTrack}
          onToast={onToast}
        />
      )}
      {mode === "master" && (
        <MasterProducer
          tracks={tracks}
          master={master}
          onChangeMaster={onChangeMaster}
          onAddTrack={onAddTrack}
          onToast={onToast}
        />
      )}
    </div>
  );
}
