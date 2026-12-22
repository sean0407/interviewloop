import { defineConfig, devices } from "@playwright/test";
import { config } from "dotenv";

config({ path: ".env.local" });

const PORT = 3100;
// 端對端測試一律用假服務，不受 .env.local 的設定影響，不會花錢
const FAKE = { AI_PROVIDER: "fake", STT_PROVIDER: "fake", TTS_PROVIDER: "fake", VISION_PROVIDER: "fake" };

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "zh-TW",
    timezoneId: "Asia/Taipei",
    trace: "retain-on-failure",
    // 測試不碰真實麥克風：需要聲音的測試以 tests/e2e/audio.ts 在瀏覽器裝置層注入預錄音訊（見該檔說明）
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
  },
  // 用本機已安裝的 Google Chrome（每次測試是全新的暫存設定檔），避免另外下載瀏覽器；可用 PW_CHANNEL 覆寫
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL ?? "chrome" } }],
  webServer: [
    {
      command: "npm run dev:web",
      url: `http://localhost:${PORT}/login`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { ...FAKE, ENABLE_TEST_LOGIN: "1", ALLOW_TEST_FAULTS: "1" },
    },
    {
      command: "npm run rt",
      url: "http://localhost:3101/health",
      reuseExistingServer: false,
      timeout: 60_000,
      env: { ...FAKE, ALLOW_TEST_FAULTS: "1", REALTIME_GRACE_MS: "60000", FAKE_AI_STREAM_MS: "20" },
    },
  ],
});
