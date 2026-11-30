import { describe, expect, it } from "vitest";
import type { CatalogUnit } from "./catalog";
import { quickOptions, resolveOption, summaryText } from "./quick-order";

const u = (id: string, name: string, price: number | null, isBase = true): CatalogUnit => ({ id, name, factor: 1, price, listPrices: {}, isBase });
const products = [
  { id: "gp", name: "Gürpınar 19 L Damacana", deposit: 100, shopBrand: "Gürpınar", units: [u("gp-d", "Damacana", 80)] },
  { id: "fs", name: "Fuska 19 L Damacana", deposit: 100, shopBrand: "Fuska", units: [u("fs-d", "Damacana", 80)] },
  { id: "bk", name: "Gürpınar Boş Damacana", deposit: null, shopBrand: "Gürpınar", isContainer: true, units: [u("bk-a", "Adet", null)] },
  { id: "bs", name: "Gürpınar Bardak Su", deposit: null, shopBrand: "Gürpınar", units: [u("bs-b", "Bardak", null), u("bs-k", "Koli", 100, false)] },
  { id: "sd", name: "Beypazarı Maden Suyu Sade", deposit: null, shopBrand: "Beypazarı", units: [u("sd-k", "Koli", 240)] },
  { id: "x", name: "Pompa", deposit: null, shopBrand: null, units: [u("x-a", "Adet", 160)] },
];

describe("hızlı sipariş seçenekleri (B-22)", () => {
  const opts = quickOptions(products, "perakende", {});
  it("damacana, bardak su, sade soda; boş kap ve ilgisiz ürün hariç; fiyatlı birimler", () => {
    expect(opts.map((o) => o.unitId)).toEqual(["gp-d", "fs-d", "bs-k", "sd-k"]);
  });
  it("marka söylenirse ya da müşterinin tercihi varsa seçer; belirsizse seçmez", () => {
    expect(resolveOption(opts, "damacana", "Fuska", null)?.unitId).toBe("fs-d");
    expect(resolveOption(opts, "damacana", null, "Gürpınar")?.unitId).toBe("gp-d");
    expect(resolveOption(opts, "damacana", null, null)).toBeNull();
    expect(resolveOption(opts, "soda", null, null)?.unitId).toBe("sd-k");
  });
  it("fiyatı tanımsız ürün seçilmez", () => {
    const noPrice = quickOptions([{ ...products[4]!, units: [u("sd-k", "Koli", null)] }], "perakende", {});
    expect(noPrice[0]?.price).toBeNull();
    expect(resolveOption(noPrice, "soda", null, null)).toBeNull();
  });
  it("özet metni", () => {
    expect(summaryText("Özlem Civelek", "Uzunbey", [{ qty: 2, label: "Gürpınar 19 L Damacana", unitName: "Damacana" }], 240))
      .toBe("Özlem Civelek, adres Uzunbey. 2 damacana Gürpınar 19 L Damacana. Toplam 240 lira.");
  });
});
