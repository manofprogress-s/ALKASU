"use client";
import { useState } from "react";
import {
  DEALER_COLORS, GROUPS, compare, fmt, fmtPct, perBucket, pick, profitSummary, sum, totalsBy, unitLabel, unitsOf,
  type Group, type Metric, type PerfLine, type Period, type ProfitLine,
} from "@/lib/performance";
import { HBars, Legend, MiniLines, PerfCard, Seg } from "./charts";

const GROUP_SHORT: Record<Group, string> = { damacana: "Damacana", pet: "PET", soda: "Soda", diger: "Diğer" };
const GROUP_COLORS: Record<Group, string> = { damacana: "#0a6fb8", pet: "#0c8599", soda: "#7048e8", diger: "#8a94a6" };
const MAX_LINES = 5;

/**
 * Bayi performansı (PF-04): 1) bayi karşılaştırması, 2) bayi trendi (tek grafikte), 3) kârlılık (yönetici) /
 * ürün grubu dağılımı (kişiye özel yetkiyle açılan personel). Bayi sayısı artınca grafik sayısı artmaz.
 */
export function DealerDashboard({ period, lines, prevLines, firstAt, profit, dealers }: {
  period: Period; lines: PerfLine[]; prevLines: PerfLine[]; firstAt: string | null; profit: ProfitLine[] | null;
  dealers: { id: string; name: string }[];
}) {
  const [grp, setGrp] = useState<Group>("damacana");
  const [metric, setMetric] = useState<Metric>("qty");
  const [unitSel, setUnitSel] = useState<Record<string, string>>({});
  const [d1, setD1] = useState<string | null>(null);
  const [d2, setD2] = useState<number | null>(null);
  const [d3, setD3] = useState<string | null>(null);

  const name = (id: string | null) => dealers.find((d) => d.id === id)?.name ?? "Bilinmeyen bayi";
  const color = (id: string | null) => DEALER_COLORS[Math.max(0, dealers.findIndex((d) => d.id === id)) % DEALER_COLORS.length]!;
  const units = unitsOf(lines, grp);
  const unit = unitSel[grp] && units.includes(unitSel[grp]!) ? unitSel[grp]! : units[0] ?? null;
  const sel = { grp, unit, metric };
  const cur = pick(lines, sel);
  const prev = pick(prevLines, sel);
  const total = sum(cur, metric);
  const cmp = compare(total, sum(prev, metric), period.prevFrom, firstAt);
  const f = (v: number) => fmt(v, metric, metric === "qty" ? unit : null);
  const fShort = (v: number) => (metric === "rev" ? fmt(v, "rev") : new Intl.NumberFormat("tr-TR").format(v));
  const byDealer = totalsBy(cur, (l) => l.dealer_id ?? "", metric);
  const prevByDealer = new Map(totalsBy(prev, (l) => l.dealer_id ?? "", metric).map((x) => [x.key, x.value]));
  const top = byDealer.slice(0, MAX_LINES).map((x) => x.key);
  const series = top.map((id) => ({ key: id, label: name(id), color: color(id), values: perBucket(cur.filter((l) => l.dealer_id === id), period.buckets, metric) }));
  const bucketLabel = (i: number) => `${period.buckets[i]!.label}${period.buckets[i]!.partial ? " (devam ediyor)" : ""}`;

  // 3) Kârlılık: bayi başına ciro / maliyet / brüt kâr (tüm ürünler)
  const profitBy = profit ? dealers.map((d) => ({ d, s: profitSummary(profit.filter((r) => r.dealer_id === d.id)) })).filter((x) => x.s.revenue || x.s.cogs) : [];
  profitBy.sort((a, b) => b.s.gross - a.s.gross);
  const all = profit ? profitSummary(profit) : null;
  // Kârlılık yetkisi yoksa: bayi başına ciro, ürün grubu kırılımıyla
  const revByDealer = totalsBy(lines, (l) => l.dealer_id ?? "", "rev");

  return (
    <div className="grid gap-2 lg:grid-cols-3">
      <PerfCard
        title={<>Bayiler <span className="font-normal text-muted">· {metric === "rev" ? "alım ₺" : "alım"}</span></>}
        right={<>
          <b className="text-base tabular-nums">{fmt(total, metric)}</b>
          <span title={cmp.note} className={cmp.pct === null ? "text-muted" : cmp.pct >= 0 ? "font-semibold text-ok" : "font-semibold text-danger"}>{cmp.pct === null ? "—" : fmtPct(cmp.pct)}</span>
        </>}
        controls={<>
          <Seg label="Ürün grubu" value={grp} onChange={(g) => { setGrp(g); setD1(null); setD2(null); }} options={GROUPS.map((g) => ({ key: g.key, label: GROUP_SHORT[g.key] }))} />
          <Seg label="Metrik" value={metric} onChange={setMetric} options={[{ key: "qty", label: "Adet" }, { key: "rev", label: "₺" }]} />
          {metric === "qty" && units.length > 1 ? (
            <span className="text-xs"><select aria-label="Birim (birimler ayrı sayılır)" value={unit ?? ""} onChange={(e) => setUnitSel({ ...unitSel, [grp]: e.target.value })} className="h-6 rounded border border-border bg-surface px-1">
              {units.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}
            </select></span>
          ) : null}
        </>}
        detail={d1 ? `${name(d1)}: ${f(byDealer.find((x) => x.key === d1)?.value ?? 0)} · önceki dönem ${f(prevByDealer.get(d1) ?? 0)}` : cmp.pct === null ? cmp.note : `Toplam ${f(total)} · önceki dönem (${period.prevLabel}) ${f(sum(prev, metric))}`}
      >
        {byDealer.length ? (
          <HBars active={d1} onPick={(r) => setD1(r.key)} rows={byDealer.map((x) => {
            const c = compare(x.value, prevByDealer.get(x.key) ?? 0, period.prevFrom, firstAt);
            return { key: x.key, label: name(x.key), value: x.value, display: `${fmt(x.value, metric)}${total > 0 ? ` · %${Math.round((x.value / total) * 100)}` : ""}`, color: color(x.key), sub: c.pct === null ? undefined : fmtPct(c.pct) };
          })} />
        ) : <Empty />}
      </PerfCard>

      <PerfCard
        title={<>Bayi trendi <span className="font-normal text-muted">· {GROUPS.find((g) => g.key === grp)!.label}{metric === "qty" && unit ? `, ${unitLabel(unit)}` : ", ₺"}</span></>}
        detail={d2 !== null ? `${bucketLabel(d2)}: ${series.map((s) => `${s.label} ${f(s.values[d2]!)}`).join(" · ")}` : byDealer.length > MAX_LINES ? `İlk ${MAX_LINES} bayi gösteriliyor` : "Döneme dokunun: bayi değerleri"}
      >
        {series.length ? (
          <>
            <Legend items={series.map((s) => ({ key: s.key, label: s.label, color: s.color }))} />
            <MiniLines buckets={period.buckets} series={series} active={d2} onPick={setD2} fmt={fShort} />
          </>
        ) : <Empty />}
      </PerfCard>

      {all ? (
        <PerfCard
          title={<>Bayi kârlılığı <span className="font-normal text-muted">· tüm ürünler</span></>}
          right={<span className="text-[12px]">Brüt kâr <b className={all.gross >= 0 ? "text-ok" : "text-danger"}>{fmt(all.gross, "rev")}</b>{all.margin === null ? "" : ` · %${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 }).format(all.margin)}`}</span>}
          detail={d3 === "eksik" ? `Maliyeti eksik: ${all.missingProducts.join(", ")}`
            : d3 ? (() => { const x = profitBy.find((p) => p.d.id === d3); return x ? `${x.d.name}: ciro ${fmt(x.s.revenue, "rev")} · maliyet ${fmt(x.s.cogs, "rev")} · brüt kâr ${fmt(x.s.gross, "rev")}${x.s.margin === null ? "" : ` · marj %${x.s.margin}`}` : ""; })()
            : "KDV dahil · net kâr değildir · bayi kâr payı: kayıtlı anlaşma yok"}
        >
          {profitBy.length ? (
            <>
              <Legend items={[{ key: "m", label: "Maliyet", color: "#8a94a6" }, { key: "k", label: "Brüt kâr", color: "#2f9e44" }]} />
              <HBars active={d3} onPick={(r) => setD3(r.key)} rows={profitBy.map(({ d, s }) => ({
                key: d.id, label: d.name, value: s.revenue, display: fmt(s.revenue, "rev"), sub: s.margin === null ? undefined : `%${s.margin}`,
                segments: [{ color: "#8a94a6", value: Math.min(s.cogs, s.revenue) }, { color: "#2f9e44", value: Math.max(0, s.gross) }],
              }))} />
              {all.missingLines ? <button type="button" onClick={() => setD3(d3 === "eksik" ? null : "eksik")} className="self-start text-[11px] leading-4 font-medium text-warn"><span className="text-[11px]">⚠ {all.missingLines} satırda maliyet eksik (0 sayıldı) — göster</span></button> : null}
            </>
          ) : <Empty />}
        </PerfCard>
      ) : (
        <PerfCard title={<>Ürün grubu dağılımı <span className="font-normal text-muted">· alım cirosu</span></>}
          detail={d3 ? `${name(d3)}: ${GROUPS.map((g) => `${g.label} ${fmt(sum(lines.filter((l) => l.dealer_id === d3 && l.grp === g.key), "rev"), "rev")}`).join(" · ")}` : "Bayiye dokunun: grup tutarları"}>
          {revByDealer.length ? (
            <>
              <Legend items={GROUPS.map((g) => ({ key: g.key, label: g.label, color: GROUP_COLORS[g.key] }))} />
              <HBars active={d3} onPick={(r) => setD3(r.key)} rows={revByDealer.map((x) => ({
                key: x.key, label: name(x.key), value: x.value, display: fmt(x.value, "rev"),
                segments: GROUPS.map((g) => ({ color: GROUP_COLORS[g.key], value: sum(lines.filter((l) => l.dealer_id === x.key && l.grp === g.key), "rev") })),
              }))} />
            </>
          ) : <Empty />}
        </PerfCard>
      )}
    </div>
  );
}

function Empty() {
  return <p className="py-3 text-center text-xs text-muted">Bu dönemde bayi alımı yok (0).</p>;
}
