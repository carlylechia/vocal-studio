"use client";
import { useEffect, useRef, useState } from "react";
import { IconPlus, IconUpload, IconX, IconSparkles } from "./icons";

/**
 * Mobile-first "New project" sheet.
 *
 * Naming and the unsynced-project warning live in one place so starting a new
 * session never silently abandons work that only exists on this device.
 */
export function NewProjectModal({
  currentName,
  hasWork,
  unsynced,
  cloudConfigured,
  busy,
  onClose,
  onCreate,
  onPushAndCreate,
  onOpenSettings,
}: {
  currentName: string;
  hasWork: boolean;
  unsynced: boolean;
  cloudConfigured: boolean;
  busy: boolean;
  onClose: () => void;
  onCreate: (name: string) => void;
  onPushAndCreate: (name: string) => void;
  onOpenSettings: () => void;
}) {
  const [name, setName] = useState("Untitled Project");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 90);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const trimmed = name.trim();
  const canCreate = trimmed.length > 0 && !busy;
  const needsPush = hasWork && unsynced && cloudConfigured;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => { if (!busy) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-project-title"
        className="w-full sm:max-w-md bg-[#0f1219] border border-white/10 rounded-t-2xl sm:rounded-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:p-5 shadow-2xl max-h-[90vh] overflow-y-auto scrollbar animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden mx-auto mb-3 h-1 w-10 rounded-full bg-white/15" />
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#7c5cff] to-[#2dd4bf] text-black">
              <IconPlus size={16} />
            </span>
            <div>
              <h2 id="new-project-title" className="text-base font-semibold">New project</h2>
              <p className="text-[10px] text-[#7f879b] mt-0.5">
                A clean studio: no tracks, empty timeline, fresh master.
              </p>
            </div>
          </div>
          <button className="icon-btn shrink-0" onClick={onClose} disabled={busy} aria-label="Close">
            <IconX size={16} />
          </button>
        </div>

        <label htmlFor="new-project-name" className="mt-5 block text-[10px] uppercase tracking-[0.14em] text-[#7f879b]">
          Project name
        </label>
        <input
          id="new-project-name"
          ref={inputRef}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && canCreate) {
              if (needsPush) onPushAndCreate(trimmed);
              else onCreate(trimmed);
            }
          }}
          maxLength={80}
          placeholder="e.g. Midnight Demo"
          className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#0b0d12] px-3.5 py-3 text-sm text-white outline-none focus:border-[#7c5cff]/70 focus:ring-2 focus:ring-[#7c5cff]/20"
        />
        <p className="mt-1.5 text-[10px] text-[#5f6779]">You can rename it anytime from the header.</p>

        {hasWork && unsynced ? (
          <div className="mt-4 rounded-xl border border-[#f59e0b]/30 bg-[#f59e0b]/10 p-3.5">
            <div className="flex items-start gap-2">
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#fbbf24]" />
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-[#fcd34d]">
                  {cloudConfigured ? "Current project isn’t backed up" : "Cloud sync is off"}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#d8c48c]">
                  {cloudConfigured ? (
                    <>
                      “{currentName}” has changes that aren’t in the cloud. Without a push, clearing this
                      browser’s data or losing this device means the project can’t be recovered.
                    </>
                  ) : (
                    <>
                      “{currentName}” lives only in this browser. Clearing site data or losing this device
                      will remove it. Set up cloud sync or export a backup first.
                    </>
                  )}
                </p>
                {!cloudConfigured && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    disabled={busy}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-2.5 py-1.5 text-[10px] font-medium text-[#fcd34d] hover:bg-[#f59e0b]/20"
                  >
                    <IconSparkles size={12} /> Set up cloud sync
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : hasWork ? (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#3ddc97]/25 bg-[#3ddc97]/10 px-3 py-2.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#3ddc97]" />
            <p className="text-[11px] text-[#8fe3bd]">
              “{currentName}” is backed up to the cloud.
            </p>
          </div>
        ) : null}

        <div className="mt-4 space-y-2">
          {needsPush ? (
            <>
              <button
                type="button"
                onClick={() => onPushAndCreate(trimmed)}
                disabled={!canCreate}
                className="btn btn-primary w-full !h-11 justify-center disabled:opacity-40"
              >
                {busy ? (
                  <span className="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                ) : (
                  <IconUpload size={14} />
                )}
                {busy ? "Pushing current project…" : "Push & start new project"}
              </button>
              <button
                type="button"
                onClick={() => onCreate(trimmed)}
                disabled={!canCreate}
                className="w-full rounded-xl border border-[#f59e0b]/35 bg-transparent px-3 py-2.5 text-[11px] font-medium text-[#fbbf24] hover:bg-[#f59e0b]/10 disabled:opacity-40"
              >
                Start without backup
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => onCreate(trimmed)}
              disabled={!canCreate}
              className="btn btn-primary w-full !h-11 justify-center disabled:opacity-40"
            >
              {busy ? (
                <span className="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
              ) : (
                <IconPlus size={15} />
              )}
              {busy ? "Creating…" : "Start new project"}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="btn w-full !h-10 justify-center disabled:opacity-40"
          >
            Cancel
          </button>
        </div>

        {hasWork && (
          <p className="mt-3 text-center text-[10px] text-[#5f6779]">
            The current project stays in Projects on this device.
          </p>
        )}
      </div>
    </div>
  );
}
