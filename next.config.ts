import type { NextConfig } from "next";
import { readKeyFiles } from "./src/core/key-file";
import { SERVICES } from "./src/core/service-keys";

// 本機開發：服務金鑰只取自 .env.local（或它指定的 KEYS_FILE），不採用終端機環境裡同名的變數
if (process.env.NODE_ENV === "development") {
  const file = readKeyFiles();
  for (const v of SERVICES.flatMap((s) => s.vars)) {
    if (file[v]) process.env[v] = file[v];
    else delete process.env[v];
  }
}

// 手機第二螢幕在開發時從區域網路連進來（例如 192.168.1.20），要把該位址加進 DEV_LAN_ORIGINS
const lanOrigins = (process.env.DEV_LAN_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  // 這個產品幾乎每一頁都依登入狀態動態產生，不使用 Cache Components。
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } } },
  allowedDevOrigins: lanOrigins,
  experimental: {
    // 履歷檔案上限 10 MB，留一點表單欄位的空間
    serverActions: { bodySizeLimit: "11mb", allowedOrigins: lanOrigins },
  },
  serverExternalPackages: ["unpdf", "mammoth"],
};

export default nextConfig;
