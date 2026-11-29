"use client";

export type CloudConfig = { url: string; key: string; table: string };

const KEY = "vocal-studio:cloud";

export function loadCloudConfig(): CloudConfig {
  if (typeof window === "undefined") return { url: "", key: "", table: "projects" };
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") || { url: "", key: "", table: "projects" };
  } catch {
    return { url: "", key: "", table: "projects" };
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

export function exportProjectJSON(project: any): Blob {
  return new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
}

export async function importProjectJSON(file: File): Promise<any> {
  const text = await file.text();
  return JSON.parse(text);
}
