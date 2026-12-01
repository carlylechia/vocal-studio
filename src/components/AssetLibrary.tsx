"use client";
import { useEffect, useState } from "react";
import { listAssets, saveAsset, deleteAsset, type Asset } from "@/lib/storage/assets";
import { isCloudConfigured, cloudPushAsset, cloudPullAssets } from "@/lib/storage/cloud";
import type { Note } from "@/lib/audio/pitch";
import type { DrumHit } from "@/lib/audio/drums";

export function AssetLibrary({
  pianoRollNotes,
  drumHits,
  onInsert,
}: {
  pianoRollNotes?: Note[];
  drumHits?: DrumHit[];
  onInsert: (asset: Asset) => void;
}) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [name, setName] = useState("");
  const [syncStatus, setSyncStatus] = useState("");

  const refresh = async () => setAssets(await listAssets());

  const syncUp = async () => {
    if (!isCloudConfigured()) { setSyncStatus("Cloud not configured."); return; }
    setSyncStatus("Syncing up…");
    try {
      for (const a of assets) await cloudPushAsset(a);
      setSyncStatus(`Pushed ${assets.length} assets.`);
    } catch (e: any) { setSyncStatus("Push failed: " + (e?.message ?? e)); }
  };
  const syncDown = async () => {
    if (!isCloudConfigured()) { setSyncStatus("Cloud not configured."); return; }
    setSyncStatus("Pulling…");
    try {
      const remote = await cloudPullAssets();
      for (const a of remote) await saveAsset(a);
      await refresh();
      setSyncStatus(`Pulled ${remote.length} assets.`);
    } catch (e: any) { setSyncStatus("Pull failed: " + (e?.message ?? e)); }
  };

  useEffect(() => { refresh(); }, []);

  const save = async (type: Asset["type"], data: any) => {
    const asset: Asset = {
      id: Math.random().toString(36).slice(2, 10),
      name: name || `${type}-${assets.length + 1}`,
      type,
      data,
      createdAt: Date.now(),
    };
    await saveAsset(asset);
    setName("");
    await refresh();
  };

  return (
    <div className="max-w-4xl space-y-4">
      <h2 className="text-lg font-semibold">Asset Library</h2>
      <p className="text-xs text-[#8a90a2]">Save piano rolls, drum patterns, or audio as reusable assets, then insert them into any project.</p>
      <div className="flex gap-2 items-center">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Asset name" className="bg-[#0b0d12] border border-white/10 rounded px-2 py-1 text-sm flex-1" />
        {pianoRollNotes && pianoRollNotes.length > 0 && (
          <button onClick={() => save("midi", pianoRollNotes)} className="px-3 py-1.5 rounded-md bg-[#7c5cff] text-sm">Save Piano Roll</button>
        )}
        {drumHits && drumHits.length > 0 && (
          <button onClick={() => save("drums", drumHits)} className="px-3 py-1.5 rounded-md bg-[#7c5cff] text-sm">Save Drums</button>
        )}
      </div>
      <div className="flex gap-2 items-center">
        <button onClick={syncUp} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">Sync assets to cloud</button>
        <button onClick={syncDown} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">Pull assets from cloud</button>
        {syncStatus && <span className="text-xs text-[#8a90a2]">{syncStatus}</span>}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {assets.map((a) => (
          <div key={a.id} className="bg-[#141821] rounded-lg p-3 border border-white/5 flex items-center gap-3">
            <div className="flex-1">
              <div className="text-sm">{a.name}</div>
              <div className="text-xs text-[#8a90a2]">{a.type} · {new Date(a.createdAt).toLocaleDateString()}</div>
            </div>
            <button onClick={() => onInsert(a)} className="px-2 py-1 text-xs rounded bg-[#2dd4bf] text-black">Insert</button>
            <button onClick={async () => { await deleteAsset(a.id); await refresh(); }} className="px-2 py-1 text-xs rounded bg-red-500/20 text-red-300">Del</button>
          </div>
        ))}
        {assets.length === 0 && <div className="text-[#8a90a2] text-sm">No assets yet.</div>}
      </div>
    </div>
  );
}
