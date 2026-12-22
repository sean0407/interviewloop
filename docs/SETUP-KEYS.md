# 金鑰與服務設定清單

這份清單說明：要申請哪些服務、去哪裡申請、金鑰放在哪裡、各服務後台建議設多少預算上限。照順序做即可，不需要寫程式。

> **重要**：金鑰等同密碼。只放在下面指定的位置，不要貼到聊天、郵件、Google 文件或任何會同步到雲端的資料夾，也不要提交到 GitHub。專案的 `.gitignore` 已排除 `.env.local`。

申請步驟查證日期：2026 年 12 月 7 日；價格查證日期：2026 年 12 月 22 日（各服務官方文件）。價格常有促銷或調整，**以申請當下官網為準**。各服務後台的選單名稱會改版，下面寫的是一般流程，畫面不同時以實際畫面為準。

---

## 0. 金鑰放在哪裡

本機開發：專案資料夾裡的 `.env.local`（從 `.env.example` 複製）。

```bash
cp .env.example .env.local
```

用文字編輯器打開 `.env.local`，把下面各步驟拿到的值貼在對應的變數後面，例如 `ANTHROPIC_API_KEY=sk-ant-...`（等號兩邊不要空格、不要加引號）。存檔後重新啟動 `npm run dev` 才會生效。

之後部署到正式環境時，同樣的變數改填在部署平台（Vercel 等）的環境變數設定頁，不放在任何檔案裡。

填好後用這三個指令確認（都不會印出金鑰內容）：

| 指令 | 內容 |
|---|---|
| `npm run keys` | 列出每個金鑰有或沒有。不連外、不花錢 |
| `npm run cost:plan` | 列出整輪實測的預估費用，以及目前已用多少 |
| `npm run check:services` | 每個服務送最小的真實請求（Claude 兩個模型各一次），確認能用。**會花錢**，一輪約 NT$1–2。只測一個時加服務名稱，例如 `npm run check:services -- claude` |

`check:services` 與 `npm run dev` 只用 `.env.local` 裡的 Claude 金鑰，不會用到終端機環境裡同名的變數，也不會送到 `ANTHROPIC_BASE_URL` 指定的閘道。

實測花費記在本機的 `.local/test-spend.json`：連線測試和 `npm run dev` 裡的真實服務呼叫都會先預扣再送出。單一服務累計到 NT$450 就不再送出請求，先問過 專案負責人（授權上限 NT$500）。金額是估算，各服務後台的上限仍要設。正式環境不用這份帳本，改由管理頁的每月上限把關。

切換成真實服務的開關也在 `.env.local`：

| 變數 | 假實作 | 真實服務 |
|---|---|---|
| `AI_PROVIDER` | `fake` | `claude` |
| `VISION_PROVIDER`（截圖讀題） | `fake` | `claude` |
| `STT_PROVIDER`（語音辨識） | `fake` | `deepgram` 或 `speechmatics` |
| `TTS_PROVIDER`（語音合成） | `fake` | `azure` |

可以一項一項換，例如先只換 `AI_PROVIDER=claude`，其他維持 `fake`。正式環境（`NODE_ENV=production`）這四個變數一定要明確填寫，沒填會直接報錯，不會默默改用假資料。

---

## 1. Claude（Anthropic）— 必要

用途：解析履歷與職缺、題庫與擬答、即時提示、模擬面試官、檢討報告、截圖讀題。

1. 到 Claude Console：https://platform.claude.com/ ，用你的帳號登入（第一次會建立組織）。
2. 到 **Billing** 加入付款方式並儲值（Claude API 是預付制）。
3. 到 **API keys** 頁（https://platform.claude.com/keys/api-keys）按 **Create key**。
   - 如果跳出其他連線方式的選項，選 **Somewhere else** 或 **Continue with an API key**。
   - 名稱填 `interviewloop-dev`；到期時間可以設 90 天；Scope 選預設的 workspace。
4. 金鑰**只會顯示一次**，複製後貼到 `.env.local`：`ANTHROPIC_API_KEY=...`
5. **設預算上限**：到 **Spend limits** 頁（https://platform.claude.com/spending/spend-limits），在 Monthly spend limit 按 **Set limit**。
   - **建議：US$30／月**。本服務自己的每月上限是 NT$1,500（約 US$47，含語音服務），Claude 預期占大部分，後台再擋一道。

使用的模型可在 `.env.local` 調整（預設 `claude-haiku-5-5` 處理要快的工作、`claude-sonnet-5-5` 處理需要品質的工作）。價格（每百萬 token，輸入／輸出）：Haiku 5.5 US$0.10／0.50、Sonnet 5.5 US$2／10。整輪實測預估約 NT$300，**先儲值 US$15 就夠**。

---

## 2. 語音辨識 — 兩家都申請，第二個 goal 實測後選一家

兩家都已確認（官方文件）支援台灣使用的繁體中文、英文，且有即時串流：

| | Deepgram | Speechmatics |
|---|---|---|
| 繁體中文 | Nova-3 單一語言模式列有 `zh-TW`（Chinese Mandarin, Traditional） | 普通話 `cmn`，可指定輸出繁體（`output_locale: cmn-Hant`，程式已設定） |
| 英文 | Nova-3 `en` | `en` |
| 中英夾雜 | Nova-3 的多語模式**不含** `zh-TW`（只有簡體與粵語），所以中英夾雜要靠單一語言模式自己處理，需實測 | 有「普通話＋英文」雙語模式 `cmn_en`，可在 `.env.local` 設 `SPEECHMATICS_LANGUAGE_ZH=cmn_en` 試 |
| 即時串流 | Nova-3 支援串流；文件沒有逐一標示每個語言在串流下的支援，需實測確認 | 即時模式（Enhanced／Standard）支援其語言清單；`cmn` 的即時支援由文件推論，需實測確認 |
| 參考價格（隨用隨付） | Nova-3 單一語言串流 US$0.0048／分鐘（促銷價，原價 0.0077） | 即時 Enhanced 約 US$0.80／小時；官網的 US$0.54 要同意把資料拿去訓練模型 |
| 試用額度 | 註冊送免費額度（以官網為準） | 註冊送 US$100 額度，12 個月內有效 |

### 2a. Deepgram

1. 到 https://console.deepgram.com/ 註冊並登入。
2. 左側選你的專案 → **API Keys** → **Create a New API Key**。名稱填 `interviewloop-dev`，權限選 Member 即可。
3. 複製金鑰，貼到 `.env.local`：`DEEPGRAM_API_KEY=...`
4. 要測試時把 `STT_PROVIDER=deepgram`。
5. **預算**：在 Billing 頁查看是否能設用量警示或上限；**建議警示設 US$10／月**。若後台沒有硬性上限，就靠本服務的每月花費上限與管理頁的 80% 警示。

### 2b. Speechmatics

1. 到 https://portal.speechmatics.com/ 註冊並登入（不需信用卡即可拿到試用額度）。
2. 到 **API Keys** 頁建立金鑰，名稱填 `interviewloop-dev`。
3. 複製金鑰，貼到 `.env.local`：`SPEECHMATICS_API_KEY=...`
   - **不要**打開「允許用我的資料訓練模型」這類選項。打開會比較便宜，但面試內容會被拿去訓練，和本服務的隱私權政策不符。
4. 要測試時把 `STT_PROVIDER=speechmatics`。連線位址預設 `wss://eu.rt.speechmatics.com/v2`；也可改成官方的自動分流位址 `wss://global.rt.speechmatics.com/v2/`（`SPEECHMATICS_RT_URL`）。
5. **預算**：試用額度用完前不會扣款；改成付費方案後，在帳單設定裡設用量警示，**建議 US$10／月**。

---

## 3. 語音合成：Microsoft Azure AI Speech — 語音模擬面試需要

用途：語音模擬面試時，面試官的聲音。

已確認（官方文件）的聲音：台灣中文 `zh-TW-HsiaoChenNeural`（女）、`zh-TW-YunJheNeural`（男）；英文 `en-US-AvaNeural`（女）、`en-US-AndrewNeural`（男）。程式預設就是這四個。

1. 到 https://portal.azure.com/ 用 Microsoft 帳號登入（需要建立 Azure 訂閱並綁信用卡）。
2. 上方搜尋 **Speech service**（語音服務）→ **Create**。
   - Resource group：新建 `interviewloop`
   - Region：選 **East Asia**（香港，離台灣近）
   - Name：`interviewloop-speech`
   - Pricing tier：先選 **Free F0**（神經語音每月 50 萬字免費），不夠再改 Standard S0
3. 建好後進入資源 → **Keys and Endpoint**，複製 **KEY 1** 與 **Location/Region**。
4. 貼到 `.env.local`：`AZURE_SPEECH_KEY=...`、`AZURE_SPEECH_REGION=eastasia`（填你選的區域代碼）。
5. 要測試時把 `TTS_PROVIDER=azure`。付費價格是每百萬字元 US$15，**一個漢字算 2 個字元**，所以 F0 的 50 萬約等於 25 萬個漢字；整輪實測約 10 萬字元，用不完。
6. **預算**：Azure 入口搜尋 **Cost Management** → **Budgets** → **Add**，範圍選剛剛的訂閱，**金額 US$5／月**，並設 80% 時寄信通知。

---

## 4. Google 登入 — 正式給人使用前需要

本機開發可以先用「測試登入」，這一步可以晚點做。

1. 到 Google Cloud Console：https://console.cloud.google.com/ ，建立一個專案（名稱 `interviewloop`）。
2. 進入 **Google Auth Platform**（左側選單或搜尋「OAuth」），依序設定：
   - **Branding**：應用程式名稱、支援信箱。
   - **Audience**：使用者類型選 External；測試期間把要測試的 Google 帳號加入 Test users。
   - **Data Access**：確認有 `userinfo.email`、`userinfo.profile`，另外手動加入 `openid`。
3. 到 **Clients** → **Create client** → 類型選 **Web application**：
   - **Authorized JavaScript origins**：本機填 `http://localhost:3100`；正式環境填正式網址。
   - **Authorized redirect URIs**：本機填 `http://127.0.0.1:55421/auth/v1/callback`（本專案本機 Supabase 的埠是 55421）。正式環境填 Supabase 專案後台 Google 登入設定頁上顯示的 Callback URL。
4. 按 **Create**，複製 **Client ID** 與 **Client secret**。
5. 本機：貼到 `.env.local` 的 `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID`、`SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`，再把 `supabase/config.jsonc` 裡 `auth.external.google.enabled` 改成 `true`，重新啟動 Supabase（`npm run sb -- stop`，再 `npm run sb -- start`）。
6. 正式環境（之後）：在 Supabase 專案後台 **Authentication → Providers → Google** 填入同樣兩個值，並在 **URL Configuration** 的 Redirect URLs 加入 `https://你的網域/auth/callback`。
7. 把你自己的 Google 信箱填進 `.env.local` 的 `ADMIN_EMAILS`，就能進管理頁。管理頁只認「用 Google 登入、信箱已驗證」的帳號；只是信箱相同、但用其他方式註冊的帳號進不去。
8. 正式環境的 Supabase 後台 **Authentication → Sign In / Providers → Email**：打開 **Confirm email**（信箱要驗證才能登入），避免有人用別人的信箱註冊。Email 登入本身要保持開啟（Mac 版登入交接會用到），但使用者只會看到 Google 登入按鈕。

---

## 5. 自己產生的密鑰（不用申請）

在終端機執行下面的指令兩次，分別貼到 `VIEWER_TOKEN_SECRET` 與 `CRON_SECRET`：

```bash
openssl rand -hex 32
```

---

## 6. 預算總覽

| 層級 | 設定位置 | 建議 |
|---|---|---|
| 本服務的每月花費上限 | 管理頁「當月估算花費」 | NT$1,500（預設）；達 80% 管理頁警示，達上限拒絕新場次 |
| Claude | Console → Spend limits | US$30／月 |
| Deepgram | Console → Billing | 警示 US$10／月 |
| Speechmatics | Portal → 帳單 | 警示 US$10／月（試用額度期間免費） |
| Azure 語音合成 | Cost Management → Budgets | US$5／月，80% 通知 |

本服務的上限是依「估算」的費用計算，各服務後台的上限才是真正的最後一道防線，兩邊都要設。
