# InterviewLoop（暫名）

給中文母語求職者的 AI 面試助手：依履歷與職缺準備題目與答案、練習模擬面試、正式面試當下即時提示、面試後看報告。

> 這一版全部以**假的 AI 服務**執行（不需任何金鑰）。Claude、OpenAI、Deepgram、Azure 語音合成的轉接器已寫好，但還沒用真實服務測過；語音辨識可在管理頁切換 OpenAI 或 Deepgram，見 [docs/SETUP-KEYS.md](docs/SETUP-KEYS.md)。

## 架構

| 部分 | 位置 | 說明 |
|---|---|---|
| 網站與 API | `src/`（Next.js 16 App Router） | 首頁、教學內容、準備流程、模擬面試、報告、管理頁、手機第二螢幕 |
| 即時協助伺服器 | `realtime/server.ts`（Node + WebSocket，埠 3101） | 收兩條聲音、語音辨識、問題偵測、推送提示卡；場次計時 |
| 核心邏輯 | `src/core/` | 問題偵測、即時引擎、防編造檢查、額度判斷、成本估算、延遲統計、各服務的轉接器（`ai/`、`stt/`、`tts/`、`vision/`） |
| 資料庫 | `supabase/migrations/` | Postgres＋列級安全性、儲存桶（履歷、自己的錄音） |
| Mac 版 | `desktop/`（Electron） | 載入同一個網站，額外擷取系統聲音；登入走系統瀏覽器 |
| 測試 | `tests/` | `unit`、`integration`（連本機 Supabase）、`e2e`（Playwright）、`prod`（正式建置）、`desktop`（Electron） |

## 本機啟動

需要：Node.js（開發機為 v26）、Supabase CLI、Docker 執行環境（這台開發機用 Colima）、Google Chrome（端對端測試用）。

### 1. 資料庫（本機 Supabase）

開發機的資料庫放在外接硬碟（My Passport）上的磁碟映像，用專屬的 Colima 虛擬機執行。重新開機或拔插硬碟後依序執行：

```bash
hdiutil attach "/Volumes/My Passport/InterviewLoopDev.sparsebundle"
```

```bash
COLIMA_HOME=/Volumes/InterviewLoopDev/colima colima start --profile interviewloop
```

```bash
npm run sb -- start
```

`npm run sb` 是 `scripts/sb.sh`：把 Supabase CLI 指到上面那台虛擬機的 Docker。其他電腦若直接用一般的 Docker Desktop，改成直接執行 `supabase start` 即可。

本機 Supabase 的埠（避開其他專案，見 `supabase/config.jsonc`）：API 55421、資料庫 55422、Studio http://127.0.0.1:55423 。

第一次或要清空資料時：

```bash
npm run sb -- db reset
```

### 2. 環境變數

```bash
cp .env.example .env.local
```

把 `npm run sb -- status` 顯示的 API URL、anon key、service_role key 填進 `.env.local`，再自己產生 `VIEWER_TOKEN_SECRET`、`CRON_SECRET`（例如 `openssl rand -hex 32`）。本機開發要用測試登入時，把 `ENABLE_TEST_LOGIN=1`。每個變數的用途寫在 `.env.example` 裡。

### 3. 啟動

```bash
npm install
```

```bash
npm run dev
```

會同時啟動網站（http://localhost:3100）與即時協助伺服器（ws://localhost:3101）。沒有 Google 登入設定時，用登入頁下方的「測試登入」（只在非正式建置、且 `ENABLE_TEST_LOGIN=1` 時出現）。註冊需要邀請碼：以管理者帳號（`ADMIN_EMAILS`）登入後在 http://localhost:3100/admin 產生。

### 4. Mac 版（開發模式）

```bash
cd desktop && npm install && npm start
```

預設連 http://localhost:3100（可用 `INTERVIEWLOOP_URL` 改）。打包未簽章的安裝檔：`cd desktop && npm run dist`（輸出到外接硬碟的 `desktop-dist/`）。系統權限的手動驗證步驟見 [docs/MAC-MANUAL-CHECKLIST.md](docs/MAC-MANUAL-CHECKLIST.md)。

## 測試

推送後由 GitHub Actions（`.github/workflows/ci.yml`）跑全部網站測試，結果以線上為準；一律用假服務與虛構資料。下列指令供需要時在本機重現。

| 指令 | 內容 | 需要 |
|---|---|---|
| `npm run typecheck` | 型別檢查 | — |
| `npm run lint` | ESLint（含 `desktop/src`） | — |
| `npm test` | 單元測試＋整合測試（資料隔離、列級安全性） | 本機 Supabase |
| `npm run test:e2e` | Playwright 端對端測試，會自動啟動網站與即時伺服器（要先關掉 `npm run dev`）；一律用假服務，不花錢 | 本機 Supabase、Google Chrome |
| `npx playwright test -c playwright.prod.config.ts` | 正式建置後確認沒有測試登入入口，並檢查公開頁的標題、描述、標準網址、分享圖與收錄設定 | 同上 |
| `npx playwright test -c playwright.desktop.config.ts` | Mac 版：視窗設定、登入交接、安裝檔內容 | 先 `cd desktop && npm run build`；安裝檔測試需先 `npm run dist` |
| `npx playwright test tests/e2e/layout.spec.ts` | 手機版面（320、375 寬）。加 `LAYOUT_SHOTS=<資料夾>` 會存下截圖，要逐張看過 | 同 `test:e2e` |
| `npm run build` | 網站正式建置 | — |
| `npm run keys` | 檢查 `.env.local` 的金鑰有或沒有，不印內容 | — |
| `npm run cost:plan` | 真實服務實測的預估費用與已用金額 | — |
| `npm run check:services` | 對真實服務各送最小的請求，**會花錢** | 各服務的金鑰、macOS |
| `cd desktop && npm run lint` | Mac 版型別檢查 | — |

端對端測試不碰真實的麥克風與螢幕分享：`tests/e2e/audio.ts` 在瀏覽器裡把麥克風與分頁聲音換成程式產生的音訊（macOS 的麥克風權限不能也不應該由測試自動核准）。測試帳號一律用 `@example.test` 的虛構信箱，測試資料是 `tests/fixtures/personas.ts` 的四組虛構履歷與職缺。

## 已知限制

- **全部是假實作**：題目、提示、模擬面試官、報告、語音辨識、語音合成、截圖讀題都是規則式的假輸出，用來驗證流程，不代表答案品質。延遲數字只反映程式本身的處理時間。真實服務的延遲、問題偵測準確度、字錯率、每場成本尚未實測。
- **成本估算的單價是暫定值**：`claude-*-5-5` 的公開單價在開發時查不到，`src/core/pricing.ts` 用暫定值，之後以實際帳單校正。
- **Mac 版擷取系統聲音**用的是 Chromium 的 ScreenCaptureKit 迴路錄音，Electron 的型別標示只支援 Windows，實際能否收到系統聲音需要在 Mac 上手動確認（見手動驗證清單）；安裝檔未簽章、未公證。
- **Google 登入**按鈕與回呼流程已接好，但需要先建立 Google OAuth 憑證並在 `supabase/config.jsonc` 啟用。
- **不接金流**：目前免費，需要邀請碼。候補名單的資料表保留，畫面上沒有入口。
- **預設不讓搜尋引擎收錄**：正式上線時，在**打包時**就要設好 `SITE_INDEXABLE=1` 與 `NEXT_PUBLIC_SITE_URL`（公開頁是打包時產生的）。只開放首頁、教學、隱私權政策與服務條款。
- **不部署**：沒有設定任何正式環境；`vercel.json` 只放了每日刪除錄音的排程設定。即時協助伺服器需要能長時間連線的主機（Vercel 的函式不適合），正式上線前要另外決定放哪裡。
- 服務條款與隱私權政策是開發時起草的草稿，**未經律師審閱**。
- 本服務刻意**不提供**任何對螢幕分享、錄影或監考軟體隱藏的功能，也沒有自動連續擷取畫面的功能；有測試檢查程式碼與 Mac 版設定。

## 授權

[AGPL-3.0](LICENSE)
