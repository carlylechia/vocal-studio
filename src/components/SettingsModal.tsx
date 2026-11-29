"use client";
import { useState } from "react";
import { loadKeys, saveKeys, KeyStore } from "@/lib/ai/keys";
import { loadCloudConfig, saveCloudConfig, type CloudConfig } from "@/lib/storage/cloud";

export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [keys, setKeys] = useState<KeyStore>(() => loadKeys());
  const [cloud, setCloud] = useState<CloudConfig>(() => loadCloudConfig());

  if (!open) return null;
  const fields: { k: keyof KeyStore; label: string; placeholder: string }[] = [
    { k: "openai", label: "OpenAI API key", placeholder: "sk-..." },
    { k: "anthropic", label: "Anthropic API key", placeholder: "sk-ant-..." },
    { k: "replicate", label: "Replicate API token", placeholder: "r8_..." },
    { k: "huggingface", label: "HuggingFace token", placeholder: "hf_..." },
  ];
  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={onClose}>
      <div
        className="bg-[#141821] rounded-xl p-6 w-full max-w-lg border border-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-lg font-semibold">Settings</h2>
          <button onClick={onClose} className="text-[#8a90a2] hover:text-white">
            ✕
          </button>
        </div>
        <p className="text-xs text-[#8a90a2] mb-4">
          Keys are stored locally in your browser only. Never sent to our servers. AI features bill to your own account.
        </p>
        {fields.map((f) => (
          <div key={f.k} className="mb-3">
            <label className="text-sm block mb-1">{f.label}</label>
            <input
              type="password"
              value={keys[f.k] ?? ""}
              placeholder={f.placeholder}
              onChange={(e) => setKeys({ ...keys, [f.k]: e.target.value })}
              className="w-full bg-[#0b0d12] border border-white/10 rounded px-3 py-2 text-sm"
            />
          </div>
        ))}
        <div className="mt-4 border-t border-white/10 pt-4">
          <div className="text-sm font-medium mb-2">Cloud sync (optional, Supabase)</div>
          <p className="text-xs text-[#8a90a2] mb-2">Provide your Supabase project URL + anon key and a `projects` table (id, name, data jsonb, updated_at). Leave blank to stay local-only.</p>
          <input value={cloud.url} onChange={(e) => setCloud({ ...cloud, url: e.target.value })} placeholder="https://xxxx.supabase.co" className="w-full bg-[#0b0d12] border border-white/10 rounded px-3 py-2 text-sm mb-2" />
          <input value={cloud.key} onChange={(e) => setCloud({ ...cloud, key: e.target.value })} placeholder="anon public key" className="w-full bg-[#0b0d12] border border-white/10 rounded px-3 py-2 text-sm mb-2" />
          <input value={cloud.table} onChange={(e) => setCloud({ ...cloud, table: e.target.value })} placeholder="projects" className="w-full bg-[#0b0d12] border border-white/10 rounded px-3 py-2 text-sm" />
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="px-3 py-1.5 text-sm rounded-md bg-white/5">
            Cancel
          </button>
          <button
            onClick={() => {
              saveKeys(keys);
              saveCloudConfig(cloud);
              onClose();
            }}
            className="px-3 py-1.5 text-sm rounded-md bg-[#7c5cff]"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
