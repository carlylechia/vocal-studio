"use client";
import { useEffect, useRef, useState } from "react";
import { getEngine } from "@/lib/audio/engine";

export function SpectrumAnalyzer() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [running, setRunning] = useState(true);

  useEffect(() => {
    if (!running) return;
    const eng = getEngine();
    if (!eng) return;
    let raf = 0;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const analyser = eng.masterAnalyser;
    analyser.fftSize = 2048;
    const buf = new Uint8Array(analyser.frequencyBinCount);
    const draw = () => {
      raf = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(buf);
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = "#0b0d12";
      ctx.fillRect(0, 0, w, h);
      const barW = w / buf.length;
      for (let i = 0; i < buf.length; i++) {
        const v = buf[i] / 255;
        const barH = v * h;
        const grad = ctx.createLinearGradient(0, h - barH, 0, h);
        grad.addColorStop(0, "#7c5cff");
        grad.addColorStop(1, "#2dd4bf");
        ctx.fillStyle = grad;
        ctx.fillRect(i * barW, h - barH, Math.max(1, barW - 1), barH);
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [running]);

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Spectrum Analyzer</h2>
        <button onClick={() => setRunning((r) => !r)} className="px-3 py-1.5 rounded-md bg-white/5 text-sm">
          {running ? "Pause" : "Resume"}
        </button>
      </div>
      <canvas ref={canvasRef} width={900} height={240} className="w-full rounded-lg border border-white/5 bg-[#0b0d12]" />
      <p className="text-xs text-[#8a90a2]">Real-time FFT of the master bus.</p>
    </div>
  );
}
