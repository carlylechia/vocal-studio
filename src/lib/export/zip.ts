"use client";

export async function makeBundle(
  files: { name: string; blob: Blob }[],
  onProgress?: (p: number) => void
): Promise<Blob> {
  // @ts-ignore
  const JSZip = (await import(/* webpackIgnore: true */ "https://esm.sh/jszip@3.10.1")).default;
  const zip = new JSZip();
  for (const f of files) {
    zip.file(f.name, f.blob);
  }
  const blob = await zip.generateAsync({ type: "blob" }, (meta: any) => {
    onProgress?.(meta.percent / 100);
  });
  return blob;
}
