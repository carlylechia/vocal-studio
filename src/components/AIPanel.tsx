"use client";
import { useState } from "react";
import { Track } from "@/lib/audio/engine";
import { loadKeys, chatComplete, hasKey } from "@/lib/ai/keys";

export function AIPanel({ tracks }: { tracks: Track[] }) {
  const [prompt, setPrompt] = useState("I have a lead vocal take. Suggest a simple pop arrangement with harmonies and ad-libs.");
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState<"openai" | "anthropic">("openai");

  const run = async () => {
    setBusy(true);
    setOut("");
    try {
      const keys = loadKeys();
      const p = keys[provider] ? provider : (keys.openai ? "openai" : keys.anthropic ? "anthropic" : provider);
      const res = await chatComplete(p as any, [
        {
          role: "system",
          content:
            "You are a professional vocal coach and producer. Give concise, actionable advice. Format with short bullet points.",
        },
        { role: "user", content: prompt + `\n\nContext: ${tracks.length} recorded take(s).` },
      ]);
      setOut(res);
    } catch (e: any) {
      setOut("Error: " + (e?.message ?? e) + "\n\nTip: add an API key in Settings to enable AI features.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <h2 className="text-lg font-semibold">AI Assist</h2>
      <div className="text-xs text-[#8a90a2]">
        Keys configured: OpenAI {hasKey("openai") ? "✓" : "✗"} · Anthropic {hasKey("anthropic") ? "✓" : "✗"} · Replicate {hasKey("replicate") ? "✓" : "✗"} · HF {hasKey("huggingface") ? "✓" : "✗"}
      </div>

      <div className="bg-[#141821] rounded-lg p-4 border border-white/5">
        <div className="text-sm font-medium mb-2">Arrangement / coaching assistant</div>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          className="w-full h-24 bg-[#0b0d12] border border-white/10 rounded p-2 text-sm"
        />
        <div className="flex items-center gap-2 mt-2">
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as any)}
            className="bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-sm"
          >
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic</option>
          </select>
          <button
            onClick={run}
            disabled={busy}
            className="px-4 py-2 rounded-md bg-[#7c5cff] hover:bg-[#6a4df0] disabled:opacity-50 text-sm"
          >
            {busy ? "Thinking…" : "Ask AI"}
          </button>
        </div>
        {out && (
          <pre className="mt-3 whitespace-pre-wrap text-sm text-[#e6e8ef] bg-[#0b0d12] rounded p-3 border border-white/10">
            {out}
          </pre>
        )}
      </div>

      <div className="bg-[#141821] rounded-lg p-4 border border-white/5">
        <div className="text-sm font-medium mb-1">Vocal → Instrument (Phase 2)</div>
        <p className="text-xs text-[#8a90a2]">
          Available now: Basic Pitch (in-browser) converts your vocal to MIDI, rendered through a synth (Vocal → MIDI tab). Send results to the Piano Roll to test/edit before committing. Beatbox → Drums runs locally (Beatbox → Drums tab). Voice-to-instrument timbre conversion is gated behind explicit consent in the Vocal → MIDI tab.
        </p>
      </div>

      <div className="bg-[#141821] rounded-lg p-4 border border-white/5">
        <div className="text-sm font-medium mb-1">AI Mastering (Phase 3)</div>
        <p className="text-xs text-[#8a90a2]">
          Optional: send your mix to an AI mastering endpoint (your key) for a second opinion. Default master chain runs locally and free.
        </p>
      </div>
    </div>
  );
}
