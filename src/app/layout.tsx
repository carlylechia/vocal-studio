import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";

export const metadata: Metadata = {
  title: "teChia Studio (tS) — Mouth to Master",
  description:
    "teChia Studio: record, mix, master and export production-grade tracks from your microphone. AI sound engineer. Free core.",
  applicationName: "teChia Studio",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    shortcut: "/icon.svg",
  },
  appleWebApp: {
    capable: true,
    title: "teChia",
    statusBarStyle: "black-translucent",
  },
  openGraph: {
    title: "teChia Studio — Mouth to Master",
    description:
      "A browser studio for singers: import instrumentals from audio or video, record over them, and export a market-ready master.",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#08090d",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="h-dvh overflow-hidden antialiased">
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
