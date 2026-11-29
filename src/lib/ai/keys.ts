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

// Vocal coach tips: rule-based + optional LLM enhancement.
export async function coachTips(context: string): Promise<string[]> {
  const tips: string[] = [];
  if (!context) return tips;
  // basic heuristic tips
  tips.push("Keep the mic 2-3 fingers from your mouth; use a pop filter if possible.");
  tips.push("Record in a quiet, soft-furnished room to reduce reflections.");
  tips.push("Warm up with lip trills and 5-note scales before takes.");
  return tips;
}
