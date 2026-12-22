// 文字處理的共用工具：正規化、斷詞、句子切分。不依賴任何外部服務。

const CJK = /[㐀-鿿豈-﫿]/;

export function isCjk(ch: string): boolean {
  return CJK.test(ch);
}

/** 全形轉半形、統一大小寫與空白，用於比對 */
export function normalize(text: string): string {
  return text
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/　/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** 數字正規化：去掉千分位逗號與數字間空白 */
export function normalizeNumbers(text: string): string {
  return zhNumbersToDigits(text).replace(/(\d)[,，](?=\d{3})/g, "$1");
}

const ZH_DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const ZH_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

/** 中文數字轉成阿拉伯數字（例如 二十 → 20、一百二十 → 120、三萬五千 → 35000）；看不懂就回傳 null */
export function zhToNumber(s: string): number | null {
  let total = 0;
  let section = 0;
  let num = 0;
  let seen = false;
  for (const ch of s) {
    if (ch in ZH_DIGIT) {
      num = ZH_DIGIT[ch];
      seen = true;
    } else if (ch in ZH_UNIT) {
      section += (num || 1) * ZH_UNIT[ch];
      num = 0;
      seen = true;
    } else if (ch === "萬" || ch === "億") {
      const mult = ch === "萬" ? 10_000 : 100_000_000;
      total += (section + num || 1) * mult;
      section = 0;
      num = 0;
      seen = true;
    } else {
      return null;
    }
  }
  return seen ? total + section + num : null;
}

const ZH_NUM_CHARS = "零〇一二兩三四五六七八九十百千萬億";
// 後面接這些量詞時，中文數字才當成事實檢查（避免「十分重要」「千萬不要」被誤判）
const ZH_NUM_UNITS = "人|位|名|個|年|倍|家|間|次|件|筆|元|塊|萬|億|%|％|小時|天|週|月|場|項|支|門|成";
// 句尾、標點，以及「多」「餘」「歲」「以上」「左右」之後也算（「營收做到兩百萬。」「五十多人」）
const ZH_NUM_FOLLOW = `${ZH_NUM_UNITS}|多|餘|歲|以上|左右|[，,。、；;！!？?）)」』\\s]|$`;
const ZH_RUN_RE = new RegExp(`([${ZH_NUM_CHARS}]+)(?=\\s*(?:${ZH_NUM_FOLLOW}))`, "g");

/**
 * 把「需要查核的」中文數字換成阿拉伯數字，讓防編造檢查也看得到：
 * 百分之三十 → 30%、三成 → 30%、二十人 → 20人、三十萬 → 30萬、一百二十位 → 120位。
 * 只換有十、百、千、萬、億的組合（十以上），「一次」「兩年」這類常用語不換。
 */
export function zhNumbersToDigits(text: string): string {
  return text
    .replace(new RegExp(`百分之([${ZH_NUM_CHARS}]+)`, "g"), (m, n: string) => {
      const v = zhToNumber(n);
      return v == null ? m : `${v}%`;
    })
    .replace(/(^|[^一二兩三四五六七八九十百千萬])([一二兩三四五六七八九])成(?![功長本員立為績熟果就交效])/g, (_m, pre: string, d: string) => `${pre}${ZH_DIGIT[d] * 10}%`)
    .replace(ZH_RUN_RE, (m, run: string) => {
      if (!/[十百千萬億]/.test(run)) return m;
      // 沒有數字字的組合只接受「十」開頭（十人）；「千萬不要」「萬人」這類不是數量
      if (!/[零〇一二兩三四五六七八九]/.test(run) && !run.startsWith("十")) return m;
      // 結尾的萬、億當成單位保留（三十萬 → 30萬，和履歷中常見的「30 萬」寫法一致）
      const tail = /[萬億]$/.test(run) && run.length > 1 ? run.slice(-1) : "";
      const body = tail ? run.slice(0, -1) : run;
      const v = zhToNumber(body);
      return v == null ? m : `${v}${tail}`;
    });
}

/** 斷詞：中文取單字與相鄰兩字，英文取單字（去掉常見虛詞） */
export function tokens(text: string): string[] {
  const t = normalize(text);
  const out: string[] = [];
  let latin = "";
  const flush = () => {
    if (latin.length > 1 && !EN_STOP.has(latin)) out.push(latin);
    latin = "";
  };
  const chars = Array.from(t);
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (isCjk(c)) {
      flush();
      if (!ZH_STOP.has(c)) out.push(c);
      const n = chars[i + 1];
      if (n && isCjk(n)) out.push(c + n);
    } else if (/[a-z0-9+#]/.test(c)) {
      latin += c;
    } else {
      flush();
    }
  }
  flush();
  return out;
}

const ZH_STOP = new Set(Array.from("的了是在我你他她它們和與及或也都就而但並請嗎呢吧啊喔嗯這那一個有沒"));
const EN_STOP = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "was", "were", "be", "you", "your",
  "i", "me", "my", "we", "our", "it", "that", "this", "with", "as", "at", "by", "do", "did", "can", "could", "would",
]);

/** 切成句子，保留標點 */
export function splitSentences(text: string): string[] {
  const parts = text.match(/[^。！？!?；;\n]+[。！？!?；;]?|\n/g) ?? [];
  const out: string[] = [];
  for (const p of parts) {
    if (p === "\n") continue;
    // 英文句點後接空白也視為句尾
    for (const s of p.split(/(?<=[a-zA-Z0-9)]\.)\s+(?=[A-Z])/)) {
      if (s.trim()) out.push(s.trim());
    }
  }
  return out;
}

/** 兩段文字的詞彙重疊比例（0–1），用於挑選最相關的履歷段落 */
export function overlap(a: string, b: string): number {
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let n = 0;
  for (const t of ta) if (tb.has(t)) n++;
  return n / Math.min(ta.size, tb.size);
}

export function detectLanguage(text: string): "zh" | "en" {
  const cjk = (text.match(/[㐀-鿿]/g) ?? []).length;
  const latin = (text.match(/[a-zA-Z]/g) ?? []).length;
  return cjk * 2 >= latin / 3 ? "zh" : "en";
}

export function truncate(text: string, n: number): string {
  const arr = Array.from(text);
  return arr.length <= n ? text : arr.slice(0, n).join("") + "…";
}
