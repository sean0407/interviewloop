// npm run cost:plan：列出真實服務實測的預估費用與目前累計。
import "./env"; // 一定要最先載入
import { MODELS } from "../src/core/ai/claude";
import { COST_PLAN, planTotals } from "../src/core/cost-plan";
import { SPEND_CAP_TWD, SPEND_STOP_TWD, SpendLedger } from "../src/core/spend-ledger";

const ledger = new SpendLedger();
console.log(`模型：${MODELS.fast}、${MODELS.smart}\n\n實測內容：`);
for (const i of COST_PLAN) console.log(`  ${i.task} ${i.what} × ${i.times}`);
console.log(`\n每個服務的預估（單一服務上限 NT$${SPEND_CAP_TWD}，到 NT$${SPEND_STOP_TWD} 就停）：`);
for (const r of planTotals()) console.log(`  ${r.service.padEnd(13)} 預估 NT$${r.twd.toFixed(0).padStart(4)}（US$${r.usd.toFixed(2)}），已用 NT$${ledger.totalTwd(r.service).toFixed(1)}${r.assumed ? "　※ 查不到模型單價，以 Sonnet 5.5 推估" : ""}`);
