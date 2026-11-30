"use client";
import { MasterSettings } from "@/lib/audio/engine";
import { useState } from "react";
import { chatComplete, hasKey } from "@/lib/ai/keys";

export function MasterPanel({
  master,
  onChange,
}: {
  master: MasterSettings;
  onChange: (m: MasterSettings) => void;
}) {
  const [sug, setSug] = useState("");
  const set = (k: keyof MasterSettings, v: number) => onChange({ ...master, [k]: v });
  const row = (label: string, key: keyof MasterSettings, min: number, max: number, step = 0.1, unit = "") => (
    <div className="mb-3">
      <div className="flex justify-between text-sm mb-1">
        <span>{label}</span>
        <span className="text-[#8a90a2]">
          {Number(master[key]).toFixed(2)}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Number(master[key])}
        onChange={(e) => set(key, parseFloat(e.target.value))}
        className="w-full"
      />
    </div>
  );
  return (
    <div className="max-w-xl">
      <h2 className="text-lg font-semibold mb-4">Master Chain</h2>
      {row("Input gain", "inputGain", 0, 2, 0.01)}
      {row("Low cut (Hz)", "lowCut", 20, 200, 1, " Hz")}
      {row("EQ Low", "eqLow", -12, 12)}
      {row("EQ Mid", "eqMid", -12, 12)}
      {row("EQ High", "eqHigh", -12, 12)}
      {row("Comp threshold", "compThreshold", -40, 0, 0.5, " dB")}
      {row("Comp ratio", "compRatio", 1, 10, 0.1, ":1")}
      {row("Comp attack", "compAttack", 0.001, 0.1, 0.001, " s")}
      {row("Comp release", "compRelease", 0.05, 0.5, 0.01, " s")}
      {row("Limiter", "limiterThreshold", -6, 0, 0.1, " dB")}
      {row("Output gain", "outputGain", -6, 6, 0.1, " dB")}
      {row("Target LUFS", "targetLufs", -20, -6, 0.5)}
      <div className="mt-6 p-3 bg-[#141821] rounded-lg border border-white/5">
        <div className="text-sm font-medium mb-2">AI mastering suggestions (your key)</div>
        <div className="flex gap-2 mb-2">
          <input
            id="genre"
            placeholder="Genre (e.g. pop, R&B, hip-hop)"
            className="flex-1 bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-sm"
          />
          <button
            onClick={async () => {
              const g = (document.getElementById("genre") as HTMLInputElement)?.value || "pop";
              setSug("Thinking…");
              try {
                const prov = hasKey("openai") ? "openai" : "anthropic";
                const res = await chatComplete(prov as any, [
                  {
                    role: "system",
                    content:
                      "You are a mastering engineer. Reply with ONLY a JSON object (no markdown) with numeric keys: inputGain, lowCut, eqLow, eqMid, eqHigh, compThreshold, compRatio, compAttack, compRelease, limiterThreshold, outputGain, targetLufs. Values in sensible ranges.",
                  },
                  { role: "user", content: `Suggest master settings for a ${g} vocal track.` },
                ]);
                // parse JSON (strip fences)
                const cleaned = res.replace(/```json|```/g, "").trim();
                const parsed = JSON.parse(cleaned);
                const clamp = (v: any, min: number, max: number, fallback: number) => {
                  const n = typeof v === "number" ? v : parseFloat(v);
                  if (isNaN(n)) return fallback;
                  return Math.min(max, Math.max(min, n));
                };
                const next = {
                  inputGain: clamp(parsed.inputGain, 0, 2, master.inputGain),
                  lowCut: clamp(parsed.lowCut, 20, 200, master.lowCut),
                  eqLow: clamp(parsed.eqLow, -12, 12, master.eqLow),
                  eqMid: clamp(parsed.eqMid, -12, 12, master.eqMid),
                  eqHigh: clamp(parsed.eqHigh, -12, 12, master.eqHigh),
                  compThreshold: clamp(parsed.compThreshold, -40, 0, master.compThreshold),
                  compRatio: clamp(parsed.compRatio, 1, 10, master.compRatio),
                  compAttack: clamp(parsed.compAttack, 0.001, 0.1, master.compAttack),
                  compRelease: clamp(parsed.compRelease, 0.05, 0.5, master.compRelease),
                  limiterThreshold: clamp(parsed.limiterThreshold, -6, 0, master.limiterThreshold),
                  outputGain: clamp(parsed.outputGain, -6, 6, master.outputGain),
                  targetLufs: clamp(parsed.targetLufs, -20, -6, master.targetLufs),
                };
                onChange(next);
                setSug("Applied AI-suggested settings.\n" + JSON.stringify(next, null, 2));
              } catch (e: any) {
                setSug("Could not parse/apply: " + (e?.message ?? e) + "\nRaw: " + (e?.message ?? ""));
              }
            }}
            disabled={!hasKey("openai") && !hasKey("anthropic")}
            className="px-3 py-1.5 rounded-md bg-[#7c5cff] hover:bg-[#6a4df0] disabled:opacity-50 text-sm"
          >
            Suggest
          </button>
        </div>
        {sug && <pre className="whitespace-pre-wrap text-xs text-[#e6e8ef] bg-[#0b0d12] rounded p-2 border border-white/10">{sug}</pre>}
      </div>
      <p className="text-xs text-[#8a90a2] mt-4">
        In-browser mastering = release-ready demo. For true premium, use the AI Mastering option in Export or a human ME.
      </p>
    </div>
  );
}
