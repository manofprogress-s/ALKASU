// ALKASU service worker: uygulama kabuğunu ve satış ekranını çevrimdışı açılabilir tutar (D-004).
// Veri yazma işlemleri burada önbelleğe alınmaz; çevrimdışı satışlar IndexedDB kuyruğundadır.
const VERSION = "alkasu-v1";
const STATIC = `${VERSION}-static`;
const PAGES = `${VERSION}-pages`;
const OFFLINE_PAGES = ["/satis", "/"];
// Supabase adresi (sw-register verir): "telefonda internet yok" ile "yalnızca ALKASU sunucusuna ulaşılamıyor" ayrımı için
const API = new URL(self.location.href).searchParams.get("api") || "";
// Aynı uygulamanın diğer adresleri: bir hat birini engellerse BAG-2 ekranı ulaşılabilen adrese geçiş önerir (D-134)
const HOSTS = ["https://alkasu.vercel.app", "https://alay-ticaret.vercel.app"];
const RETRY_DELAYS = [600, 1500];
const RETRY_BUDGET_MS = 10_000;

/**
 * C-06: mobil hatta radyo uyanırken ya da Wi-Fi'den hücresele geçerken ilk istek düşebilir; tek hatada vazgeçilmez.
 * Yalnızca sayfa okuma (GET) tekrarlanır. Sunucu yanıt verdiyse (401/500 dahil) yanıt aynen gösterilir.
 */
async function fetchPage(req) {
  const start = Date.now();
  const attempts = []; // yalnızca teşhis raporu için
  for (let i = 0; ; i++) {
    const t = Date.now();
    try {
      return await fetch(req);
    } catch (err) {
      attempts.push({ ms: Date.now() - t, err: `${err && err.name}: ${err && err.message}` });
      const delay = RETRY_DELAYS[i];
      if (delay === undefined || Date.now() - start > RETRY_BUDGET_MS) throw Object.assign(new Error("sayfa alınamadı"), { attempts });
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

/** Sayfaya ulaşılamadı: nedeni ayırır, bağlantı gelince istenen sayfayı kendiliğinden açar. */
function connectionPage(hasSales, attempts) {
  const json = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  const html = `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bağlanıyor · ALKASU</title>
<body style="font-family:system-ui;padding:24px;max-width:28rem;margin:auto;color:#0f172a">
<h1 id="t" style="font-size:22px">Bağlanıyor…</h1>
<p id="m">Sayfa açılamadı, bağlantı yeniden deneniyor.</p>
<p id="y" hidden><a id="ya" style="display:inline-block;padding:12px 18px;border-radius:12px;background:#15803d;color:#fff;text-decoration:none">Yedek adresten aç</a><br><small>İlk açılışta yeniden giriş yapmanız gerekir.</small></p>
<p><button id="b" style="font:inherit;padding:12px 18px;border:0;border-radius:12px;background:#0a6fb8;color:#fff">Tekrar dene</button></p>
${hasSales ? '<p><a href="/satis" style="color:#0a6fb8">Satış ekranını çevrimdışı aç</a></p>' : ""}
<p id="k" style="color:#64748b;font-size:13px"></p>
<details id="d" hidden style="font-size:13px;color:#64748b"><summary style="padding:8px 0">Teknik hata detayları</summary>
<pre id="r" style="white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f5f9;border-radius:12px;padding:12px;font-size:12px"></pre>
<button id="c" style="font:inherit;padding:8px 12px;border:1px solid #cbd5e1;border-radius:10px;background:#fff">Hata raporunu kopyala</button></details>
<script>
var API = ${json(API)}, NAV = ${json(attempts || [])}, HOSTS = ${json(HOSTS.filter((h) => h !== self.location.origin))}, LIMIT = 15000, wait = 2000, timer = 0, busy = false;
function el(id) { return document.getElementById(id); }
function reach(url, opts) {
  var c = new AbortController(), s = Date.now(), t = setTimeout(function () { c.abort(); }, LIMIT);
  return fetch(url, Object.assign({ cache: "no-store", signal: c.signal }, opts))
    .then(function (r) { return { ok: true, status: r.type === "opaque" ? "yanıt geldi (kod okunamaz)" : r.status }; },
      function (e) { return { ok: false, status: "yok (yanıt gelmedi)", err: e.name + ": " + e.message, timeout: c.signal.aborted }; })
    .then(function (r) { clearTimeout(t); r.ms = Date.now() - s; return r; });
}
function show(t, m, k) { el("t").textContent = t; el("m").textContent = m; el("k").textContent = "Kod: " + k + " · otomatik yeniden deneniyor"; }
// Teşhis raporu: ad, e-posta, çerez, jeton ve kayıt kimliği içermez
var other = null;
function line(name, r) { return name + "\\n  HTTP: " + r.status + " | süre: " + r.ms + " ms | zaman aşımı: " + (r.timeout ? "evet" : "hayır") + (r.err ? "\\n  hata: " + r.err : ""); }
async function report(app, api, alts) {
  var info = {}, dev = "", n = navigator, net = n.connection || {};
  try { info = JSON.parse(localStorage.getItem("alkasu-teshis")) || {}; } catch (e) {}
  try { var h = await n.userAgentData.getHighEntropyValues(["platformVersion", "model"]); dev = h.platform + " " + h.platformVersion + " " + h.model; } catch (e) {}
  if (!other) other = await reach("https://vercel.com/favicon.ico", { mode: "no-cors" });
  el("r").textContent = [
    "ALKASU hata raporu · BAG-2",
    "Zaman: " + new Date().toISOString(),
    "Uygulama sürümü: " + (info.surum || "bilinmiyor"),
    "Rol: " + (info.rol || "bilinmiyor"),
    "İşletim sistemi: " + (dev || (/iPhone|iPad|Android|Windows|Mac OS X/.exec(n.userAgent) || ["bilinmiyor"])[0]),
    "Tarayıcı: " + n.userAgent,
    "Ana ekran uygulaması: " + (matchMedia("(display-mode: standalone)").matches ? "evet" : "hayır"),
    "Bağlantı: " + (net.type || "tür bilinmiyor") + " / " + (net.effectiveType || "-") + " | onLine: " + n.onLine,
    "Zaman aşımı sınırı: " + LIMIT + " ms",
    "",
    "Sayfa: " + location.pathname.replace(/[0-9a-f-]{36}/gi, ":id"),
  ].concat(NAV.map(function (a, i) { return "  deneme " + (i + 1) + ": " + a.ms + " ms, " + a.err; }), [
    line("Sunucu: " + location.host + "/api/surum", app),
    line("Veritabanı: " + new URL(API).host + "/auth/v1/health", api),
    line("Karşılaştırma: vercel.com", other),
  ], alts.map(function (r, i) { return line("Yedek: " + new URL(HOSTS[i]).host, r); })).join("\\n");
  el("d").hidden = false;
}
async function copy() {
  var ok = false;
  try { await navigator.clipboard.writeText(el("r").textContent); ok = true; } catch (e) {
    getSelection().selectAllChildren(el("r"));
    try { ok = document.execCommand("copy"); } catch (e2) {}
  }
  el("c").textContent = ok ? "Kopyalandı" : "Kopyalanamadı; metni seçip kopyalayın";
  setTimeout(function () { el("c").textContent = "Hata raporunu kopyala"; }, 3000);
}
async function check() {
  if (busy) return;
  busy = true; clearTimeout(timer);
  var app = await reach("/api/surum"), api = null;
  if (app.ok) { location.reload(); return; }
  if (API) api = await reach(API + "/auth/v1/health", { mode: "no-cors" });
  if (api && api.ok) {
    var alts = await Promise.all(HOSTS.map(function (h) { return reach(h + "/api/surum", { mode: "no-cors" }); }));
    var up = alts.findIndex(function (r) { return r.ok; });
    if (up >= 0) el("ya").href = HOSTS[up] + location.pathname + location.search;
    el("y").hidden = up < 0;
    report(app, api, alts);
    show("ALKASU sunucusuna ulaşılamıyor", "Telefonunuzda internet var, ancak bu hat üzerinden ALKASU sunucusuna bağlanılamıyor. Başka bir ağ deneyin ve kodu yöneticinize iletin.", "BAG-2");
  } else { el("d").hidden = el("y").hidden = true; show("İnternet yok", "Wi-Fi veya mobil veri bağlantınızı kontrol edin. Bağlantı gelince sayfa kendiliğinden açılır.", "BAG-1"); }
  busy = false; timer = setTimeout(check, wait); wait = Math.min(wait * 2, 30000);
}
function now() { wait = 2000; check(); }
el("b").onclick = now;
el("c").onclick = copy;
addEventListener("online", now);
document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") now(); });
if (navigator.connection && navigator.connection.addEventListener) navigator.connection.addEventListener("change", now);
timer = setTimeout(check, 1000);
</script></body></html>`;
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase isteklerine dokunma

  // Derlenmiş statik dosyalar: önce önbellek
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (!res.ok) return res; // hatalı yanıt kalıcı önbelleğe girmesin
        const copy = res.clone();
        caches.open(STATIC).then((c) => c.put(req, copy));
        return res;
      })),
    );
    return;
  }

  // Sayfa gezinmeleri: önce ağ (tekrarlı); ulaşılamazsa ana sayfa/satış son görülen haliyle, diğerleri bağlantı sayfası
  if (req.mode === "navigate") {
    event.respondWith(
      fetchPage(req)
        .then((res) => {
          if (res.ok && OFFLINE_PAGES.includes(url.pathname)) {
            const copy = res.clone();
            caches.open(PAGES).then((c) => c.put(url.pathname, copy));
          }
          return res;
        })
        .catch(async (err) => {
          const sales = await caches.match("/satis");
          const cached = OFFLINE_PAGES.includes(url.pathname) ? (await caches.match(url.pathname)) || sales : undefined;
          return cached || connectionPage(!!sales, err && err.attempts);
        }),
    );
  }
});
