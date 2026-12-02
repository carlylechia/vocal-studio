"use client";
import { useState } from "react";
import { loadKeys, saveKeys, KeyStore } from "@/lib/ai/keys";
import { loadCloudConfig, saveCloudConfig, type CloudConfig, cloudTest } from "@/lib/storage/cloud";

export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [keys, setKeys] = useState<KeyStore>(() => loadKeys());
  const [cloud, setCloud] = useState<CloudConfig>(() => loadCloudConfig());
  const [testStatus, setTestStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [testing, setTesting] = useState(false);

  const runTest = async () => {
    setTesting(true);
    setTestStatus(null);
    // save first so test uses latest
    saveCloudConfig(cloud);
    const r = await cloudTest();
    setTestStatus({ ok: r.ok, msg: r.message });
    setTesting(false);
  };

  if (!open) return null;
  const fields: { k: keyof KeyStore; label: string; placeholder: string }[] = [
    { k: "openai", label: "OpenAI API key", placeholder: "sk-..." },
    { k: "anthropic", label: "Anthropic API key", placeholder: "sk-ant-..." },
    { k: "replicate", label: "Replicate API token", placeholder: "r8_..." },
    { k: "huggingface", label: "HuggingFace token", placeholder: "hf_..." },
  ];
  return (
    <div className="fixed inset-0 bg-black/60 flex items-end sm:items-center justify-center z-50 p-3 overflow-y-auto" onClick={onClose}>
      <div
        className="bg-[#141821] rounded-xl p-6 w-full max-w-lg max-h-[calc(100dvh-1.5rem)] overflow-y-auto scrollbar"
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
          <p className="text-xs text-[#8a90a2] mb-2">
            Create a Supabase project → Settings → API for the URL + anon key. Run the SQL below once in the SQL editor, then paste here. Leave blank to stay local-only. Settings are saved in this browser.
          </p>
          <details className="text-xs text-[#8a90a2] mb-2">
            <summary className="cursor-pointer text-[#b9a6ff]">Show setup SQL</summary>
            <pre className="mt-1 bg-[#0b0d12] rounded p-2 overflow-x-auto text-[10px]">{`create table if not exists public.projects (
  id text primary key,
  name text,
  data jsonb not null,
  updated_at timestamptz default now()
);
create table if not exists public.assets (
  id text primary key,
  name text,
  type text,
  data jsonb not null,
  created_at timestamptz default now()
);
alter table public.projects enable row level security;
alter table public.assets enable row level security;
drop policy if exists "anon all" on public.projects;
drop policy if exists "anon all" on public.assets;
create policy "anon all" on public.projects
  for all to anon using (true) with check (true);
create policy "anon all" on public.assets
  for all to anon using (true) with check (true);`}</pre>
          </details>
          <input value={cloud.url} onChange={(e) => setCloud({ ...cloud, url: e.target.value })} placeholder="https://xxxx.supabase.co" className="w-full bg-[#0b0d12] border border-white/10 rounded px-3 py-2 text-sm mb-2" />
          <input value={cloud.key} onChange={(e) => setCloud({ ...cloud, key: e.target.value })} placeholder="anon public key (sb_publishable_... or eyJ...)" className="w-full bg-[#0b0d12] border border-white/10 rounded px-3 py-2 text-sm mb-2" />
          <input value={cloud.table} onChange={(e) => setCloud({ ...cloud, table: e.target.value })} placeholder="projects" className="w-full bg-[#0b0d12] border border-white/10 rounded px-3 py-2 text-sm mb-2" />
          <label className="flex items-center gap-2 text-xs mb-2">
            <input type="checkbox" checked={!!cloud.autoSync} onChange={(e) => setCloud({ ...cloud, autoSync: e.target.checked })} />
            Auto-sync projects to cloud on save
          </label>
          <div className="flex items-center gap-2">
            <button onClick={runTest} disabled={testing} className="px-3 py-1.5 text-sm rounded-md bg-white/5 disabled:opacity-50">
              {testing ? "Testing…" : "Test connection"}
            </button>
            {testStatus && (
              <span className={`text-xs ${testStatus.ok ? "text-[#5eead4]" : "text-[#ff8fa3]"}`}>{testStatus.msg}</span>
            )}
          </div>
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
