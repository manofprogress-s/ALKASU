import { describe, expect, it } from "vitest";
import { addMonthsISO, average, buildBlocks, buildPeriod, bucketKeyOf, compare, istanbulNow, type PerfRow } from "./dealer-performance";

describe("dönemler (İstanbul yerel saati)", () => {
  it("son 7 gün: bugün dahil 7 gün, son gün devam ediyor; önceki dönem aynı geçen süre", () => {
    const p = buildPeriod("gun", "2026-12-04T18:45:10");
    expect(p.buckets.map((b) => b.key)).toEqual(["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(p.buckets.at(-1)!.partial).toBe(true);
    expect(p.from).toBe("2026-11-28T00:00:00+03:00");
    expect(p.to).toBe("2026-12-04T18:45:10+03:00");
    expect(p.prevFrom).toBe("2026-11-21T00:00:00+03:00");
    expect(p.prevTo).toBe("2026-11-27T18:45:10+03:00");
  });
  it("son 4 hafta: pazartesi başlangıçlı 4 hafta, içinde bulunulan hafta dahil", () => {
    const p = buildPeriod("hafta", "2026-12-04T09:00:00");   // Cuma
    expect(p.buckets.map((b) => b.key)).toEqual(["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"]);
    expect(p.buckets[3]!.label).toBe("30.11–06.12");
    expect(p.prevFrom).toBe("2026-10-12T00:00:00+03:00");
    expect(p.prevTo).toBe("2026-11-06T09:00:00+03:00");
  });
  it("son 6 ay: yıl geçişi doğru; önceki dönem 6 ay geri", () => {
    const p = buildPeriod("ay", "2027-02-10T12:00:00");
    expect(p.buckets.map((b) => b.key)).toEqual(["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
    expect(p.buckets[5]!.label).toBe("Şub 27");
    expect(p.prevFrom).toBe("2026-03-01T00:00:00+03:00");
    expect(p.prevTo).toBe("2026-08-10T12:00:00+03:00");
  });
  it("ay kaydırmada ay sonu kısılır", () => {
    expect(addMonthsISO("2026-08-31", -6)).toBe("2026-02-28");
    expect(addMonthsISO("2026-03-31", -1)).toBe("2026-02-28");
  });
  it("gece yarısına yakın an yerel güne yazılır (UTC 21:30 → ertesi gün)", () => {
    expect(istanbulNow(new Date("2026-12-02T21:30:00Z")).slice(0, 10)).toBe("2026-12-03");
    expect(bucketKeyOf("2026-12-03", "hafta")).toBe("2026-11-30");
  });
});

describe("seriler ve özetler", () => {
  const p = buildPeriod("gun", "2026-12-04T10:00:00");
  const dealers = [{ id: "b1", name: "Sağlam" }, { id: "b2", name: "Yıldız" }];
  const rows: PerfRow[] = [
    { dealer_id: "b1", bucket: "2026-12-03", grp: "damacana", unit: "Damacana", qty: 3 },
    { dealer_id: "b2", bucket: "2026-12-03", grp: "damacana", unit: "Damacana", qty: 5 },
    { dealer_id: "b1", bucket: "2026-12-04", grp: "pet", unit: "Şişe", qty: 24 },
    { dealer_id: "b1", bucket: "2026-12-04", grp: "pet", unit: "Bidon", qty: 2 },
  ];
  it("birimler karışmaz: PET'te şişe ve bidon ayrı blok", () => {
    const bl = buildBlocks(rows, p.buckets, dealers, true);
    expect(bl.map((b) => `${b.grp}:${b.unit}:${b.total}`)).toEqual(["damacana:Damacana:8", "pet:Bidon:2", "pet:Şişe:24"]);
  });
  it("tüm bayilerde bayi başına seri, tek bayide tek seri; toplam grafikle aynı", () => {
    const all = buildBlocks(rows, p.buckets, dealers, true)[0]!;
    expect(all.series.map((s) => [s.label, s.values[5]])).toEqual([["Sağlam", 3], ["Yıldız", 5]]);
    expect(all.bucketTotals[5]).toBe(8);
    const one = buildBlocks(rows.filter((r) => r.dealer_id === "b1"), p.buckets, dealers, false)[0]!;
    expect(one.series).toHaveLength(1);
    expect(one.total).toBe(3);
  });
  it("dönem dışı satır grafiğe ve toplama girmez", () => {
    const bl = buildBlocks([{ dealer_id: "b1", bucket: "2026-11-01", grp: "soda", unit: "Şişe", qty: 9 }], p.buckets, dealers, false);
    expect(bl[0]!.total).toBe(0);
  });
  it("ortalama: devam eden dönem ve veri başlamadan önceki dönemler hariç", () => {
    const vals = [0, 0, 0, 0, 0, 6, 100];
    expect(average(vals, p.buckets, "2026-12-02")).toEqual({ avg: 3, n: 2 });
    expect(average(vals, p.buckets, null)).toEqual({ avg: 1, n: 6 });
  });
  it("karşılaştırma: önceki dönem verisi eksikse ya da 0 ise yanıltıcı yüzde yok", () => {
    expect(compare(10, 5, "2026-11-21T00:00:00+03:00", "2026-11-23T10:00:00+03:00").pct).toBeNull();
    expect(compare(10, 0, "2026-11-21T00:00:00+03:00", "2026-01-01T00:00:00+03:00")).toEqual({ pct: null, note: "Önceki dönemde satış yok (yüzde hesaplanmaz)" });
    expect(compare(15, 10, "2026-11-21T00:00:00+03:00", "2026-01-01T00:00:00+03:00").pct).toBe(50);
    expect(compare(5, 10, "2026-11-21T00:00:00+03:00", null).pct).toBeNull();
  });
});
