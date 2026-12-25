"use client";
import { useEffect } from "react";
import { SUPABASE_URL } from "@/lib/env";

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register(`/sw.js?api=${encodeURIComponent(SUPABASE_URL)}`).catch(() => {});
  }, []);
  return null;
}
