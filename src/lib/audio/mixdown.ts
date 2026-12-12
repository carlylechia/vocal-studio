"use client";
import type { Track, MasterSettings } from "./engine";
import { DEFAULT_MASTER } from "./engine";
import { finalizeMaster } from "./mastering";

export type MixTrack = Track & { buffer: AudioBuffer };

// Render a mix to an AudioBuffer using OfflineAudioContext.
export async function renderMix(
  tracks: MixTrack[],
  master: MasterSettings = DEFAULT_MASTER,
  sampleRate = 48000,
  opts: { post?: boolean } = {}
): Promise<AudioBuffer> {
  const clipStart = (t: MixTrack) => t.start ?? 0;
  const clipLen = (t: MixTrack) => Math.max(0, (t.trimEnd ?? t.buffer.duration) - (t.offset ?? 0));
  const duration = Math.max(...tracks.map((t) => clipStart(t) + clipLen(t)), 0.1);
  const offline = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);

  // master chain
  const inputGain = offline.createGain();
  inputGain.gain.value = master.inputGain;

  const lowCut = offline.createBiquadFilter();
  lowCut.type = "highpass";
  lowCut.frequency.value = master.lowCut;

  const eqL = offline.createBiquadFilter();
  eqL.type = "lowshelf";
  eqL.frequency.value = 200;
  eqL.gain.value = master.eqLow;
  const eqM = offline.createBiquadFilter();
  eqM.type = "peaking";
  eqM.frequency.value = 1000;
  eqM.Q.value = 1;
  eqM.gain.value = master.eqMid;
  const eqH = offline.createBiquadFilter();
  eqH.type = "highshelf";
  eqH.frequency.value = 6000;
  eqH.gain.value = master.eqHigh;

  const comp = offline.createDynamicsCompressor();
  comp.threshold.value = master.compThreshold;
  comp.ratio.value = master.compRatio;
  comp.attack.value = master.compAttack;
  comp.release.value = master.compRelease;
  comp.knee.value = 6;

  const limiter = offline.createDynamicsCompressor();
  limiter.threshold.value = master.limiterThreshold;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.05;

  const outGain = offline.createGain();
  outGain.gain.value = Math.pow(10, master.outputGain / 20);

  // chain
  inputGain.connect(lowCut);
  lowCut.connect(eqL);
  eqL.connect(eqM);
  eqM.connect(eqH);
  eqH.connect(comp);
  comp.connect(limiter);
  limiter.connect(outGain);
  outGain.connect(offline.destination);

  // solo logic
  const anySolo = tracks.some((t) => t.solo);

  for (const t of tracks) {
    if (t.mute || t.playing === false) continue;
    if (anySolo && !t.solo) continue;
    const src = offline.createBufferSource();
    src.buffer = t.buffer;
    const g = offline.createGain();
    g.gain.value = t.gain;
    const pan = offline.createStereoPanner();
    pan.pan.value = t.pan;
    const l = offline.createBiquadFilter();
    l.type = "lowshelf"; l.frequency.value = 200; l.gain.value = t.eqLow;
    const m = offline.createBiquadFilter();
    m.type = "peaking"; m.frequency.value = 1000; m.Q.value = 1; m.gain.value = t.eqMid;
    const h = offline.createBiquadFilter();
    h.type = "highshelf"; h.frequency.value = 6000; h.gain.value = t.eqHigh;
    const c = offline.createDynamicsCompressor();
    c.threshold.value = -12; c.ratio.value = 2; c.attack.value = 0.01; c.release.value = 0.15;

    // saturation
    const sat = offline.createWaveShaper();
    const amt = t.saturation * 50;
    const curve = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) {
      const x = (i * 2) / 2048 - 1;
      curve[i] = amt === 0 ? x : ((1 + amt) * x) / (1 + amt * Math.abs(x));
    }
    sat.curve = curve;
    sat.oversample = "2x";

    // chorus
    const chorusDelay = offline.createDelay(0.05);
    chorusDelay.delayTime.value = 0.015;
    // LFO via periodic? Use constant for offline (no osc automation easily). Keep static delay.
    const chorusGain = offline.createGain();
    chorusGain.gain.value = t.chorus;
    const chorusDry = offline.createGain();
    chorusDry.gain.value = 1;

    // reverb convolver
    const revBuf = offline.createBuffer(2, Math.floor(offline.sampleRate * 2), offline.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = revBuf.getChannelData(ch);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 0.5);
    }
    const reverb = offline.createConvolver();
    reverb.buffer = revBuf;
    const reverbGain = offline.createGain();
    reverbGain.gain.value = t.reverb;
    // delay
    const delay = offline.createDelay(1.0);
    delay.delayTime.value = t.delayTime;
    const delayFb = offline.createGain();
    delayFb.gain.value = t.delayFeedback;
    const delayGain = offline.createGain();
    delayGain.gain.value = t.delay;
    delay.connect(delayFb);
    delayFb.connect(delay);
    delay.connect(delayGain);

    const dry = offline.createGain();
    dry.gain.value = 1;
    const wetSum = offline.createGain();

    l.connect(m); m.connect(h); h.connect(c);
    c.connect(sat);
    sat.connect(dry); dry.connect(wetSum);
    // chorus
    sat.connect(chorusDry); chorusDry.connect(wetSum);
    sat.connect(chorusDelay); chorusDelay.connect(chorusGain); chorusGain.connect(wetSum);
    sat.connect(reverb); reverb.connect(reverbGain); reverbGain.connect(wetSum);
    sat.connect(delay); delayGain.connect(wetSum);
    wetSum.connect(pan); pan.connect(g); g.connect(inputGain);
    src.connect(l);
    src.start(clipStart(t) + (t.offset ?? 0), t.offset ?? 0, clipLen(t));
  }

  const rendered = await offline.startRendering();
  if (opts.post === false) return rendered;
  return finalizeMaster(rendered, master);
}

export function audioBufferToWav(buffer: AudioBuffer): Blob {
  const numCh = buffer.numberOfChannels;
  const sr = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numCh * bytesPerSample;
  const dataSize = length * blockAlign;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  // interleave
  const channels = Array.from({ length: numCh }, (_, c) => buffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numCh; c++) {
      let v = channels[c][i];
      v = Math.max(-1, Math.min(1, v));
      view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([buf], { type: "audio/wav" });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Large WAVs take a moment to be handed to the download manager; revoking
  // too early aborts the transfer on mobile browsers.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
