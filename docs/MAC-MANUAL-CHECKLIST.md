# Mac 版手動驗證清單

需要 macOS 系統權限或真實會議軟體的步驟，自動測試不能代為核准，請依序操作並勾選。
自動測試已涵蓋的部分列在最後，供對照。

安裝檔位置（本機建置、未簽章）：`/Volumes/InterviewLoopDev/desktop-dist/InterviewLoop-0.1.0-arm64.dmg`
重新建置：`npm --prefix desktop run dist`（外接硬碟要先掛載，見 README「外接硬碟」）

## 開始前

- [ ] 外接硬碟已掛載、Supabase 與網站已啟動：`npm run dev`（網站 3100、即時伺服器 3101）
- [ ] 若要讓 Mac 版連到別的網址，在 `~/Library/Application Support/InterviewLoop/config.json` 寫 `{"url":"https://你的網址"}`；不寫就是 `http://localhost:3100`

## A. 未簽章安裝與第一次打開

- [ ] 打開 .dmg，把 InterviewLoop 拖到「應用程式」
- [ ] 第一次打開：Control＋點一下 →「打開」；或「系統設定 → 隱私權與安全性 → 強制打開」
- [ ] 確認畫面上的步驟與 `/download` 頁的教學一致；若不一致，記下 macOS 版本與實際看到的按鈕文字

## B. 登入（系統瀏覽器 → 跳回程式）

- [ ] 在程式登入頁按「在瀏覽器中登入」→ 預設瀏覽器打開 `/desktop-login`
- [ ] 在瀏覽器完成登入（目前本機只有測試登入；Google 登入要先依 docs/SETUP-KEYS.md 設定）
- [ ] 按「回到 InterviewLoop」→ 瀏覽器詢問是否打開 InterviewLoop →「打開」
- [ ] 程式自動進入「目標職缺」頁，已是登入狀態

## C. 麥克風權限（系統視窗由使用者決定）

- [ ] 進入任一職缺 →「開始即時協助」→ 設備測試 →「允許麥克風並開始測試」
- [ ] macOS 跳出「InterviewLoop 想要使用麥克風」，說明文字正確 → 按「允許」
- [ ] 「聽得到你」的指示條會隨說話變動，狀態變成「通過」

## D. 系統聲音（螢幕與系統錄音權限）

- [ ] 「聽得到對方」選「電腦播放的聲音（系統聲音）」
- [ ] macOS 要求「螢幕與系統錄音」權限：到「系統設定 → 隱私權與安全性 → 螢幕與系統錄音」打開 InterviewLoop，依提示重新開啟程式
- [ ] 播放一段有人說話的影片或開 Zoom／Teams／Meet 桌面 App 測試通話，「聽得到對方」指示條會動、狀態「通過」
- [ ] 若指示條一直不動：記下 macOS 版本。這條路徑用的是 Chromium 的 ScreenCaptureKit 迴路音訊（Electron 官方文件只標示 Windows 支援 `loopback`），需要以實機確認；替代方案是安裝虛擬音訊裝置（例如 BlackHole）後，在「聽得到對方」選該裝置

## E. 即時協助實際走一次

- [ ] 進入待命，讓測試影片或朋友問一個題庫中的定稿題目 → 提示卡顯示「你的定稿答案」
- [ ] 自己說話時不會跳提示
- [ ] 按 ⌥Q 可手動觸發
- [ ] 打開螢幕分享（例如 Zoom 分享整個螢幕）時，InterviewLoop 視窗在分享畫面中**看得到**（一般視窗、沒有隱藏）
- [ ] 結束後產生檢討報告

## 自動測試已涵蓋（`npx playwright test -c playwright.desktop.config.ts`）

- 開發版與打包後的程式都能啟動並載入網站
- 視窗是一般視窗：`isContentProtected()=false`、不置頂、不在所有桌面顯示、不透明度 1、可聚焦、可見
- 網站拿得到 Mac 版介面（`interviewloopDesktop`），但沒有 Node.js 權限
- 登入交接：一次性代碼經 `interviewloop://` 交回程式後已登入；同一代碼不能重用
- 安裝檔：.dmg 存在；Info.plist 有麥克風與系統聲音的說明、最低版本 13.0、`interviewloop` 連結協定；未以開發者身分簽章；程式包內沒有任何金鑰
- 靜態檢查（`tests/unit/no-hiding-no-autocapture.test.ts`）：程式碼與設定中沒有任何讓視窗在螢幕分享、錄影或監考軟體中隱藏的選項
