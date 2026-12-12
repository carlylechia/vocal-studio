"use client";

export type CreditAction = "instrumental" | "vocal" | "master" | "brief" | "coach";

export const CREDIT_COSTS: Record<CreditAction, number> = {
  instrumental: 10,
  vocal: 3,
  master: 4,
  brief: 1,
  coach: 1,
};

export type CreditPack = {
  id: string;
  name: string;
  credits: number;
  price: number;
  perCredit: string;
  blurb: string;
  best?: boolean;
};

export const CREDIT_PACKS: CreditPack[] = [
  {
    id: "starter",
    name: "Starter",
    credits: 60,
    price: 4.99,
    perCredit: "≈ $0.08 per credit",
    blurb: "Try the producer on a few ideas.",
  },
  {
    id: "creator",
    name: "Creator",
    credits: 250,
    price: 14.99,
    perCredit: "≈ $0.06 per credit",
    blurb: "For artists finishing real records.",
    best: true,
  },
  {
    id: "pro",
    name: "Pro",
    credits: 900,
    price: 39.99,
    perCredit: "≈ $0.04 per credit",
    blurb: "Studio volume, best value.",
  },
];

export type CreditEntry = {
  id: string;
  at: number;
  delta: number;
  reason: string;
  action?: CreditAction;
  meta?: Record<string, string | number>;
};

type Ledger = {
  balance: number;
  lifetimePurchased: number;
  lifetimeSpent: number;
  entries: CreditEntry[];
  welcomeGranted: boolean;
};

const KEY = "vocal-studio:credits:v1";
const WELCOME = 40;
const EVENT = "vocal-studio:credits-changed";

function emptyLedger(): Ledger {
  return {
    balance: WELCOME,
    lifetimePurchased: 0,
    lifetimeSpent: 0,
    entries: [
      {
        id: `welcome_${Date.now()}`,
        at: Date.now(),
        delta: WELCOME,
        reason: "Welcome credits",
      },
    ],
    welcomeGranted: true,
  };
}

function read(): Ledger {
  if (typeof window === "undefined") return emptyLedger();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      const fresh = emptyLedger();
      write(fresh);
      return fresh;
    }
    const parsed = JSON.parse(raw) as Partial<Ledger>;
    return {
      balance: Number.isFinite(parsed.balance) ? Number(parsed.balance) : WELCOME,
      lifetimePurchased: Number(parsed.lifetimePurchased) || 0,
      lifetimeSpent: Number(parsed.lifetimeSpent) || 0,
      entries: Array.isArray(parsed.entries) ? (parsed.entries as CreditEntry[]) : [],
      welcomeGranted: parsed.welcomeGranted !== false,
    };
  } catch {
    return emptyLedger();
  }
}

function write(ledger: Ledger): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(KEY, JSON.stringify(ledger));
  } catch {}
  window.dispatchEvent(new CustomEvent(EVENT));
}

export function getLedger(): Ledger {
  return read();
}

export function getBalance(): number {
  return read().balance;
}

export function onCreditsChange(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => cb();
  window.addEventListener(EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function addCredits(credits: number, reason: string, meta?: Record<string, string | number>): Ledger {
  const ledger = read();
  const delta = Math.max(0, Math.round(credits));
  const next: Ledger = {
    ...ledger,
    balance: ledger.balance + delta,
    lifetimePurchased: ledger.lifetimePurchased + delta,
    entries: [
      { id: `cr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, at: Date.now(), delta, reason, meta },
      ...ledger.entries,
    ].slice(0, 80),
  };
  write(next);
  return next;
}

export function spendCredits(action: CreditAction, amount?: number, reason?: string): { ok: boolean; ledger: Ledger; cost: number } {
  const cost = Math.max(0, Math.round(amount ?? CREDIT_COSTS[action]));
  const ledger = read();
  if (ledger.balance < cost) {
    return { ok: false, ledger, cost };
  }
  const next: Ledger = {
    ...ledger,
    balance: ledger.balance - cost,
    lifetimeSpent: ledger.lifetimeSpent + cost,
    entries: [
      {
        id: `cr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        at: Date.now(),
        delta: -cost,
        reason: reason ?? `AI ${action}`,
        action,
      },
      ...ledger.entries,
    ].slice(0, 80),
  };
  write(next);
  return { ok: true, ledger: next, cost };
}

/** Refund a failed generation so the artist is never charged for an error. */
export function refundCredits(cost: number, reason: string): Ledger {
  const ledger = read();
  const delta = Math.max(0, Math.round(cost));
  const next: Ledger = {
    ...ledger,
    balance: ledger.balance + delta,
    lifetimeSpent: Math.max(0, ledger.lifetimeSpent - delta),
    entries: [
      { id: `cr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, at: Date.now(), delta, reason },
      ...ledger.entries,
    ].slice(0, 80),
  };
  write(next);
  return next;
}

export function estimateCost(action: CreditAction, units = 1): number {
  return CREDIT_COSTS[action] * Math.max(1, units);
}

export type CheckoutResult = {
  ok: boolean;
  mode: "live" | "demo";
  message: string;
};

/**
 * Purchase entry point. When NEXT_PUBLIC_CHECKOUT_URL is configured the app
 * hands off to the real checkout; otherwise it runs a clearly-labelled demo
 * purchase so the credit flow is fully usable before billing is connected.
 */
export async function purchasePack(pack: CreditPack): Promise<CheckoutResult> {
  const endpoint = process.env.NEXT_PUBLIC_CHECKOUT_URL;
  if (endpoint) {
    const url = `${endpoint}${endpoint.includes("?") ? "&" : "?"}pack=${encodeURIComponent(pack.id)}&credits=${pack.credits}`;
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packId: pack.id, credits: pack.credits, price: pack.price, checkoutUrl: url }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.url) {
          window.location.href = json.url;
          return { ok: true, mode: "live", message: "Redirecting to secure checkout…" };
        }
      }
    } catch {}
    // Never hand out credits when live billing is configured but unavailable.
    return { ok: false, mode: "live", message: "Checkout is temporarily unavailable. Please try again." };
  }
  addCredits(pack.credits, `${pack.name} pack`, { pack: pack.id, price: pack.price });
  return {
    ok: true,
    mode: "demo",
    message: `${pack.credits} credits added. Billing sandbox — connect a payment provider to charge cards.`,
  };
}

export function resetCredits(): void {
  write(emptyLedger());
}
