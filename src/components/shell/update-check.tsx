"use client";
import { useEffect } from "react";
import { hasUnsaved } from "@/lib/unsaved";

const BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";

/**
 * B-26: Ana ekrana eklenmiş uygulama günlerce açık kalabilir; sayfa yeniden yüklenmedikçe eski kod ve eski
 * güvenlik başlıkları (ör. mikrofon izni politikası) geçerli kalır. Uygulama öne geldiğinde yayındaki sürüm
 * farklıysa ve açık formda kaydedilmemiş değişiklik yoksa sayfa sessizce yenilenir.
 */
export function UpdateCheck() {
  useEffect(() => {
    if (BUILD === "dev") return;
    let last = 0;
    const check = async () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 60_000) return;
      last = Date.now();
      try {
        const r = await fetch("/api/surum", { cache: "no-store" });
        if (!r.ok) return;
        const { v } = (await r.json()) as { v?: string };
        if (v && v !== "dev" && v !== BUILD && !hasUnsaved() && navigator.onLine) location.reload();
      } catch { /* çevrimdışı: sonra tekrar */ }
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    void check();
    return () => { document.removeEventListener("visibilitychange", check); window.removeEventListener("focus", check); };
  }, []);
  return null;
}
