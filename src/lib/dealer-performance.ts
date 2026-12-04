// Bayi performansı (D-130): dönemler, seriler, özetler. Saf fonksiyonlar (birim testli); veri sunucuda
// dealer_performance RPC'sinden gelir, ekrandaki toplam, ortalama ve grafik aynı satırlardan üretilir.
import { addDaysISO } from "./format";

export type View = "gun" | "hafta" | "ay";
export type Measure = "alim" | "teslimat";
export type Group = "damacana" | "pet" | "soda";
export interface PerfRow { dealer_id: string; bucket: string; grp: Group; unit: string; qty: number }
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
];
export const VIEWS: { key: View; label: string; per: string }[] = [
  { key: "gun", label: "Son 7 gün", per: "gün" },
  { key: "hafta", label: "Son 4 hafta", per: "hafta" },
  { key: "ay", label: "Son 6 ay", per: "ay" },
];
export const MEASURES: { key: Measure; label: string; hint: string }[] = [
  { key: "alim", label: "Bayinin bizden alımı", hint: "Bayiye yapılan tamamlanmış satışlar (iptal hariç, iade düşülmüş), satış tarihine göre" },
  { key: "teslimat", label: "Bayinin müşteriye teslimatı", hint: "Bayiye verilmiş ve teslim edildi olarak kapatılmış siparişler, teslim tarihine göre" },
];
/** Bayi renkleri (tüm bayiler görünümünde seri ayrımı) */
export const DEALER_COLORS = ["#0a6fb8", "#e8590c", "#2f9e44", "#7048e8", "#0c8599", "#c2255c"];

const TZ = "+03:00"; // Türkiye 2016'dan beri sabit UTC+3 (uygulamanın diğer tarih sorgularıyla aynı)
const DAYS = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"];
const MONTHS = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
const dm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const dmy = (iso: string) => `${dm(iso)}.${iso.slice(0, 4)}`;
const weekday = (iso: string) => DAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()]!;
export const parseView = (v: string | undefined): View => (v === "hafta" || v === "ay" ? v : "gun");
export const parseMeasure = (v: string | undefined): Measure => (v === "teslimat" ? "teslimat" : "alim");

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
export function buildPeriod(view: View, now: string): Period {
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

export interface Series { key: string; label: string; color?: string; values: number[] }
export interface UnitBlock { grp: Group; unit: string; total: number; series: Series[]; bucketTotals: number[] }

/** Satırları grup → birim → seri (bayi ya da tek seri) olarak dizer. Birimler asla toplanmaz. */
export function buildBlocks(rows: PerfRow[], buckets: Bucket[], dealers: { id: string; name: string }[], splitByDealer: boolean): UnitBlock[] {
  const idx = new Map(buckets.map((b, i) => [b.key, i]));
  const out: UnitBlock[] = [];
  for (const g of GROUPS) {
    const units = [...new Set(rows.filter((r) => r.grp === g.key).map((r) => r.unit))].sort((a, b) => a.localeCompare(b, "tr"));
    for (const unit of units) {
      const rs = rows.filter((r) => r.grp === g.key && r.unit === unit && idx.has(r.bucket));
      const ids = splitByDealer ? [...new Set(rs.map((r) => r.dealer_id))] : ["all"];
      const order = dealers.map((d) => d.id);
      ids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      const series = ids.map((id) => {
        const values = buckets.map(() => 0);
        for (const r of rs) if (!splitByDealer || r.dealer_id === id) values[idx.get(r.bucket)!]! += Number(r.qty);
        const di = order.indexOf(id);
        return { key: id, label: splitByDealer ? dealers[di]?.name ?? "Bilinmeyen bayi" : unitLabel(unit), color: splitByDealer ? DEALER_COLORS[(di < 0 ? 5 : di) % DEALER_COLORS.length] : DEALER_COLORS[0], values };
      });
      const bucketTotals = buckets.map((_, i) => series.reduce((s, x) => s + x.values[i]!, 0));
      out.push({ grp: g.key, unit, total: bucketTotals.reduce((a, b) => a + b, 0), series, bucketTotals });
    }
  }
  return out;
}

export const unitLabel = (u: string) => u.toLocaleLowerCase("tr-TR");

/** Önceki dönemle karşılaştırma: veri önceki dönemin başından önce başlamıyorsa ya da önceki toplam 0 ise yüzde yok */
export function compare(cur: number, prev: number, prevFrom: string, firstAt: string | null): { pct: number | null; note: string } {
  if (!firstAt || new Date(firstAt).getTime() > new Date(prevFrom).getTime()) {
    return { pct: null, note: firstAt ? `Karşılaştırma yok: kayıtlar ${dmy(isoDate(firstAt))} tarihinde başlıyor, önceki dönemin verisi eksik` : "Karşılaştırma yok: kayıt yok" };
  }
  if (prev === 0) return { pct: null, note: cur > 0 ? "Önceki dönemde satış yok (yüzde hesaplanmaz)" : "İki dönemde de satış yok" };
  const pct = Math.round(((cur - prev) / prev) * 1000) / 10;
  return { pct, note: `Önceki dönem: ${prev}` };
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
export function bucketKeyOf(dateIso: string, view: View): string {
  if (view === "gun") return dateIso;
  if (view === "hafta") return mondayOf(dateIso);
  return `${dateIso.slice(0, 7)}-01`;
}
