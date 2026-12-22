import { describe, expect, it } from "vitest";
import { isAdminUser } from "@/core/admin-check";
import { providerName } from "@/core/provider-env";

const ADMINS = ["boss@example.com", "dev@example.test"];

describe("管理者判斷", () => {
  it("信箱已驗證的 Google 帳號才是管理者", () => {
    expect(isAdminUser({ email: "Boss@example.com", email_confirmed_at: "2026-01-01", app_metadata: { provider: "google", providers: ["google"] } }, ADMINS, false)).toBe(true);
    expect(isAdminUser({ email: "boss@example.com", email_confirmed_at: "2026-01-01", identities: [{ provider: "google" }] }, ADMINS, false)).toBe(true);
  });

  it("用管理者信箱另外以 email／密碼註冊的帳號不是管理者", () => {
    expect(isAdminUser({ email: "boss@example.com", email_confirmed_at: "2026-01-01", app_metadata: { provider: "email", providers: ["email"] } }, ADMINS, false)).toBe(false);
    expect(isAdminUser({ email: "boss@example.com", email_confirmed_at: null, app_metadata: { provider: "google" } }, ADMINS, false)).toBe(false);
  });

  it("不在名單中的不是管理者；測試登入帳號只在開啟測試登入時算數", () => {
    expect(isAdminUser({ email: "x@example.com", email_confirmed_at: "2026-01-01", app_metadata: { provider: "google" } }, ADMINS, true)).toBe(false);
    const testUser = { email: "dev@example.test", email_confirmed_at: "2026-01-01", app_metadata: { provider: "email" } };
    expect(isAdminUser(testUser, ADMINS, true)).toBe(true);
    expect(isAdminUser(testUser, ADMINS, false)).toBe(false);
    expect(isAdminUser(null, ADMINS, true)).toBe(false);
  });
});

describe("服務切換的環境變數", () => {
  it("開發與測試沒設定時用假實作；正式建置沒設定就報錯", () => {
    expect(providerName("AI_PROVIDER", { NODE_ENV: "development" })).toBe("fake");
    expect(providerName("STT_PROVIDER", { NODE_ENV: "production", STT_PROVIDER: "Deepgram" })).toBe("deepgram");
    expect(providerName("TTS_PROVIDER", { NODE_ENV: "production", TTS_PROVIDER: "fake" })).toBe("fake");
    expect(() => providerName("AI_PROVIDER", { NODE_ENV: "production" })).toThrow(/AI_PROVIDER/);
  });

  it("設定值拼錯不會靜默改用假實作", () => {
    expect(() => providerName("AI_PROVIDER", { NODE_ENV: "production", AI_PROVIDER: "claud" })).toThrow(/不是可用的服務/);
    expect(() => providerName("STT_PROVIDER", { NODE_ENV: "development", STT_PROVIDER: "deepgramm" })).toThrow(/不是可用的服務/);
  });
});
