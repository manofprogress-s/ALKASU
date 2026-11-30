/**
 * Bayi hızlı sipariş — Türkçe sesli komut çözümleyici (B-24). Saf fonksiyonlar; ses tanıma tarayıcıda yapılır.
 * Tahmin yapmaz: miktar söylenmemişse null döner, ekran tekrar sorar. Kayıt ve kapatma her zaman ayrıca onay ister.
 */
export type ProductKind = "damacana" | "bardak" | "soda";
export interface ParsedItem { kind: ProductKind; qty: number | null; brand: string | null }
export type Command =
  | { intent: "cancel" }
  | { intent: "yes" }
  | { intent: "no" }
  | { intent: "close_order" }
  | { intent: "find_orders"; name: string | null }
  | { intent: "find_customer"; name: string }
  | { intent: "add_items"; items: ParsedItem[]; create: boolean }
  | { intent: "create" }
  | { intent: "unknown"; text: string };

/** Türkçe küçük harf, noktalama yok, tek boşluk */
export function normalizeTr(s: string): string {
  // "Yılmaz'ı" → "yılmaz": kesme işaretinden sonraki ek atılır
  return s.toLocaleLowerCase("tr-TR").replace(/['’][a-zçğıöşü]+/g, "").replace(/[.,!?;:"'’()]/g, " ").replace(/\s+/g, " ").trim();
}

const NUM: Record<string, number> = {
  bir: 1, iki: 2, "üç": 3, uc: 3, "dört": 4, dort: 4, "beş": 5, bes: 5, "altı": 6, alti: 6, yedi: 7, sekiz: 8, dokuz: 9,
  on: 10, yirmi: 20, otuz: 30, "kırk": 40, kirk: 40, elli: 50, "altmış": 60, yetmiş: 70, seksen: 80, doksan: 90, "yüz": 100,
};

/** Kelime dizisinin sonundaki sayıyı okur: "on iki" → 12, "3" → 3. Sayı yoksa null. */
export function trailingNumber(words: string[]): number | null {
  let total = 0, found = false;
  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i] ?? "";
    if (/^\d+$/.test(w)) { if (found) break; total = Number(w); found = true; break; }
    const v = NUM[w];
    if (v === undefined) break;
    // yüz yalnızca başta çarpan değil, toplam olarak (ör. "yüz yirmi")
    total += v; found = true;
  }
  return found && total > 0 && total <= 500 ? total : null;
}

const KIND: { kind: ProductKind; re: RegExp }[] = [
  { kind: "bardak", re: /\bbardak( su(yu)?)?\b/ },
  { kind: "soda", re: /\b(sade soda|soda|maden suyu)\b/ },
  { kind: "damacana", re: /\bdamacana\b/ },
];
const CREATE = /\b(oluştur|olustur|kaydet|sipariş ver|siparis ver|gönder|gonder)\b/;

export function parseCommand(text: string, brands: string[] = []): Command {
  const t = normalizeTr(text);
  if (!t) return { intent: "unknown", text };
  if (/^(iptal|vazgeç|vazgec|baştan|bastan|temizle|sıfırla)( et)?$/.test(t) || /\b(iptal et|vazgeç)\b/.test(t)) return { intent: "cancel" };
  if (/^(evet|tamam|olur|onayla|onaylıyorum|doğru|dogru|evet seç|evet oluştur|evet kapat)$/.test(t)) return { intent: "yes" };
  if (/^(hayır|hayir|yok|değil|degil|yanlış|yanlis|hayır değil)$/.test(t)) return { intent: "no" };
  if (/\b(teslim(at)? (yapıldı|edildi|tamam)|siparişi kapat|siparisi kapat|teslim edildi olarak kapat)\b/.test(t)) return { intent: "close_order" };

  const fo = t.match(/^(.*?)\s*(siparişini|siparişlerini|siparişleri|siparisini|siparislerini)\s+(güncelle|guncelle|bul|göster|goster|aç|ac|kapat)$/);
  if (fo) return { intent: "find_orders", name: fo[1]?.trim() || null };
  if (/^açık siparişler(i)?( bul| göster)?$/.test(t)) return { intent: "find_orders", name: null };

  // Ürün komutu: "iki gürpınar damacana ve bir sade soda (oluştur)"
  if (KIND.some((k) => k.re.test(t))) {
    const items: ParsedItem[] = [];
    for (const seg of t.split(/\s+ve\s+|\s*,\s*/)) {
      const k = KIND.find((x) => x.re.test(seg));
      if (!k) continue;
      const before = seg.slice(0, seg.search(k.re)).trim();
      const brand = brands.find((b) => seg.includes(normalizeTr(b))) ?? null;
      const words = before.split(" ").filter((w) => w && !(brand && normalizeTr(brand).split(" ").includes(w)) && w !== "tane" && w !== "adet" && w !== "koli");
      items.push({ kind: k.kind, qty: trailingNumber(words), brand });
    }
    if (items.length) return { intent: "add_items", items, create: CREATE.test(t) };
  }

  const fc = t.match(/^(.*?)\s*(isimli |adlı |adli )?(müşterisini|müşteriyi|müşterisi|musterisini|musteriyi)\s*(bul|ara|seç|sec|getir)?$/)
    ?? t.match(/^(.*?)\s+(bul|ara)$/);
  if (fc && fc[1] && fc[1].trim().length >= 2) return { intent: "find_customer", name: fc[1].trim() };

  if (CREATE.test(t)) return { intent: "create" };
  return { intent: "unknown", text };
}

/** Ses tanıma güveni: tarayıcı 0 döndürürse bilinmiyor sayılır (onay adımları yine korur). */
export function lowConfidence(confidence: number | undefined): boolean {
  return confidence !== undefined && confidence > 0 && confidence < 0.55;
}
