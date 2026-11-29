"use client";
import { Track } from "@/lib/audio/engine";

export function Mixer({
  tracks,
  onUpdate,
}: {
  tracks: Track[];
  onUpdate: (id: string, patch: Partial<Track>) => void;
  master: any;
}) {
  return (
    <div className="flex gap-3 overflow-x-auto pb-4">
      {tracks.map((t) => (
        <div key={t.id} className="min-w-[150px] bg-[#141821] rounded-lg p-3 border border-white/5">
          <div className="text-xs font-medium mb-2 truncate" style={{ color: t.color }}>
            {t.name}
          </div>
          <Knob label="Low" value={t.eqLow} min={-12} max={12} onChange={(v) => onUpdate(t.id, { eqLow: v })} />
          <Knob label="Mid" value={t.eqMid} min={-12} max={12} onChange={(v) => onUpdate(t.id, { eqMid: v })} />
          <Knob label="High" value={t.eqHigh} min={-12} max={12} onChange={(v) => onUpdate(t.id, { eqHigh: v })} />
          <div className="mt-2">
            <div className="text-xs text-[#8a90a2]">Gain</div>
            <input
              type="range"
              min={0}
              max={2}
              step={0.01}
              value={t.gain}
              onChange={(e) => onUpdate(t.id, { gain: parseFloat(e.target.value) })}
              className="w-full"
              style={{ writingMode: "vertical-lr" as any }}
            />
          </div>
          <div className="text-xs text-[#8a90a2] mt-1">Pan {t.pan.toFixed(2)}</div>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.01}
            value={t.pan}
            onChange={(e) => onUpdate(t.id, { pan: parseFloat(e.target.value) })}
            className="w-full"
          />
        </div>
      ))}
      {tracks.length === 0 && <div className="text-[#8a90a2]">No tracks to mix.</div>}
    </div>
  );
}

function Knob({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="mb-2">
      <div className="flex justify-between text-xs text-[#8a90a2]">
        <span>{label}</span>
        <span>{value.toFixed(1)}dB</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={0.1}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full"
      />
    </div>
  );
}
