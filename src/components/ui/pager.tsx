import Link from "next/link";

/** Sayfalama satırı (sunucu bileşeni): "← Önceki · 1–100 / 340 · Sonraki →" */
export function Pager({ page, size, total, href }: { page: number; size: number; total: number; href: (page: number) => string }) {
  if (total <= size && page === 0) return null;
  return (
    <div className="no-print mt-3 flex items-center justify-between text-sm">
      {page > 0 ? <Link href={href(page - 1)} className="text-brand">← Önceki</Link> : <span />}
      <span className="text-muted">{total ? `${page * size + 1}–${Math.min(total, (page + 1) * size)} / ${total}` : "0"}</span>
      {(page + 1) * size < total ? <Link href={href(page + 1)} className="text-brand">Sonraki →</Link> : <span />}
    </div>
  );
}

/** Varsayılan dışında filtre varsa tek dokunuşla temizleme bağlantısı */
export function ClearFilters({ href, show }: { href: string; show: boolean }) {
  if (!show) return null;
  return <Link href={href} className="no-print inline-flex h-9 shrink-0 items-center rounded-full border border-border px-3 text-sm text-muted hover:text-text">Filtreleri temizle</Link>;
}
