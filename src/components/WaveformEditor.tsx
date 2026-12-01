"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computePeaks } from "@/lib/audio/edit";

export type Selection = { start: number; end: number } | null;

export function WaveformEditor({
  buffer,
  color,
  height = 84,
  offset,
  trimEnd,
  clipStart = 0,
  playhead,
  active = false,
  selection,
  onSelectionChange,
  onTrimChange,
  onStartChange,
  onSeek,
  onOpenDetail,
}: {
  buffer: AudioBuffer;
  color: string;
  height?: number;
  offset: number;
  trimEnd: number | null;
  clipStart?: number;
  playhead: number;
  active?: boolean;
  selection: Selection;
  onSelectionChange: (s: Selection) => void;
  onTrimChange: (offset: number, trimEnd: number | null) => void;
  onStartChange?: (start: number) => void;
  onSeek?: (sec: number) => void;
  onOpenDetail?: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState(false);
  const [dragging, setDragging] = useState<null | "left" | "right" | "select" | "move">(null);
  const drag = useRef<{
    type: "left" | "right" | "select" | "move" | null;
    anchorTime: number;
    startOffset: number;
    startTrimEnd: number;
    moved: boolean;
    baseStart?: number;
  }>({ type: null, anchorTime: 0, startOffset: 0, startTrimEnd: 0, moved: false });

  const duration = buffer.duration || 1;
  const end = trimEnd ?? duration;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 600));
    ro.observe(el);
    setWidth(el.clientWidth || 600);
    return () => ro.disconnect();
  }, []);

  const buckets = Math.max(120, Math.min(1400, Math.round(width / 2)));
  const peaks = useMemo(() => computePeaks(buffer, buckets), [buffer, buckets]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = width;
    const h = height;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // background
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "rgba(8,9,13,0.9)");
    bg.addColorStop(1, "rgba(12,14,20,0.95)");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // grid
    ctx.strokeStyle = "rgba(255,255,255,0.045)";
    ctx.lineWidth = 1;
    const step = Math.max(40, w / 12);
    for (let x = step; x < w; x += step) {
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, h);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.beginPath();
    ctx.moveTo(0, h / 2 + 0.5);
    ctx.lineTo(w, h / 2 + 0.5);
    ctx.stroke();

    const xOf = (t: number) => (t / duration) * w;
    const leftX = xOf(offset);
    const rightX = xOf(end);

    // waveform bars
    const mid = h / 2;
    const amp = (h / 2) * 0.86;
    const barW = Math.max(1, w / buckets - 0.6);
    for (let i = 0; i < buckets; i++) {
      const x = (i / buckets) * w;
      const t = (i / buckets) * duration;
      const inside = t >= offset && t <= end;
      const lo = peaks.min[i] ?? 0;
      const hi = peaks.max[i] ?? 0;
      const y1 = mid - hi * amp;
      const y2 = mid - lo * amp;
      ctx.fillStyle = inside
        ? color
        : "rgba(140,148,168,0.28)";
      ctx.globalAlpha = inside ? 0.92 : 0.55;
      ctx.fillRect(x, y1, barW, Math.max(1.2, y2 - y1));
    }
    ctx.globalAlpha = 1;

    // selection
    if (selection && selection.end > selection.start) {
      const sx = xOf(selection.start);
      const ex = xOf(selection.end);
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "rgba(45,212,191,0.28)");
      g.addColorStop(1, "rgba(45,212,191,0.1)");
      ctx.fillStyle = g;
      ctx.fillRect(sx, 0, ex - sx, h);
      ctx.strokeStyle = "rgba(45,212,191,0.9)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx + 0.5, 0);
      ctx.lineTo(sx + 0.5, h);
      ctx.moveTo(ex - 0.5, 0);
      ctx.lineTo(ex - 0.5, h);
      ctx.stroke();
      // duration label
      const label = `${(selection.end - selection.start).toFixed(2)}s selected`;
      ctx.font = "600 10px ui-sans-serif, system-ui";
      const tw = ctx.measureText(label).width;
      if (ex - sx > tw + 14) {
        ctx.fillStyle = "rgba(4,18,15,0.85)";
        ctx.fillRect(sx + (ex - sx) / 2 - tw / 2 - 5, 4, tw + 10, 16);
        ctx.fillStyle = "#5eead4";
        ctx.fillText(label, sx + (ex - sx) / 2 - tw / 2, 15);
      }
    }

    // dim outside trim
    ctx.fillStyle = "rgba(5,6,9,0.55)";
    if (leftX > 0) ctx.fillRect(0, 0, leftX, h);
    if (rightX < w) ctx.fillRect(rightX, 0, w - rightX, h);

    // playhead
    // Playhead is drawn even while paused so the timer always matches the edit.
    if (playhead >= 0 && playhead <= duration) {
      const px = xOf(playhead);
      ctx.strokeStyle = active ? "rgba(255,255,255,0.95)" : "rgba(94,234,212,0.85)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.beginPath();
      ctx.arc(px, 3.5, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // trim handles
    const drawHandle = (x: number, side: "left" | "right", strong: boolean) => {
      ctx.fillStyle = strong ? "rgba(255,255,255,0.95)" : "rgba(255,255,255,0.62)";
      ctx.fillRect(x - 1.25, 0, 2.5, h);
      const capW = 7;
      const capX = side === "left" ? x : x - capW;
      ctx.fillStyle = strong ? "rgba(255,255,255,0.96)" : "rgba(255,255,255,0.7)";
      const r = 3;
      ctx.beginPath();
      ctx.moveTo(capX + r, 0);
      ctx.lineTo(capX + capW - r, 0);
      ctx.quadraticCurveTo(capX + capW, 0, capX + capW, r);
      ctx.lineTo(capX + capW, 12);
      ctx.lineTo(capX, 12);
      ctx.lineTo(capX, r);
      ctx.quadraticCurveTo(capX, 0, capX + r, 0);
      ctx.fill();
      // grip lines
      ctx.strokeStyle = "rgba(10,12,18,0.85)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 2; i++) {
        ctx.beginPath();
        ctx.moveTo(capX + 2.5 + i * 2, 4);
        ctx.lineTo(capX + 2.5 + i * 2, 8);
        ctx.stroke();
      }
    };
    drawHandle(leftX, "left", hover || dragging === "left");
    drawHandle(rightX, "right", hover || dragging === "right");

    // trim readout
    if (hover || dragging) {
      ctx.font = "600 10px ui-monospace, monospace";
      const t1 = `${offset.toFixed(2)}s`;
      const t2 = `${end.toFixed(2)}s`;
      ctx.fillStyle = "rgba(8,10,14,0.85)";
      const w1 = ctx.measureText(t1).width;
      const w2 = ctx.measureText(t2).width;
      ctx.fillRect(4, h - 18, w1 + 10, 14);
      ctx.fillRect(w - w2 - 14, h - 18, w2 + 10, 14);
      ctx.fillStyle = "rgba(233,235,242,0.85)";
      ctx.fillText(t1, 9, h - 7.5);
      ctx.fillText(t2, w - w2 - 9, h - 7.5);
    }
  }, [width, height, peaks, duration, offset, end, selection, active, playhead, color, hover, dragging, buckets]);

  useEffect(() => {
    draw();
  }, [draw]);

  const timeAt = (clientX: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    return (x / rect.width) * duration;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const leftX = (offset / duration) * rect.width;
    const rightX = (end / duration) * rect.width;
    // Bigger hit area for touch so handles are easy to grab on a phone.
    const grab = e.pointerType === "touch" ? 26 : 14;
    const t = timeAt(e.clientX);
    try {
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } catch {
      /* synthetic pointer or capture unavailable — drag still works */
    }
    if (Math.abs(x - leftX) <= grab) {
      drag.current = { type: "left", anchorTime: t, startOffset: offset, startTrimEnd: end, moved: false };
      setDragging("left");
    } else if (Math.abs(x - rightX) <= grab) {
      drag.current = { type: "right", anchorTime: t, startOffset: offset, startTrimEnd: end, moved: false };
      setDragging("right");
    } else if (e.shiftKey || x < leftX || x > rightX) {
      // Shift-drag anywhere (or drag the dimmed trim area) moves the whole clip.
      drag.current = { type: "move", anchorTime: t, startOffset: offset, startTrimEnd: end, moved: false, baseStart: clipStart };
      setDragging("move");
    } else {
      drag.current = { type: "select", anchorTime: t, startOffset: offset, startTrimEnd: end, moved: false };
      setDragging("select");
      onSelectionChange({ start: t, end: t });
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.type) return;
    const t = timeAt(e.clientX);
    if (Math.abs(t - d.anchorTime) > 0.002) d.moved = true;
    if (d.type === "left") {
      const next = Math.max(0, Math.min(d.startTrimEnd - 0.05, t));
      onTrimChange(next, d.startTrimEnd >= duration - 0.001 ? null : d.startTrimEnd);
    } else if (d.type === "move") {
      const dt = t - d.anchorTime;
      const base = (d as any).baseStart ?? clipStart;
      const snapped = Math.max(0, Math.round((base + dt) * 100) / 100);
      onStartChange?.(snapped);
    } else if (d.type === "right") {
      const next = Math.min(duration, Math.max(d.startOffset + 0.05, t));
      onTrimChange(d.startOffset, next >= duration - 0.001 ? null : next);
    } else {
      onSelectionChange({ start: Math.min(d.anchorTime, t), end: Math.max(d.anchorTime, t) });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d.type === "select" && !d.moved) {
      onSelectionChange(null);
      onSeek?.(timeAt(e.clientX));
    }
    drag.current = { type: null, anchorTime: 0, startOffset: 0, startTrimEnd: 0, moved: false };
    setDragging(null);
  };

  return (
    <div
      ref={wrapRef}
      className="relative select-none rounded-lg overflow-hidden border border-white/5"
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <canvas
        ref={canvasRef}
        className="wave-canvas"
        style={{ height }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onOpenDetail}
      />
    </div>
  );
}
