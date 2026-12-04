import Link from "next/link";
import { requirePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Badge, Card, PageHeader, Stat } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { addDaysISO, formatDateTime, formatTRY, todayISO } from "@/lib/format";
import { DateFilter } from "@/components/ui/date-filter";
import { SEGMENTS, segmentOf, type Segment } from "@/lib/sales-segments";
import { Chip, ChipBar } from "@/components/ui/chips";
import { CustomerFilter } from "@/components/ui/customer-filter";
import { ClearFilters, Pager } from "@/components/ui/pager";
import { searchNorm } from "@/lib/customer-search";

export const metadata = { title: "Satışlar" };

interface Row {
  id: string;
  no: number;
  sold_at: string;
  status: string;
  grand_total: number;
  offline: boolean;
  late_sync: boolean;
  customers: { name: string; channel: string } | null;
  sale_payments: { method: string; amount: number }[];
  sale_items: { qty: number; unit_name: string; products: { name: string } | null }[];
}

const PAGE = 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
type Params = { from?: string; to?: string; talep?: string; tur?: string; musteri?: string; q?: string; sayfa?: string };

export default async function SalesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const ctx = await requirePermission("viewSales");
  const sp = await searchParams;
  const today = todayISO();
  const to = sp.to && DATE.test(sp.to) ? sp.to : today;
  const from = sp.from && DATE.test(sp.from) ? sp.from : to;
  const seg: Segment | null = SEGMENTS.some((x) => x.key === sp.tur) ? (sp.tur as Segment) : null;
  const musteri = sp.musteri && /^[0-9a-f-]{36}$/i.test(sp.musteri) ? sp.musteri : null;
  const q = musteri ? "" : (sp.q ?? "").trim();
  const words = q ? searchNorm(q).split(" ").filter(Boolean) : [];
  const page = Math.max(0, Number.parseInt(sp.sayfa ?? "0", 10) || 0);
  const range = { p_business: ctx.businessId, p_from: `${from}T00:00:00+03:00`, p_to: `${addDaysISO(to, 1)}T00:00:00+03:00` };
  const supabase = await supabaseServer();
  // S-20: süzme, sayfalama ve toplamlar sunucuda, aynı koşullarla (sayfadaki kayıtlarla sınırlı değil)
  const [{ data: idRows, error: listError }, { data: totalRows }, { data: picked }] = await Promise.all([
    supabase.rpc("sales_search", { ...range, p_customer: musteri, p_words: words, p_segment: seg, p_limit: PAGE, p_offset: page * PAGE }),
    supabase.rpc("sales_totals", { ...range, p_customer: musteri, p_words: words }),
    musteri ? supabase.from("customers").select("id, name").eq("id", musteri).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const ids = ((idRows ?? []) as { id: string; total: number }[]).map((r) => r.id);
  const totalCount = Number((idRows as { total: number }[] | null)?.[0]?.total ?? 0);
  const { data } = ids.length
    ? await supabase
      .from("sales")
      .select("id, no, sold_at, status, grand_total, offline, late_sync, customers(name, channel), sale_payments(method, amount), sale_items(qty, unit_name, products(name))")
      .in("id", ids)
      .order("sold_at", { ascending: false })
      .order("no", { ascending: false })
    : { data: [] };
  const rows = (data ?? []) as unknown as Row[];
  const t0 = { count: 0, total: 0 };
  const totals: Record<Segment | "all", { count: number; total: number }> = { kurumsal: { ...t0 }, perakende: { ...t0 }, bayi: { ...t0 }, all: { ...t0 } };
  for (const r of (totalRows ?? []) as { segment: Segment; n: number; total: number | string }[]) {
    const k = Math.round(Number(r.total) * 100);
    totals[r.segment] = { count: Number(r.n), total: k / 100 };
    totals.all = { count: totals.all.count + Number(r.n), total: Math.round(totals.all.total * 100 + k) / 100 };
  }
  const own = ctx.role !== "yonetici";
  const href = (patch: Partial<Params>) => {
    const p = new URLSearchParams();
    const merged: Params = { from, to, tur: sp.tur, musteri: musteri ?? undefined, q: q || undefined, ...patch };
    for (const k of ["from", "to", "tur", "musteri", "q", "sayfa"] as const) if (merged[k]) p.set(k, merged[k]!);
    return `/satislar?${p.toString()}`;
  };
  const tab = (t: Segment | null) => href({ tur: t ?? undefined, sayfa: undefined });
  const filtered = !!(musteri || q || seg || from !== today || to !== today);
  const emptyText = musteri || q ? "Bu filtrelere uyan satış yok" : "Bu tarih aralığında satış yok";
  const { data: requests } = await supabase
    .from("return_requests")
    .select("id, sale_id, reason, requested_at, sales(no)")
    .eq("business_id", ctx.businessId)
    .eq("status", "bekliyor")
    .order("requested_at");

  return (
    <div>
      <PageHeader
        title="Satışlar"
        subtitle={own ? "Yalnızca sizin kaydettiğiniz satışlar (teslim ettiğiniz siparişler dahil)" : "İşletmenin tüm satışları"}
        actions={<Link href="/satislar/bekleyen" className="text-sm text-brand">Gönderilmeyenler →</Link>}
      />
      <DateFilter from={from} to={to} />
      <CustomerFilter selected={musteri ? { id: musteri, name: (picked as { name: string } | null)?.name ?? "Seçili müşteri" } : null} />
      {q ? <p className="-mt-1 mb-3 text-sm text-muted">Adında “{q}” geçen müşterilerin satışları</p> : null}
      {listError ? <div className="mb-3 rounded-xl bg-danger-soft p-3 text-sm text-danger">Satışlar alınamadı: {listError.message}</div> : null}
      <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        {/* Müşteri seçiliyken boş (0 fiş) tür kartları yer kaplamaz */}
        {!(musteri || q) || totals.kurumsal.count ? <Stat label="Kurumsal" value={formatTRY(totals.kurumsal.total)} hint={`${totals.kurumsal.count} fiş`} /> : null}
        {!(musteri || q) || totals.perakende.count ? <Stat label="Perakende" value={formatTRY(totals.perakende.total)} hint={`${totals.perakende.count} fiş`} /> : null}
        {totals.bayi.count ? <Stat label="Bayi" value={formatTRY(totals.bayi.total)} hint={`${totals.bayi.count} fiş`} /> : null}
        <Stat label={musteri || q ? "Filtre toplamı" : "Genel toplam"} value={formatTRY(totals.all.total)} hint={`${totals.all.count} fiş · iptaller hariç`} tone="ok" />
      </div>
      <ChipBar wrap label="Satış türü" className="mb-3">
        {[null, ...SEGMENTS.map((x) => x.key)].filter((k) => k !== "bayi" || totals.bayi.count || seg === "bayi").map((k) => (
          <Chip key={k ?? "tumu"} href={tab(k)} active={seg === k}>{k ? SEGMENTS.find((x) => x.key === k)!.label : "Tümü"}</Chip>
        ))}
        <ClearFilters href="/satislar" show={filtered} />
      </ChipBar>
      {(requests ?? []).length > 0 ? (
        <div className="mb-4 rounded-2xl border border-warn/40 bg-warn-soft p-3 text-sm">
          <div className="mb-1 font-semibold text-warn">Bekleyen iade talepleri</div>
          <ul className="space-y-1">
            {(requests as unknown as { id: string; sale_id: string; reason: string; sales: { no: number } | null }[]).map((r) => (
              <li key={r.id}>
                <Link className="text-brand" href={`/satislar/${r.sale_id}?talep=${r.id}`}>
                  Satış #{r.sales?.no}: {r.reason}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {(seg ? [seg] : SEGMENTS.map((x) => x.key)).map((k) => {
        const list = rows.filter((r) => segmentOf(r.customers?.channel) === k);
        if (!seg && !list.length) return null;
        const t = totals[k]; // filtrelerin tamamı üzerinden (sayfadan bağımsız)
        return (
          <section key={k} className="mb-5 space-y-2">
            <Card className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="font-semibold">{SEGMENTS.find((x) => x.key === k)!.label} satışlar</span>
              <span className="num text-sm">{t.count} fiş · <b>{formatTRY(t.total)}</b></span>
            </Card>
            <DataTable
              rows={list}
              rowKey={(r) => r.id}
              onRowClick={(r) => `/satislar/${r.id}`}
              mobileTitle={(r) => (
                <span className="flex items-center justify-between">
                  <span>#{r.no} {r.customers?.name ?? "Perakende"}</span>
                  <span className="num">{formatTRY(r.grand_total)}</span>
                </span>
              )}
              columns={[
                { key: "no", label: "No", render: (r) => `#${r.no}`, hideOnMobile: true },
                { key: "t", label: "Zaman", render: (r) => formatDateTime(r.sold_at) },
                { key: "c", label: "Müşteri", render: (r) => r.customers?.name ?? "Perakende", hideOnMobile: true },
                { key: "i", label: "Kalemler", className: "max-w-xs text-xs text-muted",
                  render: (r) => r.sale_items.map((i) => `${i.qty} ${i.unit_name} ${i.products?.name ?? ""}`).join(", ") || "—" },
                { key: "p", label: "Ödeme", render: (r) => r.sale_payments.map((p) => (p.method === "nakit" ? "Nakit" : p.method === "pos" ? "POS" : "Veresiye")).join(" + ") || "—" },
                {
                  key: "s",
                  label: "Durum",
                  render: (r) => (
                    <span className="inline-flex gap-1">
                      {r.status === "iptal" ? <Badge tone="danger">İptal</Badge> : <Badge tone="ok">Tamam</Badge>}
                      {r.offline ? <Badge tone="warn">Çevrimdışı</Badge> : null}
                    </span>
                  ),
                },
                { key: "g", label: "Tutar", align: "right", render: (r) => formatTRY(r.grand_total), hideOnMobile: true },
              ]}
              empty={emptyText}
            />
          </section>
        );
      })}
      {!seg && !rows.length ? <div className="rounded-2xl border border-dashed border-border p-8 text-center text-muted">{emptyText}</div> : null}
      <Pager page={page} size={PAGE} total={totalCount} href={(n) => href({ sayfa: n ? String(n) : undefined })} />
    </div>
  );
}
