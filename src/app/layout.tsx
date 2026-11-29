import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "teChia Studio (tS) — Mouth to Master",
  description:
    "teChia Studio: record, mix, master and export production-grade tracks from your microphone. AI sound engineer. Free core.",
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
