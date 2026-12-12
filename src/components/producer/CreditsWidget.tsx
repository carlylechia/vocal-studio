"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CREDIT_COSTS,
  CREDIT_PACKS,
  estimateCost,
  getLedger,
  onCreditsChange,
  purchasePack,
  type CreditAction,
  type CreditPack,
} from "@/lib/ai/credits";
import { IconSparkles, IconX, IconCheck } from "../icons";

export function openCreditsModal(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("vocal-studio:open-credits"));
}

export function CreditsPill({ compact = false }: { compact?: boolean }) {
  const [balance, setBalance] = useState(0);
  useEffect(() => {
    const sync = () => setBalance(getLedger().balance);
    sync();
    return onCreditsChange(sync);
  }, []);
  return (
    <button
      onClick={openCreditsModal}
      className="flex items-center gap-1.5 pl-2 pr-2.5 py-1 rounded-full border border-[#7c5cff]/35 bg-[#7c5cff]/12 hover:bg-[#7c5cff]/20 transition"
      title="AI credits — buy more"
      aria-label={`${balance} AI credits. Buy more credits`}
    >
      <IconSparkles size={12} className="text-[#b9a6ff]" />
      <span className="text-[11px] font-semibold text-white tabular">{balance}</span>
      {!compact && <span className="hidden sm:inline text-[9.5px] uppercase tracking-[0.12em] text-[#9d92c9]">credits</span>}
      <span className="text-[10px] font-semibold text-[#5eead4]">+</span>
    </button>
  );
}

const COST_LABELS: { action: CreditAction; label: string; hint: string }[] = [
  { action: "instrumental", label: "Instrumental take", hint: "Hum or beatbox → finished production" },
  { action: "vocal", label: "Vocal treatment", hint: "Tuned, mixed and finished vocals" },
  { action: "master", label: "Master", hint: "Release-ready streaming master" },
  { action: "brief", label: "AI direction", hint: "Turn words into a production brief" },
];

export function CreditsModal() {
  const [open, setOpen] = useState(false);
  const [packs, setPacks] = useState<CreditPack[]>(CREDIT_PACKS);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [ledger, setLedger] = useState(() => getLedger());
  const [tab, setTab] = useState<"buy" | "history">("buy");

  useEffect(() => {
    const openHandler = () => {
      setOpen(true);
      setMessage(null);
      setLedger(getLedger());
    };
    window.addEventListener("vocal-studio:open-credits", openHandler);
    return () => window.removeEventListener("vocal-studio:open-credits", openHandler);
  }, []);

  useEffect(() => {
    if (!open) return;
    const sync = () => setLedger(getLedger());
    sync();
    return onCreditsChange(sync);
  }, [open]);

  const buy = async (pack: CreditPack) => {
    setBusy(pack.id);
    setMessage(null);
    try {
      const res = await purchasePack(pack);
      setMessage(res.message);
      setLedger(getLedger());
    } catch (e: any) {
      setMessage(e?.message ?? "Purchase failed.");
    } finally {
      setBusy(null);
    }
  };

  const history = useMemo(() => ledger.entries.slice(0, 12), [ledger]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto scrollbar bg-[#0f1219] border border-white/10 rounded-t-2xl sm:rounded-2xl shadow-2xl animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 bg-[#0f1219]/95 backdrop-blur px-4 pt-4 pb-3 border-b border-white/5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="h-7 w-7 rounded-lg bg-gradient-to-br from-[#7c5cff] to-[#2dd4bf] text-black flex items-center justify-center">
                  <IconSparkles size={14} />
                </span>
                <h2 className="text-[15px] font-semibold tracking-tight">AI Credits</h2>
              </div>
              <p className="text-[11px] text-[#8a90a2] mt-1">
                Bring inspiration to life. Credits power the AI producer, vocal engineer and mastering.
              </p>
            </div>
            <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">
              <IconX size={16} />
            </button>
          </div>

          <div className="mt-3 flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
            <div>
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f778b]">Balance</div>
              <div className="text-xl font-semibold tabular text-white">
                {ledger.balance} <span className="text-[11px] font-normal text-[#8a90a2]">credits</span>
              </div>
            </div>
            <div className="text-right text-[10px] text-[#6f778b] leading-relaxed">
              <div>{ledger.lifetimePurchased} purchased</div>
              <div>{ledger.lifetimeSpent} used</div>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-white/[0.04] p-1">
            <button
              onClick={() => setTab("buy")}
              className={`py-1.5 rounded-md text-[11px] font-medium transition ${
                tab === "buy" ? "bg-[#7c5cff] text-white" : "text-[#8a90a2] hover:text-white"
              }`}
            >
              Buy credits
            </button>
            <button
              onClick={() => setTab("history")}
              className={`py-1.5 rounded-md text-[11px] font-medium transition ${
                tab === "history" ? "bg-[#7c5cff] text-white" : "text-[#8a90a2] hover:text-white"
              }`}
            >
              History
            </button>
          </div>
        </div>

        <div className="p-4">
          {tab === "buy" ? (
            <>
              <div className="space-y-2">
                {packs.map((pack) => (
                  <button
                    key={pack.id}
                    onClick={() => buy(pack)}
                    disabled={!!busy}
                    className={`w-full text-left rounded-xl border p-3 transition disabled:opacity-50 ${
                      pack.best
                        ? "border-[#7c5cff]/50 bg-gradient-to-r from-[#7c5cff]/16 to-[#2dd4bf]/8 hover:from-[#7c5cff]/24"
                        : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-white">{pack.name}</span>
                          {pack.best && (
                            <span className="text-[8.5px] uppercase tracking-[0.12em] px-1.5 py-0.5 rounded-full bg-[#2dd4bf]/15 text-[#5eead4] border border-[#2dd4bf]/25">
                              Best value
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#8a90a2] mt-0.5">{pack.blurb}</div>
                        <div className="text-[9.5px] text-[#6f778b] mt-1">{pack.perCredit}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[15px] font-semibold text-white tabular">${pack.price.toFixed(2)}</div>
                        <div className="text-[10px] text-[#b9a6ff] tabular">+{pack.credits}</div>
                      </div>
                    </div>
                    {busy === pack.id && (
                      <div className="mt-2 text-[10px] text-[#5eead4] flex items-center gap-1.5">
                        <span className="w-3 h-3 rounded-full border-2 border-[#2dd4bf]/30 border-t-[#2dd4bf] animate-spin" />
                        Processing…
                      </div>
                    )}
                  </button>
                ))}
              </div>

              <div className="mt-4 panel-flat p-3">
                <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f778b] mb-2">What credits unlock</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {COST_LABELS.map((c) => (
                    <div key={c.action} className="flex items-start justify-between gap-2 text-[10.5px]">
                      <div>
                        <div className="text-[#c8cee0]">{c.label}</div>
                        <div className="text-[9px] text-[#5f6779]">{c.hint}</div>
                      </div>
                      <span className="tabular text-[#b9a6ff] shrink-0">{estimateCost(c.action)} cr</span>
                    </div>
                  ))}
                </div>
              </div>

              {message && (
                <div className="mt-3 rounded-lg border border-[#2dd4bf]/30 bg-[#2dd4bf]/10 px-3 py-2 text-[11px] text-[#5eead4] flex items-start gap-2">
                  <IconCheck size={13} className="shrink-0 mt-0.5" />
                  <span>{message}</span>
                </div>
              )}

              <p className="mt-3 text-[9.5px] leading-relaxed text-[#5f6779]">
                Purchases are stored on this device until a payment provider is connected. Connect{" "}
                <span className="mono text-[#8a90a2]">NEXT_PUBLIC_CHECKOUT_URL</span> to route to live billing; the
                credit ledger already records every spend and refund.
              </p>
            </>
          ) : (
            <div className="space-y-1.5">
              {history.length === 0 && <p className="text-[11px] text-[#6f778b]">No activity yet.</p>}
              {history.map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.03] px-2.5 py-2">
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#c8cee0] truncate">{e.reason}</div>
                    <div className="text-[9px] text-[#5f6779]">
                      {new Date(e.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </div>
                  </div>
                  <span className={`text-[11px] tabular font-semibold ${e.delta >= 0 ? "text-[#3ddc97]" : "text-[#ff8fa3]"}`}>
                    {e.delta >= 0 ? "+" : ""}
                    {e.delta}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function CreditCost({ action, units = 1 }: { action: CreditAction; units?: number }) {
  return (
    <span className="text-[10px] tabular text-[#b9a6ff]">
      {estimateCost(action, units)} cr
    </span>
  );
}

export { CREDIT_COSTS };
