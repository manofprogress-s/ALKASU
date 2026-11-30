import { describe, expect, it } from "vitest";
import { lowConfidence, parseCommand, trailingNumber } from "./voice-command";

const brands = ["Gürpınar", "Fuska", "Kızılay"];

describe("sesli komut (B-24)", () => {
  it("müşteri bulma", () => {
    expect(parseCommand("Özlem Civelek müşterisini bul.", brands)).toEqual({ intent: "find_customer", name: "özlem civelek" });
    expect(parseCommand("Ahmet Yılmaz'ı ara", brands)).toEqual({ intent: "find_customer", name: "ahmet yılmaz" });
  });
  it("evet / hayır / iptal", () => {
    expect(parseCommand("Evet").intent).toBe("yes");
    expect(parseCommand("hayır").intent).toBe("no");
    expect(parseCommand("vazgeç").intent).toBe("cancel");
  });
  it("ürün ve adet; oluştur bayrağı", () => {
    expect(parseCommand("İki damacana siparişi oluştur", brands)).toEqual({ intent: "add_items", create: true, items: [{ kind: "damacana", qty: 2, brand: null }] });
    expect(parseCommand("on iki gürpınar damacana ve bir sade soda", brands)).toEqual({
      intent: "add_items", create: false,
      items: [{ kind: "damacana", qty: 12, brand: "Gürpınar" }, { kind: "soda", qty: 1, brand: null }],
    });
    expect(parseCommand("3 koli bardak su", brands)).toEqual({ intent: "add_items", create: false, items: [{ kind: "bardak", qty: 3, brand: null }] });
  });
  it("adet söylenmezse tahmin etmez", () => {
    expect(parseCommand("damacana ekle", brands)).toEqual({ intent: "add_items", create: false, items: [{ kind: "damacana", qty: null, brand: null }] });
  });
  it("açık sipariş bulma ve kapatma", () => {
    expect(parseCommand("Özlem Civelek siparişini güncelle")).toEqual({ intent: "find_orders", name: "özlem civelek" });
    expect(parseCommand("Teslimat yapıldı, siparişi kapat").intent).toBe("close_order");
  });
  it("anlaşılmayan komut", () => {
    expect(parseCommand("hava nasıl").intent).toBe("unknown");
  });
  it("sayılar ve güven", () => {
    expect(trailingNumber(["yirmi", "beş"])).toBe(25);
    expect(trailingNumber(["lütfen"])).toBeNull();
    expect(lowConfidence(0.3)).toBe(true);
    expect(lowConfidence(0)).toBe(false);
    expect(lowConfidence(0.9)).toBe(false);
  });
});
