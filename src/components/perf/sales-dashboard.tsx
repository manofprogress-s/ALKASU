"use client";
import { useState } from "react";
import {
  GROUPS, compare, fmt, fmtPct, perBucket, pick, profitSummary, sum, topKeys, totalsBy, unitLabel, unitsOf,
  type Group, type Metric, type PerfLine, type Period, type ProfitLine,
} from "@/lib/performance";
import { HBars, Legend, MiniBars, PerfCard, Seg } from "./charts";

const BRAND_COLORS = ["#0a6fb8", "#0c8599", "#e8590c", "#7048e8", "#8a94a6"];
const GROUP_SHORT: Record<Group, string> = { damacana: "Damacana", pet: "PET", soda: "Soda", diger: "Diğer" };

/**
 * Satış performansı (PF-03): 1) satış trendi, 2) marka payı, 3) finans (yönetici) / ürünler.
 * Grup, birim ve metrik seçimi 1. ve 2. grafikte ortaktır; aynı satırlardan hesaplanır.
 */
export function SalesDashboard({ period, lines, prevLines, firstAt, profit }: {
  period: Period; lines: PerfLine[]; prevLines: PerfLine[]; firstAt: string | null; profit: ProfitLine[] | null;
}) {
  const [grp, setGrp] = useState<Group>("damacana");
  const [metric, setMetric] = useState<Metric>("qty");
  const [unitSel, setUnitSel] = useState<Record<string, string>>({});
  const [view3, setView3] = useState<"fin" | "urun">(profit ? "fin" : "urun");
  const [d1, setD1] = useState<number | null>(null);
  const [d2, setD2] = useState<number | null>(null);
  const [d3, setD3] = useState<string | null>(null);

  const units = unitsOf(lines, grp);
  const unit = unitSel[grp] && units.includes(unitSel[grp]!) ? unitSel[grp]! : units[0] ?? null;
  const sel = { grp, unit, metric };
  const cur = pick(lines, sel);
  const prev = pick(prevLines, sel);
  const total = sum(cur, metric);
  const cmp = compare(total, sum(prev, metric), period.prevFrom, firstAt);
  const f = (v: number) => fmt(v, metric, metric === "qty" ? unit : null);
  const fShort = (v: number) => (metric === "rev" ? fmt(v, "rev") : new Intl.NumberFormat("tr-TR", { notation: "compact" }).format(v));
  const trend = perBucket(cur, period.buckets, metric);
  const bucketLabel = (i: number) => `${period.buckets[i]!.label}${period.buckets[i]!.partial ? " (devam ediyor)" : ""}`;

  // Marka: ilk 4 marka + kalanlar
  const brands = topKeys(cur, (l) => l.brand, metric, 4);
  const brandKey = (l: PerfLine) => (brands.includes(l.brand) ? l.brand : "Diğer markalar");
  const brandTotals = totalsBy(cur, brandKey, metric);
  const stacks = brandTotals.map((b, i) => ({
    key: b.key, label: b.key, color: BRAND_COLORS[i % BRAND_COLORS.length]!,
    values: perBucket(cur.filter((l) => brandKey(l) === b.key), period.buckets, metric),
  }));
  const share = (v: number) => (total > 0 ? `%${Math.round((v / total) * 100)}` : "");

  // Ürünler: ilk 5, önceki dönemle
  const prodTotals = totalsBy(cur, (l) => l.product, metric).slice(0, 5);
  const prevProd = new Map(totalsBy(prev, (l) => l.product, metric).map((x) => [x.key, x.value]));
  const ps = profit ? profitSummary(profit) : null;

  return (
    <div className="grid gap-2 lg:grid-cols-3">
      <PerfCard
        title={<>Satış trendi <span className="font-normal text-muted">· {metric === "rev" ? "ciro, KDV dahil" : "miktar"}</span></>}
        right={<span title={cmp.note} className={cmp.pct === null ? "text-muted" : cmp.pct >= 0 ? "font-semibold text-ok" : "font-semibold text-danger"}>{cmp.pct === null ? "—" : fmtPct(cmp.pct)}</span>}
        controls={<>
          <Seg label="Ürün grubu" value={grp} onChange={(g) => { setGrp(g); setD1(null); setD2(null); setD3(null); }} options={GROUPS.map((g) => ({ key: g.key, label: GROUP_SHORT[g.key] }))} />
          <Seg label="Metrik" value={metric} onChange={setMetric} options={[{ key: "qty", label: "Adet" }, { key: "rev", label: "₺" }]} />
        </>}
        detail={d1 !== null ? `${bucketLabel(d1)}: ${f(trend[d1]!)}` : cmp.pct === null ? cmp.note : `Önceki dönem (${period.prevLabel}): ${f(sum(prev, metric))}`}
      >
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="text-xl font-semibold tabular-nums">{fmt(total, metric)}</span>
          {metric === "qty" ? (
            units.length > 1 ? (
              <select aria-label="Birim" value={unit ?? ""} onChange={(e) => setUnitSel({ ...unitSel, [grp]: e.target.value })}
                className="h-6 rounded border border-border bg-surface px-1 text-xs">
                {units.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}
              </select>
            ) : <span className="text-sm text-muted">{unit ? unitLabel(unit) : ""}</span>
          ) : null}
          {metric === "qty" && units.length > 1 ? <span className="truncate text-[11px] text-muted">birimler ayrı sayılır</span> : null}
        </div>
        <MiniBars buckets={period.buckets} stacks={[{ key: "t", label: "Toplam", color: "var(--color-brand)", values: trend }]} active={d1} onPick={setD1} fmt={fShort} />
      </PerfCard>

      <PerfCard
        title={<>Marka payı <span className="font-normal text-muted">· {GROUPS.find((g) => g.key === grp)!.label}{metric === "qty" && unit ? `, ${unitLabel(unit)}` : ""}</span></>}
        detail={d2 !== null ? `${bucketLabel(d2)}: ${stacks.map((s) => `${s.label} ${f(s.values[d2]!)}`).join(" · ")}` : "Dönem çubuğuna dokunun: marka kırılımı"}
      >
        {stacks.length ? (
          <>
            <Legend items={stacks.map((s, i) => ({ key: s.key, label: s.label, color: s.color, extra: `${fmt(brandTotals[i]!.value, metric)} · ${share(brandTotals[i]!.value)}` }))} />
            <MiniBars buckets={period.buckets} stacks={stacks} active={d2} onPick={setD2} fmt={fShort} />
          </>
        ) : <Empty />}
      </PerfCard>

      <PerfCard
        title={view3 === "fin" ? <>Finansal performans <span className="font-normal text-muted">· tüm ürünler</span></> : <>Ürünler <span className="font-normal text-muted">· {GROUPS.find((g) => g.key === grp)!.label}</span></>}
        controls={ps ? <Seg label="Görünüm" value={view3} onChange={(v) => { setView3(v); setD3(null); }} options={[{ key: "fin", label: "Finans" }, { key: "urun", label: "Ürünler" }]} /> : undefined}
        detail={view3 === "fin" && ps
          ? (d3 === "eksik" ? `Maliyeti eksik: ${ps.missingProducts.join(", ")}` : "KDV dahil · işletme giderleri dahil değil (net kâr değildir) · bayi kâr payı: kayıtlı kural yok")
          : d3 ? `${d3}: ${f(prodTotals.find((p) => p.key === d3)?.value ?? 0)} · önceki ${f(prevProd.get(d3) ?? 0)}` : metric === "qty" ? "Miktar seçili birimde; ürüne dokunun" : "Ürüne dokunun: önceki dönem"}
      >
        {view3 === "fin" && ps ? (
          <>
            <div className="flex items-baseline gap-4">
              <div><div className="text-[11px] text-muted">Brüt kâr</div><div className={`text-xl font-semibold tabular-nums ${ps.gross >= 0 ? "text-ok" : "text-danger"}`}>{fmt(ps.gross, "rev")}</div></div>
              <div><div className="text-[11px] text-muted">Brüt kâr marjı</div><div className="text-xl font-semibold tabular-nums">{ps.margin === null ? "—" : `%${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 }).format(ps.margin)}`}</div></div>
            </div>
            <HBars rows={[
              { key: "ciro", label: "Ciro", value: ps.revenue, display: fmt(ps.revenue, "rev"), color: "#0a6fb8" },
              { key: "maliyet", label: "Satılan mal maliyeti", value: ps.cogs, display: fmt(ps.cogs, "rev"), color: "#8a94a6" },
              { key: "kar", label: "Brüt kâr", value: ps.gross, display: fmt(ps.gross, "rev"), color: "#2f9e44" },
            ]} />
            {ps.missingLines ? (
              <button type="button" onClick={() => setD3(d3 === "eksik" ? null : "eksik")} className="self-start text-[11px] font-medium text-warn">
                ⚠ {ps.missingLines} satırda maliyet eksik (0 sayıldı) — göster
              </button>
            ) : null}
          </>
        ) : prodTotals.length ? (
          <HBars active={d3} onPick={(r) => setD3(r.key)} rows={prodTotals.map((p) => {
            const pv = prevProd.get(p.key) ?? 0;
            const c = compare(p.value, pv, period.prevFrom, firstAt);
            return { key: p.key, label: p.key, value: p.value, display: fmt(p.value, metric), sub: c.pct === null ? undefined : fmtPct(c.pct) };
          })} />
        ) : <Empty />}
      </PerfCard>
    </div>
  );
}

function Empty() {
  return <p className="py-3 text-center text-xs text-muted">Bu dönemde satış yok (0).</p>;
}
