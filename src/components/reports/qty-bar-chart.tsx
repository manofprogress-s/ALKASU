import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import { niceMax } from "@/lib/profit";
import type { Bucket, Series } from "@/lib/dealer-performance";

/**
 * Miktar çubuk grafiği (sunucu bileşeni, bağımlılıksız; ProfitChart ile aynı dil). Her dönemde seriler yan yana;
 * devam eden dönem açık tonla ve "devam" etiketiyle çizilir. Dar ekranda yatay kayar, sayfa taşmaz.
 */
export function QtyBarChart({ buckets, series, unit, height = 150 }: { buckets: Bucket[]; series: Series[]; unit: string; height?: number }) {
  const totals = buckets.map((_, i) => series.reduce((s, x) => s + (x.values[i] ?? 0), 0));
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const pct = (v: number) => `${Math.max(0, (v / max) * 100)}%`;
  const minCol = Math.max(44, series.length * 16 + 12);
  return (
    <div>
      {series.length > 1 ? (
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />{s.label}</span>
          ))}
        </div>
      ) : null}
      <div className="overflow-x-auto pb-1">
        <div className="flex gap-1" style={{ minWidth: `${buckets.length * minCol + 36}px` }} role="img"
          aria-label={`${unit} miktarı: ${buckets.map((b, i) => `${b.label} ${totals[i]}`).join(", ")}`}>
          <div className="flex w-8 shrink-0 flex-col justify-between pr-1 text-right text-[10px] text-muted" style={{ height }}>
            <span>{formatNumber(max)}</span><span>{formatNumber(max / 2)}</span><span>0</span>
          </div>
          {buckets.map((b, i) => (
            <div key={b.key} className={cn("flex-1 rounded-lg px-0.5 pt-1", b.partial && "bg-surface-2")} style={{ minWidth: minCol }}>
              <div className="relative flex items-end justify-center gap-0.5 border-b border-border" style={{ height }}>
                <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-border" />
                {series.map((s) => (
                  <div key={s.key} className="w-full max-w-5 rounded-t-sm" title={`${b.label} · ${s.label}: ${formatNumber(s.values[i] ?? 0)} ${unit}`}
                    style={{ height: pct(s.values[i] ?? 0), minHeight: (s.values[i] ?? 0) > 0 ? 2 : 0, background: s.color, opacity: b.partial ? 0.45 : 1 }} />
                ))}
              </div>
              <div className="mt-1 truncate text-center text-[11px] font-medium tabular-nums">{formatNumber(totals[i])}</div>
              <div className={cn("truncate text-center text-[10px]", b.partial ? "font-semibold text-brand" : "text-muted")}>{b.label}</div>
              <div className="truncate text-center text-[10px] text-muted">{b.partial ? "devam ediyor" : b.sub}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
