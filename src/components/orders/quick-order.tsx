"use client";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { CheckCircle2, MapPin, Mic, MicOff, Minus, Phone, Plus, Search, Volume2, VolumeX, X } from "lucide-react";
import { Alert, Badge, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { useAppContext } from "@/components/shell/context";
import { supabaseBrowser } from "@/lib/supabase/client";
import { errorMessage } from "@/lib/errors";
import { formatTRY } from "@/lib/format";
import { orderList } from "@/lib/catalog";
import type { OrderProduct } from "@/lib/orders";
import type { PriceList } from "@/lib/roles";
import { KIND_LABEL, quickOptions, resolveOption, summaryText, type QuickOption } from "@/lib/quick-order";
import { lowConfidence, normalizeTr, parseCommand, trailingNumber, type Command, type ProductKind } from "@/lib/voice-command";
import { useUnsavedGuard } from "@/lib/unsaved";
import { browserVoiceEnv, classifySpeechError, detectBrowser, ensureMic, voiceMessage } from "@/lib/voice-permission";

interface Cust {
  id: string; code: string; name: string; phone: string | null; address: string | null; district: string | null;
  channel: string; price_list: PriceList; brand_pref: string | null; special_prices: Record<string, number>; addresses: string[];
}
interface OpenOrder { id: string; no: number; address: string | null; delivery_date: string; order_items: { qty: number; product_units: { name: string } | null; products: { name: string } | null }[] }
type Pending =
  | null
  | { kind: "address" }
  | { kind: "create" }
  | { kind: "duplicate"; no: number }
  | { kind: "close"; order: OpenOrder }
  | { kind: "brand"; item: ProductKind; qty: number | null }
  | { kind: "qty"; option: QuickOption };

// Tarayıcı ses tanıma (Web Speech API) — Chrome/Edge/Android Chrome ve yeni Safari; yoksa ekran tamamen dokunarak çalışır
interface SRAlt { transcript: string; confidence: number }
interface SREvent { results: { [i: number]: { [j: number]: SRAlt } } }
interface SR { lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number; start(): void; abort(): void;
  onresult: ((e: SREvent) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null }
const noopSubscribe = () => () => {};
function getSR(): (new () => SR) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** B-22/B-24: bayi hızlı sipariş — büyük, sade ekran; sesli komut isteğe bağlı, her kayıt ve kapatma açık onayla. */
export function QuickOrder({ products, myDealerId }: { products: OrderProduct[]; myDealerId: string }) {
  const ctx = useAppContext();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Cust[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [cust, setCust] = useState<Cust | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [addrOk, setAddrOk] = useState(false);
  const [openKind, setOpenKind] = useState<ProductKind | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ no: number; duplicate: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [openOrders, setOpenOrders] = useState<OpenOrder[] | null>(null);
  const [say, setSay] = useState<string>("");
  // Gönderim kimliği: aynı siparişin tekrar gönderimi mükerrer kayıt açmaz (B-23); kayıttan sonra yenilenir
  const idRef = useRef<string>("");

  // Ses
  const hasSR = useSyncExternalStore(noopSubscribe, () => !!getSR(), () => false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [voiceMsg, setVoiceMsg] = useState<string | null>(null);
  const micOk = useRef(false);        // bu dokunuşta mikrofon doğrulandı: tanıma "not-allowed" derse izin değil hizmet sorunudur
  const preparing = useRef(false);    // çift dokunuşta iki izin isteği açılmasın
  const [speakOn, setSpeakOn] = useState(true);
  const recRef = useRef<SR | null>(null);
  useEffect(() => () => recRef.current?.abort(), []);

  const list = orderList(cust?.price_list ?? "perakende");
  const options = useMemo(() => quickOptions(products, list, cust?.special_prices ?? {}), [products, list, cust]);
  const brands = useMemo(() => [...new Set(options.map((o) => o.brand).filter((b): b is string => !!b))], [options]);
  const linesOf = (m: Record<string, number>) => options.filter((o) => (m[o.unitId] ?? 0) > 0)
    .map((o) => ({ ...o, qty: m[o.unitId] ?? 0, total: (o.price ?? 0) * (m[o.unitId] ?? 0) }));
  const lines = linesOf(qty);
  const total = lines.reduce((s, l) => s + l.total, 0);
  useUnsavedGuard(lines.length > 0 && !done && !saving);   // N-02

  function speak(text: string) {
    setSay(text);
    if (!speakOn || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "tr-TR";
      window.speechSynthesis.speak(u);
    } catch { /* ses çıkışı yoksa yalnızca ekranda gösterilir */ }
  }

  function reset() {
    setQ(""); setFound(null); setCust(null); setAddress(null); setAddrOk(false); setQty({}); setOpenKind(null);
    setPending(null); setOpenOrders(null); setError(null); setDone(null); idRef.current = "";
  }

  async function search(text: string): Promise<Cust[]> {
    const t = text.trim();
    if (t.length < 2) { setFound(null); return []; }
    setSearching(true);
    const { data, error } = await supabaseBrowser().rpc("dealer_search_customers", { p_business: ctx.businessId, p_q: t, p_limit: 8 });
    setSearching(false);
    if (error) { setError(errorMessage(error)); return []; }
    const rows = (data ?? []) as Cust[];
    setFound(rows);
    return rows;
  }

  function pick(c: Cust, viaVoice = false) {
    setCust(c); setFound(null); setQ(""); setAddress(c.address); setAddrOk(false); setQty({}); setOpenOrders(null); setDone(null);
    idRef.current = "";
    if (viaVoice) {
      setPending({ kind: "address" });
      speak(`${c.name} bulundu. ${c.address ? `Teslimat adresi ${c.address}. Bu adresi seçeyim mi?` : "Kayıtlı adresi yok; adresi ekrana yazın."}`);
    }
  }

  function step(o: QuickOption, d: number) {
    if (o.price === null) { setError(`${o.label} için fiyat tanımlı değil; bu ürün siparişe eklenemez. Merkezi arayın.`); return; }
    setQty((m) => ({ ...m, [o.unitId]: Math.max(0, (m[o.unitId] ?? 0) + d) }));
  }

  async function submit(confirmDuplicate = false) {
    if (!cust || !addrOk || lines.length === 0) return;
    setSaving(true); setError(null);
    if (!idRef.current) idRef.current = crypto.randomUUID();
    const { data, error } = await supabaseBrowser().rpc("dealer_quick_order", {
      p_business: ctx.businessId,
      p: { id: idRef.current, customer_id: cust.id, address, confirm_duplicate: confirmDuplicate,
           items: lines.map((l) => ({ product_id: l.productId, unit_id: l.unitId, qty: l.qty })) },
    });
    setSaving(false);
    if (error) { setError(errorMessage(error)); speak("Sipariş kaydedilemedi. " + errorMessage(error)); return; }
    const r = data as { no: number; similar?: boolean; duplicate?: boolean };
    if (r.similar) {
      setPending({ kind: "duplicate", no: r.no });
      speak(`Bu müşteriye az önce aynı sipariş girilmiş, numarası ${r.no}. Yine de yeni sipariş oluşturayım mı?`);
      return;
    }
    setPending(null);
    setDone({ no: r.no, duplicate: !!r.duplicate });
    speak(r.duplicate ? `Bu sipariş daha önce kaydedilmiş, numarası ${r.no}.` : `Sipariş oluşturuldu. Numarası ${r.no}.`);
  }

  /** Kaydetmeden önce özet okunur; kayıt yalnızca “evet” ile (B-24) */
  function askCreate(m: Record<string, number> = qty) {
    if (!cust) return speak("Önce müşteriyi seçin.");
    if (!addrOk) return speak("Önce teslimat adresini onaylayın.");
    const ls = linesOf(m);
    if (ls.length === 0) return speak("Siparişte ürün yok.");
    setPending({ kind: "create" });
    speak(`${summaryText(cust.name, address, ls, ls.reduce((s, l) => s + l.total, 0))} Onaylıyor musunuz? Evet derseniz kaydederim.`);
  }

  async function findOrders(c: Cust | null, viaVoice = false) {
    if (!c) return;
    const { data, error } = await supabaseBrowser().from("orders")
      .select("id, no, address, delivery_date, order_items(qty, product_units(name), products(name))")
      .eq("business_id", ctx.businessId).eq("customer_id", c.id).eq("dealer_customer_id", myDealerId).eq("status", "acik")
      .order("created_at", { ascending: false }).limit(10);
    if (error) { setError(errorMessage(error)); return; }
    const rows = (data ?? []) as unknown as OpenOrder[];
    setOpenOrders(rows);
    if (!viaVoice) return;
    if (rows.length === 0) speak(`${c.name} için size ait açık sipariş yok.`);
    else if (rows.length === 1) {
      const o = rows[0]!;
      speak(`${c.name} için ${orderText(o)} açık sipariş bulundu. ${o.address ? `Adres: ${o.address}.` : ""} Teslim edildiyse “teslimat yapıldı, siparişi kapat” deyin.`);
    } else speak(`${c.name} için ${rows.length} açık sipariş var. Kapatılacak siparişi ekrandan seçin.`);
  }
  const orderText = (o: OpenOrder) => o.order_items.map((i) => `${i.qty} ${(i.product_units?.name ?? "").toLocaleLowerCase("tr-TR")}`).join(", ") + "lık";

  async function closeOrder(o: OpenOrder) {
    const { error } = await supabaseBrowser().rpc("dealer_complete_order", { p_order: o.id, p_note: null });
    setPending(null);
    if (error) { setError(errorMessage(error)); speak("Sipariş kapatılamadı. " + errorMessage(error)); return; }
    setOpenOrders((l) => (l ?? []).filter((x) => x.id !== o.id));
    speak(`Sipariş ${o.no} teslim edildi olarak kapatıldı.`);
  }

  // ---- Sesli komut ----
  async function handle(cmd: Command, raw: string) {
    setError(null);
    if (cmd.intent === "cancel") { reset(); return speak("İptal edildi. Baştan başlayabilirsiniz."); }
    // Bekleyen soruya cevap
    if (pending?.kind === "brand") {
      const b = brands.find((x) => normalizeTr(raw).includes(normalizeTr(x)));
      const o = b ? resolveOption(options, pending.item, b, null) : null;
      if (!o) return speak(`Markayı anlayamadım. ${brands.join(", ")} diyebilir ya da ekrandan seçebilirsiniz.`);
      setPending(null);
      return addVoiceItem(o, pending.qty);
    }
    if (pending?.kind === "qty") {
      const n = trailingNumber(normalizeTr(raw).split(" "));
      if (!n) return speak("Adedi anlayamadım. Örneğin “iki” deyin.");
      const o = pending.option; setPending(null);
      return addVoiceItem(o, n);
    }
    if (cmd.intent === "yes") {
      if (pending?.kind === "address") { setAddrOk(true); setPending(null); return speak("Adres seçildi. Ürün ve adedi söyleyin; örneğin “iki damacana”."); }
      if (pending?.kind === "create") return submit(false);
      if (pending?.kind === "duplicate") return submit(true);
      if (pending?.kind === "close") return closeOrder(pending.order);
      return speak("Onaylanacak bir işlem yok.");
    }
    if (cmd.intent === "no") {
      if (pending?.kind === "address") {
        setPending(null);
        return speak(cust?.addresses.length ? "Diğer adresler ekranda. Doğru adrese dokunun ya da adresi yazın." : "Adresi ekrandan düzeltin.");
      }
      setPending(null);
      return speak("Tamam, kaydetmedim.");
    }
    if (cmd.intent === "find_customer") {
      const rows = await search(cmd.name);
      if (rows.length === 0) return speak(`${cmd.name} adında müşteri bulunamadı. Adı tekrar söyleyin ya da yazın.`);
      if (rows.length === 1) return pick(rows[0]!, true);
      return speak(`${rows.length} müşteri bulundu. Doğru müşteriyi ekrandan adresine bakarak seçin.`);
    }
    if (cmd.intent === "find_orders") {
      let c = cust;
      if (cmd.name) {
        const rows = await search(cmd.name);
        if (rows.length !== 1) return speak(rows.length === 0 ? "Müşteri bulunamadı." : `${rows.length} müşteri bulundu. Ekrandan seçin, sonra “açık siparişleri göster” deyin.`);
        c = rows[0]!; setCust(c); setAddress(c.address); setFound(null);
      }
      if (!c) return speak("Önce müşteriyi söyleyin.");
      return findOrders(c, true);
    }
    if (cmd.intent === "close_order") {
      if (!openOrders || openOrders.length === 0) return speak("Kapatılacak açık sipariş seçili değil. Önce “müşteri adı siparişini güncelle” deyin.");
      if (openOrders.length > 1) return speak("Birden fazla açık sipariş var. Kapatılacak siparişi ekrandan seçin.");
      const o = openOrders[0]!;
      setPending({ kind: "close", order: o });
      return speak(`Sipariş ${o.no}, ${cust?.name ?? ""}, ${orderText(o)}. Teslim edildi olarak kapatayım mı?`);
    }
    if (cmd.intent === "add_items") {
      if (!cust) return speak("Önce müşteriyi seçin. Örneğin “Özlem Civelek müşterisini bul” deyin.");
      if (!addrOk) { setPending({ kind: "address" }); return speak(`Önce adresi onaylayın: ${address ?? "adres yok"}. Bu adres doğru mu?`); }
      const next = { ...qty };
      for (const it of cmd.items) {
        const o = resolveOption(options, it.kind, it.brand, cust.brand_pref);
        if (!o) {
          const all = options.filter((x) => x.kind === it.kind);
          if (all.length === 0) return speak(`${KIND_LABEL[it.kind]} ürünü bulunamadı.`);
          if (all.every((x) => x.price === null)) return speak(`${KIND_LABEL[it.kind]} için fiyat tanımlı değil; eklenemez.`);
          setOpenKind(it.kind);
          setPending({ kind: "brand", item: it.kind, qty: it.qty });
          return speak(`Hangi ${KIND_LABEL[it.kind].toLocaleLowerCase("tr-TR")}? ${[...new Set(all.map((x) => x.brand))].filter(Boolean).join(", ")}.`);
        }
        if (it.qty === null) { setQty(next); setPending({ kind: "qty", option: o }); return speak(`Kaç ${o.unitName.toLocaleLowerCase("tr-TR")} ${o.label}?`); }
        next[o.unitId] = (next[o.unitId] ?? 0) + it.qty;
      }
      setQty(next);
      if (cmd.create) return askCreate(next);
      return speak("Eklendi. Başka ürün söyleyin ya da “oluştur” deyin.");
    }
    if (cmd.intent === "create") return askCreate();
    return speak("Anlayamadım. Tekrar söyler misiniz?");
  }
  function addVoiceItem(o: QuickOption, n: number | null) {
    if (n === null) { setPending({ kind: "qty", option: o }); return speak(`Kaç ${o.unitName.toLocaleLowerCase("tr-TR")} ${o.label}?`); }
    setQty((m) => ({ ...m, [o.unitId]: (m[o.unitId] ?? 0) + n }));
    speak(`${n} ${o.unitName.toLocaleLowerCase("tr-TR")} ${o.label} eklendi. Başka ürün söyleyin ya da “oluştur” deyin.`);
  }

  // B-25: izin, dokunuş anında ve yalnızca gerekirse istenir; hata türleri ayrı mesajlarla gösterilir
  async function listen() {
    if (listening) { recRef.current?.abort(); return; }
    if (preparing.current) return;
    const SRC = getSR();
    const browser = detectBrowser(navigator.userAgent);
    // Ana ekrana eklenmiş uygulamada adres çubuğu yok: izin yolu ona göre anlatılır
    const installed = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    // D-132: teşhis kaydı (hata türü ve tarayıcı bilgisi; ses veya konuşma metni gönderilmez)
    const report = (kind: string, srError = "") => {
      if (kind === "no-speech" || kind === "not-understood" || kind === "aborted") return;
      void (async () => {
        let perm = "";
        try { perm = (await navigator.permissions.query({ name: "microphone" as PermissionName })).state; } catch { perm = "sorgulanamadi"; }
        const doc = document as Document & { featurePolicy?: { allowsFeature(f: string): boolean } };
        await supabaseBrowser().rpc("log_voice_issue", { p_business: ctx.businessId, p: {
          issue: kind, sr_error: srError, perm, browser, installed, policy: doc.featurePolicy ? doc.featurePolicy.allowsFeature("microphone") : null, ua: navigator.userAgent,
        } });
      })().catch(() => { /* teşhis kaydı başarısızsa kullanıcıyı etkilemez */ });
    };
    preparing.current = true;
    setVoiceMsg(null);
    // Her dokunuşta durum yeniden okunur (izin verilmişse soru sorulmaz); ayar sonradan değiştiyse doğru mesaj çıkar
    const { issue, verified } = await ensureMic(browserVoiceEnv(!!SRC));
    preparing.current = false;
    if (issue || !SRC) { micOk.current = false; setVoiceMsg(voiceMessage(issue ?? "unsupported", browser, installed)); report(issue ?? "unsupported"); return; }
    micOk.current = verified;
    try { window.speechSynthesis?.cancel(); } catch { /* yok */ }
    const rec = new SRC();
    rec.lang = "tr-TR"; rec.interimResults = false; rec.continuous = false; rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const alt = e.results[0]?.[0];
      const text = alt?.transcript ?? "";
      setHeard(text);
      if (!text.trim() || lowConfidence(alt?.confidence)) { setVoiceMsg(voiceMessage("not-understood", browser, installed)); speak("Tam anlayamadım. Tekrar söyler misiniz?"); return; }
      void handle(parseCommand(text, brands), text);
    };
    rec.onerror = (e) => {
      const kind = classifySpeechError(e.error, micOk.current);
      if (kind !== "aborted") setVoiceMsg(voiceMessage(kind, browser, installed));
      report(kind, e.error);
      setListening(false);
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setVoiceMsg(null); setHeard(""); setListening(true);
    try { rec.start(); } catch {
      setListening(false);
      // İzin penceresi uzun sürerse bazı tarayıcılar dokunuş süresini aşmış sayar: izin artık var, yeniden dokunmak yeter
      setVoiceMsg(verified ? "Mikrofon hazır. Konuşmak için mikrofona tekrar dokunun." : voiceMessage("busy", browser, installed));
      report(verified ? "start-after-prompt" : "busy");
    }
  }

  // ---- Ekran ----
  if (done) {
    return (
      <div className="space-y-4">
        <Card className="space-y-3 border-ok text-center">
          <CheckCircle2 className="mx-auto h-16 w-16 text-ok" />
          <div className="text-2xl font-bold">{done.duplicate ? `Bu sipariş daha önce kaydedilmiş (#${done.no})` : `Sipariş #${done.no} oluşturuldu`}</div>
          <div className="text-muted">{cust?.name} · {address}</div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button size="lg" onClick={reset}>Yeni hızlı sipariş</Button>
            <Link href="/siparisler?tur=teslimat" className="inline-flex h-14 items-center justify-center rounded-xl border border-border bg-surface px-5 text-lg font-semibold">Teslimatlarım</Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-28">
      {/* Ses çubuğu */}
      <Card className="space-y-2">
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => void listen()} aria-label={listening ? "Dinlemeyi durdur" : "Sesli komut"}
            className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full text-white shadow ${listening ? "animate-pulse bg-danger" : hasSR ? "bg-brand" : "bg-muted"}`}>
            {hasSR ? <Mic className="h-8 w-8" /> : <MicOff className="h-8 w-8" />}
          </button>
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{listening ? "Dinliyorum… konuşun" : hasSR ? "Sesli komut için dokunun" : "Sesli komut desteklenmiyor"}</div>
            <div className="truncate text-sm text-muted">{heard ? `Duyulan: “${heard}”` : "Örn. “Özlem Civelek müşterisini bul”, “iki damacana”, “oluştur”"}</div>
          </div>
          <Button variant="ghost" size="icon" aria-label={speakOn ? "Sesli yanıtı kapat" : "Sesli yanıtı aç"} onClick={() => setSpeakOn((v) => !v)}>
            {speakOn ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
          </Button>
        </div>
        {say ? <div className="rounded-xl bg-brand-soft p-3 text-base font-medium">{say}</div> : null}
        {voiceMsg ? <Alert tone="warn">{voiceMsg}</Alert> : null}
        <p className="text-xs text-muted">Ses yalnızca bu ekran açıkken ve mikrofona dokunduğunuzda dinlenir; arka planda dinlemez. Ses, tarayıcının ses tanıma hizmetine gönderilir. Araç kullanırken telefonu elinize almayın; aracı güvenli yerde durdurun.</p>
      </Card>

      {error ? <Alert>{error}</Alert> : null}

      {/* 1. Müşteri */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">1. Müşteri</h2>{cust ? <Button variant="ghost" size="sm" onClick={reset}><X className="h-4 w-4" /> Değiştir</Button> : null}</div>
        {cust ? (
          <div className="space-y-1">
            <div className="text-xl font-bold">{cust.name} <Badge>{cust.channel === "kurumsal" ? "Kurumsal" : "Ev"}</Badge></div>
            {cust.phone ? <a href={`tel:${cust.phone}`} className="flex items-center gap-1 text-brand"><Phone className="h-4 w-4" /> {cust.phone}</a> : null}
            <Button variant="secondary" size="sm" onClick={() => void findOrders(cust)}>Açık siparişleri göster</Button>
          </div>
        ) : (
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" />
              <Input className="h-14 pl-10 text-lg" placeholder="Ad, telefon veya adres" value={q} autoComplete="off"
                onChange={(e) => { setQ(e.target.value); if (e.target.value.trim().length >= 2) void search(e.target.value); else setFound(null); }} />
            </div>
            {searching ? <p className="text-muted">Aranıyor…</p> : null}
            {found && found.length === 0 ? <p className="text-muted">Müşteri bulunamadı.</p> : null}
            {found && found.length > 1 ? <p className="text-sm text-warn">Birden fazla sonuç: doğru müşteriyi adresine bakarak seçin.</p> : null}
            <ul className="space-y-2">
              {(found ?? []).map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => pick(c)} className="w-full rounded-xl border border-border p-3 text-left active:bg-surface-2">
                    <div className="text-lg font-semibold">{c.name} <span className="text-sm font-normal text-muted">{c.code}</span></div>
                    <div className="text-sm text-muted">{[c.address, c.district].filter(Boolean).join(" · ") || "Adres yok"}{c.phone ? ` · ${c.phone}` : ""}</div>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {/* Açık siparişler (kapatma) */}
      {openOrders ? (
        <Card className="space-y-2">
          <h2 className="font-semibold">Size ait açık siparişler ({openOrders.length})</h2>
          {openOrders.length === 0 ? <p className="text-sm text-muted">Açık sipariş yok.</p> : openOrders.map((o) => (
            <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
              <div>
                <div className="font-semibold">#{o.no} · {o.order_items.map((i) => `${i.qty} ${i.product_units?.name ?? ""} ${i.products?.name ?? ""}`).join(", ")}</div>
                <div className="text-sm text-muted">{o.address ?? "Adres yok"}</div>
              </div>
              {pending?.kind === "close" && pending.order.id === o.id ? (
                <div className="flex gap-2">
                  <Button variant="ok" onClick={() => void closeOrder(o)}>Evet, kapat</Button>
                  <Button variant="ghost" onClick={() => setPending(null)}>Vazgeç</Button>
                </div>
              ) : (
                <Button variant="secondary" onClick={() => { setPending({ kind: "close", order: o }); speak(`Sipariş ${o.no} teslim edildi olarak kapatılsın mı?`); }}>Teslim edildi</Button>
              )}
            </div>
          ))}
        </Card>
      ) : null}

      {/* 2. Adres */}
      {cust ? (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">2. Teslimat adresi</h2>
          {[cust.address, ...cust.addresses].filter((a, i, arr): a is string => !!a && arr.indexOf(a) === i).map((a) => (
            <button key={a} type="button" onClick={() => { setAddress(a); setAddrOk(true); setPending(null); }}
              className={`flex w-full items-start gap-2 rounded-xl border p-3 text-left text-lg ${addrOk && address === a ? "border-ok bg-ok/10" : "border-border"}`}>
              <MapPin className="mt-1 h-5 w-5 shrink-0" /> <span>{a}{a === cust.address ? "" : <span className="block text-xs text-muted">Önceki siparişten</span>}</span>
            </button>
          ))}
          <Input placeholder="Farklı adres yazın" value={addrOk && ![cust.address, ...cust.addresses].includes(address) ? address ?? "" : ""}
            onChange={(e) => { setAddress(e.target.value); setAddrOk(e.target.value.trim().length >= 3); }} />
          {!addrOk ? <p className="text-sm text-warn">Adrese dokunarak onaylayın.</p> : null}
        </Card>
      ) : null}

      {/* 3. Ürünler */}
      {cust && addrOk ? (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">3. Ürünler</h2>
          <div className="grid grid-cols-3 gap-2">
            {(["damacana", "bardak", "soda"] as ProductKind[]).map((k) => (
              <button key={k} type="button" onClick={() => setOpenKind(openKind === k ? null : k)}
                className={`h-20 rounded-2xl border-2 text-lg font-bold ${openKind === k ? "border-brand bg-brand-soft" : "border-border bg-surface"}`}>
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
          {openKind ? (
            <div className="space-y-2">
              {options.filter((o) => o.kind === openKind).length === 0 ? <Alert tone="warn">{KIND_LABEL[openKind]} ürünü bulunamadı.</Alert> : null}
              {options.filter((o) => o.kind === openKind).map((o) => (
                <div key={o.unitId} className="flex items-center justify-between gap-2 rounded-xl border border-border p-3">
                  <div className="min-w-0">
                    <div className="font-semibold">{o.label}</div>
                    <div className={`text-sm ${o.price === null ? "text-danger" : "text-muted"}`}>{o.unitName} · {o.price === null ? "Fiyat tanımlı değil" : formatTRY(o.price)}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" size="icon" aria-label="Azalt" disabled={!qty[o.unitId]} onClick={() => step(o, -1)}><Minus className="h-5 w-5" /></Button>
                    <span className="num w-8 text-center text-xl font-bold">{qty[o.unitId] ?? 0}</span>
                    <Button size="icon" aria-label="Artır" disabled={o.price === null} onClick={() => step(o, 1)}><Plus className="h-5 w-5" /></Button>
                  </div>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-muted">Ürün türüne dokunun.</p>}
        </Card>
      ) : null}

      {/* 4. Özet ve kayıt */}
      {cust && addrOk && lines.length > 0 ? (
        <Card className="space-y-2">
          <h2 className="text-lg font-semibold">4. Özet</h2>
          <div className="text-sm"><b>{cust.name}</b> · {address}</div>
          {lines.map((l) => <div key={l.unitId} className="flex justify-between"><span>{l.qty} {l.unitName} · {l.label}</span><span className="num">{formatTRY(l.total)}</span></div>)}
          <div className="flex justify-between border-t border-border pt-2 text-lg font-bold"><span>Toplam</span><span className="num">{formatTRY(total)}</span></div>
          {pending?.kind === "duplicate" ? (
            <Alert tone="warn">Bu müşteriye az önce aynı sipariş girilmiş (#{pending.no}). Yine de yeni sipariş oluşturulsun mu?</Alert>
          ) : null}
        </Card>
      ) : null}

      {cust && addrOk && lines.length > 0 ? (
        <div className="fixed inset-x-0 bottom-16 z-20 border-t border-border bg-surface p-3 md:bottom-0 md:left-60">
          <div className="mx-auto flex max-w-3xl gap-2">
            {pending?.kind === "duplicate" ? (
              <>
                <Button size="lg" className="flex-1" loading={saving} onClick={() => void submit(true)}>Yine de oluştur</Button>
                <Button size="lg" variant="secondary" onClick={() => setPending(null)}>Vazgeç</Button>
              </>
            ) : (
              <Button size="lg" variant="ok" className="flex-1" loading={saving} onClick={() => void submit(false)}>Siparişi oluştur · {formatTRY(total)}</Button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
