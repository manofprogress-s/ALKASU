import { priceFor, type CatalogUnit } from "@/lib/catalog";
import type { PriceList } from "@/lib/roles";
import { normalizeTr, type ProductKind } from "@/lib/voice-command";

/** Hızlı sipariş ürün seçeneği (B-22): marka/ambalaj/fiyat mevcut ürün verisinden */
export interface QuickOption {
  kind: ProductKind;
  productId: string;
  unitId: string;
  label: string;
  unitName: string;
  brand: string | null;
  price: number | null;
}
interface P { id: string; name: string; deposit: number | null; shopBrand: string | null; isContainer?: boolean; units: CatalogUnit[] }

export const KIND_LABEL: Record<ProductKind, string> = { damacana: "Damacana", bardak: "Bardak su", soda: "Sade soda" };

export function kindOf(p: P): ProductKind | null {
  if (p.isContainer) return null;
  const n = normalizeTr(p.name);
  if (/damacana/.test(n) && p.deposit !== null) return "damacana";
  if (/bardak su/.test(n)) return "bardak";
  if (/sade/.test(n) && /(soda|maden)/.test(n)) return "soda";
  return null;
}

/** Bir türün seçenekleri: ürünün satış birimleri (müşterinin fiyat listesine göre). Fiyatsız birim de döner (uyarı için). */
export function quickOptions(products: P[], list: PriceList, special: Record<string, number>): QuickOption[] {
  const out: QuickOption[] = [];
  for (const p of products) {
    const kind = kindOf(p);
    if (!kind) continue;
    const priced = p.units.filter((u) => priceFor(u, list, special) !== null);
    const units = priced.length ? priced : p.units.filter((u) => u.isBase).slice(0, 1);
    for (const u of units) {
      out.push({ kind, productId: p.id, unitId: u.id, label: p.name, unitName: u.name, brand: p.shopBrand, price: priceFor(u, list, special) });
    }
  }
  return out;
}

/** Sesle söylenen ürünü seçeneğe çevirir. Belirsizse null (tahmin edilmez). */
export function resolveOption(options: QuickOption[], kind: ProductKind, brand: string | null, brandPref: string | null): QuickOption | null {
  const ofKind = options.filter((o) => o.kind === kind && o.price !== null);
  const by = (b: string | null) => (b ? ofKind.filter((o) => normalizeTr(`${o.brand ?? ""} ${o.label}`).includes(normalizeTr(b))) : []);
  if (brand) { const m = by(brand); return m.length === 1 ? m[0]! : null; }
  if (ofKind.length === 1) return ofKind[0]!;
  const pref = by(brandPref);
  return pref.length === 1 ? pref[0]! : null;
}

/** Sipariş özetinin okunacak metni */
export function summaryText(customer: string, address: string | null, lines: { qty: number; label: string; unitName: string }[], total: number): string {
  const items = lines.map((l) => `${l.qty} ${l.unitName.toLocaleLowerCase("tr-TR")} ${l.label}`).join(", ");
  return `${customer}${address ? `, adres ${address}` : ""}. ${items}. Toplam ${Math.round(total)} lira.`;
}
