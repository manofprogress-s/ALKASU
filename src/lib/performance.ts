// Performans panoları (D-130, D-131): dönemler, seriler, özetler. Saf fonksiyonlar (birim testli). Veri sunucuda
// sales_performance / sales_profit RPC'lerinden gelir; bir panodaki tüm rakamlar aynı satırlardan üretilir.
import { addDaysISO } from "./format";

export type View = "gun" | "hafta" | "ay" | "ozel";
export type Group = "damacana" | "pet" | "soda" | "diger";
export interface PerfLine { bucket: string; dealer_id: string | null; grp: Group; brand: string; product_id: string; product: string; unit: string; qty: number; revenue: number }
export interface ProfitLine { bucket: string; dealer_id: string | null; grp: Group; revenue: number; cogs: number; missing_lines: number; missing_products: string[] }
export interface Bucket { key: string; label: string; sub: string; partial: boolean }
export interface Period {
  view: View;
  bucket: "day" | "week" | "month";
  buckets: Bucket[];
  from: string;      // ilk dönemin başı (İstanbul 00:00)
  to: string;        // şimdi
  prevFrom: string;  // önceki eşdeğer dönem: aynı uzunlukta, aynı geçen süreyle
  prevTo: string;
  prevLabel: string;
  label: string;
}

export const GROUPS: { key: Group; label: string }[] = [
  { key: "damacana", label: "Damacana" },
  { key: "pet", label: "PET su" },
  { key: "soda", label: "Soda" },
  { key: "diger", label: "Diğer" },
];
export const VIEWS: { key: View; label: string; per: string }[] = [
  { key: "gun", label: "Son 7 gün", per: "gün" },
  { key: "hafta", label: "Son 4 hafta", per: "hafta" },
  { key: "ay", label: "Son 6 ay", per: "ay" },
];
export const VIEW_SHORT: Record<Exclude<View, "ozel">, string> = { gun: "7 gün", hafta: "4 hafta", ay: "6 ay" };
/** Bayi renkleri (tüm bayiler görünümünde seri ayrımı) */
export const DEALER_COLORS = ["#0a6fb8", "#e8590c", "#2f9e44", "#7048e8", "#0c8599", "#c2255c"];

const TZ = "+03:00"; // Türkiye 2016'dan beri sabit UTC+3 (uygulamanın diğer tarih sorgularıyla aynı)
const DAYS = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"];
const MONTHS = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
const dm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const dmy = (iso: string) => `${dm(iso)}.${iso.slice(0, 4)}`;
const weekday = (iso: string) => DAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()]!;
export const parseView = (v: string | undefined): Exclude<View, "ozel"> => (v === "hafta" || v === "ay" ? v : "gun");

function mondayOf(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return addDaysISO(iso, -((d + 6) % 7));
}
/** "YYYY-MM-DD" + n ay (gün sonu taşarsa ayın son gününe kısılır) */
export function addMonthsISO(iso: string, n: number): string {
  const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)) - 1 + n, d = Number(iso.slice(8, 10));
  const ny = y + Math.floor(m / 12), nm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** now: İstanbul yerel zamanı "YYYY-MM-DDTHH:mm:ss" */
export function buildPeriod(view: Exclude<View, "ozel">, now: string): Period {
  const today = now.slice(0, 10), time = now.slice(11, 19) || "00:00:00";
  const buckets: Bucket[] = [];
  let first: string, prevFrom: string, prevTo: string, bucket: Period["bucket"];
  if (view === "gun") {
    bucket = "day";
    for (let i = 6; i >= 0; i--) {
      const d = addDaysISO(today, -i);
      buckets.push({ key: d, label: dm(d), sub: weekday(d), partial: i === 0 });
    }
    first = buckets[0]!.key;
    prevFrom = addDaysISO(first, -7); prevTo = `${addDaysISO(today, -7)}T${time}`;
  } else if (view === "hafta") {
    bucket = "week";
    const mon = mondayOf(today);
    for (let i = 3; i >= 0; i--) {
      const s = addDaysISO(mon, -7 * i);
      buckets.push({ key: s, label: `${dm(s)}–${dm(addDaysISO(s, 6))}`, sub: i === 0 ? "bu hafta" : `${i} hafta önce`, partial: i === 0 });
    }
    first = buckets[0]!.key;
    prevFrom = addDaysISO(first, -28); prevTo = `${addDaysISO(today, -28)}T${time}`;
  } else {
    bucket = "month";
    const m0 = `${today.slice(0, 7)}-01`;
    for (let i = 5; i >= 0; i--) {
      const s = addMonthsISO(m0, -i);
      buckets.push({ key: s, label: `${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(2, 4)}`, sub: i === 0 ? "bu ay" : "", partial: i === 0 });
    }
    first = buckets[0]!.key;
    prevFrom = addMonthsISO(first, -6); prevTo = `${addMonthsISO(today, -6)}T${time}`;
  }
  return {
    view, bucket, buckets,
    from: `${first}T00:00:00${TZ}`, to: `${today}T${time}${TZ}`,
    prevFrom: `${prevFrom}T00:00:00${TZ}`, prevTo: `${prevTo}${TZ}`,
    label: `${dmy(first)} – ${dmy(today)} (bugün dahil, devam ediyor)`,
    prevLabel: `${dmy(prevFrom)} – ${dmy(prevTo.slice(0, 10))} ${prevTo.slice(11, 16)}`,
  };
}

/** İstanbul yerel "şimdi" (sunucu saat diliminden bağımsız) */
export function istanbulNow(d: Date = new Date()): string {
  return new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 19);
}

export const unitLabel = (u: string) => u.toLocaleLowerCase("tr-TR");

/** Önceki dönemle karşılaştırma: veri önceki dönemin başından önce başlamıyorsa ya da önceki toplam 0 ise yüzde yok */
export function compare(cur: number, prev: number, prevFrom: string, firstAt: string | null): { pct: number | null; note: string } {
  if (!firstAt || new Date(firstAt).getTime() > new Date(prevFrom).getTime()) {
    return { pct: null, note: firstAt ? `Önceki dönem verisi eksik (kayıtlar ${dmy(isoDate(firstAt))} başlıyor)` : "Kayıt yok" };
  }
  if (prev === 0) return { pct: null, note: cur > 0 ? "Önceki dönemde satış yok (yüzde hesaplanmaz)" : "İki dönemde de satış yok" };
  const pct = Math.round(((cur - prev) / prev) * 1000) / 10;
  return { pct, note: `Önceki dönem: ${NUM.format(prev)}` };
}

/** Ortalama: yalnızca tamamlanmış ve verinin başladığı dönemden sonraki dönemler (devam eden dönem hariç) */
export function average(values: number[], buckets: Bucket[], firstBucketKey: string | null): { avg: number | null; n: number } {
  let s = 0, n = 0;
  buckets.forEach((b, i) => {
    if (b.partial) return;
    if (firstBucketKey && b.key < firstBucketKey) return;
    s += values[i]!; n++;
  });
  return n ? { avg: Math.round((s / n) * 10) / 10, n } : { avg: null, n: 0 };
}

/** İstanbul yerel tarihi (YYYY-MM-DD) */
export function isoDate(ts: string): string {
  return istanbulNow(new Date(ts)).slice(0, 10);
}
/** Bir anın hangi dönem anahtarına düştüğü (ortalama için verinin başladığı dönem) */
export function bucketKeyOf(dateIso: string, bucket: Period["bucket"]): string {
  if (bucket === "day") return dateIso;
  if (bucket === "week") return mondayOf(dateIso);
  return `${dateIso.slice(0, 7)}-01`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/**
 * Özel tarih aralığı (PF-02): dönem türü aralığa göre seçilir (≤14 gün günlük, ≤98 gün haftalık, üstü aylık; en çok 400 gün).
 * Önceki dönem: hemen öncesindeki aynı uzunlukta aralık. Bitiş bugünse bugün "devam ediyor" sayılır.
 * Geçersizse null döner (çağıran varsayılana düşer).
 */
export function buildCustomPeriod(from: string | undefined, to: string | undefined, now: string): Period | null {
  const today = now.slice(0, 10), time = now.slice(11, 19) || "00:00:00";
  if (!from || !to || !DATE_RE.test(from) || !DATE_RE.test(to) || from > to || to > today) return null;
  const len = daysBetween(from, to) + 1;
  if (len > 400) return null;
  const bucket: Period["bucket"] = len <= 14 ? "day" : len <= 98 ? "week" : "month";
  const buckets: Bucket[] = [];
  let k = bucketKeyOf(from, bucket);
  while (k <= to) {
    const next = bucket === "day" ? addDaysISO(k, 1) : bucket === "week" ? addDaysISO(k, 7) : addMonthsISO(k, 1);
    const end = addDaysISO(next, -1);
    buckets.push({
      key: k,
      label: bucket === "day" ? dm(k) : bucket === "week" ? `${dm(k < from ? from : k)}–${dm(end > to ? to : end)}` : `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}`,
      sub: bucket === "day" ? weekday(k) : "",
      partial: to === today && end >= today,
    });
    k = next;
  }
  const endTs = to === today ? `${today}T${time}${TZ}` : `${addDaysISO(to, 1)}T00:00:00${TZ}`;
  const prevFrom = addDaysISO(from, -len);
  const prevTo = to === today ? `${addDaysISO(today, -len)}T${time}` : `${from}T00:00:00`;
  return {
    view: "ozel", bucket, buckets,
    from: `${from}T00:00:00${TZ}`, to: endTs,
    prevFrom: `${prevFrom}T00:00:00${TZ}`, prevTo: `${prevTo}${TZ}`,
    label: `${dmy(from)} – ${dmy(to)}${to === today ? " (bugün devam ediyor)" : ""}`,
    prevLabel: `${dmy(prevFrom)} – ${dmy(addDaysISO(from, -1))}`,
  };
}

// ---- Toplamlar: miktar yalnızca aynı birimde toplanır ----
export type Metric = "qty" | "rev";
export interface Selection { grp: Group; unit: string | null; metric: Metric }

/** Bir grubun birimleri, miktarı en çok olandan aza */
export function unitsOf(lines: PerfLine[], grp: Group): string[] {
  const m = new Map<string, number>();
  for (const l of lines) if (l.grp === grp) m.set(l.unit, (m.get(l.unit) ?? 0) + Math.abs(l.qty));
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([u]) => u);
}

/** Seçime uyan satırlar: miktar seçiliyse yalnızca seçili birim (birimler karışmaz), ciroda tüm birimler */
export function pick(lines: PerfLine[], sel: Selection): PerfLine[] {
  return lines.filter((l) => l.grp === sel.grp && (sel.metric === "rev" || l.unit === sel.unit));
}
export const val = (l: PerfLine, m: Metric) => (m === "qty" ? l.qty : l.revenue);
export const sum = (lines: PerfLine[], m: Metric) => round2(lines.reduce((s, l) => s + val(l, m), 0));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Dönem başına değer (dönem dışı satır yok sayılır) */
export function perBucket(lines: PerfLine[], buckets: Bucket[], m: Metric): number[] {
  const idx = new Map(buckets.map((b, i) => [b.key, i]));
  const out = buckets.map(() => 0);
  for (const l of lines) { const i = idx.get(l.bucket); if (i !== undefined) out[i] = round2(out[i]! + val(l, m)); }
  return out;
}

/** Anahtar (marka, ürün, bayi) bazında toplam, büyükten küçüğe */
export function totalsBy(lines: PerfLine[], key: (l: PerfLine) => string, m: Metric): { key: string; value: number }[] {
  const t = new Map<string, number>();
  for (const l of lines) t.set(key(l), round2((t.get(key(l)) ?? 0) + val(l, m)));
  return [...t.entries()].map(([k, v]) => ({ key: k, value: v })).sort((a, b) => b.value - a.value);
}

/** İlk n anahtar + kalanlar "Diğer" (grafik ve açıklama kalabalıklaşmasın) */
export function topKeys(lines: PerfLine[], key: (l: PerfLine) => string, m: Metric, n: number): string[] {
  return totalsBy(lines, key, m).slice(0, n).map((x) => x.key);
}

export interface ProfitSummary { revenue: number; cogs: number; gross: number; margin: number | null; missingLines: number; missingProducts: string[] }
export function profitSummary(rows: ProfitLine[]): ProfitSummary {
  const revenue = round2(rows.reduce((s, r) => s + Number(r.revenue), 0));
  const cogs = round2(rows.reduce((s, r) => s + Number(r.cogs), 0));
  const gross = round2(revenue - cogs);
  return {
    revenue, cogs, gross,
    margin: revenue > 0 ? Math.round((gross / revenue) * 1000) / 10 : null,
    missingLines: rows.reduce((s, r) => s + Number(r.missing_lines), 0),
    missingProducts: [...new Set(rows.flatMap((r) => r.missing_products ?? []))].sort((a, b) => a.localeCompare(b, "tr")),
  };
}

const TRY0 = new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", maximumFractionDigits: 0 });
const NUM = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
/** Kompakt gösterim: ₺38.000 / 1.284 şişe */
export function fmt(v: number, m: Metric, unit?: string | null): string {
  return m === "rev" ? TRY0.format(v) : `${NUM.format(v)}${unit ? ` ${unitLabel(unit)}` : ""}`;
}
export const fmtPct = (p: number) => `${p > 0 ? "+" : ""}${NUM.format(p)}%`;
