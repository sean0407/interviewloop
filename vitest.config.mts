import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    environment: "node",
    // 測試一律用假服務，不受 .env.local 的設定影響，不會花錢
    env: { AI_PROVIDER: "fake", STT_PROVIDER: "fake", TTS_PROVIDER: "fake", VISION_PROVIDER: "fake" },
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // 整合測試會連本機 Supabase，依序執行避免互相干擾
    fileParallelism: false,
  },
});
