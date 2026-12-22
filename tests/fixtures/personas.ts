// 四類職務各一組虛構的測試資料。姓名、公司、學校、數字都是虛構的，與真實人物或機構無關。

export type Persona = {
  key: "tech" | "marketing_sales" | "finance_legal" | "graduate";
  company: string;
  title: string;
  language: "zh" | "en";
  resume: string;
  jd: string;
};

export const TECH: Persona = {
  key: "tech",
  company: "藍鯨支付",
  title: "後端工程師",
  language: "zh",
  resume: `林小安
台北市｜an.lin@example.test

【摘要】
後端工程師，熟悉 Python 與 PostgreSQL，重視可維護性與測試。

【工作經歷】
星河雲端科技｜後端工程師｜2022/07 – 2025/06
- 負責訂單系統 API 開發，將平均回應時間從 800ms 降到 250ms
- 帶領 3 人小組導入自動化測試，測試覆蓋率提升到 75%
- 設計資料庫索引與快取策略，尖峰時段錯誤率從 2.1% 降到 0.3%

微光軟體工作室｜實習工程師｜2021/07 – 2021/12
- 撰寫內部報表工具，每週節省營運團隊 6 小時人工整理時間

【專案】
- 校園二手書平台：以 Django 建置，累積 1200 位使用者

【技能】
Python、Django、FastAPI、PostgreSQL、Redis、Docker、AWS

【學歷】
國立虛構大學｜資訊工程學系 學士｜2017 – 2021
`,
  jd: `【工作內容】
- 開發與維護金流交易相關的後端服務與 API
- 優化資料庫查詢效能與系統穩定性
- 與前端及產品團隊合作規劃新功能

【必要條件】
- 熟悉 Python 或 Go 後端開發
- 熟悉 PostgreSQL 等關聯式資料庫與索引設計
- 具備撰寫自動化測試的習慣

【加分條件】
- 有金融或支付系統開發經驗
- 熟悉 Kubernetes 與雲端部署
`,
};

export const MARKETING: Persona = {
  key: "marketing_sales",
  company: "晨光生活百貨",
  title: "數位行銷專員",
  language: "zh",
  resume: `陳怡君
新北市｜yijun.chen@example.test

【摘要】
社群與內容行銷背景，擅長以數據調整活動成效。

【工作經歷】
優點行銷公司｜行銷專員｜2021/08 – 2025/05
- 經營品牌粉絲專頁，一年內追蹤數成長 35%
- 規劃週年慶線上活動，帶動活動期間官網營收成長 18%
- 與 4 位設計師協作，每月產出 40 則社群內容

【專案】
- 會員再行銷計畫：以電子報分眾，開信率由 12% 提升到 21%

【技能】
社群經營、內容企劃、Google Analytics、Meta 廣告投放、Canva

【學歷】
虛構科技大學｜企業管理系 學士｜2017 – 2021
`,
  jd: `【工作內容】
- 規劃與執行品牌社群及電商行銷活動
- 追蹤廣告與活動成效並提出優化建議
- 與商品、設計團隊合作產出行銷素材

【必要條件】
- 2 年以上數位行銷相關經驗
- 熟悉社群平台經營與廣告投放
- 具備數據分析能力

【加分條件】
- 有零售或百貨產業經驗
- 熟悉 Google Analytics
`,
};

export const FINANCE: Persona = {
  key: "finance_legal",
  company: "穩泰聯合會計師事務所",
  title: "審計員",
  language: "zh",
  resume: `王建宏
台中市｜jianhong.wang@example.test

【摘要】
會計系畢業，具查核與記帳實務經驗，持有記帳士證照。

【工作經歷】
誠信記帳事務所｜記帳助理｜2023/02 – 2025/04
- 負責 25 家中小企業客戶的每月帳務與營業稅申報
- 建立 Excel 對帳範本，月結作業時間縮短 2 天

【專案】
- 學校審計個案競賽：分組分析虛構上市公司財報，獲得第二名

【技能】
Excel、ERP 系統、營業稅申報、財務報表分析

【學歷】
國立虛構大學｜會計學系 學士｜2019 – 2023
`,
  jd: `【工作內容】
- 執行財務報表查核與內部控制測試
- 編製查核工作底稿
- 與客戶溝通查核發現事項

【必要條件】
- 會計相關科系畢業
- 熟悉一般公認會計原則與財務報表
- 細心、具備良好溝通能力

【加分條件】
- 具記帳士或會計師考試科目及格
- 熟悉 IFRS
`,
};

export const GRADUATE: Persona = {
  key: "graduate",
  company: "Northwind Labs",
  title: "Product Intern",
  language: "en",
  resume: `Mei Huang
mei.huang@example.test

[Summary]
Final-year information management student interested in product design and user research.

[Experience]
Campus Coffee Club | Event Lead | 2023/09 – 2024/06
- Organized 6 tasting events with a total of 300 attendees
- Ran a feedback survey and raised repeat attendance from 20% to 45%

City Library Volunteer Program | Volunteer | 2022/07 – 2022/08
- Taught 12 seniors how to use the library mobile app

[Projects]
- Study Buddy App: interviewed 15 classmates and built a Figma prototype for group study matching

[Skills]
Figma, user interviews, Google Sheets, basic SQL

[Education]
Fictional National University | B.S. Information Management | 2021 – 2025
`,
  jd: `[Responsibilities]
- Support product managers with user research and competitive analysis
- Write clear product requirement notes
- Analyze feature usage data

[Requirements]
- Strong communication skills in English
- Curiosity about users and products
- Basic data analysis skills

[Nice to have]
- Experience with Figma
- Basic SQL
`,
};

export const PERSONAS: Persona[] = [TECH, MARKETING, FINANCE, GRADUATE];
