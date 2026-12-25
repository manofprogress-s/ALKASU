// Veritabanı fonksiyonları Türkçe, kullanıcıya gösterilebilir hata mesajları üretir.
// Burada yalnızca teknik hataları sade Türkçeye çeviriyoruz.
export function errorMessage(err: unknown): string {
  if (!err) return "Bilinmeyen hata";
  const e = err as { message?: string; code?: string; details?: string };
  const msg = e.message ?? String(err);
  if (isNetworkError(err)) return "Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.";
  if (/JWT expired|invalid JWT|not authenticated/i.test(msg)) return "Oturumunuzun süresi doldu. Lütfen yeniden giriş yapın.";
  if (e.code === "42501" && /permission denied/i.test(msg)) return "Bu işlem için yetkiniz yok.";
  if (/duplicate key/i.test(msg)) return "Bu kayıt zaten var.";
  return msg;
}

export function isNetworkError(err: unknown): boolean {
  const msg = (err as { message?: string })?.message ?? String(err);
  // "Load failed" / "Internet connection appears to be offline": iPhone (Safari)
  return /Failed to fetch|NetworkError|Load failed|network|connection appears to be offline/i.test(msg);
}
