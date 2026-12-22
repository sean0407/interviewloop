// 依環境變數 AI_PROVIDER（fake｜claude）選擇模型服務。預設 fake，不需網路。
import { providerName } from "../provider-env";
import type { AIProvider } from "./provider";
import { FakeAI } from "./fake";
import { ClaudeAI } from "./claude";
import { devLedger, guardAI } from "../spend-guard";

let cached: AIProvider | null = null;

export function getAI(): AIProvider {
  if (cached) return cached;
  const which = providerName("AI_PROVIDER");
  const ledger = devLedger();
  cached = which !== "claude" ? new FakeAI() : ledger ? guardAI(new ClaudeAI(), ledger) : new ClaudeAI();
  return cached;
}

export function setAIForTests(p: AIProvider | null) {
  cached = p;
}

export * from "./provider";
export * from "./schemas";
