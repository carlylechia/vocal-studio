"use client";
import { useEffect, useRef, useState } from "react";
import { getEngine } from "@/lib/audio/engine";

/** Live post-fader meter for one track. */
export function LevelMeter({
  trackId,
  className = "",
  bars = 14,
}: {
  trackId: string;
  className?: string;
  bars?: number;
}) {
  const [level, setLevel] = useState(0);
  const peakRef = useRef(0);
  const [peak, setPeak] = useState(0);

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (t - last < 45) return;
      last = t;
      const eng = getEngine();
      const v = eng ? eng.getTrackLevel(trackId) : 0;
      setLevel(v);
      if (v > peakRef.current) {
        peakRef.current = v;
        setPeak(v);
      } else {
        peakRef.current *= 0.94;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [trackId]);

  const lit = Math.round(Math.min(1, Math.pow(level, 0.7)) * bars);
  const peakBar = Math.round(Math.min(1, Math.pow(peak, 0.7)) * bars);

  return (
    <div className={`flex items-end gap-[2px] h-4 ${className}`} title={`Level ${(level * 100).toFixed(0)}%`}>
      {Array.from({ length: bars }).map((_, i) => {
        const on = i < lit;
        const isPeak = i === peakBar - 1 && peakBar > 0;
        const color =
          i > bars - 3 ? "#ff5c7a" : i > bars - 6 ? "#f59e0b" : "#2dd4bf";
        return (
          <span
            key={i}
            className="w-[3px] rounded-sm transition-all duration-75"
            style={{
              height: `${40 + (i / bars) * 60}%`,
              background: on ? color : isPeak ? `${color}88` : "rgba(255,255,255,0.08)",
              boxShadow: on ? `0 0 6px ${color}66` : "none",
            }}
          />
        );
      })}
    </div>
  );
}

/** Master output meter. */
export function MasterMeter({ className = "" }: { className?: string }) {
  const [l, setL] = useState(0);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (t - last < 50) return;
      last = t;
      const eng = getEngine();
      setL(eng ? eng.getMasterLevel() : 0);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <div className="h-1.5 w-24 rounded-full bg-white/10 overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-75"
          style={{
            width: `${Math.min(100, Math.pow(l, 0.6) * 100)}%`,
            background: l > 0.94 ? "#ff5c7a" : "linear-gradient(90deg,#2dd4bf,#7c5cff)",
          }}
        />
      </div>
    </div>
  );
}
