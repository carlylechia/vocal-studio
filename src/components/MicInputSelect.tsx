"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { IconMic, IconX } from "./icons";

/**
 * Microphone picker.
 *
 * The browser only reveals real device names after the page has been granted
 * microphone access, so the picker offers an explicit "Allow access" step and
 * then listens for hot-plugged inputs (for example an iPhone appearing via
 * macOS Continuity Camera). The chosen device is stored by the parent so it
 * survives reloads and is used when the next take starts.
 */
export function MicInputSelect({
  value,
  onChange,
  disabled,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [supported, setSupported] = useState(true);
  const [hasLabels, setHasLabels] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      setSupported(false);
      return;
    }
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const inputs = all.filter((d) => d.kind === "audioinput");
      setDevices(inputs);
      setHasLabels(inputs.some((d) => !!d.label.trim()));
    } catch {
      setError("Could not list microphones.");
    }
  }, []);

  // Populate the list after mount, and keep it current when devices come and go.
  useEffect(() => {
    const id = window.setTimeout(() => { void refresh(); }, 0);
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    const onDeviceChange = () => { void refresh(); };
    md?.addEventListener?.("devicechange", onDeviceChange);
    return () => {
      window.clearTimeout(id);
      md?.removeEventListener?.("devicechange", onDeviceChange);
    };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const selected = useMemo(
    () => devices.find((d) => d.deviceId === value) ?? null,
    [devices, value]
  );

  const openPicker = () => {
    setError(null);
    setOpen(true);
    void refresh();
  };

  const requestAccess = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setSupported(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      await refresh();
    } catch (e) {
      const name = (e as { name?: string })?.name;
      setError(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone permission was blocked. Allow it in your browser's site settings, then try again."
          : "Could not access the microphone. Check that it is connected and try Refresh."
      );
    } finally {
      setBusy(false);
    }
  };

  const choose = (id: string | null) => {
    onChange(id);
    setOpen(false);
  };

  const triggerLabel = value
    ? selected?.label?.trim() || "Selected mic"
    : "Default mic";

  return (
    <>
      <button
        type="button"
        onClick={openPicker}
        disabled={disabled}
        className="h-8 px-2 rounded-lg text-[10px] flex items-center gap-1 border bg-white/[0.03] border-white/10 text-[#8a90a2] hover:text-white disabled:opacity-40 max-w-[150px]"
        title={`Microphone input: ${triggerLabel}. Click to choose (iPhone mic appears via Continuity Camera).`}
        aria-label={`Microphone input: ${triggerLabel}`}
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${value ? "bg-[#2dd4bf]" : "bg-white/25"}`} />
        <IconMic size={12} className="shrink-0" />
        <span className="hidden lg:inline truncate">{triggerLabel}</span>
        <span className="lg:hidden">Mic</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mic-input-title"
            className="w-full sm:max-w-md bg-[#0f1219] border border-white/10 rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 shadow-2xl max-h-[85vh] overflow-y-auto scrollbar animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-1">
              <div>
                <h2 id="mic-input-title" className="text-base font-semibold">Microphone input</h2>
                <p className="text-[10px] text-[#7f879b] mt-0.5">
                  Choose the mic used for the next take. If it disconnects, the next take falls back to the system default.
                </p>
              </div>
              <button className="icon-btn shrink-0" onClick={() => setOpen(false)} aria-label="Close">
                <IconX size={16} />
              </button>
            </div>

            {!supported ? (
              <div className="mt-4 rounded-xl border border-[#ff5c7a]/30 bg-[#ff5c7a]/10 p-3 text-[11px] text-[#ffb3c1]">
                This browser does not support choosing a microphone. Try Chrome, Edge, or Safari over HTTPS.
              </div>
            ) : (
              <>
                {(devices.length === 0 || !hasLabels) && (
                  <div className="mt-4 rounded-xl border border-[#f59e0b]/30 bg-[#f59e0b]/10 p-3">
                    <p className="text-[11px] text-[#fcd34d]">
                      Allow microphone access to show real device names.
                    </p>
                    <button
                      type="button"
                      onClick={requestAccess}
                      disabled={busy}
                      className="btn btn-sm btn-primary mt-2"
                    >
                      {busy ? "Requesting…" : "Allow access"}
                    </button>
                  </div>
                )}

                {error && (
                  <div className="mt-3 rounded-lg border border-[#ff5c7a]/30 bg-[#ff5c7a]/10 p-2.5 text-[11px] text-[#ffb3c1]">
                    {error}
                  </div>
                )}

                <div className="mt-4 space-y-1.5">
                  <DeviceRow
                    label="System default"
                    note="Let macOS and the browser choose"
                    selected={!value}
                    onClick={() => choose(null)}
                  />
                  {hasLabels &&
                    devices.map((d, i) => {
                      const label = d.label.trim() || `Microphone ${i + 1}`;
                      return (
                        <DeviceRow
                          key={d.deviceId || `mic-${i}`}
                          label={label}
                          note={/iphone/i.test(label) ? "Continuity Camera microphone" : undefined}
                          badge={/iphone/i.test(label) ? "iPhone" : undefined}
                          selected={value === d.deviceId}
                          onClick={() => choose(d.deviceId)}
                        />
                      );
                    })}
                </div>

                {hasLabels && devices.length === 0 && (
                  <p className="mt-3 text-[11px] text-[#7f879b]">
                    No inputs found yet. Connect a microphone, then tap Refresh.
                  </p>
                )}

                <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-[11px] leading-relaxed text-[#8a90a2]">
                  <span className="text-[#5eead4] font-medium">Using an iPhone?</span> Keep it locked,
                  nearby, and on the same Apple Account, with Bluetooth and Wi-Fi on. Enable
                  <span className="text-[#c8cee0]"> Settings → General → AirPlay &amp; Continuity → Continuity Camera</span>.
                  It then appears here as “iPhone Microphone”. If it does not, tap Refresh or plug it in.
                </div>

                <div className="mt-4 flex items-center justify-between gap-2">
                  <button type="button" onClick={() => void refresh()} className="btn btn-sm">
                    Refresh
                  </button>
                  <button type="button" onClick={() => setOpen(false)} className="btn btn-sm btn-primary">
                    Done
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function DeviceRow({
  label,
  note,
  badge,
  selected,
  onClick,
}: {
  label: string;
  note?: string;
  badge?: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`w-full flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
        selected
          ? "border-[#7c5cff] bg-[#7c5cff]/15"
          : "border-white/10 bg-white/[0.02] hover:bg-white/[0.06]"
      }`}
    >
      <span
        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
          selected ? "border-[#7c5cff] bg-[#7c5cff]" : "border-white/25"
        }`}
      >
        {selected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-xs font-medium text-white">{label}</span>
          {badge && (
            <span className="shrink-0 rounded bg-[#2dd4bf]/20 px-1.5 py-0.5 text-[9px] font-semibold text-[#5eead4]">
              {badge}
            </span>
          )}
        </span>
        {note && <span className="block truncate text-[10px] text-[#7f879b]">{note}</span>}
      </span>
    </button>
  );
}
