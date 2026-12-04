import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge, Card, PageHeader } from "@/components/ui/card";
import { PriceRequestActions } from "@/components/products/price-request-actions";
import { canProduct, requirePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { formatDateTime, formatTRY } from "@/lib/format";

export const metadata = { title: "Fiyat onayları" };

interface Req {
  id: string; status: string; old_price: number | null; new_price: number | null; requested_by: string; requested_at: string;
  decided_by: string | null; decided_at: string | null; decision_note: string | null; product_id: string;
  products: { name: string; code: string } | null; product_units: { name: string } | null; customers: { name: string; code: string } | null;
}
const STATUS: Record<string, { label: string; tone: "warn" | "ok" | "danger" | "neutral" }> = {
  bekliyor: { label: "Onay bekliyor", tone: "warn" }, onaylandi: { label: "Onaylandı", tone: "ok" },
  reddedildi: { label: "Reddedildi", tone: "danger" }, iptal: { label: "Geri çekildi", tone: "neutral" },
};
const money = (v: number | null) => (v === null ? "fiyatsız" : formatTRY(Number(v)));

/** Y-11: fiyat değişikliği onayları — kurucu (yönetici) hepsini görür ve karar verir; isteyen kendi isteklerini ve sonucunu görür. */
export default async function PriceApprovalsPage() {
  const ctx = await requirePermission("catalog");
  const admin = ctx.role === "yonetici";
  if (!admin && !(await canProduct())) redirect("/?yetki=yok");
  const supabase = await supabaseServer();
  const [{ data }, { data: mem }] = await Promise.all([
    supabase.from("price_change_requests")
      .select("id, status, old_price, new_price, requested_by, requested_at, decided_by, decided_at, decision_note, product_id, products(name, code), product_units(name), customers(name, code)")
      .eq("business_id", ctx.businessId).order("requested_at", { ascending: false }).limit(100),
    admin ? supabase.from("memberships").select("user_id, display_name").eq("business_id", ctx.businessId) : Promise.resolve({ data: [] }),
  ]);
  const names = new Map(((mem ?? []) as { user_id: string; display_name: string }[]).map((m) => [m.user_id, m.display_name]));
  const rows = (data ?? []) as unknown as Req[];
  const pending = rows.filter((r) => r.status === "bekliyor");
  const done = rows.filter((r) => r.status !== "bekliyor");

  const item = (r: Req, actions: React.ReactNode) => (
    <li key={r.id} className="space-y-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          <Link href={`/urunler/${r.product_id}`} className="hover:underline">{r.products?.name} · {r.product_units?.name}</Link>
          {r.customers ? <span className="block text-sm font-normal">Firmaya özel fiyat: <b>{r.customers.name}</b> <span className="text-muted">{r.customers.code}</span></span> : <span className="block text-sm font-normal text-muted">Satış (gel al) fiyatı</span>}
        </span>
        <Badge tone={STATUS[r.status]?.tone ?? "neutral"}>{STATUS[r.status]?.label ?? r.status}</Badge>
      </div>
      <div className="text-sm"><span className="text-muted">Eski fiyat</span> {money(r.old_price)} → <span className="text-muted">önerilen</span> <b>{money(r.new_price)}</b></div>
      <div className="text-xs text-muted">
        {admin ? `${names.get(r.requested_by) ?? "—"} · ` : ""}{formatDateTime(r.requested_at)}
        {r.decided_at ? ` · Karar: ${formatDateTime(r.decided_at)}${admin && r.decided_by ? ` (${names.get(r.decided_by) ?? "—"})` : ""}` : ""}
        {r.decision_note ? ` · Not: ${r.decision_note}` : ""}
      </div>
      {actions}
    </li>
  );

  return (
    <div className="space-y-4">
      <PageHeader back="/urunler" title="Fiyat onayları" subtitle={admin ? "Personelin fiyat değişiklikleri onayınızla yürürlüğe girer" : "Fiyat değişiklikleriniz kurucu onayından sonra yürürlüğe girer"} />
      <Card>
        <h2 className="font-semibold">Onay bekleyen ({pending.length})</h2>
        {pending.length === 0 ? <p className="py-3 text-sm text-muted">Bekleyen istek yok.</p> : (
          <ul className="divide-y divide-border">
            {pending.map((r) => item(r, admin ? <PriceRequestActions id={r.id} mode="decide" /> : r.requested_by === ctx.userId ? <PriceRequestActions id={r.id} mode="cancel" /> : null))}
          </ul>
        )}
      </Card>
      {done.length > 0 ? (
        <Card>
          <h2 className="font-semibold">Sonuçlananlar</h2>
          <ul className="divide-y divide-border">{done.map((r) => item(r, null))}</ul>
        </Card>
      ) : null}
    </div>
  );
}
