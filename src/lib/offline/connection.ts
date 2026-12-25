// Bağlantı ölçümü (C-06). navigator.onLine ve bağlantı türü (Wi-Fi/hücresel) yalnızca "yeniden bak" işaretidir;
// karar sunucudan gerçekten yanıt gelip gelmediğine göre verilir.
type NetInfo = EventTarget;

/** Sunucu herhangi bir yanıt verdiyse (hata kodu dahil) bağlantı vardır. */
export async function isReachable(timeoutMs = 15_000): Promise<boolean> {
  try {
    await fetch("/api/surum", { cache: "no-store", signal: AbortSignal.timeout?.(timeoutMs) });
    return true;
  } catch {
    return false;
  }
}

/** Ağ değişince (Wi-Fi ↔ mobil veri, kopma, geri gelme) ve uygulama öne gelince çağırır. */
export function onNetworkChange(fn: () => void): () => void {
  const net = (navigator as Navigator & { connection?: NetInfo }).connection;
  const visible = () => { if (document.visibilityState === "visible") fn(); };
  window.addEventListener("online", fn);
  window.addEventListener("offline", fn);
  document.addEventListener("visibilitychange", visible);
  net?.addEventListener?.("change", fn);
  return () => {
    window.removeEventListener("online", fn);
    window.removeEventListener("offline", fn);
    document.removeEventListener("visibilitychange", visible);
    net?.removeEventListener?.("change", fn);
  };
}
