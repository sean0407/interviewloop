// 對「正式建置」跑的測試：next build 後以 next start 啟動（NODE_ENV=production）。
// 故意帶 ENABLE_TEST_LOGIN=1，確認正式版仍然沒有測試登入入口。
import { defineConfig, devices } from "@playwright/test";
import { config } from "dotenv";

config({ path: ".env.local" });

const PORT = 3102;

export default defineConfig({
  testDir: "tests/prod",
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, locale: "zh-TW" },
  projects: [{ name: "chrome", use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL ?? "chrome" } }],
  webServer: {
    command: process.env.SKIP_BUILD ? `npx next start -p ${PORT}` : `npm run build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 600_000,
    env: { NODE_ENV: "production", ENABLE_TEST_LOGIN: "1", ALLOW_TEST_FAULTS: "1" },
  },
});
