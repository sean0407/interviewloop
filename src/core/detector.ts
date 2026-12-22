// 問題偵測：判斷面試官的一句話是不是「問完了一個問題」。
// 只處理對方那一條聲音；使用者自己講話不會送進來。
// 規則式判斷，不需網路，延遲可忽略。真實準確度要在第二個 goal 以錄音實測。
import { normalize } from "./text";

export type Detection = {
  isQuestion: boolean;
  isSmallTalk: boolean;
  isFollowUp: boolean;
  score: number;
  reason: string;
};

const SMALL_TALK = [
  /聽得(到|見)(我|嗎)/, /看得(到|見)(我|嗎)/, /(聲音|畫面).{0,4}(清楚|正常)嗎/, /^(你好|您好|哈囉|嗨|早安|午安|晚安)[。！!，, ]*$/,
  /can you (hear|see) me/, /how are you( doing)?/, /^(hi|hello|hey|good (morning|afternoon|evening))[.! ]*$/,
  /(要不要|需要)(喝水|休息)/, /(稍等|等一下|等等)(一下)?$/, /^(好|ok|okay|嗯|對|是的|沒問題|謝謝|thank you|thanks)[。！!. ]*$/,
];

const ZH_Q_END = /[?？]$|(嗎|呢|么|麼)[。？?！!]?$/;
const ZH_Q_WORDS = [
  "什麼", "為什麼", "為何", "怎麼", "如何", "哪", "多少", "幾", "是否", "能不能", "可不可以", "有沒有", "會不會",
  "請你", "請問", "請說", "請介紹", "請描述", "請分享", "請談", "介紹一下", "說說", "談談", "聊聊", "分享一下", "描述一下", "舉個例子", "舉一個例子",
  "解釋", "說明一下", "差別", "差異", "看法", "想法",
];
const EN_Q_START = /^(what|why|how|when|where|which|who|whom|whose|can|could|would|will|do|does|did|is|are|was|were|have|has|should|tell me|walk me|describe|explain|give me|share|talk about|introduce)\b/;
const EN_Q_ANY = /\b(tell me about|walk me through|can you|could you|would you|what is|what are|how would|how do|how did|why did|why do|give me an example|describe a time|explain)\b/;

const FOLLOW_UP = [
  /^(那|所以|然後|那麼|如果|接著|另外)/, /(剛剛|剛才|前面|你提到|你說的|這個|那個|那次|當時|具體|更詳細|再多說|舉例|為什麼這樣)/,
  /^(so|and|then|why|what about|how about|follow(ing)? up|in that case)\b/, /\b(you mentioned|that project|that time|more detail|specifically|for example|such as)\b/,
];

export function detectQuestion(raw: string): Detection {
  const text = normalize(raw).replace(/[，,]\s*$/, "");
  const res: Detection = { isQuestion: false, isSmallTalk: false, isFollowUp: false, score: 0, reason: "" };
  if (!text) return res;
  if (SMALL_TALK.some((r) => r.test(text))) {
    res.isSmallTalk = true;
    res.reason = "small_talk";
    return res;
  }
  let score = 0;
  const reasons: string[] = [];
  if (ZH_Q_END.test(text)) {
    score += 2;
    reasons.push("zh_end");
  }
  if (/[?？]/.test(text)) {
    score += 1;
    reasons.push("qmark");
  }
  if (ZH_Q_WORDS.some((w) => text.includes(w))) {
    score += 1.5;
    reasons.push("zh_word");
  }
  if (EN_Q_START.test(text)) {
    score += 2;
    reasons.push("en_start");
  }
  if (EN_Q_ANY.test(text)) {
    score += 1;
    reasons.push("en_any");
  }
  // 「請（你）先介紹…」這類祈使句也是問題
  if (/^(請|麻煩)(你|您)?(先|再)?(簡單|稍微)?(地|的)?(自我介紹|介紹|說|談|分享|描述|舉|解釋|講|聊|回答)/.test(text) || /自我介紹/.test(text)) {
    score += 2;
    reasons.push("zh_imperative");
  }
  // 面試官在講自己或公司的事，不是問題
  if (/^(接下來|首先|那|好)?[，, ]?我(們)?(先|來|再|會)?(簡單)?(跟你)?(介紹|說明|分享|講|聊)/.test(text) && !/[?？嗎]/.test(text)) {
    score -= 3;
    reasons.push("self_intro");
  }
  // 太短的句子（例如「好」「對」）不算
  const len = Array.from(text).length;
  if (len < 4) score -= 2;
  res.score = score;
  res.isQuestion = score >= 1.5;
  res.isFollowUp = res.isQuestion && FOLLOW_UP.some((r) => r.test(text));
  res.reason = reasons.join(",");
  return res;
}
