import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui/card";
import { QuickOrder } from "@/components/orders/quick-order";
import { requirePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { loadOrderProducts } from "@/lib/orders";

export const metadata = { title: "Hızlı sipariş" };

/** B-22: bayi "Hızlı Sipariş Gir" — müşteri, adres, ürün, kaydet; sesli komut isteğe bağlı. Yönetici "Bayi Siparişi Gir"i kullanır. */
export default async function QuickOrderPage() {
  const ctx = await requirePermission("orders");
  if (ctx.role !== "bayi") redirect("/siparisler/yeni?bayi=1");
  if (!ctx.customerId) redirect("/");
  const supabase = await supabaseServer();
  const products = await loadOrderProducts(supabase, ctx.businessId, { noContainers: true });
  return (
    <div>
      <PageHeader back="/siparisler" title="Hızlı sipariş gir" subtitle="Müşteri → adres → ürün → oluştur" />
      <QuickOrder products={products} myDealerId={ctx.customerId} />
    </div>
  );
}
