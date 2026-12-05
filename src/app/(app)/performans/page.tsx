import { myGrants, requirePermission } from "@/lib/session";
import { canAccess } from "@/lib/roles";
import { loadPerf, resolvePeriod, type PerfParams } from "@/lib/perf-server";
import { PerfBar } from "@/components/perf/perf-bar";
import { SalesDashboard } from "@/components/perf/sales-dashboard";
import { Alert } from "@/components/ui/card";

export const metadata = { title: "Satış performansı" };

/** PF-03: genel satış performansı. Finans katmanı yalnızca yönetici (arayüz + sales_profit RPC'si). */
export default async function SalesPerformancePage({ searchParams }: { searchParams: Promise<PerfParams> }) {
  const ctx = await requirePermission("salesPerformance");
  const sp = await searchParams;
  const { period, today } = resolvePeriod(sp);
  const grants = await myGrants();
  const finance = canAccess(ctx.role, ctx.blockedAreas, "profit");
  const data = await loadPerf(ctx.businessId, period, "all", finance);
  return (
    <div className="-mt-2 md:mt-0">
      <PerfBar base="/performans" tab="satis" showDealer={canAccess(ctx.role, ctx.blockedAreas, "dealerPerformance", grants)} view={period.view}
        from={period.view === "ozel" ? sp.from : undefined} to={period.view === "ozel" ? sp.to : undefined} label={period.label} today={today} />
      {data.error
        ? <Alert>Veri yüklenemedi (bu sıfır satış anlamına gelmez): {data.error.message}</Alert>
        : <SalesDashboard period={period} lines={data.lines} prevLines={data.prevLines} firstAt={data.firstAt} profit={data.profit} />}
    </div>
  );
}
