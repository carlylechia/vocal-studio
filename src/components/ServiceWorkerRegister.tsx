"use client";

import { useEffect } from "react";

/**
 * Registers the offline shell service worker in production builds only.
 * Development keeps native reload/HMR behaviour and never gets stuck on a
 * cached shell.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Offline support is a bonus; never break the app if registration fails.
      });
    };

    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);

  return null;
}
