export type Role = "yonetici" | "satis" | "depo" | "sevkiyat" | "izleyici" | "bayi" | "musteri";

export const ROLE_LABELS: Record<Role, string> = {
  yonetici: "Yönetici",
  satis: "Satış personeli",
  depo: "Depo personeli",
  sevkiyat: "Sevkiyat / depo yöneticisi",
  izleyici: "İzleyici",
  bayi: "Bayi",
  musteri: "Müşteri",
};

export const ROLES = Object.keys(ROLE_LABELS) as Role[];
/** Ayarlar'dan oluşturulabilen roller; müşteri kendisi kayıt olur (D-052). */
export const ASSIGNABLE_ROLES = ROLES.filter((r) => r !== "musteri");

// BUSINESS_RULES §12, §18 — arayüz tarafı. Asıl kontrol veritabanındadır (Y-01).
// Sevkiyat rolü depo + satış yetkilerinin tümünü kapsar (R-06).
export const PERMISSIONS = {
  sell: ["yonetici", "satis", "sevkiyat"],
  viewSales: ["yonetici", "satis", "sevkiyat"],
  cancelReturn: ["yonetici"],
  customers: ["yonetici", "satis", "sevkiyat"],
  creditLimit: ["yonetici"],
  productEdit: ["yonetici"],
  viewCost: ["yonetici"],
  catalog: ["yonetici", "satis", "depo", "sevkiyat", "izleyici"],
  receiveGoods: ["yonetici", "depo", "sevkiyat"],
  approveCosts: ["yonetici"],
  waste: ["yonetici", "depo", "sevkiyat"],
  count: ["yonetici", "depo", "sevkiyat"],
  approveCount: ["yonetici"],
  cash: ["yonetici"],
  expenses: ["yonetici", "satis", "depo", "sevkiyat"], // K-11: personel gider girer, yalnızca kendi girdiğini görür
  profit: ["yonetici"], // GG-01: gelir-gider ve kâr yalnızca yönetici
  reports: ["yonetici"], // G-18: kâr ve dönemsel raporlar yalnızca yönetici
  users: ["yonetici"],
  audit: ["yonetici"],
  orders: ["yonetici", "satis", "sevkiyat", "bayi", "musteri"],
  approveOrders: ["yonetici", "satis", "sevkiyat"],
  routes: ["yonetici", "satis", "sevkiyat", "bayi"],
  orderAssign: ["yonetici", "satis", "sevkiyat"],
  salesPerformance: ["yonetici", "sevkiyat"],   // D-131: genel satış performansı (miktar + ciro); finans katmanı "profit"
  dealerPerformance: ["yonetici"],               // D-131: bayi karşılaştırması; personele kişiye özel "bayi_performans" yetkisiyle açılır
  deliver: ["yonetici", "satis", "sevkiyat"],
  myAccount: ["bayi", "musteri"],
  dealerCustomers: ["bayi"],
  invoices: ["yonetici"], // F-21: fatura hazırlama yalnızca yönetici (Logo bağlantısı kurulana kadar)
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | null | undefined, p: Permission): boolean {
  return !!role && (PERMISSIONS[p] as readonly Role[]).includes(role);
}

/** Y-14: kişiye özel kapatılabilen alanlar (memberships.blocked_areas). Rolden bağımsızdır. */
export type Area = "kasa" | "raporlar";
export const PERMISSION_AREA: Partial<Record<Permission, Area>> = { cash: "kasa", reports: "raporlar", profit: "raporlar" };

/** Rol dışında kişiye özel yetkiyle (member_grants) açılabilen izinler; aynı kural veritabanında da var */
export const PERMISSION_GRANT: Partial<Record<Permission, string>> = { dealerPerformance: "bayi_performans" };

/** Rol yetkisi + kişiye özel yetki + kişiye özel kapalı alan birlikte: menü, sayfa ve bağlantılar bununla karar verir. */
export function canAccess(role: Role | null | undefined, blocked: readonly string[] | null | undefined, p: Permission, grants?: readonly string[]): boolean {
  const area = PERMISSION_AREA[p];
  const g = PERMISSION_GRANT[p];
  const staff = role !== "bayi" && role !== "musteri";
  return (can(role, p) || (!!role && staff && !!g && !!grants?.includes(g))) && !(area && blocked?.includes(area));
}

export const PRICE_LISTS = { perakende: "Gel al", bayi: "Bayi", palet: "Palet", kurumsal: "Kurumsal", ev: "Eve teslim" } as const;
/** Müşteri kartında seçilebilen listeler ("Eve teslim" kart listesi değil; ev müşterisinin siparişlerinde otomatik, F-14) */
export const CUSTOMER_PRICE_LISTS = ["perakende", "kurumsal", "bayi", "palet"] as const;
export type PriceList = keyof typeof PRICE_LISTS;

export const CHANNELS = { perakende: "Ev müşterisi", kurumsal: "Kurumsal", bayi: "Bayi" } as const;
export type Channel = keyof typeof CHANNELS;
