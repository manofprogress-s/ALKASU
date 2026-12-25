import { describe, expect, it } from "vitest";
import { errorMessage, isNetworkError } from "./errors";

describe("hata ayrımı (C-06)", () => {
  it.each(["TypeError: Failed to fetch", "TypeError: Load failed", "The Internet connection appears to be offline.", "NetworkError when attempting to fetch resource."])(
    "%s → bağlantı hatası",
    (message) => {
      expect(isNetworkError({ message })).toBe(true);
      expect(errorMessage({ message })).toMatch(/Sunucuya ulaşılamadı/);
    },
  );
  it("oturum, yetki ve sunucu hataları bağlantı hatası sayılmaz", () => {
    for (const e of [{ message: "JWT expired" }, { message: "permission denied for table orders", code: "42501" }, { message: "Internal Server Error" }]) {
      expect(isNetworkError(e)).toBe(false);
      expect(errorMessage(e)).not.toMatch(/Sunucuya ulaşılamadı/);
    }
  });
});
