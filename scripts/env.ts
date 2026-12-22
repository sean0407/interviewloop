// 實測指令的環境設定，必須是第一個 import：模型與聲音設定在其他模組載入時就會讀取。
import { parse } from "dotenv";
import fs from "node:fs";
import { onlyFileKeys } from "../src/core/service-keys";

export const env = onlyFileKeys(process.env, fs.existsSync(".env.local") ? parse(fs.readFileSync(".env.local")) : {});
for (const [k, v] of Object.entries(env)) {
  if (v === undefined) delete process.env[k];
  else process.env[k] = v;
}
