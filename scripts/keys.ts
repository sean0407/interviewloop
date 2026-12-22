// npm run keys：檢查 .env.local 有沒有需要的金鑰，只印有或沒有。
import { parse } from "dotenv";
import fs from "node:fs";
import { checkKeys, formatKeys } from "../src/core/service-keys";

const list = checkKeys(fs.existsSync(".env.local") ? parse(fs.readFileSync(".env.local")) : {});
console.log(formatKeys(list));
process.exitCode = list.every((s) => s.ready) ? 0 : 1;
