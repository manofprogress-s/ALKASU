import { describe, expect, it, vi } from "vitest";
import { classifyMediaError, classifySpeechError, detectBrowser, ensureMic, voiceMessage, type VoiceEnv } from "./voice-permission";

const UA = {
  chrome: "Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  samsung: "Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
  webview: "Mozilla/5.0 (Linux; Android 14; SM-A546B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36",
  ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  firefox: "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0",
};
const env = (o: Partial<VoiceEnv>): VoiceEnv => ({ secure: true, hasSpeech: true, ...o });
const err = (name: string) => Object.assign(new Error(name), { name });

describe("tarayıcı tanıma", () => {
  it("Chrome, Samsung Internet, uygulama içi WebView, Safari ve Firefox ayrılır", () => {
    expect(detectBrowser(UA.chrome)).toBe("chrome-android");
    expect(detectBrowser(UA.samsung)).toBe("samsung");
    expect(detectBrowser(UA.webview)).toBe("webview");
    expect(detectBrowser(UA.ios)).toBe("ios");
    expect(detectBrowser(UA.firefox)).toBe("firefox");
  });
});

describe("mikrofon izni akışı (B-25)", () => {
  it("izin önceden verilmişse tekrar izin istemez", async () => {
    const openMic = vi.fn();
    expect(await ensureMic(env({ queryMic: async () => "granted", openMic }))).toEqual({ issue: null, verified: true });
    expect(openMic).not.toHaveBeenCalled();
  });

  it("ilk kez: izin durumu 'sor' ise dokunuş anında tarayıcı iznini ister", async () => {
    const openMic = vi.fn(async () => {});
    expect(await ensureMic(env({ queryMic: async () => "prompt", openMic }))).toEqual({ issue: null, verified: true });
    expect(openMic).toHaveBeenCalledOnce();
  });

  it("izin penceresinde reddedilirse izin reddi olarak raporlanır", async () => {
    const r = await ensureMic(env({ queryMic: async () => "prompt", openMic: async () => { throw err("NotAllowedError"); } }));
    expect(r.issue).toBe("denied");
  });

  it("tarayıcıda kalıcı ret varsa izin penceresi açmadan ayar yolunu söyler", async () => {
    const openMic = vi.fn();
    expect((await ensureMic(env({ queryMic: async () => "denied", openMic }))).issue).toBe("denied");
    expect(openMic).not.toHaveBeenCalled();
  });

  it("ayar düzeltildikten sonra yeniden başlatınca izin algılanır", async () => {
    let state: PermissionState = "denied";
    const e = env({ queryMic: async () => state, openMic: async () => {} });
    expect((await ensureMic(e)).issue).toBe("denied");
    state = "granted";
    expect(await ensureMic(e)).toEqual({ issue: null, verified: true });
  });

  it("Permissions API 'microphone' sorgusunu desteklemiyorsa (Firefox/eski Safari) getUserMedia ile dener", async () => {
    const openMic = vi.fn(async () => {});
    const r = await ensureMic(env({ queryMic: async () => { throw new TypeError("microphone is not a valid enum value"); }, openMic }));
    expect(r).toEqual({ issue: null, verified: true });
  });

  it("desteklenmeyen API izin hatası gibi gösterilmez", async () => {
    expect((await ensureMic(env({ hasSpeech: false }))).issue).toBe("unsupported");
    expect(voiceMessage("unsupported", "samsung")).toContain("mikrofon izniyle ilgili değil");
  });

  it("güvenli olmayan bağlantı ve site politikası engeli ayrı raporlanır", async () => {
    expect((await ensureMic(env({ secure: false }))).issue).toBe("insecure");
    expect((await ensureMic(env({ policyAllows: false }))).issue).toBe("policy");
  });

  it("mikrofon yok / meşgul ayrılır", () => {
    expect(classifyMediaError("NotFoundError")).toBe("no-mic");
    expect(classifyMediaError("NotReadableError")).toBe("busy");
    expect(classifyMediaError("SecurityError")).toBe("policy");
    expect(classifyMediaError("NotSupportedError")).toBe("unsupported");
  });
});

describe("konuşma tanıma hataları", () => {
  it("mikrofon doğrulanmışken 'not-allowed' tarayıcı izni değil, ses tanıma hizmetinin kendi iznidir (B-26)", () => {
    expect(classifySpeechError("not-allowed", true)).toBe("speech-permission");
    expect(voiceMessage("speech-permission", "chrome-android")).toContain("Google → İzinler → Mikrofon");
    expect(voiceMessage("speech-permission", "ios")).toContain("Dikte");
    expect(classifySpeechError("not-allowed", false)).toBe("denied");
    expect(classifySpeechError("service-not-allowed", true)).toBe("service");
  });
  it("konuşma duyulmadı, ağ ve mikrofon yakalama ayrı", () => {
    expect(classifySpeechError("no-speech", true)).toBe("no-speech");
    expect(classifySpeechError("network", true)).toBe("network");
    expect(classifySpeechError("audio-capture", true)).toBe("no-mic");
  });
  it("izin reddi mesajı tarayıcıya göre ayar yolunu söyler", () => {
    expect(voiceMessage("denied", "chrome-android")).toContain("İzinler → Mikrofon");
    expect(voiceMessage("denied", "samsung")).toContain("Site izinleri");
    expect(voiceMessage("denied", "ios")).toContain("Safari");
  });
});

describe("ana ekrana eklenmiş uygulama (B-26)", () => {
  it("adres çubuğu olmadığı için izin yolu uygulama bilgisi / Chrome site ayarlarıdır", () => {
    const m = voiceMessage("denied", "chrome-android", true);
    expect(m).toContain("Uygulama bilgisi");
    expect(m).not.toContain("adres çubuğundaki");
    expect(voiceMessage("denied", "chrome-android", false)).toContain("adres çubuğundaki");
  });
  it("her hata mesajı kullanıcının bildirebileceği bir kod taşır", () => {
    expect(voiceMessage("denied", "samsung")).toContain("MIK-1");
    expect(voiceMessage("speech-permission", "chrome-android")).toContain("MIK-2");
    expect(voiceMessage("policy", "chrome-android")).toContain("MIK-4");
  });
});
