import Link from "next/link";
import { requirePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Alert, Card, PageHeader } from "@/components/ui/card";
import { Chip, ChipBar } from "@/components/ui/chips";
import { QtyBarChart } from "@/components/reports/qty-bar-chart";
import { formatDateTime, formatNumber } from "@/lib/format";
import {
  GROUPS, MEASURES, VIEWS, average, bucketKeyOf, buildBlocks, buildPeriod, compare, isoDate, istanbulNow,
  parseMeasure, parseView, unitLabel, type PerfRow,
} from "@/lib/dealer-performance";

export const metadata = { title: "Bayi performansı" };

type Params = { gorunum?: string; olcu?: string; bayi?: string };
interface Notes { first_at: string | null; excluded: { category: string; lines: number }[]; unassigned: number; cancelled: number }

/**
 * Bayi performansı (D-130, R-08): bayi bazında ürün grubu miktarları. Tutar, kasa ve tahsilat içermez.
 * Toplamlar, ortalamalar ve grafikler aynı RPC satırlarından üretilir.
 */
export default async function DealerPerformancePage({ searchParams }: { searchParams: Promise<Params> }) {
  const ctx = await requirePermission("dealerPerformance");
  const sp = await searchParams;
  const view = parseView(sp.gorunum);
  const measure = parseMeasure(sp.olcu);
  const period = buildPeriod(view, istanbulNow());
  const supabase = await supabaseServer();
  const { data: dealerRows } = await supabase.from("customers").select("id, code, name, active")
    .eq("business_id", ctx.businessId).eq("channel", "bayi").order("code");
  const dealers = ((dealerRows ?? []) as { id: string; code: string; name: string; active: boolean }[]).map((d) => ({ id: d.id, name: d.name, code: d.code, active: d.active }));
  const dealer = dealers.find((d) => d.id === sp.bayi) ?? null;
  const base = { p_business: ctx.businessId, p_bucket: period.bucket, p_measure: measure, p_dealer: dealer?.id ?? null };
  const [cur, prev, notesRes] = await Promise.all([
    supabase.rpc("dealer_performance", { ...base, p_from: period.from, p_to: period.to }),
    supabase.rpc("dealer_performance", { ...base, p_from: period.prevFrom, p_to: period.prevTo }),
    supabase.rpc("dealer_performance_notes", { p_business: ctx.businessId, p_from: period.from, p_to: period.to, p_measure: measure }),
  ]);
  const error = cur.error ?? prev.error ?? notesRes.error;
  const rows = ((cur.data ?? []) as PerfRow[]).map((r) => ({ ...r, qty: Number(r.qty) }));
  const prevRows = ((prev.data ?? []) as PerfRow[]).map((r) => ({ ...r, qty: Number(r.qty) }));
  const notes = (notesRes.data ?? { first_at: null, excluded: [], unassigned: 0, cancelled: 0 }) as Notes;
  const blocks = buildBlocks(rows, period.buckets, dealers, !dealer);
  const firstBucket = notes.first_at ? bucketKeyOf(isoDate(notes.first_at), view) : null;
  const per = VIEWS.find((v) => v.key === view)!.per;
  const m = MEASURES.find((x) => x.key === measure)!;
  const href = (patch: Partial<Params>) => {
    const p = new URLSearchParams();
    const merged = { gorunum: view, olcu: measure, bayi: dealer?.id, ...patch };
    if (merged.gorunum && merged.gorunum !== "gun") p.set("gorunum", merged.gorunum);
    if (merged.olcu && merged.olcu !== "alim") p.set("olcu", merged.olcu);
    if (merged.bayi) p.set("bayi", merged.bayi);
    const s = p.toString();
    return `/bayi-performans${s ? `?${s}` : ""}`;
  };
  const visibleDealers = dealers.filter((d) => d.active || rows.some((r) => r.dealer_id === d.id));

  return (
    <div>
      <PageHeader title="Bayi performansı" subtitle="Bayilerin ürün grubu bazında satış miktarları · tutar ve tahsilat içermez" />

      <div className="no-print mb-4 space-y-2">
        <ChipBar>
          {VIEWS.map((v) => <Chip key={v.key} href={href({ gorunum: v.key })} active={view === v.key}>{v.label}</Chip>)}
        </ChipBar>
        <ChipBar>
          {MEASURES.map((x) => <Chip key={x.key} href={href({ olcu: x.key })} active={measure === x.key}>{x.label}</Chip>)}
        </ChipBar>
        <ChipBar>
          <Chip href={href({ bayi: undefined })} active={!dealer}>Tüm bayiler</Chip>
          {visibleDealers.map((d) => <Chip key={d.id} href={href({ bayi: d.id })} active={dealer?.id === d.id}>{d.name}</Chip>)}
        </ChipBar>
      </div>

      <Card className="mb-4 space-y-1 text-sm">
        <div className="font-semibold">{dealer ? dealer.name : "Tüm bayiler"} · {VIEWS.find((v) => v.key === view)!.label}</div>
        <div className="text-muted">{period.label} · {per} bazında</div>
        <div className="text-muted">{m.label}: {m.hint}.</div>
      </Card>

      {error ? (
        <Alert>Veri yüklenemedi, bu yüzden grafik gösterilmiyor (bu sıfır satış anlamına gelmez): {error.message}. Sayfayı yenileyip tekrar deneyin.</Alert>
      ) : (
        <>
          {!dealers.length ? <Alert tone="brand">Kanalı “Bayi” olan müşteri kartı yok.</Alert> : null}
          <div className="grid gap-4 lg:grid-cols-2">
            {GROUPS.map((g) => {
              const gb = blocks.filter((b) => b.grp === g.key);
              return (
                <Card key={g.key} className="min-w-0 space-y-3">
                  <h2 className="text-lg font-semibold">{g.label}</h2>
                  {gb.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted">Bu dönemde {g.label.toLocaleLowerCase("tr-TR")} satışı yok (0).</p>
                  ) : gb.map((b) => {
                    const prevTotal = prevRows.filter((r) => r.grp === b.grp && r.unit === b.unit).reduce((s, r) => s + r.qty, 0);
                    const c = compare(b.total, prevTotal, period.prevFrom, notes.first_at);
                    const a = average(b.bucketTotals, period.buckets, firstBucket);
                    const u = unitLabel(b.unit);
                    return (
                      <div key={b.unit} className="space-y-2">
                        {gb.length > 1 ? <div className="text-sm font-medium">Birim: {u}</div> : null}
                        <dl className="grid grid-cols-3 gap-2 text-sm">
                          <div className="rounded-xl bg-surface-2 p-2"><dt className="text-xs text-muted">Dönem toplamı</dt><dd className="font-semibold tabular-nums">{formatNumber(b.total)} {u}</dd></div>
                          <div className="rounded-xl bg-surface-2 p-2">
                            <dt className="text-xs text-muted">Ortalama / {per}</dt>
                            <dd className="font-semibold tabular-nums">{a.avg === null ? "—" : `${formatNumber(a.avg)} ${u}`}</dd>
                            <dd className="text-[11px] text-muted">{a.n ? `tamamlanan ${a.n} ${per}` : "tamamlanan dönem yok"}</dd>
                          </div>
                          <div className="rounded-xl bg-surface-2 p-2">
                            <dt className="text-xs text-muted">Önceki döneme göre</dt>
                            <dd className={c.pct === null ? "text-muted" : c.pct >= 0 ? "font-semibold text-ok" : "font-semibold text-danger"}>
                              {c.pct === null ? "—" : `${c.pct > 0 ? "+" : ""}${formatNumber(c.pct)}%`}
                            </dd>
                            <dd className="text-[11px] text-muted">{c.pct === null ? c.note : `önceki: ${formatNumber(prevTotal)} ${u}`}</dd>
                          </div>
                        </dl>
                        <QtyBarChart buckets={period.buckets} series={b.series} unit={u} />
                      </div>
                    );
                  })}
                </Card>
              );
            })}
          </div>

          {!dealer && blocks.length ? (
            <Card className="mt-4 overflow-x-auto">
              <h2 className="mb-2 text-lg font-semibold">Bayi karşılaştırması</h2>
              <table className="w-full min-w-[420px] text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr><th className="py-1 pr-2 font-medium">Bayi</th>{blocks.map((b) => <th key={`${b.grp}-${b.unit}`} className="px-2 py-1 text-right font-medium">{GROUPS.find((g) => g.key === b.grp)!.label} ({unitLabel(b.unit)})</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visibleDealers.map((d) => (
                    <tr key={d.id}>
                      <td className="py-1.5 pr-2"><Link className="text-brand" href={href({ bayi: d.id })}>{d.name}</Link></td>
                      {blocks.map((b) => <td key={`${b.grp}-${b.unit}`} className="num px-2 py-1.5 text-right">{formatNumber(b.series.find((s) => s.key === d.id)?.values.reduce((x, y) => x + y, 0) ?? 0)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}

          <Card className="mt-4 space-y-2 text-sm">
            <h2 className="text-lg font-semibold">Hesaplama ve kapsam</h2>
            <ul className="list-disc space-y-1 pl-5 text-muted">
              <li>Ürün grupları kategoriden gelir: Damacana kategorisi → Damacana, Su → PET su, Maden suyu → Soda. Su kategorisindeki bardak su ve 5 L bidon da PET su grubunda kendi birimiyle gösterilir. Diğer kategoriler (boş kap, tüp, pompa, sebil parçası, karton/plastik bardak, meşrubat) ve depozito sayılmaz.</li>
              <li>Miktarlar ürünün temel biriminde; koli/paket satışları birim çarpanıyla çevrilir (ör. 1 koli = 24 şişe). Farklı birimler toplanmaz.</li>
              <li>Ortalama: tamamlanmış dönemlerin ortalaması; devam eden {per} ve kayıtların başlamasından önceki dönemler hariç.</li>
              <li>Önceki döneme göre: aynı uzunlukta ve aynı geçen süreyle önceki dönem ({period.prevLabel}). Önceki dönemin verisi eksikse veya satış yoksa yüzde gösterilmez.</li>
              <li>Saatler İstanbul saatine göre; gece yarısından sonraki kayıt yeni güne yazılır.</li>
              {notes.first_at ? <li>Bu ölçüdeki ilk kayıt: {formatDateTime(notes.first_at)}.</li> : <li>Bu ölçüde henüz kayıt yok.</li>}
              <li>Satış tahmini ve araç kapasitesi planlaması, en az 2 yıllık veri biriktiğinde açık varsayımlarla eklenecek; şu an tahmin yapılmaz.</li>
            </ul>
            {notes.unassigned > 0 ? (
              <Alert tone="warn">Bu dönemde bayi kaynaklı {notes.unassigned} sipariş bir bayiye bağlı olmadan teslim edilmiş; hiçbir bayiye yazılmadı. Siparişler ekranında “Teslim edildi” filtresiyle kontrol edebilirsiniz.</Alert>
            ) : null}
            {notes.cancelled > 0 ? <p className="text-muted">Sayılmayan iptal: {notes.cancelled} {measure === "alim" ? "satış" : "sipariş"}.</p> : null}
            {notes.excluded.length ? (
              <p className="text-muted">Gruba girmediği için sayılmayan satırlar: {notes.excluded.map((e) => `${e.category} (${e.lines})`).join(", ")}.</p>
            ) : null}
          </Card>
        </>
      )}
    </div>
  );
}
