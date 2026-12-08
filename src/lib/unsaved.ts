"use client";
// Kaydedilmemiş değişiklik uyarısı (N-02): açık formlar kirliyken uygulama içi geri / menü geçişi onay ister,
// sayfa yenileme ve sekme kapatma tarayıcı uyarısı verir.
import { useEffect, useId } from "react";

const dirty = new Set<string>();
const MESSAGE = "Kaydedilmemiş değişiklikler var. Çıkarsanız kaybolacak. Devam edilsin mi?";

const onBeforeUnload = (e: BeforeUnloadEvent) => {
  if (dirty.size === 0) return;
  e.preventDefault();
  e.returnValue = MESSAGE;
};

export function useUnsavedGuard(isDirty: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!isDirty) return;
    dirty.add(id);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      dirty.delete(id);
      if (dirty.size === 0) window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [id, isDirty]);
}

/** Açık formda kaydedilmemiş değişiklik var mı (soru sormadan) */
export const hasUnsaved = (): boolean => dirty.size > 0;

/** Kirli form yoksa ya da kullanıcı onaylarsa true */
export function confirmLeave(): boolean {
  return dirty.size === 0 || window.confirm(MESSAGE);
}
