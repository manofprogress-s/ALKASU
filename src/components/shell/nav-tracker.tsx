"use client";
import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { navPop, navPush, readStack, savedScroll, saveScroll, writeStack } from "@/lib/nav-history";
import { RESTORE_KEY } from "@/components/ui/back-button";

/** Gezinme geçmişini ve liste ekranlarındaki kaydırma konumunu tutar (N-01). Görsel çıktısı yok. */
export function NavTracker() {
  const path = usePathname();
  const search = useSearchParams().toString();
  const popped = useRef(false);

  useEffect(() => {
    const onPop = () => { popped.current = true; };
    window.addEventListener("popstate", onPop);
    let t: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (t) return;
      t = setTimeout(() => { t = null; saveScroll(location.pathname + location.search, window.scrollY); }, 200);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("popstate", onPop); window.removeEventListener("scroll", onScroll); if (t) clearTimeout(t); };
  }, []);

  useEffect(() => {
    const url = search ? `${path}?${search}` : path;
    const back = popped.current;
    popped.current = false;
    writeStack(back ? navPop(readStack(), { path, url }) : navPush(readStack(), { path, url }));
    let restore = back;
    try { if (sessionStorage.getItem(RESTORE_KEY) === url) { restore = true; sessionStorage.removeItem(RESTORE_KEY); } } catch { /* yok say */ }
    const y = restore ? savedScroll(url) : null;
    if (!y) return;
    // İçerik yüklenip sayfa yeterince uzayana kadar (en çok ~1,5 sn) dene
    let tries = 0;
    const id = setInterval(() => {
      tries++;
      if (document.documentElement.scrollHeight - window.innerHeight >= y || tries > 15) {
        window.scrollTo(0, y);
        clearInterval(id);
      }
    }, 100);
    return () => clearInterval(id);
  }, [path, search]);

  return null;
}
