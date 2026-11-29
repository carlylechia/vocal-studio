"use client";
import { useEffect, useState } from "react";

const TIPS = [
  "Mic 2-3 fingers away; use a pop filter.",
  "Record in a soft, quiet room.",
  "Warm up: lip trills + 5-note scales.",
  "Gain-stage: aim for -12 dBFS peaks.",
  "Comp lightly: 2:1, slow attack for vocals.",
  "Cut mud at 200-300 Hz; air at 10-12k.",
  "De-ess sibilance around 6-8k.",
  "Stack doubles slightly off-time for width.",
];

export function CoachTips() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const iv = setInterval(() => setI((x) => (x + 1) % TIPS.length), 6000);
    return () => clearInterval(iv);
  }, []);
  return (
    <div className="text-xs text-[#8a90a2] bg-[#141821] rounded-lg p-3 border border-white/5">
      <div className="font-medium text-[#2dd4bf] mb-1">Vocal coach tip</div>
      <div>{TIPS[i]}</div>
    </div>
  );
}
