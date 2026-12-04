import { describe, expect, it } from "vitest";
import { backTarget, navPop, navPush, type NavEntry } from "./nav-history";

const e = (url: string): NavEntry => ({ path: url.split("?")[0]!, url });
const build = (...urls: string[]) => urls.reduce<NavEntry[]>((s, u) => navPush(s, e(u)), []);

describe("uygulama içi geri dönüş (N-01)", () => {
  it("aynı ekranda filtre değişince yeni kayıt açılmaz, adres güncellenir", () => {
    const s = build("/satislar", "/satislar?q=fuska", "/satislar?q=fuska&tur=kurumsal");
    expect(s).toEqual([e("/satislar?q=fuska&tur=kurumsal")]);
  });

  it("listeden detaya girince geri tarayıcı geçmişiyle döner (filtre korunur)", () => {
    const s = build("/satislar?q=fuska", "/satislar/abc");
    expect(backTarget(s, "/satislar/abc", "/satislar")).toEqual({ kind: "history" });
  });

  it("doğrudan bağlantıyla açılan ekranda sabit üst ekrana gider", () => {
    expect(backTarget(build("/satislar/abc"), "/satislar/abc", "/satislar")).toEqual({ kind: "push", url: "/satislar" });
    expect(backTarget([], "/satislar/abc", "/satislar")).toEqual({ kind: "push", url: "/satislar" });
  });

  it("düzenleyip kaydettikten sonra geri, düzenleme ekranına değil listeye döner", () => {
    const s = build("/siparisler?durum=acik", "/siparisler/x", "/siparisler/x/duzenle", "/siparisler/x");
    expect(backTarget(s, "/siparisler/x", "/siparisler")).toEqual({ kind: "push", url: "/siparisler?durum=acik" });
  });

  it("yeni kayıt formundan sonra geri, boş forma değil listeye döner", () => {
    const s = build("/siparisler?gun=bugun", "/siparisler/yeni", "/siparisler/y");
    expect(backTarget(s, "/siparisler/y", "/siparisler")).toEqual({ kind: "push", url: "/siparisler?gun=bugun" });
  });

  it("tarayıcı geri tuşu yığından düşer; uygulama geri butonu aynı geçmişi kullanır", () => {
    let s = build("/musteriler?q=ali", "/musteriler/m1", "/musteriler/m1/fiyatlar");
    s = navPop(s, e("/musteriler/m1"));
    expect(s.map((x) => x.path)).toEqual(["/musteriler", "/musteriler/m1"]);
    expect(backTarget(s, "/musteriler/m1", "/musteriler")).toEqual({ kind: "history" });
  });

  it("başka bir ana ekrandan gelindiyse oraya döner (gereksiz yere ana menüye gitmez)", () => {
    const s = build("/stok?durum=uyari", "/stok/p1");
    expect(backTarget(s, "/stok/p1", "/stok")).toEqual({ kind: "history" });
  });
});
