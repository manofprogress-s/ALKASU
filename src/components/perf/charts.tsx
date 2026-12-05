"use client";
// Kompakt pano grafikleri (D-131): bağımlılıksız, CSS/SVG. Grafik yüksekliği ekran yüksekliğine göre ölçeklenir,
// genişlik kapsayıcıya sığar (yatay taşma yok). Dokunulan dönem/satır ayrıntısı kartın alt satırında gösterilir.
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Bucket } from "@/lib/performance";

/** Küçük seçim düğmeleri (grafik içi) */
export function Seg<K extends string>({ options, value, onChange, label }: {
  options: { key: K; label: string; disabled?: boolean }[]; value: K; onChange: (k: K) => void; label: string;
}) {
  return (
    // Not: globals.css'te button "font: inherit" olduğu için yazı boyutu kapsayıcıda verilir
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-lg bg-surface-2 p-0.5 text-xs leading-none">
      {options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={value === o.key} disabled={o.disabled}
          onClick={() => onChange(o.key)}
          className={cn("h-6 rounded-md px-2 font-medium whitespace-nowrap disabled:opacity-40",
            value === o.key ? "bg-surface text-text shadow-sm" : "text-muted")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Kart: başlık satırı + içerik + tek satırlık ayrıntı (dokunma) */
export function PerfCard({ title, right, controls, detail, children }: {
  title: ReactNode; right?: ReactNode; controls?: ReactNode; detail?: ReactNode; children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-surface p-2.5">
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <h2 className="min-w-0 truncate text-[13px] font-semibold">{title}</h2>
        {right ? <div className="flex shrink-0 items-baseline gap-1.5 text-right text-[13px]">{right}</div> : null}
      </div>
      {controls ? <div className="flex min-w-0 flex-wrap items-center gap-1">{controls}</div> : null}
      {children}
      <div className="min-h-4 truncate text-[11px] leading-4 text-muted" aria-live="polite">{detail}</div>
    </section>
  );
}

export interface Stack { key: string; label: string; color: string; values: number[] }
const CHART_H = "h-[clamp(52px,9.5dvh,150px)] lg:h-40";

/** Dönem çubukları; birden fazla seri varsa yığılmış. Devam eden dönem açık tonla. */
export function MiniBars({ buckets, stacks, active, onPick, fmt }: {
  buckets: Bucket[]; stacks: Stack[]; active: number | null; onPick: (i: number) => void; fmt: (v: number) => string;
}) {
  const totals = buckets.map((_, i) => stacks.reduce((s, x) => s + Math.max(0, x.values[i] ?? 0), 0));
  const max = Math.max(1, ...totals);
  const showVals = buckets.length <= 8;
  const every = buckets.length > 8 ? Math.ceil(buckets.length / 7) : 1;
  return (
    <div>
      <div className={cn("flex items-end gap-1 border-b border-border", CHART_H)} role="img"
        aria-label={buckets.map((b, i) => `${b.label}: ${fmt(totals[i]!)}`).join(", ")}>
        {buckets.map((b, i) => (
          <button key={b.key} type="button" onClick={() => onPick(i)} aria-label={`${b.label}: ${fmt(totals[i]!)}`}
            className={cn("flex h-full min-w-0 flex-1 flex-col justify-end rounded-t", active === i && "bg-surface-2")}>
            {showVals ? <span className="mb-0.5 truncate text-center text-[10px] leading-none tabular-nums text-muted">{totals[i] ? fmt(totals[i]!) : ""}</span> : null}
            <span className="mx-auto flex w-full max-w-8 flex-col-reverse overflow-hidden rounded-t-sm" style={{ height: `${(totals[i]! / max) * 82}%`, opacity: b.partial ? 0.5 : 1 }}>
              {stacks.map((s) => (
                <span key={s.key} style={{ height: totals[i] ? `${(Math.max(0, s.values[i] ?? 0) / totals[i]!) * 100}%` : 0, background: s.color }} />
              ))}
            </span>
          </button>
        ))}
      </div>
      <div className="flex gap-1">
        {buckets.map((b, i) => (
          <span key={b.key} className={cn("min-w-0 flex-1 truncate text-center text-[10px] leading-tight", b.partial ? "font-semibold text-brand" : "text-muted")}>
            {i % every === 0 || b.partial ? (b.partial ? `${b.label}*` : b.label) : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Çok serili çizgi (bayi trendi); dönem sütununa dokunulunca ayrıntı */
export function MiniLines({ buckets, series, active, onPick, fmt }: {
  buckets: Bucket[]; series: Stack[]; active: number | null; onPick: (i: number) => void; fmt: (v: number) => string;
}) {
  const n = buckets.length;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const x = (i: number) => (n === 1 ? 50 : (i / (n - 1)) * 100);
  const y = (v: number) => 96 - (Math.max(0, v) / max) * 88;
  const every = n > 8 ? Math.ceil(n / 7) : 1;
  return (
    <div>
      <div className={cn("relative border-b border-border", CHART_H)} role="img"
        aria-label={series.map((s) => `${s.label}: ${s.values.map((v, i) => `${buckets[i]!.label} ${fmt(v)}`).join(", ")}`).join("; ")}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
          {active !== null ? <line x1={x(active)} x2={x(active)} y1="0" y2="100" className="stroke-border" strokeWidth="1" vectorEffect="non-scaling-stroke" /> : null}
          {series.map((s) => (
            <polyline key={s.key} fill="none" stroke={s.color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round"
              points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
          ))}
        </svg>
        <div className="absolute inset-0 flex">
          {buckets.map((b, i) => (
            <button key={b.key} type="button" className="h-full flex-1" onClick={() => onPick(i)} aria-label={b.label} />
          ))}
        </div>
      </div>
      <div className="flex justify-between">
        {buckets.map((b, i) => (
          <span key={b.key} className={cn("truncate text-[10px] leading-tight", b.partial ? "font-semibold text-brand" : "text-muted")}>
            {i % every === 0 || b.partial ? (b.partial ? `${b.label}*` : b.label) : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

export interface HRow { key: string; label: string; value: number; display: string; sub?: ReactNode; color?: string; segments?: { color: string; value: number }[] }

/** Yatay çubuk listesi (ürün, bayi, finans satırları) */
export function HBars({ rows, onPick, active }: { rows: HRow[]; onPick?: (r: HRow) => void; active?: string | null }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <ul className="space-y-0.5 text-xs">
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" onClick={() => onPick?.(r)}
            className={cn("grid h-[18px] w-full grid-cols-[minmax(0,6.5rem)_1fr_auto] items-center gap-2 rounded text-left", active === r.key && "bg-surface-2")}>
            <span className="truncate">{r.label}</span>
            <span className="flex h-2.5 overflow-hidden rounded-full bg-surface-2">
              {r.segments ? r.segments.map((s, i) => (
                <span key={i} style={{ width: `${(Math.max(0, s.value) / max) * 100}%`, background: s.color }} />
              )) : <span style={{ width: `${(Math.max(0, r.value) / max) * 100}%`, background: r.color ?? "var(--color-brand, #0a6fb8)" }} />}
            </span>
            <span className="text-right tabular-nums">{r.display}{r.sub ? <span className="ml-1 text-muted">{r.sub}</span> : null}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Seri renk anahtarı (tek satır, taşarsa kırpılır) */
export function Legend({ items }: { items: { key: string; label: string; color: string; extra?: string }[] }) {
  return (
    <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
      {items.map((i) => (
        <span key={i.key} className="inline-flex min-w-0 items-center gap-1">
          <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: i.color }} />
          <span className="truncate">{i.label}</span>
          {i.extra ? <span className="tabular-nums text-muted">{i.extra}</span> : null}
        </span>
      ))}
    </div>
  );
}
