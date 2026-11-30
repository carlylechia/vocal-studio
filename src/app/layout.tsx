import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "teChia Studio (tS) — Mouth to Master",
  description:
    "teChia Studio: record, mix, master and export production-grade tracks from your microphone. AI sound engineer. Free core.",
  applicationName: "teChia Studio",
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
  themeColor: "#08090d",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
      {children}
    </body>
    </html>
  );
}
