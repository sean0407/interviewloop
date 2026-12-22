// 防編造：檢查輸出中的公司名、職稱、數字，是否都能在允許的素材（履歷、使用者定稿答案、目標職缺的公司與職稱、題目本身）找到。
// 找不到的句子會被移除，並改列為「需要補充的事實」。
import { normalize, normalizeNumbers, splitSentences } from "./text";

export type GuardMode = "personal" | "knowledge";

export type Violation = { kind: "company" | "title" | "number"; value: string; sentence: string };

const COMPANY_SUFFIX = "股份有限公司|有限公司|公司|科技|銀行|集團|證券|保險|事務所|企業|工作室|電子|半導體|顧問|基金會|協會|大學|學院|醫院";
const TITLE_SUFFIX = "經理|工程師|總監|分析師|設計師|會計師|律師|專員|主任|協理|副理|組長|店長|副總|總經理|執行長|實習生|研究員|產品經理|專案經理|顧問師";
// 名稱前面常見的動詞、虛詞與泛稱；名稱從最後一個這類字之後算起
const LEAD_STOP = [
  "擔任", "身為", "作為", "成為", "升任", "負責", "加入", "離開", "任職", "服務", "外商", "新創", "相關", "其他", "一般", "傳統", "上市", "跨國", "國際", "本土", "不同", "知名",
  "在", "於", "是", "的", "與", "和", "跟", "向", "當", "任", "位", "名", "一", "做", "家", "間", "我", "們", "曾", "並", "也", "就", "到", "從", "之",
  "貴", "該", "本", "這", "那", "此", "各", "每", "大", "小", "新", "舊", "前", "現", "上", "下", "其", "他", "她", "好", "為", "請", "您", "你",
];

const ZH_COMPANY_RE = new RegExp(`([\\u4e00-\\u9fff]{0,8})(${COMPANY_SUFFIX})`, "g");
// 沒有公司字尾的名稱（例如「我在蝦皮擔任主管」「加入星河後」）：只看描述自己任職的句型
const ZH_WORKPLACE_RE = /(?:在|於)([\u4e00-\u9fff]{2,6}?)(?:擔任|任職|實習)|(?:任職於|加入了?|離開了?)([\u4e00-\u9fff]{2,6}?)(?=[，,。、；;！!？?\s]|擔任|時|後|期間|以後|之後|$)/g;
// 這些不是公司名稱：團隊、專案、時間、地點的泛稱
const WORKPLACE_GENERIC = /專案|團隊|部門|小組|單位|組織|公司|工作|職場|學校|大學|高中|國中|國小|學生會|系學會|學會|實驗室|研究所|研究室|補習班|社區|教會|醫院|診所|軍中|部隊|期間|過程|那裡|這裡|當時|之前|以前|目前|現在|業界|產業|領域|崗位|職位|角色|任內|任期|社團|班上|系上|活動|計畫|會議|案子|客戶|市場|台灣|臺灣|國外|海外|總部|分公司|門市|工廠|現場|的/;
const WORKPLACE_GENERIC_START = /^[這那該此各貴本一前現新舊某每其他]/;
const WORKPLACE_GENERIC_END = /[中裡內上時後前間]$/;
const HAS_COMPANY_SUFFIX = new RegExp(`(${COMPANY_SUFFIX})$`);

const ZH_TITLE_RE = new RegExp(`([\\u4e00-\\u9fff]{0,6})(${TITLE_SUFFIX})`, "g");
const EN_TITLE_RE = /\b((?:[A-Za-z]+\s){0,3})(manager|engineer|director|analyst|designer|consultant|intern|specialist|accountant|lawyer|attorney|associate|lead|officer|executive)\b/gi;
const EN_TITLE_STOP = new Set(["a", "an", "the", "as", "my", "our", "his", "her", "their", "was", "is", "i", "be", "been", "being", "to", "of", "and", "for", "with", "worked", "work", "became", "promoted", "role", "position", "hiring", "your"]);
const EN_PROPER_RE = /(^|[^A-Za-z])((?:[A-Z][A-Za-z0-9&\-]*\.?)(?:\s+[A-Z][A-Za-z0-9&\-]*\.?)*)/g;
const EN_COMMON_CAPS = new Set([
  "I", "I'm", "I've", "I'd", "I'll", "STAR", "KPI", "KPIs", "OKR", "OKRs", "AI", "API", "APIs", "SQL", "OK", "CEO", "CTO", "CFO", "HR", "PM", "UX", "UI", "QA", "B2B", "B2C", "SaaS", "ROI", "CRM", "SEO", "SEM", "Q1", "Q2", "Q3", "Q4",
  "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
  "Situation", "Task", "Action", "Result", "First", "Second", "Third", "Finally", "However", "Also", "Then", "So", "Yes", "No",
]);
// 單一位數只有接在這些量詞後面時才當成事實檢查
const FACT_UNITS = "人|位|名|個月|年|%|％|萬|億|倍|家|間|次|件|筆|x|k|people|years|months|times|percent|million|billion";
const NUM_RE = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${FACT_UNITS})?`, "gi");
const FIRST_PERSON = /我|我們|本人|\bI\b|\bmy\b|\bwe\b|\bour\b|\bme\b/i;

const EN_LEADING = new Set(["At", "In", "On", "For", "With", "During", "When", "While", "After", "Before", "My", "Our", "The", "This", "That", "As", "We", "Then", "So", "And", "But", "If", "From", "To", "Since", "Because", "Although", "Once", "Last", "Next", "Recently", "Previously", "Currently", "There", "Here", "It", "They", "He", "She", "You", "Your", "A", "An"]);

// 名稱中幾乎不會出現的字詞：出現在哪裡都當成名稱的起點
const CUT_ANYWHERE = [...LEAD_STOP.filter((s) => s.length > 1), "的", "在", "於", "與", "和", "跟", "到", "從", "為", "向"];

/** 去掉名稱前面的動詞與虛詞 */
function trimLead(prefix: string): string {
  let cut = 0;
  for (let i = 0; i < prefix.length; i++) {
    for (const s of CUT_ANYWHERE) {
      if (prefix.startsWith(s, i)) cut = Math.max(cut, i + s.length);
    }
  }
  let p = prefix.slice(cut);
  // 開頭的單字虛詞與泛稱（例如「我」「這家」「貴」）逐一去掉
  let changed = true;
  while (changed && p) {
    changed = false;
    for (const s of LEAD_STOP) {
      if (p.startsWith(s)) {
        p = p.slice(s.length);
        changed = true;
        break;
      }
    }
  }
  return p;
}

export type Corpus = { text: string; numbers: Set<string> };

export function buildCorpus(parts: (string | null | undefined)[]): Corpus {
  const text = normalize(normalizeNumbers(parts.filter(Boolean).join("\n")));
  // 日期（例如 2021/12）只保留年份，避免月份被當成可引用的數字
  const noDates = text.replace(/(\d{4})\s*[\/.\-年]\s*\d{1,2}(\s*[\/.\-月]\s*\d{1,2})?/g, "$1");
  const numbers = new Set((noDates.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n))));
  return { text, numbers };
}

/** 從一句話中找出需要查核的實體 */
export function extractEntities(sentence: string): { kind: Violation["kind"]; value: string; generic: boolean }[] {
  const out: { kind: Violation["kind"]; value: string; generic: boolean }[] = [];
  const s = normalizeNumbers(sentence);
  for (const m of s.matchAll(ZH_COMPANY_RE)) {
    const name = trimLead(m[1]);
    out.push({ kind: "company", value: name + m[2], generic: name.length === 0 });
  }
  for (const m of s.matchAll(ZH_WORKPLACE_RE)) {
    const name = m[1] ?? m[2];
    if (!name || HAS_COMPANY_SUFFIX.test(name) || WORKPLACE_GENERIC.test(name) || WORKPLACE_GENERIC_START.test(name) || WORKPLACE_GENERIC_END.test(name)) continue;
    if (new RegExp(`(${TITLE_SUFFIX})$`).test(name)) continue;
    out.push({ kind: "company", value: name, generic: false });
  }
  for (const m of s.matchAll(ZH_TITLE_RE)) {
    const name = trimLead(m[1]);
    out.push({ kind: "title", value: name + m[2], generic: name.length === 0 });
  }
  for (const m of s.matchAll(EN_TITLE_RE)) {
    const words = m[1].trim().split(/\s+/).filter(Boolean);
    while (words.length && EN_TITLE_STOP.has(words[0].toLowerCase())) words.shift();
    out.push({ kind: "title", value: [...words, m[2]].join(" "), generic: words.length === 0 });
  }
  for (const m of s.matchAll(EN_PROPER_RE)) {
    const phrase = m[2].replace(/\.$/, "");
    const atStart = (m.index ?? 0) + m[1].length === 0 || /[.!?。！？]\s*$/.test(s.slice(0, (m.index ?? 0) + m[1].length));
    const all = phrase.split(/\s+/);
    // 句首的單一大寫字通常只是英文句子的開頭
    if (atStart && all.length === 1) continue;
    while (all.length && EN_LEADING.has(all[0])) all.shift();
    const words = all.filter((w) => !EN_COMMON_CAPS.has(w.replace(/\.$/, "")));
    if (words.length === 0) continue;
    out.push({ kind: "company", value: words.join(" "), generic: false });
  }
  for (const m of s.matchAll(NUM_RE)) {
    const n = m[1];
    const unit = m[2];
    const digits = n.replace(/\..*/, "");
    if (digits.length === 1 && !unit) continue; // 例如「3 個重點」的單一位數，不算事實
    // 英文字中的數字（例如 B2B、Q3、O(n2)）跳過
    const before = s[(m.index ?? 0) - 1];
    if (before && /[A-Za-z]/.test(before)) continue;
    out.push({ kind: "number", value: String(Number(n)), generic: false });
  }
  return out;
}

const inCorpus = (c: Corpus, e: { kind: Violation["kind"]; value: string }) => (e.kind === "number" ? c.numbers.has(e.value) : c.text.includes(normalize(e.value)));

/**
 * soft：只能「提到」、不能拿來當自己經歷的素材（例如題目本身）。
 * 題目問「你在 Google 帶過多大的團隊」時，回答可以提到 Google，但「我在 Google 帶過 10 人」這種第一人稱的句子不算有出處。
 */
export function findViolations(text: string, corpus: Corpus, mode: GuardMode = "personal", soft?: Corpus): Violation[] {
  const out: Violation[] = [];
  for (const sentence of splitSentences(text)) {
    const firstPerson = FIRST_PERSON.test(sentence);
    if (mode === "knowledge" && !firstPerson) continue;
    for (const e of extractEntities(sentence)) {
      if (e.generic) continue;
      const ok = inCorpus(corpus, e) || (!!soft && !firstPerson && inCorpus(soft, e));
      if (!ok) out.push({ kind: e.kind, value: e.value, sentence });
    }
  }
  return out;
}

/** 題目提到、但履歷與定稿答案中找不到的公司或職稱：提醒使用者補充事實或照實說明 */
export function questionGaps(question: string, corpus: Corpus): string[] {
  const seen = new Set<string>();
  for (const e of extractEntities(question)) {
    if (e.generic || e.kind === "number" || inCorpus(corpus, e)) continue;
    seen.add(`題目提到「${e.value}」，但你的履歷與定稿答案中沒有相關經歷：有的話請補充具體事實，沒有就照實說明`);
  }
  return Array.from(seen);
}

const KIND_LABEL: Record<Violation["kind"], string> = { company: "公司或組織名稱", title: "職稱", number: "數字" };

export function missingFactFor(v: Violation): string {
  return `請確認並補充：${KIND_LABEL[v.kind]}「${v.value}」（履歷與定稿答案中找不到）`;
}

/** 移除含有找不到出處之實體的句子 */
export function guardText(text: string, corpus: Corpus, mode: GuardMode = "personal", soft?: Corpus): { text: string; violations: Violation[] } {
  if (!text) return { text, violations: [] };
  const violations = findViolations(text, corpus, mode, soft);
  if (violations.length === 0) return { text, violations };
  const bad = new Set(violations.map((v) => v.sentence));
  const kept = splitSentences(text).filter((s) => !bad.has(s));
  const joiner = /[一-鿿]/.test(text) ? "" : " ";
  return { text: kept.join(joiner), violations };
}

export function guardList(items: string[], corpus: Corpus, mode: GuardMode = "personal", soft?: Corpus): { items: string[]; violations: Violation[] } {
  const violations: Violation[] = [];
  const kept: string[] = [];
  for (const it of items) {
    const g = guardText(it, corpus, mode, soft);
    violations.push(...g.violations);
    if (g.text.trim()) kept.push(g.text);
  }
  return { items: kept, violations };
}

export function uniqueMissing(existing: string[], violations: Violation[]): string[] {
  const set = new Set(existing);
  for (const v of violations) set.add(missingFactFor(v));
  return Array.from(set);
}
