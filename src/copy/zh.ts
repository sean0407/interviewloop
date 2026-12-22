// 介面文案集中在這裡，之後要加英文介面時，新增一份同結構的檔案即可。
import { BRAND } from "@/config/brand";

export const T = {
  nav: { jobs: "目標職缺", history: "歷史紀錄", settings: "設定", pricing: "方案", download: "Mac 版", admin: "管理", logout: "登出" },
  category: {
    tech: "科技業（工程、產品、設計）",
    marketing_sales: "行銷、業務、客戶經營",
    finance_legal: "金融、會計、法務",
    graduate: "應屆畢業生與實習",
  } as Record<string, string>,
  categoryShort: { tech: "科技", marketing_sales: "行銷業務", finance_legal: "金融會計法務", graduate: "應屆實習" } as Record<string, string>,
  qCategory: { intro: "自我介紹", behavioral: "行為題", professional: "職能專業題", situational: "情境題", reverse: "反問面試官" } as Record<string, string>,
  source: {
    finalized: "你的定稿答案",
    draft: "題庫擬答（未定稿）",
    generated: "依履歷生成",
    knowledge: "一般知識",
    code: "程式題",
    unavailable: "定稿答案清單",
  } as Record<string, string>,
  confidence: { high: "把握程度：高", medium: "把握程度：中，請自行查證", low: "把握程度：低，請務必查證" } as Record<string, string>,
  language: { zh: "中文", en: "英文" } as Record<string, string>,
  sessionKind: { live: "正式面試", mock: "模擬面試" } as Record<string, string>,
  dims: { relevance: "內容切題", structure: "結構", specificity: "具體程度", fit: "與職缺契合", delivery: "表達" } as Record<string, string>,
  mockType: { hr: "人資初談", manager: "主管面", behavioral: "行為面試", professional: "專業面試", english: "英文面試" } as Record<string, string>,
  mockStyle: { friendly: "友善", neutral: "中性", pressure: "施壓" } as Record<string, string>,
  difficulty: { easy: "簡單", normal: "一般", hard: "困難" } as Record<string, string>,
  quotaReason: {
    quota_live: "即時協助的額度已用完",
    quota_mock: "模擬面試的額度已用完",
    mock_weekly: "這週的模擬面試場次已用完",
    mock_daily: "今天的模擬面試時間已達上限",
    spend_cap: "本月的服務花費已達上限",
    full_report: "完整檢討報告的次數已用完",
    max_jobs: "目標職缺數已達方案上限",
  } as Record<string, string>,
  liveRules: {
    title: "使用前請先確認",
    items: [
      "是否可以在面試中使用輔助工具，請你自行確認對方的規定。有監考、或明文禁止使用輔助工具的場合，不得使用。",
      `${BRAND.name} 的提示視窗是一般的可見視窗，不提供任何對螢幕分享、錄影或監考軟體隱藏的功能。`,
      "提示只使用你履歷與定稿答案中的真實經歷，不會替你編造資歷；請用自己的話回答。",
      "對方的聲音只用來即時轉成文字，不會被保存；你自己的錄音預設也不保存。",
    ],
    accept: "我了解並同意",
  },
  notLawyerReviewed: "本頁由開發時起草，尚未經律師審閱，正式公開前會請律師確認。",
};

export function sourceClass(source: string) {
  return `src-${source}`;
}
