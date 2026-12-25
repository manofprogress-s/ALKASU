// ALKASU service worker: uygulama kabuğunu ve satış ekranını çevrimdışı açılabilir tutar (D-004).
// Veri yazma işlemleri burada önbelleğe alınmaz; çevrimdışı satışlar IndexedDB kuyruğundadır.
const VERSION = "alkasu-v1";
const STATIC = `${VERSION}-static`;
const PAGES = `${VERSION}-pages`;
const OFFLINE_PAGES = ["/satis", "/"];
// Supabase adresi (sw-register verir): "telefonda internet yok" ile "yalnızca ALKASU sunucusuna ulaşılamıyor" ayrımı için
const API = new URL(self.location.href).searchParams.get("api") || "";
const RETRY_DELAYS = [600, 1500];
const RETRY_BUDGET_MS = 10_000;

/**
 * C-06: mobil hatta radyo uyanırken ya da Wi-Fi'den hücresele geçerken ilk istek düşebilir; tek hatada vazgeçilmez.
 * Yalnızca sayfa okuma (GET) tekrarlanır. Sunucu yanıt verdiyse (401/500 dahil) yanıt aynen gösterilir.
 */
async function fetchPage(req) {
  const start = Date.now();
  for (let i = 0; ; i++) {
    try {
      return await fetch(req);
    } catch (err) {
      const delay = RETRY_DELAYS[i];
      if (delay === undefined || Date.now() - start > RETRY_BUDGET_MS) throw err;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

/** Sayfaya ulaşılamadı: nedeni ayırır, bağlantı gelince istenen sayfayı kendiliğinden açar. */
function connectionPage(hasSales) {
  const html = `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bağlanıyor · ALKASU</title>
<body style="font-family:system-ui;padding:24px;max-width:28rem;margin:auto;color:#0f172a">
<h1 id="t" style="font-size:22px">Bağlanıyor…</h1>
<p id="m">Sayfa açılamadı, bağlantı yeniden deneniyor.</p>
<p><button id="b" style="font:inherit;padding:12px 18px;border:0;border-radius:12px;background:#0a6fb8;color:#fff">Tekrar dene</button></p>
${hasSales ? '<p><a href="/satis" style="color:#0a6fb8">Satış ekranını çevrimdışı aç</a></p>' : ""}
<p id="k" style="color:#64748b;font-size:13px"></p>
<script>
var API = ${JSON.stringify(API).replace(/</g, "\\u003c")}, wait = 2000, timer = 0, busy = false;
function el(id) { return document.getElementById(id); }
function reach(url, opts) {
  var c = new AbortController(), t = setTimeout(function () { c.abort(); }, 15000);
  return fetch(url, Object.assign({ cache: "no-store", signal: c.signal }, opts))
    .then(function () { return true; }, function () { return false; })
    .then(function (ok) { clearTimeout(t); return ok; });
}
function show(t, m, k) { el("t").textContent = t; el("m").textContent = m; el("k").textContent = "Kod: " + k + " · otomatik yeniden deneniyor"; }
async function check() {
  if (busy) return;
  busy = true; clearTimeout(timer);
  if (await reach("/api/surum")) { location.reload(); return; }
  if (API && await reach(API + "/auth/v1/health", { mode: "no-cors" }))
    show("ALKASU sunucusuna ulaşılamıyor", "Telefonunuzda internet var, ancak bu hat üzerinden ALKASU sunucusuna bağlanılamıyor. Başka bir ağ deneyin ve kodu yöneticinize iletin.", "BAG-2");
  else show("İnternet yok", "Wi-Fi veya mobil veri bağlantınızı kontrol edin. Bağlantı gelince sayfa kendiliğinden açılır.", "BAG-1");
  busy = false; timer = setTimeout(check, wait); wait = Math.min(wait * 2, 30000);
}
function now() { wait = 2000; check(); }
el("b").onclick = now;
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
        .catch(async () => {
          const sales = await caches.match("/satis");
          const cached = OFFLINE_PAGES.includes(url.pathname) ? (await caches.match(url.pathname)) || sales : undefined;
          return cached || connectionPage(!!sales);
        }),
    );
  }
});
