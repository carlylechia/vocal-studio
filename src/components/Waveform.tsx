"use client";
import { useEffect, useRef } from "react";

export function Waveform({
  buffer,
  color = "#7c5cff",
  height = 48,
}: {
  buffer: AudioBuffer | null;
  color?: string;
  height?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !buffer) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    c.width = w * dpr;
    c.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, height);
    const data = buffer.getChannelData(0);
    const step = Math.ceil(data.length / w);
    const mid = height / 2;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      let min = 1;
      let max = -1;
      for (let i = 0; i < step; i++) {
        const v = data[x * step + i] || 0;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      ctx.moveTo(x, mid + min * mid);
      ctx.lineTo(x, mid + max * mid);
    }
    ctx.stroke();
  }, [buffer, color, height]);
  return <canvas ref={ref} style={{ width: "100%", height }} className="rounded bg-black/30" />;
}
