import "server-only";
import { supabaseServer } from "@/lib/supabase/server";
import { buildCustomPeriod, buildPeriod, istanbulNow, parseView, type PerfLine, type Period, type ProfitLine } from "@/lib/performance";

export type PerfParams = { gorunum?: string; from?: string; to?: string };

/** Ortak zaman filtresi: özel aralık geçerliyse o, değilse 7 gün / 4 hafta / 6 ay */
export function resolvePeriod(sp: PerfParams): { period: Period; today: string } {
  const now = istanbulNow();
  return { period: buildCustomPeriod(sp.from, sp.to, now) ?? buildPeriod(parseView(sp.gorunum), now), today: now.slice(0, 10) };
}

const toLines = (d: unknown) => ((d ?? []) as PerfLine[]).map((r) => ({ ...r, qty: Number(r.qty), revenue: Number(r.revenue) }));

/**
 * Pano verisi: dönem + önceki eşdeğer dönem satırları, kayıt başlangıcı; finans yalnızca istenirse (yönetici).
 * Yetki veritabanında da denetlenir: yetkisiz çağrıda RPC hata döner, finans RPC'si yöneticiden başkasına kapalıdır.
 */
export async function loadPerf(businessId: string, period: Period, scope: "all" | "bayi", withProfit: boolean) {
  const supabase = await supabaseServer();
  const base = { p_business: businessId, p_bucket: period.bucket, p_scope: scope };
  const [cur, prev, meta, profit] = await Promise.all([
    supabase.rpc("sales_performance", { ...base, p_from: period.from, p_to: period.to }),
    supabase.rpc("sales_performance", { ...base, p_from: period.prevFrom, p_to: period.prevTo }),
    supabase.rpc("sales_performance_meta", { p_business: businessId, p_scope: scope }),
    withProfit ? supabase.rpc("sales_profit", { ...base, p_from: period.from, p_to: period.to }) : Promise.resolve({ data: null, error: null }),
  ]);
  return {
    error: cur.error ?? prev.error ?? meta.error ?? profit.error,
    lines: toLines(cur.data),
    prevLines: toLines(prev.data),
    firstAt: ((meta.data ?? {}) as { first_at?: string | null }).first_at ?? null,
    profit: withProfit ? ((profit.data ?? []) as ProfitLine[]).map((r) => ({ ...r, revenue: Number(r.revenue), cogs: Number(r.cogs), missing_lines: Number(r.missing_lines) })) : null,
  };
}
