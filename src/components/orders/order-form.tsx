"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { useAppContext } from "@/components/shell/context";
import { useToast } from "@/components/ui/toast";
import { supabaseBrowser } from "@/lib/supabase/client";
import { errorMessage } from "@/lib/errors";
import { formatTRY, fromKurus, parseAmount, todayISO, toKurus, addDaysISO } from "@/lib/format";
import { orderList, priceFor, searchKey } from "@/lib/catalog";
import { PRICE_LISTS, type PriceList } from "@/lib/roles";
import type { Assignee, Dealer, OrderCustomer, OrderProduct } from "@/lib/orders";
import Link from "next/link";
import { Search, X } from "lucide-react";
import { CartBar, ShopCatalog, ShopGrid, type Qty } from "@/components/shop/shop-catalog";
import { staffItems } from "@/lib/staff-catalog";
import { rankCustomers, rowToOrderCustomer, type CustomerSearchRow, type DealerHint, type OrderCustomerHit } from "@/lib/customer-search";
import { useUnsavedGuard } from "@/lib/unsaved";

export interface OrderFormValue {
  id: string;
  customerId: string | null;
  deliveryDate: string;
  assignee: string | null;
  address: string;
  note: string;
  items: { productId: string; unitId: string; qty: number; unitPrice: number | null }[];
}

interface Line {
  key: string;
  productId: string;
  unitId: string;
  qty: number;
  /** Yalnızca yöneticinin elle girdiği fiyat; boşsa müşterinin listesinden gelir */
  manualPrice: string;
}

export function OrderForm({
  products,
  customers,
  assignees,
  initial,
  fixedCustomer,
  isNew,
  dealerMode,
  backdate,
  correction,
  onBehalfDealers,
}: {
  products: OrderProduct[];
  customers: OrderCustomer[];
  assignees: Assignee[];
  initial: OrderFormValue | null;
  /** Bayi kullanıcısı: müşteri kendisidir */
  fixedCustomer: OrderCustomer | null;
  isNew: boolean;
  /** Bayi: kendi alımı veya kendi müşterisine sipariş; teslim eden seçilir (D-060) */
  dealerMode?: { me: OrderCustomer; dealers: Dealer[] };
  /** O-30: geriye dönük kayıt yetkisi (en fazla 14 gün geriye) */
  backdate?: boolean;
  /** O-34: teslim edilmiş siparişi düzeltme — fiyatlar siparişteki gibi korunur, kayıt correct_delivered_order ile */
  correction?: boolean;
  /** B-21: bayi adına sipariş — seçilecek bayiler */
  onBehalfDealers?: { id: string; name: string }[];
}) {
  const ctx = useAppContext();
  const router = useRouter();
  const toast = useToast();
  const isDealer = ctx.role === "bayi" || ctx.role === "musteri"; // kendi adına sipariş veren: atama yok
  const canPrice = !isDealer; // O-20: personel özel fiyat verebilir (denetim kaydına yazılır)
  const [priceOpen, setPriceOpen] = useState<Set<string>>(new Set());
  const [dealerFor, setDealerFor] = useState("");   // B-21
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const [customerId, setCustomerId] = useState<string | null>(fixedCustomer?.id ?? initial?.customerId ?? dealerMode?.me.id ?? null);
  const [deliverBy, setDeliverBy] = useState<string>("self");
  const [custQuery, setCustQuery] = useState("");
  // M-28: personelin müşteri araması sunucuda (tüm liste tarayıcıya yüklenmez)
  const [found, setFound] = useState<{ q: string; list: OrderCustomerHit[]; total: number; busy: boolean }>({ q: "", list: [], total: 0, busy: false });
  const [picked, setPicked] = useState<OrderCustomer | OrderCustomerHit | null>(null);
  const searchSeq = useRef(0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [deliveryDate, setDeliveryDate] = useState(initial?.deliveryDate ?? todayISO());
  const [assignee, setAssignee] = useState<string | null>(initial?.assignee ?? null);
  const [assigneeTouched, setAssigneeTouched] = useState(!isNew);
  const [address, setAddress] = useState(initial?.address ?? fixedCustomer?.address ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [lines, setLines] = useState<Line[]>(() => {
    const startCustomer = fixedCustomer ?? customers.find((c) => c.id === initial?.customerId);
    const startList: PriceList = orderList(startCustomer?.priceList);
    return (
      initial?.items.map((i) => {
        const u = products.find((p) => p.id === i.productId)?.units.find((x) => x.id === i.unitId);
        const lp = u ? priceFor(u, startList, startCustomer?.specialPrices) : null;
        // Yöneticinin daha önce elle verdiği fiyat korunur
        // O-34: düzeltmede siparişin fiyatı aynen korunur (liste fiyatı sonradan değişmiş olabilir)
        const manual = ctx.role !== "bayi" && ctx.role !== "musteri" && i.unitPrice !== null && (correction || i.unitPrice !== lp) ? String(i.unitPrice).replace(".", ",") : "";
        return { key: crypto.randomUUID(), productId: i.productId, unitId: i.unitId, qty: i.qty, manualPrice: manual };
      }) ?? []
    );
  });
  const [prodQuery, setProdQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // N-02: kaydedilmemiş değişiklik varken geri / menü geçişi onay ister
  const formSig = JSON.stringify([customerId, address, note, deliveryDate, lines.map((l) => [l.productId, l.unitId, l.qty, l.manualPrice])]);
  const [baseSig] = useState(formSig);
  useUnsavedGuard(formSig !== baseSig && !saving);

  const allCustomers = fixedCustomer ? [fixedCustomer] : picked ? [picked, ...customers] : customers;
  const customer = allCustomers.find((c) => c.id === customerId) ?? null;
  const serverSearch = !dealerMode && !fixedCustomer;
  // F-14: ev müşterisinin siparişi eve teslim fiyatıyla, kurumsal kurumsal listeyle
  const list: PriceList = orderList(customer?.priceList);
  const special = customer?.specialPrices;
  const customerHint = (customer as { dealerHint?: DealerHint | null } | null)?.dealerHint ?? null;   // M-29: bayi kartı olabilir
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const custMatches = useMemo(() => {
    if (serverSearch) return found.q === custQuery.trim() ? found.list : [];
    if (!custQuery.trim()) return dealerMode ? customers.slice(0, 20) : [];
    return rankCustomers(customers, custQuery, 10);
  }, [serverSearch, found, customers, custQuery, dealerMode]);

  /** Yazarken 250 ms bekleyip sunucuda arar; geç gelen eski yanıt yenisini ezmez */
  function onCustQuery(v: string) {
    setCustQuery(v);
    if (!serverSearch) return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const q = v.trim();
    if (q.length < 2) { setFound({ q, list: [], total: 0, busy: false }); return; }
    setFound((f) => ({ ...f, busy: true }));
    searchTimer.current = setTimeout(async () => {
      const seq = ++searchSeq.current;
      const { data, error } = await supabaseBrowser().rpc("search_customers", { p_business: ctx.businessId, p_q: q, p_limit: 10 });
      if (seq !== searchSeq.current) return;
      if (error) { toast(errorMessage(error), "danger"); setFound({ q, list: [], total: 0, busy: false }); return; }
      const rows = (data ?? []) as CustomerSearchRow[];
      setFound({ q, list: rows.map(rowToOrderCustomer), total: Number(rows[0]?.total ?? 0), busy: false });
    }, 250);
  }
  const ownPurchase = !!dealerMode && customerId === dealerMode.me.id;
  const needsApproval = !!dealerMode && isNew && (ownPurchase || deliverBy !== "self");
  /** Mağaza görünümü (W-13): her fiyatlı birim bir kart, fiyat seçili müşteriye göre */
  // S-05: stok yetersizliği siparişi engellemez; kartta stok gösterilir, eksikse uyarılır (ürün listeden kaybolmaz)
  const items = useMemo(() => staffItems(products, (u) => priceFor(u, list, special),
    (p, u) => (p.stock === undefined ? null : p.stock <= 0
      ? { text: "Stokta yok", danger: true }
      : { text: `Stokta ${Math.floor(p.stock / u.factor)} ${u.name.toLocaleLowerCase("tr-TR")}`, danger: p.stock < u.factor }),
    canPrice), [products, list, special, canPrice]);   // O-35: personel fiyatsız ürünü de görür, fiyatı elle girer
  /** Ürünün siparişteki toplam ihtiyacı (temel birim) */
  const needOf = (productId: string, ls: Line[]) => ls.filter((l) => l.productId === productId)
    .reduce((s, l) => s + l.qty * (products.find((p) => p.id === productId)?.units.find((u) => u.id === l.unitId)?.factor ?? 1), 0);
  const foundItems = useMemo(() => {
    const k = searchKey(prodQuery.trim());
    return k ? items.filter((i) => searchKey(`${i.productName} ${i.productCode} ${i.brand ?? ""}`).includes(k)).slice(0, 60) : [];
  }, [items, prodQuery]);
  const qty: Qty = useMemo(() => {
    const m: Qty = {};
    for (const l of lines) m[l.unitId] = (m[l.unitId] ?? 0) + l.qty;
    return m;
  }, [lines]);

  function pickCustomer(c: OrderCustomer) {
    setPicked(c);
    setCustomerId(c.id);
    setCustQuery("");
    if (!address.trim() || address === (customer?.address ?? "")) setAddress(c.address ?? "");
    if (!assigneeTouched) setAssignee(c.defaultAssignee);
  }

  /** Karttaki + / − (W-13) */
  function onStep(unitId: string, d: number) {
    const item = items.find((i) => i.unitId === unitId);
    if (!item) return;
    const prod = products.find((p) => p.id === item.productId);
    if (d > 0 && prod?.stock !== undefined && needOf(item.productId, lines) + d * item.factor > prod.stock) {
      toast(`${prod.name}: stok yetersiz (depoda ${Math.max(prod.stock, 0)} ${(prod.baseUnit ?? "adet").toLocaleLowerCase("tr-TR")}). Siparişe eklendi; teslimatta stok eksiye düşer.`, "info");
    }
    setLines((ls) => {
      const i = ls.findIndex((l) => l.unitId === unitId);
      if (i < 0) return d > 0 ? [...ls, { key: crypto.randomUUID(), productId: item.productId, unitId, qty: d, manualPrice: "" }] : ls;
      const n = (ls[i]?.qty ?? 0) + d;
      return n <= 0 ? ls.filter((_, j) => j !== i) : ls.map((l, j) => (j === i ? { ...l, qty: n } : l));
    });
  }
  const update = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const priced = lines.map((l) => {
    const p = byId.get(l.productId);
    const u = p?.units.find((x) => x.id === l.unitId);
    const listPrice = u ? priceFor(u, list, special) : null;
    const manual = canPrice && l.manualPrice.trim() !== "" ? parseAmount(l.manualPrice) : null;
    const price = manual ?? listPrice;
    const badPrice = canPrice && l.manualPrice.trim() !== "" && manual === null;
    return { ...l, product: p, unit: u, listPrice, price, badPrice, special: manual !== null && manual !== listPrice, totalK: price === null ? 0 : toKurus(price * l.qty) };
  });
  const totalK = priced.reduce((s, l) => s + l.totalK, 0);
  const containers = priced.filter((l) => l.product?.deposit !== null && l.product?.deposit !== undefined).reduce((s, l) => s + l.qty * (l.unit?.factor ?? 1), 0);

  let validation: string | null = null;
  if (onBehalfDealers && !dealerFor) validation = "Siparişin hangi bayi adına girildiğini seçin";
  else if (!customer) validation = "Müşteri seçin";
  else if (priced.length === 0) validation = "Siparişe ürün ekleyin";
  else if (priced.some((l) => l.qty <= 0 || !Number.isInteger(l.qty))) validation = "Miktarlar pozitif tam sayı olmalı";
  else if (priced.some((l) => l.badPrice)) validation = "Özel fiyat geçersiz; örn. 72,50 yazın";
  else if (priced.some((l) => l.price === null)) validation = `Fiyatı tanımlı olmayan ürüne fiyat yazın: ${priced.find((l) => l.price === null)?.product?.name ?? ""}`;
  else if (priced.some((l) => l.price !== null && l.price < 0)) validation = "Fiyat negatif olamaz";

  async function save() {
    if (validation) return setError(validation);
    setSaving(true);
    setError(null);
    if (correction) {
      const { error } = await supabaseBrowser().rpc("correct_delivered_order", {
        p_order: id,
        p: { customer_id: customerId, address, note, items: priced.map((l) => ({ unit_id: l.unitId, qty: l.qty, unit_price: l.price })) },
      });
      setSaving(false);
      if (error) return setError(errorMessage(error));
      toast("Sipariş düzeltildi; fark müşterinin carisine yansıdı", "ok");
      router.push(`/siparisler/${id}`);
      router.refresh();
      return;
    }
    const { data, error } = await supabaseBrowser().rpc("save_order", {
      p_business: ctx.businessId,
      p: {
        id,
        customer_id: customerId,
        delivery_date: deliveryDate,
        assignee: isDealer || onBehalfDealers ? null : assignee,
        dealer_customer_id: onBehalfDealers ? dealerFor || null : undefined,
        deliver_by: dealerMode && isNew && !ownPurchase ? deliverBy : undefined,
        address,
        note,
        items: priced.map((l) => ({
          product_id: l.productId,
          unit_id: l.unitId,
          qty: l.qty,
          unit_price: canPrice && l.manualPrice.trim() !== "" ? parseAmount(l.manualPrice) : null,
        })),
      },
    });
    setSaving(false);
    if (error) return setError(errorMessage(error));
    const no = (data as { no?: number } | null)?.no;
    toast(isNew ? `Sipariş #${no ?? ""} oluşturuldu` : "Sipariş güncellendi", "ok");
    router.push(`/siparisler/${id}`);
    router.refresh();
  }

  return (
    // minmax(0,1fr) + min-w-0: sol sütun içerikteki yatay kaydırmalı listelerin genişliğine büyüyüp sayfayı taşırmasın
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="min-w-0 space-y-4">
        <Card className="space-y-3">
          {fixedCustomer ? (
            <div>
              <div className="text-sm text-muted">Sipariş veren</div>
              <div className="font-semibold">{fixedCustomer.name}</div>
            </div>
          ) : customer ? (
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-sm text-muted">Müşteri</div>
                <div className="font-semibold">
                  {ownPurchase ? `Kendi alımım (${customer.name})` : customer.name} <span className="text-sm font-normal text-muted">{customer.code}</span>
                </div>
                <Badge tone="ok">{PRICE_LISTS[list]} fiyatı</Badge>
                {customerHint ? (
                  <div className="mt-2"><Alert tone="warn">
                    Bu kişinin bayi kartı olabilir: <b>{customerHint.name}</b> ({customerHint.code}). Bayi siparişiyse “Değiştir”e basıp bayi kartını seçin; yoksa ev müşterisi fiyatı uygulanır.
                  </Alert></div>
                ) : null}
              </div>
              {isNew || !dealerMode ? <Button variant="ghost" size="sm" onClick={() => setCustomerId(null)}>Değiştir</Button> : null}
            </div>
          ) : (
            <Field label="Müşteri" hint="Ad, kısaltma, kod veya telefonla arayın">
              <Input autoFocus value={custQuery} onChange={(e) => onCustQuery(e.target.value)} placeholder="Örn. Çelik Halat, TJK, 0532…" autoComplete="off" />
              {custMatches.length ? (
                <div className="mt-1 divide-y divide-border rounded-xl border border-border">
                  {custMatches.map((c) => (
                    <button key={c.id} type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-surface-2" onClick={() => pickCustomer(c)}>
                      <span className="min-w-0">
                        <span className={"matchRank" in c && c.matchRank === 0 ? "font-semibold" : undefined}>{c.name}</span>{" "}
                        <span className="text-xs text-muted">{c.code}</span>
                        {c.address ? <span className="block truncate text-xs text-muted">{c.address}</span> : null}
                        {(c as { dealerHint?: DealerHint | null }).dealerHint ? (
                          <span className="block text-xs text-warn">⚠ Bayi kartı olabilir: {(c as OrderCustomerHit).dealerHint?.name} ({(c as OrderCustomerHit).dealerHint?.code})</span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 gap-1">
                        {"channel" in c && c.channel === "bayi" ? <Badge tone="brand">BAYİ</Badge> : null}
                        {"matchRank" in c && c.matchRank === 0 ? <Badge tone="neutral">Tam eşleşme</Badge> : null}
                        {c.priceList !== "perakende" && !("channel" in c && c.channel === "bayi") ? <Badge tone="ok">{PRICE_LISTS[c.priceList]}</Badge> : null}
                      </span>
                    </button>
                  ))}
                  {serverSearch && found.total > found.list.length ? (
                    <div className="px-3 py-1.5 text-xs text-muted">{found.total} eşleşmeden ilk {found.list.length} gösteriliyor; aramayı daraltın.</div>
                  ) : null}
                </div>
              ) : serverSearch && (found.busy || found.q !== custQuery.trim()) && custQuery.trim().length >= 2 ? (
                <div className="mt-1 text-sm text-muted">Aranıyor…</div>
              ) : custQuery.trim().length >= 2 ? (
                <div className="mt-1 text-sm text-muted">
                  Bulunamadı. {dealerMode ? <Link href="/musterilerim" className="text-brand">Müşterilerim bölümünden yeni müşteri ekleyin.</Link> : "Yeni müşteriyi Müşteriler bölümünden ekleyin."}
                </div>
              ) : null}
            </Field>
          )}
          {dealerMode && isNew && customer ? (
            ownPurchase ? (
              <Alert tone="warn">Bizden alımınız merkez tarafından teslim edilir; siparişiniz onaylandıktan sonra işleme alınır.</Alert>
            ) : (
              <div className="space-y-2">
                <div className="text-sm font-medium">Teslim eden</div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {[{ id: "self", label: "Ben teslim ederim", hint: "Onaysız açılır" },
                    { id: "merkez", label: "Merkez (Alay Ticaret)", hint: "Onay gerekir" },
                    ...dealerMode.dealers.filter((d) => d.id !== dealerMode.me.id).map((d) => ({ id: d.id, label: d.name, hint: "Onay gerekir" }))].map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => setDeliverBy(o.id)}
                      className={`rounded-xl border px-3 py-2 text-left ${deliverBy === o.id ? "border-brand bg-brand-soft" : "border-border"}`}
                    >
                      <span className="block font-medium">{o.label}</span>
                      <span className="block text-xs text-muted">{o.hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            )
          ) : null}
        </Card>

        <section className="space-y-3" aria-label="Ürün seç">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 text-muted" />
            <Input value={prodQuery} onChange={(e) => setProdQuery(e.target.value)} placeholder="Ürün ara (ad, kod, marka)" className="h-12 pr-10 pl-10 text-base" autoComplete="off" enterKeyHint="search" />
            {prodQuery ? (
              <button type="button" className="absolute top-1/2 right-3 -translate-y-1/2 text-muted" onClick={() => setProdQuery("")} aria-label="Aramayı temizle">
                <X className="h-5 w-5" />
              </button>
            ) : null}
          </div>
          {prodQuery.trim() ? <ShopGrid items={foundItems} qty={qty} onStep={onStep} dense /> : <ShopCatalog items={items} qty={qty} onStep={onStep} staff dense />}
        </section>

        <Card id="secilenler" className="scroll-mt-16 space-y-3">
          <h2 className="font-semibold">Seçilen ürünler{priced.length ? ` (${priced.length})` : ""}</h2>
          {priced.length === 0 ? <div className="text-sm text-muted">Yukarıdan ürün seçin: kartlardaki + ile ekleyin; adede dokunup sayıyı yazabilir ya da +10 kullanabilirsiniz.</div>
            : canPrice ? <div className="text-xs text-muted">Adedi kutuya yazabilirsiniz. Özel fiyat için ürünün yanındaki “Özel fiyat”a basın.</div> : null}
          {priced.map((l) => (
            <div key={l.key} className="rounded-xl border border-border p-2">
              {l.product?.stock !== undefined && needOf(l.productId, lines) > l.product.stock ? (
                <div className="mb-1 text-xs font-medium text-warn">
                  Stok yetersiz: depoda {Math.max(l.product.stock, 0)} {(l.product.baseUnit ?? "adet").toLocaleLowerCase("tr-TR")} var. Sipariş kaydedilir; teslimatta stok eksiye düşer (S-05).
                </div>
              ) : null}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 font-medium">{l.product?.name ?? "?"}</div>
                <Button variant="ghost" size="icon" aria-label="Sil" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select className="h-10 w-36" value={l.unitId} onChange={(e) => update(l.key, { unitId: e.target.value, manualPrice: "" })}>
                  {(l.product?.units ?? []).filter((u) => canPrice || priceFor(u, list, special) !== null || u.id === l.unitId).map((u) => (
                    <option key={u.id} value={u.id}>{u.name}{u.factor > 1 ? ` (${u.factor})` : ""}</option>
                  ))}
                </Select>
                <div className="flex items-center">
                  <Button variant="secondary" size="icon" aria-label="Azalt" onClick={() => update(l.key, { qty: Math.max(1, l.qty - 1) })}><Minus className="h-4 w-4" /></Button>
                  <Input
                    inputMode="numeric"
                    className="num mx-1 h-11 w-20 text-center"
                    value={String(l.qty)}
                    onChange={(e) => update(l.key, { qty: Number.parseInt(e.target.value.replace(/\D/g, "") || "0", 10) })}
                  />
                  <Button variant="secondary" size="icon" aria-label="Artır" onClick={() => update(l.key, { qty: l.qty + 1 })}><Plus className="h-4 w-4" /></Button>
                </div>
                {canPrice && (l.manualPrice !== "" || priceOpen.has(l.key) || l.listPrice === null) ? (
                  <span className="flex flex-wrap items-center gap-1">
                    <Input
                      inputMode="decimal"
                      autoFocus={priceOpen.has(l.key) && l.manualPrice === ""}
                      className={`num h-10 w-28 text-right ${l.badPrice || (l.listPrice === null && l.manualPrice.trim() === "") ? "border-danger" : ""}`}
                      placeholder={l.listPrice !== null ? String(l.listPrice).replace(".", ",") : "Fiyat"}
                      value={l.manualPrice}
                      onChange={(e) => update(l.key, { manualPrice: e.target.value })}
                      aria-label="Özel birim fiyat"
                    />
                    <span className="text-xs text-muted">₺ / {l.unit?.name}</span>
                    {l.listPrice === null ? <span className="text-xs text-warn">Bu ürünün fiyatı tanımlı değil; birim fiyatı yazın</span> : (
                    <Button variant="ghost" size="sm" onClick={() => {
                      update(l.key, { manualPrice: "" });
                      setPriceOpen((x) => { const n = new Set(x); n.delete(l.key); return n; });
                    }}>Liste fiyatı</Button>)}
                  </span>
                ) : canPrice ? (
                  <span className="flex items-center gap-2">
                    <span className="num text-sm text-muted">{l.price !== null ? formatTRY(l.price) : "Fiyat yok"} / {l.unit?.name}</span>
                    <Button variant="secondary" size="sm" onClick={() => setPriceOpen((x) => new Set(x).add(l.key))}>Özel fiyat</Button>
                  </span>
                ) : (
                  <span className="num text-sm text-muted">{l.price !== null ? formatTRY(l.price) : "Fiyat yok"} / {l.unit?.name}</span>
                )}
                <span className="num ml-auto font-semibold">{formatTRY(fromKurus(l.totalK))}</span>
              </div>
              {l.special ? (
                <div className="mt-1 text-xs text-warn">Özel fiyat · liste fiyatı {l.listPrice !== null ? formatTRY(l.listPrice) : "yok"}. Siparişte “Özel fiyat” olarak görünür.</div>
              ) : null}
            </div>
          ))}
        </Card>
      </div>

      <div className="space-y-4">
        <Card className="space-y-3">
          {correction ? (
            <Alert tone="warn">Teslim edilmiş sipariş düzeltmesi: ürün, miktar ve fiyatı değiştirebilirsiniz. Teslimde alınan nakit/POS tahsilatı aynen kalır; yalnızca tutar farkı müşterinin carisine yansır, stok ve kap bakiyesi buna göre düzelir. Faturası kesilmiş sipariş düzeltilemez.</Alert>
          ) : null}
          {!correction ? (<>
          <Field label="Teslim tarihi">
            <Input type="date" min={backdate && !isDealer ? addDaysISO(todayISO(), -14) : todayISO()} value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />
          </Field>
          {deliveryDate < todayISO() ? (
            <p className="-mt-1 text-xs text-warn">Geçmiş tarihli sipariş (en fazla 14 gün). Teslimatı da geçmiş tarihle kapatabilirsiniz.</p>
          ) : null}
          </>) : null}
          {onBehalfDealers ? (
            <Field label="Bayi (sipariş bu bayi adına girilir, bayi teslim eder)">
              <Select value={dealerFor} onChange={(e) => setDealerFor(e.target.value)}>
                <option value="">Bayi seçin</option>
                {onBehalfDealers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
          ) : null}
          {!isDealer && !correction && !onBehalfDealers ? (
            <Field label="Teslim edecek kişi" hint="Siparişi yalnızca bu kişi veya yönetici kapatabilir">
              <Select value={assignee ?? ""} onChange={(e) => { setAssignee(e.target.value || null); setAssigneeTouched(true); }}>
                <option value="">{customer?.defaultAssignee ? "Müşterinin varsayılan sorumlusu" : "Atanmadı"}</option>
                {assignees.map((a) => <option key={a.user_id} value={a.user_id}>{a.display_name}</option>)}
              </Select>
            </Field>
          ) : null}
          <Field label="Teslimat adresi"><Textarea value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
          <Field label="Not"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Örn. sabah 10'dan önce" /></Field>
        </Card>
        <Card id="siparis-ozet" className="scroll-mt-16 space-y-2">
          <div className="flex justify-between"><span className="text-muted">Ürün tutarı</span><span className="num font-semibold">{formatTRY(fromKurus(totalK))}</span></div>
          {containers > 0 ? <div className="text-xs text-muted">{containers} depozitolu kap · depozito teslimatta alınan boşa göre hesaplanır</div> : null}
          {error ? <Alert>{error}</Alert> : null}
          <Button size="lg" className="w-full" loading={saving} disabled={!!validation} onClick={() => void save()}>
            {correction ? "Düzeltmeyi kaydet" : isNew ? (needsApproval ? "Onaya gönder" : "Siparişi kaydet") : "Siparişi güncelle"}
          </Button>
          {validation ? <div className="text-center text-xs text-muted">{validation}</div> : null}
        </Card>
      </div>
      <div className="pb-24 lg:hidden" aria-hidden />
      <div className="lg:hidden">
        <CartBar
          count={priced.reduce((n, l) => n + l.qty, 0)}
          totalK={totalK}
          label="Devam"
          inApp
          onConfirm={() => document.getElementById("secilenler")?.scrollIntoView({ behavior: "smooth", block: "start" })}
        />
      </div>
    </div>
  );
}
