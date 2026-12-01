"use client";

export type Provider = "openai" | "anthropic" | "replicate" | "huggingface";

export type KeyStore = Partial<Record<Provider, string>>;

const KEY = "vocal-studio:keys";

export function loadKeys(): KeyStore {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    return {};
  }
}

export function saveKeys(k: KeyStore) {
  localStorage.setItem(KEY, JSON.stringify(k));
}

export function hasKey(p: Provider): boolean {
  return !!loadKeys()[p];
}

// Generic helper: call an OpenAI-compatible chat endpoint with the user's key.
export async function chatComplete(
  provider: Provider,
  messages: { role: string; content: string }[],
  model = "gpt-4o-mini"
): Promise<string> {
  const keys = loadKeys();
  const key = keys[provider];
  if (!key) throw new Error(`No API key for ${provider}`);
  if (provider === "openai") {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, temperature: 0.7 }),
    });
    if (!res.ok) throw new Error(await res.text());
    const json = await res.json();
    return json.choices?.[0]?.message?.content ?? "";
  }
  if (provider === "anthropic") {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({ model: "claude-3-5-sonnet-20241022", max_tokens: 1024, messages }),
    });
    if (!res.ok) throw new Error(await res.text());
    const json = await res.json();
    return json.content?.[0]?.text ?? "";
  }
  throw new Error("Provider not implemented for chat");
}

// Run a Replicate prediction (model version id) with polling. Returns the output.
export async function replicatePredict(
  version: string,
  input: Record<string, any>,
  onProgress?: (status: string) => void
): Promise<any> {
  const keys = loadKeys();
  const key = keys.replicate;
  if (!key) throw new Error("No Replicate API token. Add it in Settings.");
  if (!version) throw new Error("No model version id provided.");

  const create = await fetch("https://api.replicate.com/v1/predictions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ version, input }),
  });
  if (!create.ok) throw new Error(await create.text());
  let pred = await create.json();
  onProgress?.(pred.status ?? "starting");

  const getUrl = pred.urls?.get;
  if (!getUrl) throw new Error("No poll URL returned.");

  const deadline = Date.now() + 5 * 60 * 1000;
  while (pred.status !== "succeeded" && pred.status !== "failed" && pred.status !== "canceled") {
    if (Date.now() > deadline) throw new Error("Timed out waiting for Replicate.");
    await new Promise((r) => setTimeout(r, 2000));
    const r = await fetch(getUrl, { headers: { Authorization: `Bearer ${key}` } });
    if (!r.ok) throw new Error(await r.text());
    pred = await r.json();
    onProgress?.(pred.status ?? "processing");
  }
  if (pred.status !== "succeeded") throw new Error(pred.error ?? "Prediction failed.");
  return pred.output;
}

// Run a Hugging Face inference request (audio-in -> audio-out or JSON).
export async function hfInfer(model: string, body: Blob | any, onProgress?: (s: string) => void): Promise<any> {
  const keys = loadKeys();
  const key = keys.huggingface;
  if (!key) throw new Error("No Hugging Face token. Add it in Settings.");
  if (!model) throw new Error("No HF model id provided.");
  onProgress?.("requesting");
  const res = await fetch(`https://api-inference.huggingface.co/models/${model}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": body instanceof Blob ? body.type || "audio/wav" : "application/json" },
    body: body instanceof Blob ? body : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  const ct = res.headers.get("content-type") || "";
  if (ct.startsWith("audio/")) return await res.blob();
  return await res.json();
}
export async function coachTips(context: string): Promise<string[]> {
  const tips: string[] = [];
  if (!context) return tips;
  // basic heuristic tips
  tips.push("Keep the mic 2-3 fingers from your mouth; use a pop filter if possible.");
  tips.push("Record in a quiet, soft-furnished room to reduce reflections.");
  tips.push("Warm up with lip trills and 5-note scales before takes.");
  return tips;
}
