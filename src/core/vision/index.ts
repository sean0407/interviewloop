// 截圖讀題的介面。每次都由使用者主動貼上或選取一張圖，不做任何自動連續擷取。
// 依環境變數 VISION_PROVIDER（fake｜claude）切換。
import { providerName } from "../provider-env";
import type { LlmUsage } from "../pricing";
import { claudeReadProblem } from "../ai/claude";
import { devLedger, guardVision } from "../spend-guard";

export type ProblemReadResult = { text: string; confidence: "high" | "medium" | "low"; usage: LlmUsage[] };

export interface VisionProvider {
  readonly name: string;
  readProblem(image: Buffer, mime: string): Promise<ProblemReadResult>;
}

export const FAKE_PROBLEM_TEXT = `Two Sum（兩數之和）
給定一個整數陣列 nums 與一個目標值 target，找出陣列中兩個數字相加等於 target 的索引。
範例：nums = [2, 7, 11, 15]，target = 9，輸出 [0, 1]。
限制：每組輸入剛好有一個解，同一個元素不能使用兩次。`;

export class FakeVision implements VisionProvider {
  readonly name = "fake";
  async readProblem(image: Buffer): Promise<ProblemReadResult> {
    if (!image || image.length === 0) throw new Error("沒有收到圖片");
    return { text: FAKE_PROBLEM_TEXT, confidence: "high", usage: [{ model: "fake", inputTokens: 0, outputTokens: 0 }] };
  }
}

export class ClaudeVision implements VisionProvider {
  readonly name = "claude";
  async readProblem(image: Buffer, mime: string): Promise<ProblemReadResult> {
    const r = await claudeReadProblem(image, mime);
    return { ...r.data, usage: r.usage };
  }
}

export function getVision(name = providerName("VISION_PROVIDER")): VisionProvider {
  if (name.toLowerCase() !== "claude") return new FakeVision();
  const ledger = devLedger();
  return ledger ? guardVision(new ClaudeVision(), ledger) : new ClaudeVision();
}
