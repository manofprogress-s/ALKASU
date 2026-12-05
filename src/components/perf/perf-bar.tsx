"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarRange } from "lucide-react";
import { cn } from "@/lib/cn";
import { VIEW_SHORT, type View } from "@/lib/performance";

/**
 * Pano üst satırı (PF-02): Satış / Bayi sekmesi + ortak zaman filtresi + özel aralık (açılır, yer kaplamaz).
 * Zaman değişince sayfa yeni dönemle yüklenir; panodaki üç grafik aynı dönemi kullanır.
 */
export function PerfBar({ base, tab, showDealer, view, from, to, label, today }: {
  base: "/performans" | "/performans/bayi"; tab: "satis" | "bayi"; showDealer: boolean; view: View;
  from?: string; to?: string; label: string; today: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(from ?? "");
  const [t, setT] = useState(to ?? today);
  const pill = (active: boolean) => cn("inline-flex h-7 shrink-0 items-center rounded-lg px-2.5 text-xs font-medium", active ? "bg-brand text-white" : "bg-surface-2 text-muted");
  return (
    <div className="mb-2">
      <div className="flex min-w-0 items-center gap-1.5">
        {showDealer ? (
          <nav className="flex shrink-0 gap-1" aria-label="Pano">
            <Link href="/performans" className={pill(tab === "satis")} aria-current={tab === "satis" ? "page" : undefined}>Satış</Link>
            <Link href="/performans/bayi" className={pill(tab === "bayi")} aria-current={tab === "bayi" ? "page" : undefined}>Bayi</Link>
          </nav>
        ) : <h1 className="shrink-0 text-sm font-semibold">{tab === "bayi" ? "Bayi performansı" : "Satış performansı"}</h1>}
        <div className="ml-auto flex min-w-0 gap-1" role="group" aria-label="Dönem">
          {(Object.keys(VIEW_SHORT) as (keyof typeof VIEW_SHORT)[]).map((k) => (
            <Link key={k} href={k === "gun" ? base : `${base}?gorunum=${k}`} className={pill(view === k)}>{VIEW_SHORT[k]}</Link>
          ))}
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Özel tarih aralığı" className={pill(view === "ozel")}>
            <CalendarRange className="h-4 w-4" />
          </button>
        </div>
      </div>
      {open ? (
        <form className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-surface p-1.5 text-xs"
          onSubmit={(e) => { e.preventDefault(); if (f && t) { setOpen(false); router.push(`${base}?from=${f}&to=${t}`); } }}>
          <input type="date" value={f} max={t || today} onChange={(e) => setF(e.target.value)} aria-label="Başlangıç" className="h-7 min-w-0 flex-1 rounded border border-border bg-surface px-1" />
          <input type="date" value={t} min={f || undefined} max={today} onChange={(e) => setT(e.target.value)} aria-label="Bitiş" className="h-7 min-w-0 flex-1 rounded border border-border bg-surface px-1" />
          <button type="submit" className="h-7 rounded bg-brand px-2.5 font-medium text-white">Uygula</button>
          <span className="w-full text-[11px] text-muted">En çok 400 gün. ≤14 gün günlük, ≤14 hafta haftalık, üstü aylık gösterilir.</span>
        </form>
      ) : null}
      <p className="mt-0.5 truncate text-[11px] leading-4 text-muted">{label}</p>
    </div>
  );
}
