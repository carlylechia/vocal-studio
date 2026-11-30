"use client";
import type { Track } from "@/lib/audio/engine";
import { LevelMeter } from "./LevelMeter";

function Row({
  label,
  value,
  min,
  max,
  step = 0.01,
  unit = "",
  onChange,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  const text = format ? format(value) : `${value.toFixed(step >= 1 ? 0 : 2)}${unit}`;
  return (
    <label className="block mb-1.5">
      <div className="flex items-center justify-between text-[10px] leading-none mb-1">
        <span className="text-[#8a90a2]">{label}</span>
        <span className="text-[#c8cee0] tabular">{text}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="slider-mini"
      />
    </label>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-2.5">
      <div className="text-[9px] uppercase tracking-[0.14em] text-[#5f6779] mb-1.5">{title}</div>
      {children}
    </div>
  );
}

export function Mixer({
  tracks,
  onUpdate,
}: {
  tracks: Track[];
  onUpdate: (id: string, patch: Partial<Track>) => void;
  master: any;
}) {
  if (tracks.length === 0) {
    return <div className="text-[#8a90a2] text-sm panel p-6">No tracks to mix yet. Add a track first.</div>;
  }

  return (
    <div>
      <div className="mb-3">
        <h2 className="text-base font-semibold tracking-tight">Mixer</h2>
        <p className="text-[11px] text-[#7f879b]">Channel strips — EQ, space, character and dynamics per track.</p>
      </div>
      <div className="flex gap-2.5 overflow-x-auto pb-4 scrollbar items-start">
        {tracks.map((t) => (
          <div key={t.id} className="w-[196px] shrink-0 panel p-2.5">
            <div className="h-[3px] rounded-full mb-2" style={{ background: t.color }} />
            <div className="flex items-center justify-between gap-1 mb-1.5">
              <div className="text-[11.5px] font-semibold truncate" title={t.name}>
                {t.name}
              </div>
              <LevelMeter trackId={t.id} bars={9} />
            </div>

            <div className="flex items-center gap-1 mb-2.5">
              <button
                onClick={() => onUpdate(t.id, { mute: !t.mute })}
                className={`flex-1 h-6 rounded text-[10px] font-bold border transition ${
                  t.mute
                    ? "bg-[#ff5c7a]/25 text-[#ff8fa3] border-[#ff5c7a]/40"
                    : "bg-white/5 text-[#8a90a2] border-transparent hover:bg-white/10"
                }`}
              >
                MUTE
              </button>
              <button
                onClick={() => onUpdate(t.id, { solo: !t.solo })}
                className={`flex-1 h-6 rounded text-[10px] font-bold border transition ${
                  t.solo
                    ? "bg-[#f59e0b]/25 text-[#fbbf24] border-[#f59e0b]/40"
                    : "bg-white/5 text-[#8a90a2] border-transparent hover:bg-white/10"
                }`}
              >
                SOLO
              </button>
              <button
                onClick={() => onUpdate(t.id, { playing: t.playing === false })}
                className={`h-6 px-1.5 rounded text-[9px] border transition ${
                  t.playing !== false
                    ? "bg-[#2dd4bf]/15 text-[#5eead4] border-[#2dd4bf]/30"
                    : "bg-white/5 text-[#6f778b] border-transparent"
                }`}
                title="Include this track in playback"
              >
                {t.playing !== false ? "ON" : "OFF"}
              </button>
            </div>

            <Section title="Level">
              <Row
                label="Volume"
                value={t.gain}
                min={0}
                max={2}
                onChange={(v) => onUpdate(t.id, { gain: v })}
                format={(v) => (v <= 0.001 ? "-∞" : `${(20 * Math.log10(v)).toFixed(1)} dB`)}
              />
              <Row
                label="Pan"
                value={t.pan}
                min={-1}
                max={1}
                onChange={(v) => onUpdate(t.id, { pan: v })}
                format={(v) => (Math.abs(v) < 0.02 ? "C" : `${v < 0 ? "L" : "R"}${Math.round(Math.abs(v) * 100)}`)}
              />
            </Section>

            <Section title="Equalizer">
              <Row label="Low" value={t.eqLow} min={-12} max={12} step={0.5} unit=" dB" onChange={(v) => onUpdate(t.id, { eqLow: v })} />
              <Row label="Mid" value={t.eqMid} min={-12} max={12} step={0.5} unit=" dB" onChange={(v) => onUpdate(t.id, { eqMid: v })} />
              <Row label="High" value={t.eqHigh} min={-12} max={12} step={0.5} unit=" dB" onChange={(v) => onUpdate(t.id, { eqHigh: v })} />
            </Section>

            <Section title="Space">
              <Row label="Reverb" value={t.reverb} min={0} max={1} onChange={(v) => onUpdate(t.id, { reverb: v })} />
              <Row label="Delay" value={t.delay} min={0} max={1} onChange={(v) => onUpdate(t.id, { delay: v })} />
              <Row label="Delay time" value={t.delayTime} min={0.05} max={0.6} unit="s" onChange={(v) => onUpdate(t.id, { delayTime: v })} />
              <Row label="Feedback" value={t.delayFeedback} min={0} max={0.8} onChange={(v) => onUpdate(t.id, { delayFeedback: v })} />
            </Section>

            <Section title="Character">
              <Row label="Chorus" value={t.chorus} min={0} max={1} onChange={(v) => onUpdate(t.id, { chorus: v })} />
              <Row label="Chorus rate" value={t.chorusRate} min={0.1} max={5} step={0.1} unit=" Hz" onChange={(v) => onUpdate(t.id, { chorusRate: v })} />
              <Row label="Saturation" value={t.saturation} min={0} max={1} onChange={(v) => onUpdate(t.id, { saturation: v })} />
            </Section>

            <Section title="Dynamics">
              <Row
                label="Limiter"
                value={t.limiterThreshold}
                min={-24}
                max={0}
                step={0.5}
                unit=" dB"
                onChange={(v) => onUpdate(t.id, { limiterThreshold: v })}
              />
              <label className="flex items-center gap-1.5 text-[10px] text-[#8a90a2] mb-1.5">
                <input
                  type="checkbox"
                  checked={t.sidechain}
                  onChange={(e) => onUpdate(t.id, { sidechain: e.target.checked })}
                />
                Sidechain duck
              </label>
              {t.sidechain && (
                <div className="pl-1 border-l border-white/10">
                  <label className="block text-[10px] text-[#8a90a2] mb-1.5">
                    Trigger
                    <select
                      value={t.sidechainTrigger}
                      onChange={(e) => onUpdate(t.id, { sidechainTrigger: e.target.value })}
                      className="w-full !py-1 !px-1.5 !text-[10px] mt-0.5"
                    >
                      <option value="mix">Mix (master)</option>
                      {tracks
                        .filter((x) => x.id !== t.id)
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <Row
                    label="Amount"
                    value={t.sidechainAmount}
                    min={0}
                    max={1}
                    onChange={(v) => onUpdate(t.id, { sidechainAmount: v })}
                  />
                </div>
              )}
            </Section>

            <button
              onClick={() =>
                onUpdate(t.id, {
                  eqLow: 0,
                  eqMid: 0,
                  eqHigh: 0,
                  reverb: 0,
                  delay: 0,
                  chorus: 0,
                  saturation: 0,
                  sidechain: false,
                  gain: 1,
                  pan: 0,
                })
              }
              className="btn btn-sm w-full mt-1"
            >
              Reset strip
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
