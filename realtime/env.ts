// 載入 .env.local。必須是即時伺服器的第一個 import：模型與聲音設定在其他模組載入時就會讀取。
import "dotenv/config";
import { config, parse } from "dotenv";
import fs from "node:fs";
import { SERVICES } from "../src/core/service-keys";

config({ path: ".env.local" });

// 本機開發只用 .env.local 裡的服務金鑰，不採用終端機環境裡同名的變數；正式環境的金鑰由部署平台提供
if (process.env.NODE_ENV !== "production") {
  const file = fs.existsSync(".env.local") ? parse(fs.readFileSync(".env.local")) : {};
  for (const v of SERVICES.flatMap((s) => s.vars)) {
    if (file[v]) process.env[v] = file[v];
    else delete process.env[v];
  }
}
