// 本機開發的服務金鑰來源：.env.local；若 .env.local 設了 KEYS_FILE，再讀那個檔案（放在專案外、可多個專案共用）。
// 兩邊都有同一個變數時，用 .env.local 的。只取服務金鑰，檔案裡其他內容一律忽略。
import { parse } from "dotenv";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SERVICES } from "./service-keys";

type Env = Record<string, string | undefined>;

export function readKeyFiles(envFile = ".env.local"): Env {
  const local: Env = fs.existsSync(envFile) ? parse(fs.readFileSync(envFile)) : {};
  const shared = local.KEYS_FILE?.trim();
  if (!shared) return local;
  const file = shared.startsWith("~/") ? path.join(os.homedir(), shared.slice(2)) : shared;
  if (!fs.existsSync(file)) throw new Error("KEYS_FILE 指定的檔案不存在，請先同步金鑰");
  const keys: Env = parse(fs.readFileSync(file));
  const out: Env = { ...local };
  for (const v of SERVICES.flatMap((s) => s.vars)) if (!out[v]?.trim() && keys[v]?.trim()) out[v] = keys[v];
  return out;
}
