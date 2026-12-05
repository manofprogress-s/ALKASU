import { redirect } from "next/navigation";
import { getContext, myGrants } from "@/lib/session";
import { canAccess } from "@/lib/roles";
import { loadPerf, resolvePeriod, type PerfParams } from "@/lib/perf-server";
import { supabaseServer } from "@/lib/supabase/server";
import { PerfBar } from "@/components/perf/perf-bar";
import { DealerDashboard } from "@/components/perf/dealer-dashboard";
import { Alert } from "@/components/ui/card";

export const metadata = { title: "Bayi performansı" };

/** PF-04: bayi karşılaştırması. Yönetici veya kişiye özel 'bayi_performans' yetkisi; kârlılık yalnızca yönetici. */
export default async function DealerPerformancePage({ searchParams }: { searchParams: Promise<PerfParams> }) {
  const ctx = await getContext();
  const grants = await myGrants();
  if (!canAccess(ctx.role, ctx.blockedAreas, "dealerPerformance", grants)) redirect("/?yetki=yok");
  const sp = await searchParams;
  const { period, today } = resolvePeriod(sp);
  const finance = canAccess(ctx.role, ctx.blockedAreas, "profit");
  const supabase = await supabaseServer();
  const [data, { data: dealerRows }] = await Promise.all([
    loadPerf(ctx.businessId, period, "bayi", finance),
    supabase.from("customers").select("id, name").eq("business_id", ctx.businessId).eq("channel", "bayi").order("code"),
  ]);
  return (
    <div className="-mt-2 md:mt-0">
      <PerfBar base="/performans/bayi" tab="bayi" showDealer={canAccess(ctx.role, ctx.blockedAreas, "salesPerformance")} view={period.view}
        from={period.view === "ozel" ? sp.from : undefined} to={period.view === "ozel" ? sp.to : undefined} label={period.label} today={today} />
      {data.error
        ? <Alert>Veri yüklenemedi (bu sıfır satış anlamına gelmez): {data.error.message}</Alert>
        : <DealerDashboard period={period} lines={data.lines} prevLines={data.prevLines} firstAt={data.firstAt} profit={data.profit}
            dealers={(dealerRows ?? []) as { id: string; name: string }[]} />}
    </div>
  );
}
