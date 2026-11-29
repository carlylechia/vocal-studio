"use client";

export type DrumHit = { time: number; type: "kick" | "snare" | "hat" };

function rmsFrame(data: Float32Array, start: number, size: number): number {
  let s = 0;
  const end = Math.min(data.length, start + size);
  for (let i = start; i < end; i++) s += data[i] * data[i];
  return Math.sqrt(s / (end - start));
}

function spectralCentroid(data: Float32Array, sr: number, start: number, size: number): number {
  // simple FFT-less centroid via zero crossings? Use energy in bands instead.
  // Compute energy in 3 bands: low <300, mid 300-2000, high >2000 using a crude DFT.
  let eLow = 0, eMid = 0, eHigh = 0;
  const N = Math.min(size, data.length - start);
  for (let k = 0; k < N; k++) {
    // not a real spectral analysis; approximate by differencing? We'll do a naive DFT for a few bins.
  }
  // Fallback: use zero-crossing rate as brightness proxy.
  let zc = 0;
  for (let i = start + 1; i < start + N; i++) {
    if ((data[i] >= 0) !== (data[i - 1] >= 0)) zc++;
  }
  return zc / N;
}

export function detectDrums(buffer: AudioBuffer): DrumHit[] {
  const data = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const frameSize = 512;
  const hop = 256;
  const energies: number[] = [];
  for (let i = 0; i + frameSize < data.length; i += hop) {
    energies.push(rmsFrame(data, i, frameSize));
  }
  // threshold
  const mean = energies.reduce((a, b) => a + b, 0) / energies.length;
  const thr = mean * 1.6;
  const hits: DrumHit[] = [];
  let lastHitFrame = -10;
  for (let i = 1; i < energies.length - 1; i++) {
    if (energies[i] > thr && energies[i] >= energies[i - 1] && energies[i] >= energies[i + 1]) {
      if (i - lastHitFrame < 4) continue; // debounce
      lastHitFrame = i;
      const t = (i * hop) / sr;
      // classify by ZCR of a window
      const start = i * hop;
      const zcr = spectralCentroid(data, sr, start, frameSize);
      let type: DrumHit["type"] = "hat";
      if (zcr < 0.05) type = "kick";
      else if (zcr < 0.15) type = "snare";
      else type = "hat";
      hits.push({ time: t, type });
    }
  }
  return hits;
}

// Render drum hits to an AudioBuffer
export async function renderDrums(hits: DrumHit[], duration: number, sampleRate = 48000): Promise<AudioBuffer> {
  const offline = new OfflineAudioContext(2, Math.ceil((duration + 1) * sampleRate), sampleRate);
  const noiseBuffer = offline.createBuffer(1, sampleRate, sampleRate);
  const nd = noiseBuffer.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  for (const h of hits) {
    const t = h.time;
    if (h.type === "kick") {
      const osc = offline.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(120, t);
      osc.frequency.exponentialRampToValueAtTime(40, t + 0.15);
      const g = offline.createGain();
      g.gain.setValueAtTime(0.9, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.connect(g);
      g.connect(offline.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    } else if (h.type === "snare") {
      const src = offline.createBufferSource();
      src.buffer = noiseBuffer;
      const bp = offline.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 1800;
      bp.Q.value = 1;
      const g = offline.createGain();
      g.gain.setValueAtTime(0.6, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      src.connect(bp);
      bp.connect(g);
      g.connect(offline.destination);
      src.start(t);
      src.stop(t + 0.2);
    } else {
      const src = offline.createBufferSource();
      src.buffer = noiseBuffer;
      const hp = offline.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 7000;
      const g = offline.createGain();
      g.gain.setValueAtTime(0.4, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      src.connect(hp);
      hp.connect(g);
      g.connect(offline.destination);
      src.start(t);
      src.stop(t + 0.08);
    }
  }
  return offline.startRendering();
}
