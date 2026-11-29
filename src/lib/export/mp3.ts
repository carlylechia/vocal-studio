"use client";

// Lazy-load ffmpeg.wasm from CDN. Requires COOP/COEP headers (set in next.config).
let ffmpegInstance: any = null;

export async function loadFfmpeg(onProgress?: (p: number) => void): Promise<any> {
  if (ffmpegInstance) return ffmpegInstance;
  // @ts-ignore
  const { FFmpeg } = await import(/* webpackIgnore: true */ "https://esm.sh/@ffmpeg/ffmpeg@0.12.10");
  // @ts-ignore
  const { fetchFile, toBlobURL } = await import(/* webpackIgnore: true */ "https://esm.sh/@ffmpeg/util@0.12.1");
  const ffmpeg = new FFmpeg();
  ffmpeg.on("progress", ({ progress }: { progress: number }) => {
    onProgress?.(progress);
  });
  const baseURL = "https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd";
  await ffmpeg.load({
    coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, "text/javascript"),
    wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, "application/wasm"),
  });
  (ffmpeg as any).__fetchFile = fetchFile;
  ffmpegInstance = ffmpeg;
  return ffmpeg;
}

export async function encodeMp3(wavBlob: Blob, onProgress?: (p: number) => void): Promise<Blob> {
  const ffmpeg = await loadFfmpeg(onProgress);
  // @ts-ignore
  const { fetchFile } = await import(/* webpackIgnore: true */ "https://esm.sh/@ffmpeg/util@0.12.1");
  const f = fetchFile || (ffmpeg as any).__fetchFile;
  await ffmpeg.writeFile("input.wav", await f(wavBlob));
  await ffmpeg.exec(["-i", "input.wav", "-codec:a", "libmp3lame", "-q:a", "2", "output.mp3"]);
  const data = await ffmpeg.readFile("output.mp3");
  return new Blob([data.buffer], { type: "audio/mpeg" });
}
