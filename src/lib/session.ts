import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { sessionUser } from "@/lib/supabase/claims";
import type { Permission, Role } from "@/lib/roles";
import { canAccess } from "@/lib/roles";

export interface AppContext {
  userId: string;
  email: string | null;
  businessId: string;
  businessName: string;
  locationId: string;
  membershipId: string;
  role: Role;
  displayName: string;
  /** Görünen unvan (yetki değil) */
  title: string | null;
  customerId: string | null;
  mustChangePassword: boolean;
  /** Y-14: bu kullanıcıya kapatılan alanlar ("kasa", "raporlar") */
  blockedAreas: string[];
}

interface ContextRow {
  business_id: string;
  business_name: string;
  location_id: string;
  membership_id: string;
  role: Role;
  display_name: string;
  title?: string | null;
  customer_id: string | null;
  must_change_password: boolean | null;
  blocked_areas?: string[] | null;
}

/** Oturumdaki kullanıcının işletme bağlamı. Oturum yoksa girişe, üyelik yoksa uyarı sayfasına yönlendirir. */
export const getContext = cache(async (): Promise<AppContext> => {
  const supabase = await supabaseServer();
  const user = await sessionUser(supabase);
  if (!user) redirect("/giris");
  const { data, error } = await supabase.rpc("my_context");
  if (error) throw error;
  const rows = (data ?? []) as ContextRow[];
  const row = rows[0];
  if (!row) redirect("/uyelik-yok");
  return {
    userId: user.id,
    email: user.email,
    businessId: row.business_id,
    businessName: row.business_name,
    locationId: row.location_id,
    membershipId: row.membership_id,
    role: row.role,
    displayName: row.display_name,
    title: row.title ?? null,
    customerId: row.customer_id ?? null,
    mustChangePassword: !!row.must_change_password,
    blockedAreas: row.blocked_areas ?? [],
  };
});

/** O-30..O-33: geriye dönük sipariş/teslimat ve bayi adına kapatma yetkisi (yönetici her zaman) */
export const canBackdate = cache(async (): Promise<boolean> => {
  const ctx = await getContext();
  if (ctx.role === "yonetici") return true;
  if (ctx.role !== "satis" && ctx.role !== "sevkiyat") return false;
  const supabase = await supabaseServer();
  const { data } = await supabase.from("memberships").select("can_backdate").eq("id", ctx.membershipId).maybeSingle();
  return !!(data as { can_backdate?: boolean } | null)?.can_backdate;
});

/** Y-10/Y-12: oturumdaki kullanıcının geçerli geçici yetkileri ('stok', 'gecmis_kayit'); bitiş tarihi veritabanında yorumlanır */
export const myGrants = cache(async (): Promise<string[]> => {
  const ctx = await getContext();
  if (ctx.role === "musteri" || ctx.role === "bayi") return [];
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc("my_grants", { p_business: ctx.businessId });
  return ((data ?? []) as { key: string }[]).map((g) => g.key);
});

/** F-42: ürün kartı (ad, birim, fiyat) düzenleme yetkisi (yönetici her zaman) */
export const canProduct = cache(async (): Promise<boolean> => {
  const ctx = await getContext();
  if (ctx.role === "yonetici") return true;
  if (ctx.role !== "satis" && ctx.role !== "sevkiyat") return false;
  const supabase = await supabaseServer();
  const { data } = await supabase.from("memberships").select("can_product").eq("id", ctx.membershipId).maybeSingle();
  return !!(data as { can_product?: boolean } | null)?.can_product;
});

/** F-39: özel fiyat girme/güncelleme yetkisi (yönetici her zaman) */
export const canPrice = cache(async (): Promise<boolean> => {
  const ctx = await getContext();
  if (ctx.role === "yonetici") return true;
  if (ctx.role !== "satis" && ctx.role !== "sevkiyat") return false;
  const supabase = await supabaseServer();
  const { data } = await supabase.from("memberships").select("can_price").eq("id", ctx.membershipId).maybeSingle();
  return !!(data as { can_price?: boolean } | null)?.can_price;
});

/** Sayfa yetkisi: yoksa ana sayfaya döner. */
export async function requirePermission(p: Permission): Promise<AppContext> {
  const ctx = await getContext();
  if (!canAccess(ctx.role, ctx.blockedAreas, p)) redirect("/?yetki=yok");
  return ctx;
}
