"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { addDaysISO, todayISO } from "@/lib/format";
import { Input } from "./field";
import { Button } from "./button";

/**
 * Tarih aralığı filtresi. Diğer filtreler adreste korunur, sayfa başa döner.
 * `allowAll`: tarih seçilmemiş durum ("Tüm tarihler") geçerlidir; boş from/to tarih süzmesi yok demektir.
 */
export function DateFilter({ from, to, allowAll = false }: { from: string; to: string; allowAll?: boolean }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const go = (f: string, t: string) => {
    const p = new URLSearchParams(params.toString());
    if (f) p.set("from", f); else p.delete("from");
    if (t) p.set("to", t); else p.delete("to");
    p.delete("sayfa");
    const s = p.toString();
    router.push(`${path}${s ? `?${s}` : ""}`);
  };
  const today = todayISO();
  const monthStart = `${today.slice(0, 8)}01`;
  const is = (f: string, t: string) => from === f && to === t;
  return (
    <div className="no-print mb-4 flex flex-wrap items-end gap-2">
      {allowAll ? <Button size="sm" variant={!from && !to ? "primary" : "secondary"} onClick={() => go("", "")}>Tüm tarihler</Button> : null}
      <Button size="sm" variant={is(today, today) ? "primary" : "secondary"} onClick={() => go(today, today)}>Bugün</Button>
      <Button size="sm" variant={is(addDaysISO(today, -1), addDaysISO(today, -1)) ? "primary" : "secondary"} onClick={() => go(addDaysISO(today, -1), addDaysISO(today, -1))}>Dün</Button>
      <Button size="sm" variant={is(addDaysISO(today, -6), today) ? "primary" : "secondary"} onClick={() => go(addDaysISO(today, -6), today)}>7 gün</Button>
      <Button size="sm" variant={is(monthStart, today) ? "primary" : "secondary"} onClick={() => go(monthStart, today)}>Bu ay</Button>
      <Input type="date" className="h-9 w-auto" value={from} max={to || undefined} onChange={(e) => (e.target.value || allowAll) && go(e.target.value, to || e.target.value)} aria-label="Başlangıç" />
      <Input type="date" className="h-9 w-auto" value={to} min={from || undefined} onChange={(e) => (e.target.value || allowAll) && go(from || e.target.value, e.target.value)} aria-label="Bitiş" />
    </div>
  );
}
