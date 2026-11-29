"use client";
import type { Track } from "./engine";

export function trimBuffer(buffer: AudioBuffer, start: number, end: number): AudioBuffer {
  const sr = buffer.sampleRate;
  const s = Math.floor(start * sr);
  const e = Math.floor(end * sr);
  const len = Math.max(1, e - s);
  const out = new AudioContext({ sampleRate: sr }).createBuffer(buffer.numberOfChannels, len, sr);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < len; i++) dst[i] = src[s + i] ?? 0;
  }
  return out;
}

export function cutRegion(buffer: AudioBuffer, start: number, end: number): AudioBuffer {
  const sr = buffer.sampleRate;
  const s = Math.floor(start * sr);
  const e = Math.floor(end * sr);
  const len = buffer.length - (e - s);
  const ctx = new AudioContext({ sampleRate: sr });
  const out = ctx.createBuffer(buffer.numberOfChannels, Math.max(1, len), sr);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    let idx = 0;
    for (let i = 0; i < s; i++) dst[idx++] = src[i];
    for (let i = e; i < buffer.length; i++) dst[idx++] = src[i];
  }
  return out;
}

// Simple noise gate denoise: estimate noise floor from first 0.1s, gate samples below threshold*factor
export function denoiseBuffer(buffer: AudioBuffer, factor = 2.5): AudioBuffer {
  const sr = buffer.sampleRate;
  const ctx = new AudioContext({ sampleRate: sr });
  const out = ctx.createBuffer(buffer.numberOfChannels, buffer.length, sr);
  // estimate noise RMS from first 0.1s
  const noiseLen = Math.min(Math.floor(sr * 0.1), buffer.length);
  let noiseRms = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    let sum = 0;
    for (let i = 0; i < noiseLen; i++) sum += src[i] * src[i];
    noiseRms += Math.sqrt(sum / noiseLen);
  }
  noiseRms /= buffer.numberOfChannels;
  const threshold = noiseRms * factor;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < buffer.length; i++) {
      const v = src[i];
      dst[i] = Math.abs(v) < threshold ? 0 : v;
    }
  }
  return out;
}
