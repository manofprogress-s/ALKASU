import type { Permission } from "@/lib/roles";

export interface NavItem {
  href: string;
  label: string;
  icon: string;
  perm?: Permission;
  mobile?: boolean; // alt çubukta göster
}

export const NAV: NavItem[] = [
  { href: "/", label: "Ana sayfa", icon: "home", mobile: true },
  { href: "/satis", label: "Satış", icon: "cart", perm: "sell", mobile: true },
  { href: "/siparisler", label: "Siparişler", icon: "orders", perm: "orders", mobile: true },
  { href: "/musterilerim", label: "Müşterilerim", icon: "users", perm: "dealerCustomers", mobile: true },
  { href: "/rota", label: "Rota", icon: "route", perm: "routes", mobile: true },
  { href: "/hesabim", label: "Hesabım", icon: "account", perm: "myAccount", mobile: true },
  { href: "/satislar", label: "Satışlar", icon: "receipt", perm: "viewSales" },
  { href: "/bayi-performans", label: "Bayi performansı", icon: "trend", perm: "dealerPerformance" },
  { href: "/stok", label: "Stok", icon: "boxes", perm: "catalog", mobile: true },
  { href: "/musteriler", label: "Müşteriler", icon: "users", perm: "customers", mobile: true },
  { href: "/mal-kabul", label: "Mal kabul", icon: "truck", perm: "receiveGoods" },
  { href: "/tedarikciler", label: "Tedarikçiler", icon: "factory", perm: "receiveGoods" },
  { href: "/urunler", label: "Ürünler", icon: "tag", perm: "catalog" },
  { href: "/faturalar", label: "Faturalar", icon: "account", perm: "invoices" },
  { href: "/kasa", label: "Kasa", icon: "wallet", perm: "cash" },
  { href: "/giderler", label: "Giderler", icon: "expense", perm: "expenses" },
  { href: "/raporlar", label: "Raporlar", icon: "chart", perm: "reports" },
  { href: "/ayarlar", label: "Ayarlar", icon: "settings", perm: "users" },
];
