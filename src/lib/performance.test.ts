import { describe, expect, it } from "vitest";
import { addMonthsISO, average, buildCustomPeriod, buildPeriod, bucketKeyOf, compare, fmt, istanbulNow, perBucket, pick, profitSummary, sum, totalsBy, unitsOf, type PerfLine } from "./performance";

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
    expect(bucketKeyOf("2026-12-03", "week")).toBe("2026-11-30");
  });
});

describe("seriler ve özetler", () => {
  const p = buildPeriod("gun", "2026-12-04T10:00:00");
  const L = (o: Partial<PerfLine>): PerfLine => ({ bucket: "2026-12-03", dealer_id: null, grp: "damacana", brand: "Gürpınar", product_id: "p1", product: "DM", unit: "Damacana", qty: 0, revenue: 0, ...o });
  const lines: PerfLine[] = [
    L({ qty: 3, revenue: 300 }), L({ brand: "Fuska", product_id: "p2", qty: 1, revenue: 110 }),
    L({ grp: "pet", unit: "Şişe", product_id: "p3", qty: 48, revenue: 240, bucket: "2026-12-04" }),
    L({ grp: "pet", unit: "Bidon", product_id: "p4", qty: 2, revenue: 90, bucket: "2026-12-04" }),
    L({ grp: "pet", unit: "Şişe", product_id: "p3", qty: -24, revenue: -120, bucket: "2026-12-04" }),
  ];
  it("birimler karışmaz: miktarda yalnız seçili birim, ciroda tüm birimler", () => {
    expect(unitsOf(lines, "pet")).toEqual(["Şişe", "Bidon"]);
    expect(sum(pick(lines, { grp: "pet", unit: "Şişe", metric: "qty" }), "qty")).toBe(24);
    expect(sum(pick(lines, { grp: "pet", unit: "Şişe", metric: "rev" }), "rev")).toBe(210);
  });
  it("dönem değerleri toplamla aynı; iade eksi olarak düşer", () => {
    const sel = pick(lines, { grp: "damacana", unit: "Damacana", metric: "qty" });
    expect(perBucket(sel, p.buckets, "qty")[5]).toBe(4);
    expect(perBucket(sel, p.buckets, "qty").reduce((a, b) => a + b, 0)).toBe(sum(sel, "qty"));
  });
  it("marka payları", () => {
    expect(totalsBy(pick(lines, { grp: "damacana", unit: "Damacana", metric: "qty" }), (l) => l.brand, "qty")).toEqual([{ key: "Gürpınar", value: 3 }, { key: "Fuska", value: 1 }]);
  });
  it("brüt kâr ve marj; maliyeti eksik ürünler listelenir; ciro yoksa marj yok", () => {
    const s = profitSummary([
      { bucket: "2026-12-03", dealer_id: null, grp: "damacana", revenue: 1000, cogs: 700, missing_lines: 0, missing_products: [] },
      { bucket: "2026-12-04", dealer_id: null, grp: "diger", revenue: 200, cogs: 0, missing_lines: 2, missing_products: ["Tutamaç"] },
    ]);
    expect(s).toEqual({ revenue: 1200, cogs: 700, gross: 500, margin: 41.7, missingLines: 2, missingProducts: ["Tutamaç"] });
    expect(profitSummary([]).margin).toBeNull();
  });
  it("kompakt biçim", () => {
    expect(fmt(38000, "rev")).toBe("₺38.000");
    expect(fmt(1284, "qty", "Damacana")).toBe("1.284 damacana");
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

describe("özel tarih aralığı", () => {
  it("dönem türü aralığa göre; önceki dönem hemen öncesindeki eşit aralık", () => {
    const p = buildCustomPeriod("2026-11-01", "2026-11-10", "2026-12-04T10:00:00")!;
    expect(p.bucket).toBe("day");
    expect(p.buckets).toHaveLength(10);
    expect(p.buckets.some((b) => b.partial)).toBe(false);
    expect(p.to).toBe("2026-11-11T00:00:00+03:00");
    expect(p.prevFrom).toBe("2026-10-22T00:00:00+03:00");
    expect(p.prevTo).toBe("2026-11-01T00:00:00+03:00");
    expect(buildCustomPeriod("2026-09-01", "2026-11-30", "2026-12-04T10:00:00")!.bucket).toBe("week");
    expect(buildCustomPeriod("2026-01-01", "2026-11-30", "2026-12-04T10:00:00")!.bucket).toBe("month");
  });
  it("bugün biten aralıkta son dönem devam ediyor ve önceki dönem aynı geçen süre", () => {
    const p = buildCustomPeriod("2026-12-01", "2026-12-04", "2026-12-04T10:00:00")!;
    expect(p.buckets.at(-1)!.partial).toBe(true);
    expect(p.prevTo).toBe("2026-11-30T10:00:00+03:00");
  });
  it("geçersiz aralık reddedilir", () => {
    expect(buildCustomPeriod("2026-12-05", "2026-12-01", "2026-12-04T10:00:00")).toBeNull();
    expect(buildCustomPeriod("2026-12-01", "2026-12-09", "2026-12-04T10:00:00")).toBeNull();
    expect(buildCustomPeriod("2025-01-01", "2026-12-01", "2026-12-04T10:00:00")).toBeNull();
    expect(buildCustomPeriod("x", "2026-12-01", "2026-12-04T10:00:00")).toBeNull();
  });
});
