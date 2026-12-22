// npm run keys：檢查 .env.local 有沒有需要的金鑰，只印有或沒有。
import { readKeyFiles } from "../src/core/key-file";
import { checkKeys, formatKeys } from "../src/core/service-keys";

const list = checkKeys(readKeyFiles());
console.log(formatKeys(list));
process.exitCode = list.every((s) => s.ready) ? 0 : 1;
