import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vocal Studio — Mouth to Master",
  description:
    "Record, mix, master and export premium tracks from your normal microphone. AI-assisted. Free core.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
      <script src="/tailwind.js" />
      {children}
    </body>
    </html>
  );
}
