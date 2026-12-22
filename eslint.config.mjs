import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Mac 版的編譯輸出與相依套件（原始碼 desktop/src 仍會檢查）
    "desktop/dist/**",
    "desktop/node_modules/**",
    // 測試報告
    "test-results/**",
    "playwright-report/**",
  ]),
]);

export default eslintConfig;
