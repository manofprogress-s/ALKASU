"use client";
import { useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Droplet, Minus, MoreHorizontal, Plus, ShoppingCart } from "lucide-react";
import { formatTRY, fromKurus, toKurus } from "@/lib/format";
import { brandColor, buildSections, productKind, shortName, unitLabel, type ShopItem } from "@/lib/shop";
import { ProductArt } from "./product-art";

export type Qty = Record<string, number>;

export function cartTotals(items: ShopItem[], qty: Qty) {
  const chosen = items.filter((i) => (qty[i.unitId] ?? 0) > 0);
  const totalK = chosen.reduce((s, i) => s + toKurus(i.price * (qty[i.unitId] ?? 0)), 0);
  const count = chosen.reduce((s, i) => s + (qty[i.unitId] ?? 0), 0);
  return { chosen, totalK, count };
}

export function nextQty(q: Qty, unitId: string, d: number): Qty {
  return { ...q, [unitId]: Math.max(0, Math.min(1000, (q[unitId] ?? 0) + d)) };
}

/** Ürün görseli: yüklenmiş fotoğraf, yoksa markanın renginde çizim */
export function ItemImage({ item, className }: { item: ShopItem; className?: string }) {
  if (item.imageUrl) {
    // Supabase Storage'daki küçük (≤600 px) webp; Next görüntü servisi gerekmiyor
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={item.imageUrl} alt="" loading="lazy" className={`object-contain ${className ?? ""}`} />;
  }
  return <ProductArt kind={productKind(item)} color={brandColor(item.brand)} className={className} />;
}

/** Personel ekranında adet elle yazılabilir: yazılan sayı ile mevcut adet arasındaki fark tek adımda uygulanır */
function QtyInput({ n, onStep, label }: { n: number; onStep: (d: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number.parseInt(draft, 10);
    setDraft(null);
    if (Number.isFinite(v) && v >= 0 && v <= 10000 && v !== n) onStep(v - n);
  };
  return (
    <input
      inputMode="numeric"
      aria-label={`${label} adedi`}
      value={draft ?? String(n)}
      onFocus={(e) => { setDraft(String(n)); e.currentTarget.select(); }}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 5))}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
      className="num h-9 w-12 rounded-lg border border-transparent bg-transparent text-center text-base font-semibold text-text focus:border-brand focus:bg-surface focus:outline-none"
    />
  );
}

export function Stepper({ n, onStep, size = "md", label, typeable }: { n: number; onStep: (d: number) => void; size?: "sm" | "md" | "lg"; label: string; typeable?: boolean }) {
  const b = size === "lg" ? "h-11 w-11" : size === "sm" ? "h-9 w-9" : "h-10 w-10";
  if (n === 0) {
    return (
      <button type="button" aria-label={`${label} ekle`} onClick={() => onStep(1)}
        className={`${b} inline-flex items-center justify-center rounded-full bg-brand text-white transition hover:bg-brand/90 active:scale-95`}>
        <Plus className="h-5 w-5" strokeWidth={2.6} />
      </button>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface p-0.5">
      <button type="button" aria-label={`${label} azalt`} onClick={() => onStep(-1)}
        className={`${b} inline-flex items-center justify-center rounded-full bg-surface-2 text-text active:scale-95`}>
        <Minus className="h-4 w-4" strokeWidth={2.6} />
      </button>
      {typeable ? <QtyInput n={n} onStep={onStep} label={label} /> : <span className="num w-8 text-center text-base font-semibold text-text" aria-live="polite">{n}</span>}
      <button type="button" aria-label={`${label} artır`} onClick={() => onStep(1)}
        className={`${b} inline-flex items-center justify-center rounded-full bg-brand text-white hover:bg-brand/90 active:scale-95`}>
        <Plus className="h-4 w-4" strokeWidth={2.6} />
      </button>
    </span>
  );
}

/** Mağaza düzeni (yalnızca yönetici, W-11): basılı tut / dokun / "⋯" */
export interface ShopEdit {
  onPress: (item: ShopItem, how: "long" | "tap") => void;
  selectedId?: string | null;
  /** Bölümü yukarı/aşağı taşı (W-12) */
  onMoveSection?: (key: string, dir: -1 | 1) => void;
}

/** 450 ms basılı tutma (telefon); kaydırma başlarsa iptal */
function useLongPress(onLong: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const clear = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  return {
    fired,
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        fired.current = false;
        start.current = { x: e.clientX, y: e.clientY };
        clear();
        timer.current = setTimeout(() => { fired.current = true; onLong(); }, 450);
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) clear();
      },
      onPointerUp: clear,
      onPointerLeave: clear,
      onPointerCancel: clear,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    },
  };
}

/** dense: sipariş ekranı — küçük görsel, az boşluk (kart sütunu ekrana göre otomatik) */
function ItemCard({ item, n, onStep, edit, plain, compact, dense }: { item: ShopItem; n: number; onStep: (d: number) => void; edit?: ShopEdit; plain?: boolean; compact?: boolean; dense?: boolean }) {
  const name = shortName(item);
  const lp = useLongPress(() => edit?.onPress(item, "long"));
  const selected = edit?.selectedId === item.unitId;
  return (
    <div
      {...(edit ? lp.handlers : {})}
      onClick={edit ? () => { if (!lp.fired.current) edit.onPress(item, "tap"); } : undefined}
      className={`flex h-full select-none flex-col items-center rounded-xl border bg-surface ${dense ? "p-1.5" : "p-3"} text-center transition [-webkit-touch-callout:none] ${
        selected ? "border-warn ring-4 ring-warn/40" : n ? "border-brand" : "border-border hover:border-gray-300"} ${edit ? "cursor-pointer active:scale-[0.98]" : ""}`}
    >
      <ItemImage item={item} className={`pointer-events-none w-full ${dense ? "h-14" : compact ? "h-20" : "h-28"}`} />
      <div className={dense ? "mt-1 line-clamp-2 min-h-[2.25rem] text-sm font-semibold leading-tight" : "mt-1.5 line-clamp-2 min-h-[2.5rem] text-[15px] font-semibold leading-tight"}>{name}</div>
      <div className="mt-0.5 text-xs text-muted">{unitLabel(item)}</div>
      <div className={`num mt-0.5 font-semibold text-text ${item.note ? "" : dense ? "mb-1" : "mb-2"}`}>{item.noPrice ? <span className="text-sm text-warn">Fiyat girilecek</span> : formatTRY(item.price)}</div>
      {item.note ? <div className={`num mb-2 text-[11px] ${item.noteDanger ? "font-medium text-danger" : "text-muted"}`}>{item.note}</div> : null}
      <div className="mt-auto">
        {plain ? null : edit ? (
          <span className="inline-flex h-10 items-center gap-1 rounded-full bg-surface-2 px-3 text-sm text-muted">
            <MoreHorizontal className="h-4 w-4" /> Düzenle
          </span>
        ) : compact ? (
          // Personel (satış / sipariş): adede dokunup yazılabilir, +10 ile hızlı ekleme (kurumsal 15–75 damacana)
          <span className={`flex flex-col items-center ${dense ? "gap-1" : "gap-1.5"}`}>
            <Stepper n={n} onStep={onStep} label={name} typeable size={dense ? "sm" : "md"} />
            <button type="button" onClick={() => onStep(10)} aria-label={`${name} 10 ekle`}
              className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted hover:border-brand hover:text-brand active:scale-95">+10</button>
          </span>
        ) : <Stepper n={n} onStep={onStep} label={name} />}
      </div>
    </div>
  );
}

/** Sipariş ekranı ızgarası: kart en az 8,75 rem (≈140 px; adet kutusu ve +/− sığar, 320 px ekranda 2 sütun), sütun sayısı kullanılabilir genişliğe göre */
const DENSE_GRID = "grid grid-cols-[repeat(auto-fill,minmax(8.75rem,1fr))] gap-2";

/** Marka bölümleri + yatay kaydırmalı kartlar (W-08). "›" ile bölüm ızgara olarak açılır. */
export function ShopCatalog({ items, qty, onStep, edit, staff, dense }: {
  items: ShopItem[]; qty: Qty; onStep: (unitId: string, d: number) => void;
  /** Yönetici düzenleme modu: bölüm başlığında ↑ ↓; çok satanların ürünleri otomatiktir (yalnızca bölüm taşınır) */
  edit?: ShopEdit;
  /** Satış / sipariş ekranı (W-13): karşılama yok, kartlar daha sıkı */
  staff?: boolean;
  /** Sipariş ekranı: kartlar yatay kaydırma yerine genişliğe göre sütunlara dizilir, alt satıra geçer */
  dense?: boolean;
}) {
  const sections = useMemo(() => buildSections(items), [items]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  return (
    <div className={staff ? "space-y-3" : "space-y-4"}>
      {staff ? null : (
        <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3">
          <Droplet className="h-7 w-7 shrink-0 text-brand" />
          <p className="leading-snug">
            <span className="block font-semibold">Siparişin kolay, suyun kapında, teslimatın takipte.</span>
            <span className="block text-xs text-muted">ALKASU — Alay Ticaret’in 10 yıllık tecrübesiyle.</span>
          </p>
        </div>
      )}
      {sections.map((s, si) => {
        const expanded = open[s.key] ?? false;
        return (
          <section key={s.key} className={staff ? "border-t border-border pt-3 first:border-0 first:pt-0" : "rounded-2xl border border-border bg-surface p-3"} aria-labelledby={`h-${s.key}`}>
            <div className="mb-2 flex items-center justify-between px-1">
              <h2 id={`h-${s.key}`} className={`${staff ? "text-base" : "text-lg"} font-semibold text-text`}>{s.title}</h2>
              {edit?.onMoveSection ? (
                <span className="flex gap-1.5">
                  <button type="button" aria-label={`${s.title} bölümünü yukarı taşı`} disabled={si === 0} onClick={() => edit.onMoveSection!(s.key, -1)}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface text-muted disabled:opacity-30">
                    <ArrowUp className="h-5 w-5" />
                  </button>
                  <button type="button" aria-label={`${s.title} bölümünü aşağı taşı`} disabled={si === sections.length - 1} onClick={() => edit.onMoveSection!(s.key, 1)}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface text-muted disabled:opacity-30">
                    <ArrowDown className="h-5 w-5" />
                  </button>
                </span>
              ) : s.items.length > 2 && !dense ? (
                <button type="button" onClick={() => setOpen((o) => ({ ...o, [s.key]: !expanded }))}
                  aria-expanded={expanded} aria-label={expanded ? "Daralt" : "Tümünü göster"}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface text-muted hover:text-text">
                  <ChevronRight className={`h-5 w-5 transition ${expanded ? "rotate-90" : ""}`} />
                </button>
              ) : null}
            </div>
            <ul className={dense ? DENSE_GRID : expanded
              ? "grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4"
              : "-mx-3 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"}>
              {s.items.map((i) => (
                <li key={i.unitId} className={dense || expanded ? "" : "w-[42%] shrink-0 snap-start sm:w-44"}>
                  <ItemCard item={i} n={qty[i.unitId] ?? 0} onStep={(d) => onStep(i.unitId, d)}
                    edit={edit && s.key !== "top" ? edit : undefined} plain={!!edit && s.key === "top"} compact={staff} dense={dense} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Arama sonucu: bölümsüz ızgara (W-13) */
export function ShopGrid({ items, qty, onStep, empty = "Ürün bulunamadı", dense }: { items: ShopItem[]; qty: Qty; onStep: (unitId: string, d: number) => void; empty?: string; dense?: boolean }) {
  if (!items.length) return <p className="py-10 text-center text-muted">{empty}</p>;
  return (
    <ul className={dense ? DENSE_GRID : "grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4"}>
      {items.map((i) => (
        <li key={i.unitId}>
          <ItemCard item={i} n={qty[i.unitId] ?? 0} onStep={(d) => onStep(i.unitId, d)} compact dense={dense} />
        </li>
      ))}
    </ul>
  );
}

/** Üstteki sepet düğmesi */
export function CartButton({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="relative inline-flex items-center gap-1.5 rounded-full px-2 py-1 font-semibold text-brand">
      <ShoppingCart className="h-6 w-6" />
      <span>Sepetim</span>
      <span className={`num inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-sm ${count ? "bg-brand text-white" : "bg-surface-2 text-muted"}`}>{count}</span>
    </button>
  );
}

/** Alttaki sabit çubuk: seçim özeti + Sepeti onayla */
export function CartBar({ count, totalK, onConfirm, label = "Sepeti onayla", inApp = false }: {
  count: number; totalK: number; onConfirm: () => void; label?: string;
  /** Uygulama içinde: telefonda alt gezinme çubuğunun üstünde durur */
  inApp?: boolean;
}) {
  if (!count) return null;
  return (
    <div className={`fixed inset-x-0 z-30 px-3 pt-2 ${inApp ? "bottom-[calc(3.75rem+env(safe-area-inset-bottom))] pb-2 md:bottom-0 md:pb-3" : "bottom-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]"}`}>
      <div className="mx-auto flex max-w-2xl items-center gap-3 rounded-2xl border border-border bg-surface/95 p-2 pl-4 shadow-lg backdrop-blur">
        <div className="min-w-0 flex-1 leading-tight">
          <div className="font-bold">{count} ürün seçildi</div>
          <div className="num text-sm text-muted">{formatTRY(fromKurus(totalK))}</div>
        </div>
        <button type="button" onClick={onConfirm} className="h-12 rounded-xl bg-brand px-6 text-base font-semibold text-white hover:bg-brand/90 active:scale-[0.98]">
          {label}
        </button>
      </div>
    </div>
  );
}

/** Sepet özeti (onay adımı) */
export function CartList({ items, qty, onStep }: { items: ShopItem[]; qty: Qty; onStep: (unitId: string, d: number) => void }) {
  const { chosen, totalK } = cartTotals(items, qty);
  return (
    <div>
      {chosen.length === 0 ? <p className="py-4 text-center text-muted">Sepetiniz boş.</p> : (
        <ul className="divide-y divide-border">
          {chosen.map((i) => (
            <li key={i.unitId} className="flex items-center gap-3 py-2">
              <ItemImage item={i} className="h-14 w-12 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium leading-tight">{i.productName}</span>
                <span className="num block text-sm text-muted">{unitLabel(i)} · {formatTRY(i.price)}</span>
              </span>
              <Stepper n={qty[i.unitId] ?? 0} onStep={(d) => onStep(i.unitId, d)} label={i.productName} />
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1 flex justify-between border-t border-border pt-2 text-lg font-bold">
        <span>Toplam</span><span className="num">{formatTRY(fromKurus(totalK))}</span>
      </div>
    </div>
  );
}
