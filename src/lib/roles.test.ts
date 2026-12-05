import { describe, expect, it } from "vitest";
import { can, canAccess, PERMISSIONS, type Permission } from "./roles";
import { NAV } from "@/components/shell/nav";

const HUSEYIN = ["kasa", "raporlar"];
const visible = (role: Parameters<typeof can>[0], blocked: string[]) =>
  NAV.filter((n) => !n.perm || canAccess(role, blocked, n.perm)).map((n) => n.label);

describe("kişiye özel kapalı alanlar (Y-14)", () => {
  it("Kasa ve Raporlar kapalıysa yalnızca bu iki menü ve ilgili yetkiler kapanır", () => {
    expect(canAccess("yonetici", HUSEYIN, "cash")).toBe(false);
    expect(canAccess("yonetici", HUSEYIN, "reports")).toBe(false);
    expect(canAccess("yonetici", HUSEYIN, "profit")).toBe(false);
    // Diğer tüm yetkiler role göre aynı kalır (daraltma yok)
    for (const p of Object.keys(PERMISSIONS) as Permission[]) {
      if (p === "cash" || p === "reports" || p === "profit") continue;
      expect(canAccess("sevkiyat", HUSEYIN, p)).toBe(can("sevkiyat", p));
      expect(canAccess("yonetici", HUSEYIN, p)).toBe(can("yonetici", p));
    }
  });

  it("sevkiyat menüsü kısıttan önce ve sonra aynı (Kasa/Raporlar zaten yoktu)", () => {
    expect(visible("sevkiyat", HUSEYIN)).toEqual(visible("sevkiyat", []));
    expect(visible("sevkiyat", HUSEYIN)).not.toContain("Kasa");
    expect(visible("sevkiyat", HUSEYIN)).not.toContain("Raporlar");
  });

  it("kısıtı olmayan kullanıcılar etkilenmez", () => {
    expect(visible("yonetici", [])).toContain("Kasa");
    expect(visible("yonetici", [])).toContain("Raporlar");
    expect(visible("yonetici", HUSEYIN).filter((l) => l !== "Kasa" && l !== "Raporlar")).toEqual(
      visible("yonetici", []).filter((l) => l !== "Kasa" && l !== "Raporlar"),
    );
  });
});

describe("performans panoları yetkisi (D-131)", () => {
  it("sevkiyat satış performansını görür, finansı ve bayi sekmesini görmez", () => {
    expect(canAccess("sevkiyat", HUSEYIN, "salesPerformance")).toBe(true);
    expect(canAccess("sevkiyat", HUSEYIN, "profit")).toBe(false);
    expect(canAccess("sevkiyat", HUSEYIN, "dealerPerformance")).toBe(false);
  });
  it("bayi sekmesi kişiye özel yetkiyle açılır; finans yetkiyle açılmaz; bayi/müşteri hesabına açılmaz", () => {
    expect(canAccess("sevkiyat", HUSEYIN, "dealerPerformance", ["bayi_performans"])).toBe(true);
    expect(canAccess("sevkiyat", HUSEYIN, "profit", ["bayi_performans"])).toBe(false);
    expect(canAccess("bayi", [], "dealerPerformance", ["bayi_performans"])).toBe(false);
    expect(canAccess("yonetici", [], "dealerPerformance")).toBe(true);
  });
});
