// Sesli komut için mikrofon ve konuşma tanıma durumu (B-25, D-129). Saf sınıflandırma + tarayıcıya
// bağımlılıkları dışarıdan alan izin akışı (birim testli). Hata türleri birbirinden ayrılır: izin reddi,
// API desteği yok, güvenli bağlantı yok, site politikası engeli, mikrofon kullanılamıyor, konuşma tanınamadı.

export type VoiceIssue =
  | "insecure"      // https değil
  | "unsupported"   // SpeechRecognition yok (Firefox, bazı WebView'ler)
  | "policy"        // Permissions-Policy mikrofonu kapatıyor
  | "denied"        // kullanıcı / tarayıcı izni reddetti
  | "no-mic"        // mikrofon bulunamadı
  | "busy"          // mikrofon başka uygulamada (arama, kayıt) ya da donanım hatası
  | "service"       // tarayıcının ses tanıma hizmeti yok / kapalı (Samsung Internet, WebView)
  | "speech-permission" // mikrofon açık ama ses tanıma hizmetinin kendi izni yok (Android: Google uygulaması, iPhone: Dikte/Konuşma Tanıma)
  | "network"       // ses tanıma sunucusuna erişilemedi
  | "no-speech"     // konuşma duyulmadı
  | "not-understood"// duyuldu ama anlaşılmadı
  | "aborted";

export type Browser = "samsung" | "chrome-android" | "ios" | "webview" | "firefox" | "desktop";

export function detectBrowser(ua: string): Browser {
  if (/SamsungBrowser/i.test(ua)) return "samsung";
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua) && /; wv\)|Version\/[\d.]+ Chrome/i.test(ua)) return "webview";
  if (/Firefox|FxiOS/i.test(ua)) return "firefox";
  if (/Android/i.test(ua) && /Chrome/i.test(ua)) return "chrome-android";
  return "desktop";
}

/** getUserMedia hatalarının adı (DOMException.name) → sorun */
export function classifyMediaError(name: string | undefined): VoiceIssue {
  switch (name) {
    case "NotAllowedError": case "PermissionDeniedError": return "denied";
    case "SecurityError": return "policy";
    case "NotFoundError": case "DevicesNotFoundError": case "OverconstrainedError": return "no-mic";
    case "NotReadableError": case "TrackStartError": case "AbortError": return "busy";
    case "NotSupportedError": case "TypeError": return "unsupported";   // izin penceresi olmayan uygulama içi tarayıcı vb.
    default: return "busy";
  }
}

/** SpeechRecognition onerror kodu → sorun. "not-allowed" mikrofon zaten açık doğrulanmışsa izin değil hizmet sorunudur. */
export function classifySpeechError(code: string, micVerified: boolean): VoiceIssue {
  switch (code) {
    // Mikrofon bu sayfa için doğrulandıysa "not-allowed" tarayıcı izni değil, ses tanıma hizmetinin (Google uygulaması /
    // iPhone Dikte) mikrofon veya konuşma tanıma izninin kapalı olduğu anlamına gelir (B-26)
    case "not-allowed": return micVerified ? "speech-permission" : "denied";
    case "service-not-allowed": case "language-not-supported": return "service";
    case "audio-capture": return "no-mic";
    case "network": return "network";
    case "no-speech": return "no-speech";
    case "aborted": return "aborted";
    default: return "service";
  }
}

/** Ana ekrana eklenmiş uygulama (adres çubuğu yok): site izni Chrome ayarlarından açılır */
const SETTINGS_INSTALLED: Partial<Record<Browser, string>> = {
  "chrome-android": "ALKASU simgesine basılı tutun → Uygulama bilgisi → İzinler → Mikrofon → İzin ver. Orada yoksa: Chrome → ⋮ → Ayarlar → Site ayarları → Mikrofon → alkasu.vercel.app → İzin ver.",
  samsung: "Samsung Internet → ☰ → Ayarlar → Siteler ve indirmeler → Site izinleri → Mikrofon → alkasu.vercel.app → İzin ver.",
  ios: "iPhone Ayarlar → Safari → Mikrofon → “İzin Ver”. Ana ekrandaki ALKASU’yu kapatıp yeniden açın.",
};
const SETTINGS: Record<Browser, string> = {
  "chrome-android": "Chrome’da adres çubuğundaki kilit/ayar simgesine dokunun → İzinler → Mikrofon → İzin ver. Ardından telefon Ayarlar → Uygulamalar → Chrome → İzinler → Mikrofon’un da açık olduğundan emin olun.",
  samsung: "Samsung Internet’te ☰ Menü → Ayarlar → Siteler ve indirmeler → Site izinleri → Mikrofon → alkasu.vercel.app’e izin verin. Telefon Ayarlar → Uygulamalar → Samsung Internet → İzinler → Mikrofon da açık olmalı.",
  ios: "iPhone Ayarlar → Safari → Mikrofon → “Sor” ya da “İzin Ver”; ayrıca Safari’de adres çubuğundaki “aA” → Web Sitesi Ayarları → Mikrofon → İzin Ver.",
  webview: "Uygulama içi tarayıcıda mikrofon kısıtlı olabilir. Sağ üstteki menüden “Chrome’da aç” seçin ve oradan deneyin.",
  firefox: "Firefox sesli komutu desteklemiyor. Bu sayfayı Chrome ile açın.",
  desktop: "Tarayıcının adres çubuğundaki kilit simgesi → Site ayarları → Mikrofon → İzin ver.",
};

/** Kullanıcıya gösterilecek açıklama (sorun + ne yapmalı) */
export function voiceMessage(issue: VoiceIssue, browser: Browser, installed = false): string {
  const where = (installed && SETTINGS_INSTALLED[browser]) || SETTINGS[browser];
  switch (issue) {
    case "insecure": return "Sesli komut yalnızca güvenli (https) bağlantıda çalışır. Uygulamayı https://alkasu.vercel.app adresinden açın.";
    case "unsupported": return browser === "samsung" || browser === "webview" || browser === "firefox"
      ? "Bu tarayıcı sesli komutu desteklemiyor (mikrofon izniyle ilgili değil). Sayfayı Chrome ile açın ya da dokunarak devam edin."
      : "Bu tarayıcı sesli komutu desteklemiyor (mikrofon izniyle ilgili değil). Chrome’un güncel sürümünü kullanın ya da dokunarak devam edin.";
    case "policy": return "Sesli komut bu sayfada engellendi. Uygulamayı tamamen kapatıp yeniden açın; sürerse yöneticiye bildirin. (kod: MIK-4)";
    case "denied": return `Mikrofon izni bu tarayıcıda kapalı. ${where} Sonra mikrofona tekrar dokunun. (kod: MIK-1)`;
    case "speech-permission": return browser === "ios"
      ? "Mikrofon açık, ancak iPhone’da konuşma tanıma kapalı. Ayarlar → Genel → Klavye → Dikte’yi Etkinleştir’i açın; Ayarlar → Gizlilik ve Güvenlik → Konuşma Tanıma → Safari’ye izin verin. Sonra mikrofona tekrar dokunun. (kod: MIK-2)"
      : "Mikrofon bu uygulamaya açık, ancak sesi yazıya çeviren Google uygulamasının mikrofon izni kapalı. Telefon Ayarlar → Uygulamalar → Google → İzinler → Mikrofon → “Uygulamayı kullanırken izin ver”. Sonra mikrofona tekrar dokunun. (kod: MIK-2)";
    case "no-mic": return "Mikrofon bulunamadı. Kulaklık/mikrofon bağlantısını kontrol edin.";
    case "busy": return "Mikrofon şu anda kullanılamıyor (telefon görüşmesi, ses kaydı ya da başka bir uygulama kullanıyor olabilir). Onu kapatıp tekrar deneyin.";
    case "service": return browser === "samsung" || browser === "webview"
      ? "Bu tarayıcıda ses tanıma hizmeti çalışmıyor (mikrofon izni verilmiş olsa da). Sayfayı Chrome ile açın ya da dokunarak devam edin. (kod: MIK-3)"
      : "Ses tanıma hizmeti başlatılamadı. Telefonda Google uygulamasının açık ve güncel olduğundan emin olun (Play Store → Google → Güncelle) ya da dokunarak devam edin. (kod: MIK-3)";
    case "network": return "Ses tanıma için internet bağlantısı gerekiyor. Bağlantıyı kontrol edip tekrar deneyin.";
    case "no-speech": return "Ses algılanmadı. Mikrofona dokunup tekrar söyleyin.";
    case "not-understood": return "Tam anlayamadım. Mikrofona dokunup tekrar söyleyin.";
    case "aborted": return "Dinleme durduruldu.";
  }
}

export interface VoiceEnv {
  secure: boolean;
  hasSpeech: boolean;
  /** document.featurePolicy / permissionsPolicy (Chrome); bilinmiyorsa undefined */
  policyAllows?: boolean;
  /** navigator.permissions.query({ name: "microphone" }) — desteklenmiyorsa undefined döner */
  queryMic?: () => Promise<PermissionState | undefined>;
  /** getUserMedia({ audio: true }) + izleri hemen kapat; hata fırlatırsa adı ile */
  openMic?: () => Promise<void>;
}

/**
 * Sesli komut başlatılmadan hemen önce (kullanıcı dokunuşu içinde) çağrılır. Uygulama açılışında izin istenmez.
 * İzin daha önce verildiyse tekrar istemez; "sor" durumunda tarayıcı iznini bu dokunuşla ister; reddedildiyse
 * ayarın nereden açılacağını söyleyen sorun döner. Dönüş: null = dinlemeye başlanabilir.
 */
export async function ensureMic(env: VoiceEnv): Promise<{ issue: VoiceIssue | null; verified: boolean }> {
  if (!env.secure) return { issue: "insecure", verified: false };
  if (!env.hasSpeech) return { issue: "unsupported", verified: false };
  if (env.policyAllows === false) return { issue: "policy", verified: false };
  let state: PermissionState | undefined;
  try { state = await env.queryMic?.(); } catch { state = undefined; }   // Firefox/eski Safari: "microphone" sorgulanamaz
  if (state === "granted") return { issue: null, verified: true };
  if (state === "denied") return { issue: "denied", verified: false };
  if (!env.openMic) return { issue: null, verified: false };              // getUserMedia yok: tanıma kendi iznini ister
  try {
    await env.openMic();
    return { issue: null, verified: true };
  } catch (e) {
    return { issue: classifyMediaError((e as { name?: string } | null)?.name), verified: false };
  }
}

/** Gerçek tarayıcı ortamı */
export function browserVoiceEnv(hasSpeech: boolean): VoiceEnv {
  const nav = navigator as Navigator & { permissions?: Permissions };
  const doc = document as Document & { featurePolicy?: { allowsFeature(f: string): boolean }; permissionsPolicy?: { allowsFeature(f: string): boolean } };
  const pol = doc.permissionsPolicy ?? doc.featurePolicy;
  return {
    secure: window.isSecureContext,
    hasSpeech,
    policyAllows: pol ? pol.allowsFeature("microphone") : undefined,
    queryMic: nav.permissions?.query
      ? async () => (await nav.permissions.query({ name: "microphone" as PermissionName })).state
      : undefined,
    openMic: nav.mediaDevices?.getUserMedia
      ? async () => { const s = await nav.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); }
      : undefined,
  };
}
