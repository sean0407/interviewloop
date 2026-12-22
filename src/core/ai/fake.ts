// 不需網路的假模型。輸出由輸入以固定規則產生，只使用履歷原文中的事實，供測試與本機展示使用。
// 它的目的是讓整個流程能跑起來並被測試；答案品質要在第二個 goal 接上 Claude 後才驗證。
import { detectLanguage, overlap, splitSentences, truncate } from "../text";
import type { AIProvider, JobContext, Lang, LiveCardInput, MockConfig, Result, Turn } from "./provider";
import type { Bank, BankItem, CardFirst, CardFull, CodeHint, CodeLanguage, CodeSolution, Fit, JdParsed, MockTurn, Report, ResumeParsed } from "./schemas";
import { CardFull as CardFullSchema } from "./schemas";
import { parsePartialJson } from "./partial-json";
import { countFillers, countUnits } from "../metrics";

// 假實作也回報大約的 token 數（以輸出字數估算），讓用量與成本紀錄的流程有資料可走；fake 模型的單價是 0，不會產生花費。
const ok = <T>(data: T): Result<T> => {
  const out = Math.max(1, Math.ceil(JSON.stringify(data ?? "").length / 2));
  return { data, usage: [{ model: "fake", inputTokens: 200 + out, outputTokens: out }] };
};

// ---------------------------------------------------------------- 解析
const SECTION_MAP: [RegExp, keyof ResumeParsed | "skip"][] = [
  [/摘要|簡介|自傳|summary|profile|about/i, "summary"],
  [/經歷|經驗|工作|experience|employment|work/i, "experiences"],
  [/專案|作品|project/i, "projects"],
  [/技能|專長|skill/i, "skills"],
  [/學歷|教育|education/i, "education"],
];

function headerOf(line: string): string | null {
  const m = line.match(/^\s*(?:【(.+?)】|\[(.+?)\]|#+\s*(.+)|(.{1,12})[:：]?\s*$)/);
  if (!m) return null;
  const h = (m[1] ?? m[2] ?? m[3] ?? "").trim();
  if (h) return h;
  const bare = (m[4] ?? "").trim();
  return SECTION_MAP.some(([re]) => re.test(bare)) && bare.length <= 12 ? bare : null;
}

function splitParts(line: string): string[] {
  return line.split(/\s*[｜|]\s*/).map((s) => s.trim()).filter(Boolean);
}

export function fakeParseResume(text: string): ResumeParsed {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const out: ResumeParsed = { name: "", summary: "", experiences: [], skills: [], projects: [], education: [] };
  out.name = lines.find((l) => l && !headerOf(l)) ?? "";
  let section: keyof ResumeParsed | "skip" | null = null;
  for (const line of lines) {
    if (!line) continue;
    const h = headerOf(line);
    if (h) {
      const found = SECTION_MAP.find(([re]) => re.test(h));
      if (found) {
        section = found[1];
        continue;
      }
    }
    if (!section) continue;
    const bullet = line.replace(/^[-•*・]\s*/, "");
    const isBullet = bullet !== line;
    if (section === "summary") out.summary = out.summary ? `${out.summary} ${line}` : line;
    else if (section === "experiences") {
      const parts = splitParts(line);
      if (!isBullet && parts.length >= 2) out.experiences.push({ company: parts[0], title: parts[1], period: parts[2] ?? "", highlights: [] });
      else if (out.experiences.length) out.experiences[out.experiences.length - 1].highlights.push(bullet);
      else out.experiences.push({ company: "", title: "", period: "", highlights: [bullet] });
    } else if (section === "projects") {
      const m = bullet.match(/^(.+?)[:：]\s*(.+)$/);
      out.projects.push(m ? { name: m[1].trim(), description: m[2].trim() } : { name: truncate(bullet, 20), description: bullet });
    } else if (section === "skills") {
      out.skills.push(...bullet.split(/[、,，;；]/).map((s) => s.trim()).filter(Boolean));
    } else if (section === "education") {
      const parts = splitParts(bullet);
      out.education.push({ school: parts[0] ?? bullet, degree: parts[1] ?? "", period: parts[2] ?? "" });
    }
  }
  if (!out.summary && out.experiences.length === 0) out.summary = truncate(text.replace(/\s+/g, " ").trim(), 200);
  return out;
}

export function fakeParseJd(text: string): JdParsed {
  const out: JdParsed = { responsibilities: [], requirements: [], pluses: [] };
  let section: keyof JdParsed | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const h = line.match(/^(?:【(.+?)】|\[(.+?)\]|#+\s*(.+))$/);
    const head = (h?.[1] ?? h?.[2] ?? h?.[3] ?? (line.length <= 12 && /[:：]$/.test(line) ? line : "")).trim();
    if (head) {
      if (/加分|優先|nice|prefer|plus|bonus/i.test(head)) section = "pluses";
      else if (/條件|資格|要求|requirement|qualification|must/i.test(head)) section = "requirements";
      else if (/內容|職責|工作|responsib|duties|what you/i.test(head)) section = "responsibilities";
      continue;
    }
    const item = line.replace(/^[-•*・\d.、)]+\s*/, "");
    out[section ?? "requirements"].push(item);
  }
  return out;
}

// ---------------------------------------------------------------- 履歷素材
type Material = { company: string; title: string; text: string };

function materials(resume: ResumeParsed): Material[] {
  const out: Material[] = [];
  for (const e of resume.experiences) for (const h of e.highlights) out.push({ company: e.company, title: e.title, text: h });
  for (const p of resume.projects) out.push({ company: "", title: p.name, text: `${p.name}：${p.description}` });
  return out;
}

function bestMaterial(resume: ResumeParsed, query: string, exclude = new Set<string>()): Material | null {
  let best: Material | null = null;
  let bestScore = -1;
  for (const m of materials(resume)) {
    if (exclude.has(m.text)) continue;
    const s = overlap(query, m.text);
    if (s > bestScore) {
      best = m;
      bestScore = s;
    }
  }
  return best;
}

function cleanEnd(s: string): string {
  return s.replace(/[。.！!；;]+$/, "");
}

function describe(m: Material, lang: Lang): string {
  if (lang === "en") {
    if (m.company) return `At ${m.company}, as ${/^[aeiou]/i.test(m.title) ? "an" : "a"} ${m.title}, I ${lowerFirst(cleanEnd(m.text))}.`;
    return `In my project ${cleanEnd(m.text)}.`;
  }
  if (m.company) return `我在${m.company}擔任${m.title}時，${cleanEnd(m.text)}。`;
  return `我的專案「${cleanEnd(m.text)}」。`;
}

function lowerFirst(s: string): string {
  return s ? s[0].toLowerCase() + s.slice(1) : s;
}

// ---------------------------------------------------------------- 題庫
const PRO_ZH: Record<string, { q: string; a: string }[]> = {
  tech: [
    { q: "請說明資料庫索引的原理，以及什麼情況不適合加索引？", a: "索引像書的目錄，讓資料庫不必逐筆掃描就能找到資料。寫入時要同步更新索引，所以寫入頻繁、選擇性低的欄位不一定適合加索引，加之前應先看查詢計畫。" },
    { q: "如果線上服務突然變慢，你會如何排查？", a: "先確認影響範圍與開始時間，再依序看監控指標、最近的部署與設定變更、資料庫慢查詢與外部依賴。先止血（例如回滾或限流），再找根因並補上監控。" },
    { q: "你會如何設計一個穩定可靠的 API 服務？", a: "從明確的介面與錯誤格式開始，加上輸入驗證、逾時與重試、冪等設計、監控與告警，並以自動化測試保護主要流程。" },
  ],
  marketing_sales: [
    { q: "你會如何評估一檔社群活動的成效？", a: "活動前先定義目標與指標，例如觸及、互動率、導流與轉換；活動後比較目標與實際，拆解各管道的貢獻，並把學到的事寫進下一檔活動的規劃。" },
    { q: "廣告預算有限時，你會如何分配投放管道？", a: "先用小預算測試不同受眾與素材，依每次轉換成本與轉換品質調整，把預算集中在表現好的組合，同時保留少量預算持續測試。" },
    { q: "如果活動成效不如預期，你會怎麼調整？", a: "先找出是哪一段漏斗出了問題：觸及不足、點擊率低，還是轉換率低，針對那一段調整受眾、素材或落地頁，再以數據確認調整是否有效。" },
  ],
  finance_legal: [
    { q: "查核時如何評估重大性？", a: "重大性通常以稅前淨利、營收或總資產等基準的一定比例估計，再依公司風險與使用者需求調整，並區分整體重大性與執行重大性。實際比例依事務所規範，請自行查證。" },
    { q: "存貨查核常見的查核程序有哪些？", a: "常見程序包括觀察盤點、抽盤、截止測試、評價測試與分析性程序。實際程序依受查者情況與事務所規範決定，請自行查證。" },
    { q: "IFRS 15 收入認列的步驟是什麼？", a: "辨認合約、辨認履約義務、決定交易價格、分攤交易價格、於履約義務滿足時認列收入。細節請以準則原文為準。" },
  ],
  graduate: [
    { q: "你如何安排課業與課外活動的時間？", a: "我會先列出每週固定的課業與活動時間，把重要的截止日排進行事曆，每週檢查一次進度，衝突時先跟相關的人溝通調整。" },
    { q: "你覺得自己最需要加強的能力是什麼？", a: "我會選一個真實但不致命的弱點，說明我已經採取的改善方法，以及目前的進展。" },
    { q: "你希望在第一份工作學到什麼？", a: "我希望在真實的專案中學會從使用者需求出發做決定，也希望有機會向資深同事學習如何溝通與排定優先順序。" },
  ],
};

const PRO_EN: Record<string, { q: string; a: string }[]> = {
  tech: [
    { q: "How does a database index work, and when should you avoid adding one?", a: "An index works like a book's table of contents, so the database does not need to scan every row. Every write must also update the index, so write-heavy tables or low-selectivity columns may not benefit. Check the query plan first." },
    { q: "How would you troubleshoot a production service that suddenly became slow?", a: "Confirm the scope and start time, then check metrics, recent deployments and config changes, slow queries and external dependencies. Mitigate first, then find the root cause and add monitoring." },
    { q: "How would you design a reliable API?", a: "Start with clear contracts and error formats, add input validation, timeouts and retries, idempotency, monitoring and alerts, and protect key flows with automated tests." },
  ],
  marketing_sales: [
    { q: "How would you measure the success of a social media campaign?", a: "Define goals and metrics before launch, such as reach, engagement, traffic and conversion. Afterwards compare results with goals, break down each channel's contribution, and apply the lessons to the next campaign." },
    { q: "How would you allocate a limited ad budget?", a: "Test audiences and creatives with small budgets, adjust by cost per conversion and lead quality, concentrate spend on winners, and keep a small budget for ongoing tests." },
    { q: "What would you do if a campaign underperformed?", a: "Find which funnel stage failed, then adjust audience, creative or landing page for that stage and verify with data." },
  ],
  finance_legal: [
    { q: "How do you assess materiality in an audit?", a: "Materiality is usually estimated as a percentage of a benchmark such as pre-tax income, revenue or total assets, then adjusted for risk. Exact percentages follow firm policy; please verify." },
    { q: "What procedures are common in an inventory audit?", a: "Attending the count, test counts, cut-off tests, valuation tests and analytical procedures. Please verify details against firm policy." },
    { q: "What are the steps of revenue recognition under IFRS 15?", a: "Identify the contract, identify performance obligations, determine the transaction price, allocate it, and recognize revenue when obligations are satisfied. Please verify against the standard." },
  ],
  graduate: [
    { q: "How do you balance coursework and extracurricular activities?", a: "I list fixed weekly commitments, put key deadlines in my calendar, review progress weekly, and talk to people early when there is a conflict." },
    { q: "What skill do you most want to improve?", a: "Pick a real but non-critical weakness, explain the steps already taken to improve it, and the progress so far." },
    { q: "What do you hope to learn in your first job?", a: "I hope to learn how to make decisions starting from user needs in real projects, and how experienced colleagues communicate and prioritize." },
  ],
};

function variantsZh(q: string): string[] {
  const core = q.replace(/^請(先)?/, "").replace(/[？?。]$/, "");
  return [`可以${core}嗎？`, `想請你${core}。`];
}
function variantsEn(q: string): string[] {
  const core = q.replace(/[?.]$/, "");
  return [`Could you tell me: ${lowerFirst(core)}?`, `I'd like to hear about this: ${lowerFirst(core)}.`];
}

export function fakeGenerateBank(ctx: JobContext, resume: ResumeParsed, jd: JdParsed): Bank {
  const lang = ctx.language;
  const zh = lang === "zh";
  const mats = materials(resume);
  const items: BankItem[] = [];
  const add = (it: Omit<BankItem, "variants"> & { variants?: string[] }) =>
    items.push({ ...it, variants: it.variants ?? (zh ? variantsZh(it.text) : variantsEn(it.text)) });

  // 自我介紹
  const intro = mats[0];
  add({
    category: "intro",
    text: zh ? "請先簡單自我介紹。" : "Please briefly introduce yourself.",
    why: zh ? "幾乎每場面試都會先問，決定第一印象。" : "Almost every interview opens with this.",
    keyPoints: zh
      ? ["一句話說明你是誰、做什麼", "挑一個最能代表你的成果", `最後連結到${ctx.title}這個職位`]
      : ["Who you are in one sentence", "One result that represents you best", `Connect it to the ${ctx.title} role`],
    draft: zh
      ? [resume.summary ? `${cleanEnd(resume.summary)}。` : "", intro ? describe(intro, lang) : "", `我希望把這些經驗帶到${ctx.company}的${ctx.title}工作上。`].join("")
      : [resume.summary ? `${cleanEnd(resume.summary)}.` : "", intro ? describe(intro, lang) : "", `I hope to bring this experience to the ${ctx.title} role at ${ctx.company}.`].join(" "),
    pitfalls: zh ? ["照著履歷逐條念", "超過兩分鐘"] : ["Reading the resume line by line", "Going over two minutes"],
    missingFacts: intro ? [] : [zh ? "請補充一段最能代表你的經歷或成果" : "Add one experience or result that best represents you"],
    confidence: null,
  });
  add({
    category: "intro",
    text: zh ? `為什麼想應徵${ctx.company}的${ctx.title}？` : `Why do you want to join ${ctx.company} as ${ctx.title}?`,
    why: zh ? "確認動機與對公司的了解。" : "Checks motivation and research.",
    keyPoints: zh ? ["說出你對這家公司的具體了解", "連結你的經驗與職缺需求", "說明你想在這裡學到或貢獻什麼"] : ["Show specific knowledge of the company", "Link your experience to the role", "Say what you want to contribute"],
    draft: zh
      ? `我注意到這個職位需要「${jd.requirements[0] ?? ctx.title}」。${mats[0] ? describe(mats[0], lang) : ""}我希望在${ctx.company}延續這方面的經驗。`
      : `This role asks for "${jd.requirements[0] ?? ctx.title}". ${mats[0] ? describe(mats[0], lang) : ""} I want to keep growing in this area at ${ctx.company}.`,
    pitfalls: zh ? ["只說「公司很有名」", "談薪水福利"] : ["Only saying the company is famous", "Talking about salary first"],
    missingFacts: [zh ? `請補充你對${ctx.company}的了解（產品、近期消息）` : `Add what you know about ${ctx.company} (products, recent news)`],
    confidence: null,
  });

  // 行為題：每段經歷亮點一題
  const used = new Set<string>();
  for (const m of mats.slice(0, 4)) {
    used.add(m.text);
    add({
      category: "behavioral",
      text: zh
        ? `你的履歷提到「${truncate(cleanEnd(m.text), 24)}」，可以說說當時你怎麼做的嗎？`
        : `Your resume mentions "${truncate(cleanEnd(m.text), 40)}". Can you walk me through how you did it?`,
      why: zh ? "面試官會針對履歷上的成果追問細節，確認是你做的。" : "Interviewers probe resume results to confirm your role.",
      keyPoints: zh
        ? ["情境：當時的問題是什麼", "行動：你個人做了哪些關鍵步驟", `結果：${cleanEnd(m.text)}`]
        : ["Situation: what was the problem", "Action: the key steps you personally took", `Result: ${cleanEnd(m.text)}`],
      draft: zh ? `${describe(m, lang)}過程中我先釐清問題，再一步步驗證做法是否有效。` : `${describe(m, lang)} I first clarified the problem, then verified each step with data.`,
      pitfalls: zh ? ["一直講「我們」，聽不出你的角色", "沒有講結果"] : ['Saying "we" so your role is unclear', "No result"],
      missingFacts: [zh ? "請補充：當時遇到的具體問題，以及你個人採取的步驟" : "Add the specific problem and the steps you personally took"],
      confidence: null,
    });
  }
  const genericBehavioral = zh
    ? ["請分享一次你遇到困難或失敗的經驗，你怎麼處理？", "請舉例說明你如何與不同部門或背景的人合作。", "請描述一次你主動改善做事方法的例子。"]
    : ["Tell me about a time you faced a setback. How did you handle it?", "Give an example of working with people from different teams.", "Describe a time you improved how something was done."];
  for (const q of genericBehavioral) {
    const m = bestMaterial(resume, q, used);
    if (m) used.add(m.text);
    add({
      category: "behavioral",
      text: q,
      why: zh ? "了解你面對問題與合作的方式。" : "Shows how you handle problems and collaborate.",
      keyPoints: zh ? ["用 STAR：情境、任務、行動、結果", "強調你個人的行動", "最後說學到什麼"] : ["Use STAR", "Focus on your own actions", "End with what you learned"],
      draft: m ? (zh ? `可以用這段經歷回答：${describe(m, lang)}` : `You could use this experience: ${describe(m, lang)}`) : "",
      pitfalls: zh ? ["故事太長沒有重點", "把責任都推給別人"] : ["Rambling", "Blaming others"],
      missingFacts: [zh ? "請補充一個符合這題的真實經驗：情境、你的做法、結果" : "Add a real example: situation, your actions, result"],
      confidence: null,
    });
  }

  // 職能專業題
  const pro = (zh ? PRO_ZH : PRO_EN)[ctx.category] ?? (zh ? PRO_ZH : PRO_EN).graduate;
  for (const p of pro) {
    add({
      category: "professional",
      text: p.q,
      why: zh ? "確認職務需要的基本觀念。" : "Checks core knowledge for the role.",
      keyPoints: splitSentences(p.a).slice(0, 4),
      draft: p.a,
      pitfalls: zh ? ["背定義但說不出實際應用", "不確定時硬答"] : ["Reciting definitions without application", "Bluffing when unsure"],
      missingFacts: [],
      confidence: "medium",
    });
  }
  for (const req of jd.requirements.slice(0, 2)) {
    const m = bestMaterial(resume, req);
    const matched = m && overlap(req, m.text) > 0.2;
    add({
      category: "professional",
      text: zh ? `這個職缺需要「${cleanEnd(req)}」，請說明你在這方面的經驗。` : `This role requires "${cleanEnd(req)}". What is your experience with it?`,
      why: zh ? "職缺的必要條件，面試官一定會確認。" : "A must-have requirement the interviewer will verify.",
      keyPoints: zh ? ["先直接回答有或沒有", "舉出具體經驗與成果", "沒有的話說明你怎麼補足"] : ["Answer directly first", "Give a concrete example", "If not, explain how you will close the gap"],
      draft: matched && m ? describe(m, lang) : "",
      pitfalls: zh ? ["沒有經驗卻含糊帶過"] : ["Being vague about a gap"],
      missingFacts: matched ? [] : [zh ? `請補充與「${cleanEnd(req)}」相關的經驗` : `Add experience related to "${cleanEnd(req)}"`],
      confidence: null,
    });
  }

  // 情境題
  const situ = zh
    ? [
        ["如果主管給你的期限明顯不夠，你會怎麼做？", "我會先確認哪些是一定要交付的部分，提出可行的範圍與時程選項，讓主管決定優先順序，並且定期回報進度。"],
        ["如果你負責的工作出了錯被客戶抱怨，你會怎麼處理？", "我會先向客戶確認問題與影響，提出暫時的解決方式，再找出原因並說明之後如何避免，事後整理成檢討紀錄。"],
        ["如果同事不配合你負責的專案進度，你會怎麼做？", "我會先私下了解對方的困難，一起找出可行的調整，如果還是卡住，再帶著具體資料請主管協助排定優先順序。"],
      ]
    : [
        ["What would you do if your manager gave you an unrealistic deadline?", "I would clarify what must be delivered, propose scope and timeline options, let my manager set priorities, and report progress regularly."],
        ["How would you handle a customer complaint about your work?", "I would confirm the problem and impact, offer a temporary fix, find the root cause, explain how to prevent it, and document the lessons."],
        ["What would you do if a teammate was blocking your project?", "I would first understand their constraints privately, look for an adjustment together, and if still blocked, bring data to my manager to set priorities."],
      ];
  for (const [q, a] of situ) {
    add({
      category: "situational",
      text: q,
      why: zh ? "了解你的判斷與溝通方式。" : "Shows judgment and communication.",
      keyPoints: splitSentences(a).length > 1 ? splitSentences(a) : a.split(/，|, /).slice(0, 4),
      draft: a,
      pitfalls: zh ? ["只說「我會努力」", "直接答應或直接拒絕"] : ['Only saying "I will work hard"', "Flatly accepting or refusing"],
      missingFacts: [],
      confidence: null,
    });
  }

  // 反問面試官
  const rev = zh
    ? ["這個職位前三個月最重要的目標是什麼？", "團隊目前遇到最大的挑戰是什麼？", "你們如何評估這個職位做得好不好？"]
    : ["What are the most important goals for this role in the first three months?", "What is the biggest challenge the team is facing?", "How do you measure success in this role?"];
  for (const q of rev) {
    add({
      category: "reverse",
      text: q,
      why: zh ? "面試尾聲的反問，展現你對職位的認真程度。" : "Shows genuine interest at the end of the interview.",
      keyPoints: zh ? ["在面試尾聲「你有什麼問題」時提出", "聽完可以追問一句細節"] : ['Ask when invited with "any questions for us"', "Follow up on one detail"],
      draft: q,
      pitfalls: zh ? ["問網站上就查得到的事", "第一個問題就問薪水"] : ["Asking things on the website", "Leading with salary"],
      missingFacts: [],
      confidence: null,
      variants: [],
    });
  }
  return { questions: items };
}

export function fakeFit(ctx: JobContext, resume: ResumeParsed, jd: JdParsed): Fit {
  const zh = ctx.language === "zh";
  const lines = [...materials(resume).map((m) => m.text), ...resume.skills, resume.summary].filter(Boolean);
  const matched: Fit["matched"] = [];
  const gaps: string[] = [];
  for (const req of [...jd.requirements, ...jd.pluses]) {
    let best = "";
    let bestScore = 0;
    for (const l of lines) {
      const s = overlap(req, l);
      if (s > bestScore) {
        best = l;
        bestScore = s;
      }
    }
    if (bestScore >= 0.25) matched.push({ requirement: req, evidence: best });
    else gaps.push(req);
  }
  const probes = [
    ...gaps.slice(0, 2).map((g) => (zh ? `履歷中看不到「${cleanEnd(g)}」，可能被問如何補足` : `No evidence of "${cleanEnd(g)}"; expect a question on how you would close the gap`)),
    ...materials(resume).slice(0, 3).map((m) => (zh ? `「${truncate(cleanEnd(m.text), 24)}」的細節與你的角色` : `Details and your role in "${truncate(cleanEnd(m.text), 40)}"`)),
  ].slice(0, 5);
  while (probes.length < 3) probes.push(zh ? "為什麼想換工作或應徵這個職位" : "Why you are applying for this role");
  return {
    summary: zh
      ? `履歷對得上 ${matched.length} 項條件，${gaps.length} 項是缺口。`
      : `Your resume matches ${matched.length} requirements and has ${gaps.length} gaps.`,
    matched,
    gaps,
    likelyProbes: probes,
  };
}

// ---------------------------------------------------------------- 即時提示卡
const KNOWLEDGE_RE = /什麼是|是什麼|解釋|原理|差異|差別|定義|如何計算|怎麼計算|what is|what are|explain|difference|define|how does|how do .* work/i;
const PERSONAL_RE = /你(的|曾|過去|之前|在|有沒有|如何|會|為什麼)|自我介紹|經驗|經歷|tell me about (a time|yourself)|your (experience|background)|have you|you (did|led|handled)/i;

function isKnowledgeQuestion(q: string): boolean {
  return KNOWLEDGE_RE.test(q) && !PERSONAL_RE.test(q);
}

function liveCore(input: LiveCardInput, resume: ResumeParsed): CardFull {
  const { ctx, question } = input;
  const lang = ctx.language;
  const zh = lang === "zh";
  const prev = input.isFollowUp ? input.previous[input.previous.length - 1] : undefined;
  const prefix = prev ? (zh ? `接續上一題「${truncate(prev.question, 20)}」：` : `Following up on "${truncate(prev.question, 40)}": `) : "";
  const translation = !zh ? `（假實作：這裡會顯示問題的中文翻譯）${question}` : "";
  const glossary = !zh
    ? Array.from(new Set(question.match(/[A-Za-z]{6,}/g) ?? [])).slice(0, 3).map((t) => ({ term: t, zh: "（假實作：這裡會顯示中文註解）" }))
    : [];

  if (input.codeProblem && (/快|效率|複雜度|優化|記憶體|空間|邊界|faster|optimi[sz]e|complexity|memory|edge case/i.test(question) || input.isFollowUp)) {
    const title = truncate(input.codeProblem.split(/\n/)[0], 30);
    return {
      firstLine: prefix + (zh ? `針對「${title}」：先說目前做法的時間與空間複雜度，再說可以怎麼取捨。` : `For "${title}": state the current time and space complexity, then the trade-off.`),
      points: zh
        ? ["先講目前解法的時間與空間複雜度", "說明瓶頸在哪一步", "提出改進做法與代價（例如用額外記憶體換時間）", "確認面試官在意的是時間還是記憶體"]
        : ["State current time and space complexity", "Point out the bottleneck", "Propose an improvement and its cost", "Ask whether time or memory matters more"],
      experience: "",
      full: zh ? "目前的做法是…（依你寫的程式說明）。如果要更快，可以用雜湊表記錄看過的值，把查找從線性時間降到常數時間，代價是多用一些記憶體。" : "My current approach is... To make it faster, I can use a hash map so lookups take constant time, at the cost of extra memory.",
      isKnowledge: true,
      confidence: "medium",
      stallLine: zh ? "我想先確認一下限制條件：輸入的規模大概多大？" : "Let me confirm the constraints first: how large can the input be?",
      missingFacts: [],
      translation,
      glossary,
    };
  }

  if (isKnowledgeQuestion(question)) {
    const pro = (zh ? PRO_ZH : PRO_EN)[ctx.category] ?? [];
    const best = pro.map((p) => ({ p, s: overlap(question, p.q) })).sort((a, b) => b.s - a.s)[0];
    const answer = best && best.s > 0.2 ? best.p.a : zh ? "這題屬於一般知識題。先說你確定的部分，再說明你會如何查證不確定的地方。" : "This is a general knowledge question. State what you are sure of, then how you would verify the rest.";
    const sents = splitSentences(answer);
    return {
      firstLine: prefix + (sents[0] ?? answer),
      points: sents.slice(0, 5),
      experience: "",
      full: answer,
      isKnowledge: true,
      confidence: best && best.s > 0.2 ? "medium" : "low",
      stallLine: zh ? "這題我想先確認我的理解：您問的是…對嗎？就我所知…，細節我會再查證。" : "Let me make sure I understand: you're asking about... As far as I know..., and I'd verify the details.",
      missingFacts: [],
      translation,
      glossary,
    };
  }

  if (input.bankHint?.draft) {
    const sents = splitSentences(input.bankHint.draft);
    return {
      firstLine: prefix + (sents[0] ?? input.bankHint.draft),
      points: sents.slice(0, 5),
      experience: "",
      full: input.bankHint.draft,
      isKnowledge: false,
      confidence: null,
      stallLine: zh ? "這是個好問題，我想一下最適合的例子。" : "Good question, let me think of the best example.",
      missingFacts: [],
      translation,
      glossary,
    };
  }

  const m = bestMaterial(resume, question + " " + (prev?.question ?? ""));
  const experience = m ? (m.company ? `${m.company}｜${m.title}：${m.text}` : m.text) : "";
  const firstLine = m
    ? zh
      ? `用「${m.company || m.title}」的經驗回答：${truncate(cleanEnd(m.text), 40)}`
      : `Use your ${m.company || m.title} experience: ${truncate(cleanEnd(m.text), 70)}`
    : zh
      ? "先講你的結論，再補一個真實的例子。"
      : "State your conclusion first, then give one real example.";
  return {
    firstLine: prefix + firstLine,
    points: m
      ? zh
        ? ["先用一句話回答問題", `舉這段經歷：${cleanEnd(m.text)}`, "說清楚你個人做了什麼", `最後連結到${ctx.title}的工作`]
        : ["Answer in one sentence first", `Use this example: ${cleanEnd(m.text)}`, "Make your own role clear", `Connect it to the ${ctx.title} role`]
      : zh
        ? ["先用一句話回答問題", "舉一個你真實做過的例子", "說明結果與學到的事"]
        : ["Answer in one sentence first", "Give one real example", "Share the result and lesson"],
    experience,
    full: m ? describe(m, lang) : "",
    isKnowledge: false,
    confidence: null,
    stallLine: zh ? "這是個好問題，我想一下最適合的例子。" : "Good question, let me think of the best example.",
    missingFacts: m ? [] : [zh ? "履歷中沒有直接對應的經歷，請用你自己的真實經驗回答" : "No matching experience in your resume; answer with a real example of your own"],
    translation,
    glossary,
  };
}

// ---------------------------------------------------------------- 程式題
type KnownProblem = { match: RegExp; title: string; hint: Omit<CodeHint, "title">; code: Partial<Record<CodeLanguage, string>> };

const KNOWN: KnownProblem[] = [
  {
    match: /two\s*sum|兩數之和|兩數相加等於|和為目標/i,
    title: "Two Sum（兩數之和）",
    hint: {
      testing: "雜湊表的使用：用額外空間把查找降到常數時間。",
      steps: ["從左到右走過陣列", "對每個數字計算 target − 目前數字", "如果差值已在雜湊表中，回傳兩個索引", "否則把目前數字與索引存進雜湊表"],
      complexity: "時間 O(n)，空間 O(n)；暴力解是時間 O(n²)、空間 O(1)。",
      edgeCases: ["沒有解的情況要回傳什麼", "同一個元素不能用兩次", "有重複數字", "負數與 0"],
      talkTrack: "我先講暴力解：兩層迴圈檢查每一對，時間 O(n²)。可以用雜湊表記住看過的數字，一次走訪就能找到配對，時間降到 O(n)，代價是 O(n) 的額外空間。",
      confidence: "high",
      uncertainNote: "",
    },
    code: {
      python: "def two_sum(nums, target):\n    seen = {}\n    for i, x in enumerate(nums):\n        if target - x in seen:\n            return [seen[target - x], i]\n        seen[x] = i\n    return []\n",
      javascript: "function twoSum(nums, target) {\n  const seen = new Map();\n  for (let i = 0; i < nums.length; i++) {\n    const need = target - nums[i];\n    if (seen.has(need)) return [seen.get(need), i];\n    seen.set(nums[i], i);\n  }\n  return [];\n}\n",
      java: "import java.util.*;\n\nclass Solution {\n    public int[] twoSum(int[] nums, int target) {\n        Map<Integer, Integer> seen = new HashMap<>();\n        for (int i = 0; i < nums.length; i++) {\n            int need = target - nums[i];\n            if (seen.containsKey(need)) return new int[]{seen.get(need), i};\n            seen.put(nums[i], i);\n        }\n        return new int[0];\n    }\n}\n",
      cpp: "#include <vector>\n#include <unordered_map>\nusing namespace std;\n\nvector<int> twoSum(const vector<int>& nums, int target) {\n    unordered_map<int, int> seen;\n    for (int i = 0; i < (int)nums.size(); i++) {\n        auto it = seen.find(target - nums[i]);\n        if (it != seen.end()) return {it->second, i};\n        seen[nums[i]] = i;\n    }\n    return {};\n}\n",
    },
  },
  {
    match: /valid\s*parenthes|有效的括號|括號(是否)?(配對|有效)/i,
    title: "Valid Parentheses（有效的括號）",
    hint: {
      testing: "堆疊：後進先出的配對檢查。",
      steps: ["準備一個堆疊", "遇到左括號就推入", "遇到右括號就檢查堆疊頂端是否是對應的左括號", "最後堆疊必須是空的"],
      complexity: "時間 O(n)，空間 O(n)。",
      edgeCases: ["空字串", "只有右括號", "長度為奇數", "左括號沒有關閉"],
      talkTrack: "括號要後開先關，正好是堆疊的特性。我會用堆疊記錄還沒關閉的左括號，遇到右括號就比對頂端。",
      confidence: "high",
      uncertainNote: "",
    },
    code: {
      python: "def is_valid(s):\n    pairs = {')': '(', ']': '[', '}': '{'}\n    stack = []\n    for ch in s:\n        if ch in pairs:\n            if not stack or stack.pop() != pairs[ch]:\n                return False\n        else:\n            stack.append(ch)\n    return not stack\n",
      javascript: "function isValid(s) {\n  const pairs = { ')': '(', ']': '[', '}': '{' };\n  const stack = [];\n  for (const ch of s) {\n    if (ch in pairs) {\n      if (stack.pop() !== pairs[ch]) return false;\n    } else stack.push(ch);\n  }\n  return stack.length === 0;\n}\n",
      java: "import java.util.*;\n\nclass Solution {\n    public boolean isValid(String s) {\n        Deque<Character> stack = new ArrayDeque<>();\n        for (char ch : s.toCharArray()) {\n            if (ch == '(' || ch == '[' || ch == '{') stack.push(ch);\n            else {\n                if (stack.isEmpty()) return false;\n                char open = stack.pop();\n                if ((ch == ')' && open != '(') || (ch == ']' && open != '[') || (ch == '}' && open != '{')) return false;\n            }\n        }\n        return stack.isEmpty();\n    }\n}\n",
      cpp: "#include <stack>\n#include <string>\nusing namespace std;\n\nbool isValid(const string& s) {\n    stack<char> st;\n    for (char ch : s) {\n        if (ch == '(' || ch == '[' || ch == '{') { st.push(ch); continue; }\n        if (st.empty()) return false;\n        char open = st.top(); st.pop();\n        if ((ch == ')' && open != '(') || (ch == ']' && open != '[') || (ch == '}' && open != '{')) return false;\n    }\n    return st.empty();\n}\n",
    },
  },
];

function findKnown(problem: string): KnownProblem | undefined {
  return KNOWN.find((k) => k.match.test(problem));
}

// ---------------------------------------------------------------- 模擬面試
const CLOSING_ZH = "我的問題差不多問完了，你有什麼想問我們的嗎？";
const CLOSING_EN = "That's all my questions. Do you have any questions for us?";

function isMainQuestion(text: string, plan: string[]): boolean {
  return plan.some((p) => text.includes(p));
}

export function fakeMockTurn(ctx: JobContext, config: MockConfig, turns: Turn[], plan: string[], elapsedSec: number): MockTurn {
  const en = ctx.language === "en" || config.type === "english";
  const interviewer = turns.filter((t) => t.role === "interviewer");
  const lastCandidate = [...turns].reverse().find((t) => t.role === "candidate");
  if (interviewer.length === 0) {
    const q = plan[0] ?? (en ? "Please introduce yourself." : "請先簡單自我介紹。");
    return { reply: en ? `Hi, thanks for coming in today. Let's begin. ${q}` : `你好，謝謝你今天來面試，我們開始吧。${q}`, kind: "question", baseQuestion: q };
  }
  const lastInterviewer = interviewer[interviewer.length - 1];
  if (lastInterviewer.text.includes(CLOSING_ZH) || lastInterviewer.text.includes(CLOSING_EN)) {
    return { reply: en ? "Thank you for your time today. That concludes our interview." : "謝謝你今天的時間，今天的面試就到這裡。", kind: "end", baseQuestion: "" };
  }
  const mainAsked = interviewer.filter((t) => isMainQuestion(t.text, plan));
  const currentMain = mainAsked.length ? plan.find((p) => mainAsked[mainAsked.length - 1].text.includes(p)) ?? "" : "";
  // 最後一個主問題之後的追問次數
  let followups = 0;
  for (let i = interviewer.length - 1; i >= 0; i--) {
    if (isMainQuestion(interviewer[i].text, plan)) break;
    followups++;
  }
  const timeUp = elapsedSec >= config.minutes * 60;
  const nextMain = plan[mainAsked.length];
  const answer = lastCandidate?.text ?? "";
  if (!timeUp && followups === 0) {
    if (countUnits(answer) < 25) {
      return {
        reply: en ? "Could you give me a specific example? What was the situation, what did you do, and what was the result?" : "可以舉一個具體的例子嗎？例如當時的情況、你做了什麼、結果如何。",
        kind: "probe",
        baseQuestion: currentMain,
      };
    }
    const snippet = truncate(cleanEnd(splitSentences(answer)[0] ?? answer), en ? 50 : 18);
    return {
      reply: en ? `You mentioned "${snippet}". What exactly was your part in that?` : `你剛剛提到「${snippet}」，你在其中具體負責哪一部分？`,
      kind: "followup",
      baseQuestion: currentMain,
    };
  }
  if (timeUp || !nextMain) return { reply: en ? CLOSING_EN : CLOSING_ZH, kind: "closing", baseQuestion: "" };
  return { reply: en ? `Thanks. Next question: ${nextMain}` : `好，謝謝。下一題：${nextMain}`, kind: "question", baseQuestion: nextMain };
}

// ---------------------------------------------------------------- 檢討報告
function scoreFrom(x: number): number {
  return Math.max(1, Math.min(5, Math.round(x)));
}

export function fakeReport(ctx: JobContext, resume: ResumeParsed, kind: "live" | "mock", turns: Turn[]): Report {
  const en = ctx.language === "en";
  const pairs: { q: string; a: string }[] = [];
  let curQ = "";
  for (const t of turns) {
    if (t.role === "interviewer") {
      if (/有什麼想問|any questions for us|面試就到這裡|concludes our interview/i.test(t.text)) {
        curQ = "";
        continue;
      }
      curQ = t.text;
    } else if (curQ) {
      const last = pairs[pairs.length - 1];
      if (last && last.q === curQ) last.a += " " + t.text;
      else pairs.push({ q: curQ, a: t.text });
    }
  }
  const answers = pairs.map((p) => p.a).join(" ");
  const avgLen = pairs.length ? pairs.reduce((s, p) => s + countUnits(p.a), 0) / pairs.length : 0;
  const hasNumbers = /\d/.test(answers);
  const starWords = (answers.match(/情境|任務|行動|結果|當時|後來|所以|最後|situation|task|action|result|then|finally/gi) ?? []).length;
  const fillers = Array.from(countFillers(answers, en ? "en" : "zh").values()).reduce((a, b) => a + b, 0);
  const relevance = pairs.length ? pairs.reduce((s, p) => s + overlap(p.q, p.a), 0) / pairs.length : 0;
  const jdOverlap = overlap(ctx.jdText, answers);

  const dims = {
    relevance: { score: scoreFrom(1 + relevance * 6), reason: en ? "Based on how closely answers address each question." : "依回答與題目的對應程度評分。" },
    structure: { score: scoreFrom(1 + Math.min(4, starWords)), reason: en ? "Based on whether answers follow situation, action, result." : "依是否交代情境、行動、結果評分。" },
    specificity: { score: scoreFrom((hasNumbers ? 3 : 1) + Math.min(2, avgLen / 60)), reason: en ? "Based on concrete numbers and examples." : "依是否有具體數字與例子評分。" },
    fit: { score: scoreFrom(1 + jdOverlap * 6), reason: en ? "Based on links to the job requirements." : "依回答與職缺條件的連結評分。" },
    delivery: { score: scoreFrom(5 - Math.min(3, fillers / 3) - (avgLen < 15 ? 1 : 0)), reason: en ? "Based on filler words and answer length." : "依贅字與回答長度評分。" },
  };
  const perQuestion = pairs.map((p) => {
    const quote = splitSentences(p.a)[0] ?? p.a;
    const m = bestMaterial(resume, p.q + " " + p.a);
    const missed: string[] = [];
    if (!/\d/.test(p.a)) missed.push(en ? "no concrete numbers" : "缺少具體數字或成果");
    if (!/結果|最後|成果|result|outcome|finally/i.test(p.a)) missed.push(en ? "no clear result" : "沒有講到最後的結果");
    return {
      question: p.q,
      testing: isKnowledgeQuestion(p.q) ? (en ? "Core knowledge" : "專業觀念") : en ? "Relevant experience and your role" : "相關經驗與你的角色",
      covered: en ? `You said: "${truncate(quote, 60)}"` : `你提到：「${truncate(quote, 30)}」`,
      missed: missed.join(en ? "; " : "；") || (en ? "Nothing major" : "沒有明顯遺漏"),
      quote,
      rewrite: m ? describe(m, en ? "en" : "zh") : "",
    };
  });
  const ranked = (Object.entries(dims) as [keyof typeof dims, { score: number }][]).sort((a, b) => a[1].score - b[1].score);
  const tips: Record<string, [string, string]> = en
    ? {
        relevance: ["Answer the question first", "Open with a one-sentence direct answer."],
        structure: ["Use STAR", "Situation, task, action, result — in that order."],
        specificity: ["Add numbers", "Quote a real number or outcome from your resume."],
        fit: ["Link to the role", "End each answer with how it applies to this job."],
        delivery: ["Fewer fillers", "Pause instead of saying um or like."],
      }
    : {
        relevance: ["先回答問題本身", "第一句話直接回答，再補充例子。"],
        structure: ["用 STAR 結構", "依序講情境、任務、行動、結果。"],
        specificity: ["加上具體數字", "引用履歷上真實的數字或成果。"],
        fit: ["連結到職缺", "每題最後說明這段經驗怎麼用在這份工作。"],
        delivery: ["減少贅字", "想不到時停一下，不要用「嗯」「就是」填空。"],
      };
  const weakQs = [...perQuestion].sort((a, b) => a.missed.length - b.missed.length).reverse();
  const nextSteps = ranked.slice(0, 3).map(([k], i) => ({
    title: tips[k][0],
    detail: tips[k][1],
    retryQuestion: weakQs[i % Math.max(1, weakQs.length)]?.question ?? (en ? "Please introduce yourself." : "請先簡單自我介紹。"),
  }));
  const overall = scoreFrom(Object.values(dims).reduce((s, d) => s + d.score, 0) / 5);
  const englishIssues = en ? ([/\bvery very\b/i.test(answers) ? 'Avoid repeating "very very".' : "", /\bi\b/.test(answers) ? 'Capitalize "I".' : ""].filter(Boolean)) : [];
  void kind;
  return { overall, dimensions: dims, perQuestion, nextSteps, englishIssues };
}

// ---------------------------------------------------------------- 介面實作
export class FakeAI implements AIProvider {
  readonly name = "fake";
  private resumeCache = new Map<string, ResumeParsed>();

  private resume(ctx: JobContext): ResumeParsed {
    let r = this.resumeCache.get(ctx.resumeText);
    if (!r) {
      r = fakeParseResume(ctx.resumeText);
      this.resumeCache.set(ctx.resumeText, r);
    }
    return r;
  }

  async parseResume(text: string) {
    return ok(fakeParseResume(text));
  }
  async parseJd(text: string) {
    return ok(fakeParseJd(text));
  }
  async analyzeFit(ctx: JobContext, resume: ResumeParsed, jd: JdParsed) {
    return ok(fakeFit(ctx, resume, jd));
  }
  async generateBank(ctx: JobContext, resume: ResumeParsed, jd: JdParsed) {
    return ok(fakeGenerateBank(ctx, resume, jd));
  }
  async liveFirstLine(input: LiveCardInput): Promise<Result<CardFirst>> {
    return ok({ firstLine: liveCore(input, this.resume(input.ctx)).firstLine });
  }
  async liveCard(input: LiveCardInput, onPartial?: (partial: Partial<CardFull>) => void) {
    const card = liveCore(input, this.resume(input.ctx));
    if (onPartial) {
      // 模擬真實模型一段一段吐出 JSON；FAKE_AI_STREAM_MS 讓端對端測試看得到途中的畫面
      const json = JSON.stringify(CardFullSchema.parse(card));
      const delay = Number(process.env.FAKE_AI_STREAM_MS) || 0;
      for (let end = 12; end < json.length; end += 12) {
        if (delay) await new Promise((r) => setTimeout(r, delay));
        onPartial(parsePartialJson(json.slice(0, end)) as Partial<CardFull>);
      }
    }
    return ok(card);
  }
  async codeHint(problem: string, lang: Lang): Promise<Result<CodeHint>> {
    const k = findKnown(problem);
    if (k) return ok({ title: k.title, ...k.hint });
    const zh = lang === "zh" || detectLanguage(problem) === "zh";
    return ok({
      title: truncate(problem.split(/\n/)[0], 30),
      testing: zh ? "需要先確認題意與限制條件。" : "Clarify the problem and constraints first.",
      steps: zh ? ["向面試官確認輸入、輸出與限制", "先說出暴力解與它的複雜度", "找出暴力解的瓶頸，再想更好的資料結構"] : ["Confirm input, output and constraints", "State the brute-force solution and its complexity", "Find the bottleneck and look for a better data structure"],
      complexity: zh ? "尚未確定，先分析暴力解。" : "Not determined yet; analyze brute force first.",
      edgeCases: zh ? ["空輸入", "只有一個元素", "極大的輸入"] : ["Empty input", "Single element", "Very large input"],
      talkTrack: zh ? "我想先確認一下題目的限制，然後從最直接的做法開始，再一起看看能不能優化。" : "Let me confirm the constraints, start with a straightforward approach, and then optimize.",
      confidence: "low",
      uncertainNote: zh ? "這題沒有把握，先不提供完整解法；建議與面試官確認題意後一步步推導。" : "Not confident on this one; no full solution is given. Clarify with the interviewer and derive step by step.",
    });
  }
  async codeSolution(problem: string, language: CodeLanguage): Promise<Result<CodeSolution>> {
    const k = findKnown(problem);
    const code = k?.code[language];
    if (code) return ok({ language, code, note: "" });
    if (k) return ok({ language, code: "", note: "假實作只有部分語言的範例程式碼；接上真實模型後會產生這個語言的版本。" });
    return ok({ language, code: "", note: "沒有把握的題目不提供完整程式碼，避免給出看起來正確但沒驗證過的解法。" });
  }
  async mockTurn(ctx: JobContext, config: MockConfig, turns: Turn[], plan: string[], elapsedSec: number) {
    return ok(fakeMockTurn(ctx, config, turns, plan, elapsedSec));
  }
  async report(ctx: JobContext, kind: "live" | "mock", turns: Turn[]): Promise<Result<Report>> {
    return ok(fakeReport(ctx, this.resume(ctx), kind, turns));
  }
}

export { PERSONAL_RE };
