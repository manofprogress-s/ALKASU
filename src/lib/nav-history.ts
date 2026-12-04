// Uygulama içi geri dönüş (N-01, D-128). Saf yığın kuralları (birim testli) + sekme oturumu deposu.
// Yığın, bu sekmede ziyaret edilen ekranları (yol + tam adres) tutar; filtreler adreste olduğu için geri
// dönüşte korunur. Tarayıcı / Android geri tuşu "popstate" ile yığından düşer, böylece uygulama içi geri
// butonu ile aynı geçmişi kullanır.

export interface NavEntry { path: string; url: string }

const MAX = 50;
/** Kaydettikten sonra yeniden açılmaması gereken form ekranları (geri hedefi olarak atlanır) */
const FORM = /\/(yeni|duzenle|hizli)$/;

/** Yeni ekran açıldı (bağlantı / router.push). Aynı ekranda yalnızca adres değiştiyse son kaydı günceller. */
export function navPush(stack: NavEntry[], e: NavEntry): NavEntry[] {
  const top = stack[stack.length - 1];
  if (top && top.path === e.path) return [...stack.slice(0, -1), e];
  return [...stack, e].slice(-MAX);
}

/** Tarayıcı geri/ileri (popstate): yığında varsa oraya kadar kısalt, yoksa ekle */
export function navPop(stack: NavEntry[], e: NavEntry): NavEntry[] {
  for (let i = stack.length - 2; i >= 0; i--) {
    if (stack[i]!.path === e.path) return [...stack.slice(0, i), e];
  }
  return navPush(stack, e);
}

const isUnder = (path: string, cur: string) => path.startsWith(`${cur}/`);

/**
 * Geri butonunun hedefi. Bir önceki kayıt geçerli bir ekransa tarayıcı geçmişiyle geri gidilir (filtre ve
 * kaydırma tarayıcıda korunur). Önceki kayıt bu ekranın alt ekranı (ör. düzenleme) ya da bir formsa daha
 * gerideki ilk uygun ekrana, o da yoksa sabit üst ekrana (doğrudan bağlantıyla açılış) gidilir.
 */
export function backTarget(stack: NavEntry[], currentPath: string, fallback: string): { kind: "history" } | { kind: "push"; url: string } {
  const ok = (e: NavEntry) => e.path !== currentPath && !isUnder(e.path, currentPath) && !FORM.test(e.path);
  const prev = stack.length >= 2 && stack[stack.length - 1]!.path === currentPath ? stack[stack.length - 2] : undefined;
  if (prev && ok(prev)) return { kind: "history" };
  for (let i = stack.length - 2; i >= 0; i--) if (ok(stack[i]!)) return { kind: "push", url: stack[i]!.url };
  return { kind: "push", url: fallback };
}

// ---- sekme oturumu deposu (tarayıcı); erişilemezse sessizce boş çalışır ----
const KEY = "alkasu:nav";
const SCROLL = "alkasu:scroll";

export function readStack(): NavEntry[] {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as NavEntry[]; } catch { return []; }
}
export function writeStack(s: NavEntry[]): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch { /* özel pencere vb. */ }
}
export function saveScroll(url: string, y: number): void {
  try {
    const m = JSON.parse(sessionStorage.getItem(SCROLL) ?? "{}") as Record<string, number>;
    m[url] = Math.round(y);
    const keys = Object.keys(m);
    if (keys.length > 60) delete m[keys[0]!];
    sessionStorage.setItem(SCROLL, JSON.stringify(m));
  } catch { /* yok say */ }
}
export function savedScroll(url: string): number | null {
  try { return (JSON.parse(sessionStorage.getItem(SCROLL) ?? "{}") as Record<string, number>)[url] ?? null; } catch { return null; }
}
