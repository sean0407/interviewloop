// npm run check:services [-- claude deepgram speechmatics azure google]：用 .env.local 的金鑰各送最小的真實請求（Claude 兩個模型各一次）。
// 缺金鑰的服務會略過並算未通過；花費記進本機帳本，快到上限就不送。
import { env } from "./env"; // 一定要最先載入
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { usageUsd } from "../src/core/spend-guard";
import { LEDGER_FILE, SpendLedger } from "../src/core/spend-ledger";
import { CHECK_ESTIMATE_USD, checkAzure, checkClaude, checkGoogle, checkStt, deepgramFor, speechmaticsFor, wavPcm, type CheckResult } from "../src/core/service-check";
import { checkKeys, redact, SERVICES, type ServiceId } from "../src/core/service-keys";

/** 用 macOS 內建語音唸一句虛構的面試問題，輸出 16 kHz 單聲道 PCM */
function sampleSpeech(): Buffer {
  const file = path.join(path.dirname(LEDGER_FILE), "check-speech.wav");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync("say", ["-v", "Meijia", "-o", file, "--data-format=LEI16@16000", "請你介紹一下最有成就感的專案。"]);
  return wavPcm(fs.readFileSync(file));
}

const run: Record<ServiceId, () => Promise<CheckResult>> = {
  claude: () => checkClaude(env.ANTHROPIC_API_KEY!),
  deepgram: () => checkStt(deepgramFor(env.DEEPGRAM_API_KEY!), sampleSpeech()),
  speechmatics: () => checkStt(speechmaticsFor(env.SPEECHMATICS_API_KEY!), sampleSpeech()),
  azure: () => checkAzure(env.AZURE_SPEECH_KEY!, env.AZURE_SPEECH_REGION!),
  google: () => checkGoogle(env.NEXT_PUBLIC_SUPABASE_URL ?? "", env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "", env.SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID!),
};

async function main() {
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((w) => !SERVICES.some((s) => s.id === w));
  if (unknown.length) throw new Error(`沒有這個服務：${unknown.join("、")}（可用：${SERVICES.map((s) => s.id).join("、")}）`);
  const ledger = new SpendLedger();
  let failed = 0;
  for (const s of checkKeys(env)) {
    if (wanted.length && !wanted.includes(s.id)) continue;
    if (!s.ready) {
      failed++;
      console.log(`－ ${s.name}：缺金鑰，略過（docs/SETUP-KEYS.md ${s.guide}）`);
      continue;
    }
    let r: CheckResult;
    try {
      const id = s.id === "google" ? null : ledger.reserve(s.id, "連線測試", CHECK_ESTIMATE_USD[s.id]);
      r = await run[s.id]();
      if (id) ledger.settle(id, usageUsd(r.usage));
    } catch (e) {
      r = { ok: false, detail: (e as Error).message, usage: {} };
    }
    if (!r.ok) failed++;
    console.log(`${r.ok ? "✓" : "✗"} ${s.name}：${redact(r.detail, env)}`);
  }
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => {
  console.error(redact((e as Error).message, env));
  process.exitCode = 1;
});
