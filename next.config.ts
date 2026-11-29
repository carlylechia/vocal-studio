import type { NextConfig } from "next";

const isTauri = process.env.TAURI === "1";

const nextConfig: NextConfig = {
  ...(isTauri ? { output: "export", images: { unoptimized: true } } : {}),
  ...(!isTauri
    ? {
        async headers() {
          return [
            {
              source: "/(.*)",
              headers: [
                { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
                { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
              ],
            },
          ];
        },
      }
    : {}),
};

export default nextConfig;
