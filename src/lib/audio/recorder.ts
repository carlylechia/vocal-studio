"use client";

export type RecorderState = "idle" | "recording" | "paused";

export class MicRecorder {
  stream: MediaStream | null = null;
  mediaRecorder: MediaRecorder | null = null;
  chunks: Blob[] = [];
  audioCtx: AudioContext;
  analyser: AnalyserNode;
  source: MediaStreamAudioSourceNode | null = null;
  startTime = 0;
  onStop: ((blob: Blob, duration: number) => void) | null = null;

  constructor(ctx: AudioContext) {
    this.audioCtx = ctx;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
  }

  /**
   * Opens the microphone. Pass a `deviceId` to record from a specific input
   * (for example the "iPhone Microphone" exposed by macOS Continuity Camera);
   * omit it to use the system default.
   */
  async start(deviceId?: string | null) {
    const audio: MediaTrackConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
      sampleRate: 48000,
    };
    if (deviceId) audio.deviceId = { exact: deviceId };
    this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    this.source = this.audioCtx.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);
    this.chunks = [];
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "audio/webm";
    this.mediaRecorder = new MediaRecorder(this.stream, { mimeType: mime });
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.mediaRecorder.onstop = async () => {
      const blob = new Blob(this.chunks, { type: mime });
      const dur = (performance.now() - this.startTime) / 1000;
      this.onStop?.(blob, dur);
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
    };
    this.startTime = performance.now();
    this.mediaRecorder.start(100);
  }

  stop() {
    this.mediaRecorder?.stop();
  }

  pause() {
    if (this.mediaRecorder && this.mediaRecorder.state === "recording") {
      this.mediaRecorder.pause();
    }
  }

  resumeRec() {
    if (this.mediaRecorder && this.mediaRecorder.state === "paused") {
      this.mediaRecorder.resume();
    }
  }

  get state(): RecorderState {
    const s = this.mediaRecorder?.state as string | undefined;
    // MediaRecorder reports "inactive" after stop(); treat that (and any
    // uninitialized state) as "idle" so the next take can start immediately.
    if (s === "inactive" || s === "uninitialized") return "idle";
    return (s as RecorderState) || "idle";
  }

  getLevel(): number {
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / data.length);
  }

  async blobToBuffer(blob: Blob, ctx: AudioContext): Promise<AudioBuffer> {
    const arr = await blob.arrayBuffer();
    return ctx.decodeAudioData(arr);
  }
}
