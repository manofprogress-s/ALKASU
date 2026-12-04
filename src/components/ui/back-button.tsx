"use client";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { backTarget, readStack } from "@/lib/nav-history";
import { confirmLeave } from "@/lib/unsaved";

export const RESTORE_KEY = "alkasu:restore";

/** Standart geri butonu (N-01): başlığın solunda, tüm alt ekranlarda aynı yer ve görünüm */
export function BackButton({ fallback, label = "Geri" }: { fallback: string; label?: string }) {
  const router = useRouter();
  const path = usePathname();
  function back() {
    if (!confirmLeave()) return;
    const t = backTarget(readStack(), path, fallback);
    if (t.kind === "history") return router.back();
    try { sessionStorage.setItem(RESTORE_KEY, t.url); } catch { /* yok say */ }
    router.push(t.url);
  }
  return (
    <button type="button" onClick={back} aria-label={label}
      className="no-print -ml-2 inline-flex h-10 shrink-0 items-center gap-0.5 rounded-xl pr-2 pl-1 text-sm font-medium text-brand hover:bg-surface-2">
      <ChevronLeft className="h-5 w-5" />{label}
    </button>
  );
}
