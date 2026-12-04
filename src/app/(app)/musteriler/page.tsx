import Link from "next/link";
import { requirePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/table";
import { formatTRY } from "@/lib/format";
import { SearchBox } from "@/components/ui/search-box";
import { searchKey } from "@/lib/catalog";
import { Badge } from "@/components/ui/card";
import { CHANNELS, PRICE_LISTS, type Channel, type PriceList } from "@/lib/roles";
import { PhoneCall } from "lucide-react";
import { CustomerMessage } from "@/components/customers/customer-message";
import { Chip, ChipBar } from "@/components/ui/chips";

export const metadata = { title: "Müşteriler" };

const PAGE = 100;
type Row = { id: string; code: string; name: string; phone: string | null; extra_phones: string[] | null; marketing_consent: boolean; credit_limit: number; unlimited_credit: boolean; active: boolean; channel: Channel; price_list: PriceList; regions: string | null; dispenser_count: number; owner_dealer_id: string | null; area: string | null };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string; borclu?: string; kanal?: string; s?: string; fatura?: string }> }) {
  const ctx = await requirePermission("customers");
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const page = Math.max(0, Number.parseInt(sp.s ?? "0", 10) || 0);
  // Binlerce müşteri için sunucuda arama + sayfalama (M-22). Alacak toplamı ve borçlu listesi tek sorguda (M-29: 1.000 satır sınırı yok)
  const key = sp.q?.trim() ? searchKey(sp.q.trim()).replace(/["',()\\*%]/g, "") : "";
  const [{ data: summary }, { data: dealers }, debtPage] = await Promise.all([
    ctx.role === "yonetici" ? supabase.rpc("customer_debt_summary", { p_business: ctx.businessId }).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("customers").select("id, name").eq("business_id", ctx.businessId).eq("channel", "bayi"),
    sp.borclu
      ? supabase.rpc("debtor_page", { p_business: ctx.businessId, p_key: key, p_channel: sp.kanal ?? null, p_offset: page * PAGE, p_limit: PAGE })
      : Promise.resolve(null),
  ]);
  const debtRows = (debtPage?.data ?? []) as { id: string; total: number }[];
  let query = supabase.from("customers")
    .select("id, code, name, phone, extra_phones, marketing_consent, credit_limit, unlimited_credit, active, channel, price_list, regions, dispenser_count, owner_dealer_id, area", { count: "exact" })
    .eq("business_id", ctx.businessId);
  if (sp.q?.trim() && !sp.borclu) {
    const d = sp.q.replace(/\D/g, "").replace(/^(90|0)/, "");
    query = d.length >= 4 ? query.or(`search_key.like."*${key}*",phone.like.*${d}*`) : query.like("search_key", `%${key}%`);
  }
  if (sp.kanal) query = query.eq("channel", sp.kanal);
  if (sp.fatura) query = query.eq("channel", "kurumsal").is("tax_no", null); // F-20: faturası kesilecek ama vergi no'su yok
  // Borçlular: sayfa sunucuda seçilir (debtor_page), burada yalnızca o sayfanın kartları okunur
  if (sp.borclu) query = query.in("id", debtRows.length ? debtRows.map((x) => x.id) : ["00000000-0000-0000-0000-000000000000"]);
  const { data: cs, count: plainCount } = await (sp.borclu ? query.order("name") : query.order("name").range(page * PAGE, page * PAGE + PAGE - 1));
  const count = sp.borclu ? Number(debtRows[0]?.total ?? 0) : plainCount;
  const list = (cs ?? []) as Row[];
  const ids = list.map((c) => c.id);
  // Sekme (kanal/borçlu) değişince arama korunur, sayfa başa döner
  const qHref = (qs: string) => {
    const p = new URLSearchParams(qs);
    if (sp.q?.trim()) p.set("q", sp.q.trim());
    const s = p.toString();
    return `/musteriler${s ? `?${s}` : ""}`;
  };
  const canMessage = ctx.role === "yonetici" || ctx.role === "satis" || ctx.role === "sevkiyat";
  const [{ data: bal }, { data: cont }, { data: msgs }] = ids.length
    ? await Promise.all([
        supabase.from("customer_balances").select("customer_id, balance").in("customer_id", ids),
        supabase.from("container_balances").select("customer_id, qty").in("customer_id", ids),
        canMessage ? supabase.from("customer_messages").select("customer_id, template, sent_at").in("customer_id", ids).order("sent_at", { ascending: false }) : Promise.resolve({ data: [] }),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];
  const lastMsg = new Map<string, { template: string; at: string }>();
  for (const m of (msgs ?? []) as { customer_id: string; template: string; sent_at: string }[]) if (!lastMsg.has(m.customer_id)) lastMsg.set(m.customer_id, { template: m.template, at: m.sent_at });
  const b = new Map((bal ?? []).map((x: { customer_id: string; balance: number }): [string, number] => [x.customer_id, Number(x.balance)]));
  const k = new Map<string, number>();
  for (const c of (cont ?? []) as { customer_id: string | null; qty: number }[]) if (c.customer_id) k.set(c.customer_id, (k.get(c.customer_id) ?? 0) + c.qty);
  const rows = list.map((c) => ({ ...c, balance: b.get(c.id) ?? 0, containers: k.get(c.id) ?? 0 }));
  const dealerNames = new Map(((dealers ?? []) as { id: string; name: string }[]).map((r) => [r.id, r.name]));
  const totalDebt = Number((summary as { total: number } | null)?.total ?? 0);
  const total = count ?? rows.length;
  const pageHref = (n: number) => {
    const p = new URLSearchParams();
    for (const [key, v] of Object.entries({ q: sp.q, borclu: sp.borclu, kanal: sp.kanal, fatura: sp.fatura })) if (v) p.set(key, v);
    if (n) p.set("s", String(n));
    return `/musteriler?${p.toString()}`;
  };

  return (
    <div>
      <PageHeader title="Müşteriler" subtitle={`${total} müşteri${ctx.role === "yonetici" ? ` · alacak ${formatTRY(totalDebt)}` : ""}`}
        actions={
          <span className="flex flex-wrap gap-2">
            <Link href="/musteriler/durum" className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-brand bg-brand-soft px-4 font-medium text-brand"><PhoneCall className="h-4 w-4" /> Durum raporu</Link>
            {ctx.role === "yonetici" ? <Link href="/musteriler/aktar" className="inline-flex h-11 items-center rounded-xl border border-border bg-surface px-4">Abone listesi yükle</Link> : null}
            {ctx.role === "yonetici" ? <Link href="/musteriler/logo" className="inline-flex h-11 items-center rounded-xl border border-border bg-surface px-4">İşbaşı eşleştirme</Link> : null}
            <Link href={`/musteriler/yeni${sp.kanal ? `?kanal=${sp.kanal}` : ""}`} className="inline-flex h-11 items-center rounded-xl bg-brand px-4 font-medium text-white">Yeni müşteri</Link>
          </span>
        } />
      <ChipBar className="mb-3">
        <Chip href={qHref("")} active={!sp.borclu && !sp.kanal && !sp.fatura}>Tümü</Chip>
        <Chip href={qHref("borclu=1")} active={!!sp.borclu}>Borçlular</Chip>
        <Chip href={qHref("kanal=perakende")} active={sp.kanal === "perakende"}>Ev müşterileri</Chip>
        <Chip href={qHref("kanal=bayi")} active={sp.kanal === "bayi"}>Bayiler</Chip>
        <Chip href={qHref("kanal=kurumsal")} active={sp.kanal === "kurumsal"}>Kurumsal</Chip>
        <Chip href={qHref("fatura=eksik")} active={!!sp.fatura} tone="warn">Vergi no eksik</Chip>
      </ChipBar>
      <SearchBox placeholder="Ad, kod veya telefon" />
      <DataTable rows={rows} rowKey={(r) => r.id} onRowClick={(r) => `/musteriler/${r.id}`} mobileTitle={(r) => r.name}
        columns={[
          { key: "code", label: "Kod", render: (r) => r.code },
          { key: "name", label: "Müşteri", hideOnMobile: true, render: (r) => r.name },
          { key: "ch", label: "Kanal", render: (r) => (
            <span className="flex flex-wrap gap-1">
              {r.channel !== "perakende" ? <Badge tone={r.channel === "bayi" ? "brand" : "neutral"}>{CHANNELS[r.channel]}</Badge> : <span className="text-muted">Perakende</span>}
              {r.price_list !== "perakende" && r.price_list !== "kurumsal" ? <Badge tone="ok">{PRICE_LISTS[r.price_list]}</Badge> : null}
              {r.owner_dealer_id ? <Badge tone="brand">{dealerNames.get(r.owner_dealer_id) ?? "Bayi"} müşterisi</Badge> : null}
            </span>
          ) },
          { key: "phone", label: "Telefon", render: (r) => r.phone ?? "—" },
          { key: "area", label: "Bölge", hideOnMobile: true, render: (r) => r.area ?? "—" },
          { key: "bal", label: "Bakiye", align: "right", render: (r) => <span className={r.balance > 0 ? "text-warn" : ""}>{formatTRY(r.balance)}</span> },
          { key: "lim", label: "Limit", align: "right", render: (r) => (r.unlimited_credit ? "Limitsiz" : formatTRY(r.credit_limit)) },
          { key: "k", label: "Kap", align: "right", render: (r) => r.containers || "—" },
          { key: "sb", label: "Sebil", align: "right", hideOnMobile: true, render: (r) => r.dispenser_count || "—" },
          ...(canMessage ? [{ key: "msg", label: "Mesaj", align: "center" as const, interactive: true, className: "w-24 py-1",
            render: (r: (typeof rows)[number]) => (
              <CustomerMessage compact target={{ id: r.id, name: r.name, phones: [r.phone, ...(r.extra_phones ?? [])], channel: r.channel,
                consent: r.marketing_consent, lastMessage: lastMsg.get(r.id) ?? null }} />
            ) }] : []),
        ]}
        empty={sp.q?.trim() ? `"${sp.q.trim()}" ile eşleşen müşteri yok` : "Müşteri yok"} />
      {total > PAGE ? (
        <div className="mt-3 flex items-center justify-between text-sm">
          {page > 0 ? <Link href={pageHref(page - 1)} className="text-brand">← Önceki</Link> : <span />}
          <span className="text-muted">{page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} / {total}</span>
          {(page + 1) * PAGE < total ? <Link href={pageHref(page + 1)} className="text-brand">Sonraki →</Link> : <span />}
        </div>
      ) : null}
    </div>
  );
}
