// Mac 版（Electron）測試：開發版以 desktop/dist 啟動；安裝檔測試讀取外接硬碟上的建置產出。
import { defineConfig } from "@playwright/test";
import { config } from "dotenv";

config({ path: ".env.local" });

export default defineConfig({
  testDir: "tests/desktop",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3100", channel: process.env.PW_CHANNEL ?? "chrome" },
  webServer: [
    { command: "npm run dev:web", url: "http://localhost:3100/login", reuseExistingServer: true, timeout: 180_000, env: { ENABLE_TEST_LOGIN: "1" } },
  ],
});
