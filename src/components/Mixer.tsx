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
        <div key={t.id} className="min-w-[170px] bg-[#141821] rounded-lg p-3 border border-white/5">
          <div className="text-xs font-medium mb-2 truncate" style={{ color: t.color }}>
            {t.name}
          </div>
          <Knob label="Low" value={t.eqLow} min={-12} max={12} onChange={(v) => onUpdate(t.id, { eqLow: v })} />
          <Knob label="Mid" value={t.eqMid} min={-12} max={12} onChange={(v) => onUpdate(t.id, { eqMid: v })} />
          <Knob label="High" value={t.eqHigh} min={-12} max={12} onChange={(v) => onUpdate(t.id, { eqHigh: v })} />
          <Knob label="Reverb" value={t.reverb} min={0} max={1} step={0.01} onChange={(v) => onUpdate(t.id, { reverb: v })} />
          <Knob label="Delay" value={t.delay} min={0} max={1} step={0.01} onChange={(v) => onUpdate(t.id, { delay: v })} />
          <Knob label="Dly Time" value={t.delayTime} min={0.05} max={0.6} step={0.01} onChange={(v) => onUpdate(t.id, { delayTime: v })} />
          <Knob label="Dly Fb" value={t.delayFeedback} min={0} max={0.8} step={0.01} onChange={(v) => onUpdate(t.id, { delayFeedback: v })} />
          <Knob label="Chorus" value={t.chorus} min={0} max={1} step={0.01} onChange={(v) => onUpdate(t.id, { chorus: v })} />
          <Knob label="Chorus Rate" value={t.chorusRate} min={0.1} max={5} step={0.1} onChange={(v) => onUpdate(t.id, { chorusRate: v })} />
          <Knob label="Saturation" value={t.saturation} min={0} max={1} step={0.01} onChange={(v) => onUpdate(t.id, { saturation: v })} />
          <Knob label="Limiter" value={t.limiterThreshold} min={-24} max={0} step={0.5} onChange={(v) => onUpdate(t.id, { limiterThreshold: v })} />
          <label className="flex items-center gap-2 text-xs text-[#8a90a2] mt-1">
            <input type="checkbox" checked={t.sidechain} onChange={(e) => onUpdate(t.id, { sidechain: e.target.checked })} />
            Sidechain
          </label>
          {t.sidechain && (
            <>
              <label className="block text-xs text-[#8a90a2] mt-1">
                Trigger
                <select
                  value={t.sidechainTrigger}
                  onChange={(e) => onUpdate(t.id, { sidechainTrigger: e.target.value })}
                  className="w-full bg-[#0b0d12] border border-white/10 rounded px-1 py-0.5 mt-0.5"
                >
                  <option value="mix">Mix (master)</option>
                  {tracks.filter((x) => x.id !== t.id).map((x) => (
                    <option key={x.id} value={x.id}>{x.name}</option>
                  ))}
                </select>
              </label>
              <Knob label="SC Amt" value={t.sidechainAmount} min={0} max={1} step={0.01} onChange={(v) => onUpdate(t.id, { sidechainAmount: v })} />
            </>
          )}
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
  step = 0.1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="mb-2">
      <div className="flex justify-between text-xs text-[#8a90a2]">
        <span>{label}</span>
        <span>{value.toFixed(2)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full"
      />
    </div>
  );
}
