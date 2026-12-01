"use client";

export type CloudConfig = { url: string; key: string; table: string; autoSync?: boolean };

const KEY = "vocal-studio:cloud";

export function loadCloudConfig(): CloudConfig {
  if (typeof window === "undefined") return { url: "", key: "", table: "projects", autoSync: false };
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
    return { url: parsed.url || "", key: parsed.key || "", table: parsed.table || "projects", autoSync: !!parsed.autoSync };
  } catch {
    return { url: "", key: "", table: "projects", autoSync: false };
  }
}

export function saveCloudConfig(c: CloudConfig) {
  localStorage.setItem(KEY, JSON.stringify(c));
}

export function isCloudConfigured(): boolean {
  const c = loadCloudConfig();
  return !!c.url && !!c.key;
}

async function headers() {
  const c = loadCloudConfig();
  return {
    "Content-Type": "application/json",
    apikey: c.key,
    Authorization: `Bearer ${c.key}`,
    Prefer: "resolution=merge-duplicates",
  };
}

export async function cloudPush(project: any) {
  const c = loadCloudConfig();
  if (!c.url) throw new Error("Cloud not configured");
  const url = `${c.url.replace(/\/$/, "")}/rest/v1/${c.table}`;
  const res = await fetch(url, {
    method: "POST",
    headers: await headers(),
    body: JSON.stringify([{ id: project.id, name: project.name, data: project, updated_at: new Date(project.updatedAt).toISOString() }]),
  });
  if (!res.ok) throw new Error(await res.text());
  return true;
}

export async function cloudPull(): Promise<any[]> {
  const c = loadCloudConfig();
  if (!c.url) throw new Error("Cloud not configured");
  const url = `${c.url.replace(/\/$/, "")}/rest/v1/${c.table}?select=data&order=updated_at.desc`;
  const res = await fetch(url, { headers: await headers() });
  if (!res.ok) throw new Error(await res.text());
  const rows = await res.json();
  return rows.map((r: any) => r.data);
}

export async function cloudTest(): Promise<{ ok: boolean; message: string }> {
  const c = loadCloudConfig();
  if (!c.url || !c.key) return { ok: false, message: "URL and anon key required." };
  const table = c.table || "projects";
  const url = `${c.url.replace(/\/$/, "")}/rest/v1/${table}?select=id&limit=1`;
  try {
    const res = await fetch(url, { headers: { apikey: c.key, Authorization: `Bearer ${c.key}` } });
    if (res.ok) return { ok: true, message: `Connected. ${table} table reachable.` };
    const text = await res.text();
    return { ok: false, message: `HTTP ${res.status}: ${text.slice(0, 200)}` };
  } catch (e: any) {
    return { ok: false, message: e?.message ?? String(e) };
  }
}
export async function cloudPushAsset(asset: any) {
  const c = loadCloudConfig();
  if (!c.url) throw new Error("Cloud not configured");
  const table = "assets";
  const url = `${c.url.replace(/\/$/, "")}/rest/v1/${table}`;
  const res = await fetch(url, {
    method: "POST",
    headers: await headers(),
    body: JSON.stringify([{ id: asset.id, name: asset.name, type: asset.type, data: asset.data, created_at: new Date(asset.createdAt).toISOString() }]),
  });
  if (!res.ok) throw new Error(await res.text());
  return true;
}

export async function cloudPullAssets(): Promise<any[]> {
  const c = loadCloudConfig();
  if (!c.url) throw new Error("Cloud not configured");
  const table = "assets";
  const url = `${c.url.replace(/\/$/, "")}/rest/v1/${table}?select=id,name,type,data,created_at&order=created_at.desc`;
  const res = await fetch(url, { headers: await headers() });
  if (!res.ok) throw new Error(await res.text());
  const rows = await res.json();
  return rows.map((r: any) => ({ id: r.id, name: r.name, type: r.type, data: r.data, createdAt: r.created_at ? new Date(r.created_at).getTime() : Date.now() }));
}
export function exportProjectJSON(project: any): Blob {
  return new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
}

export async function importProjectJSON(file: File): Promise<any> {
  const text = await file.text();
  return JSON.parse(text);
}
