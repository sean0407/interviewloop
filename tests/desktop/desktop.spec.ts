// 完成條件 7：Mac 版可啟動、載入與網頁版相同的功能、一般視窗、登入走系統瀏覽器再跳回程式
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { signUp } from "../e2e/helpers";

const DESKTOP = path.resolve(__dirname, "../../desktop");
const DIST = process.env.INTERVIEWLOOP_DIST ?? "/Volumes/InterviewLoopDev/desktop-dist";
const PACKAGED = path.join(DIST, "mac-arm64/InterviewLoop.app");

async function launch(executablePath?: string): Promise<ElectronApplication> {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "il-desktop-"));
  const env = { ...process.env, INTERVIEWLOOP_URL: "http://localhost:3100", INTERVIEWLOOP_NO_PROTOCOL: "1", INTERVIEWLOOP_USER_DATA: userData } as Record<string, string>;
  if (executablePath) return electron.launch({ executablePath, env });
  // 開發版：用 desktop/ 自己安裝的 Electron
  const devElectron = createRequire(path.join(DESKTOP, "package.json"))("electron") as unknown as string;
  return electron.launch({ executablePath: devElectron, args: [DESKTOP], cwd: DESKTOP, env });
}

async function windowFlags(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    return {
      contentProtected: w.isContentProtected(),
      alwaysOnTop: w.isAlwaysOnTop(),
      allWorkspaces: w.isVisibleOnAllWorkspaces(),
      opacity: w.getOpacity(),
      kiosk: w.isKiosk(),
      focusable: w.isFocusable(),
      visible: w.isVisible(),
      title: w.getTitle(),
    };
  });
}

test.beforeAll(() => {
  execFileSync("npm", ["run", "build"], { cwd: DESKTOP, stdio: "inherit" });
});

test("開發版：啟動後載入網站、一般可見視窗、提供 Mac 版登入入口", async () => {
  const app = await launch();
  const page = await app.firstWindow();
  await expect(page).toHaveURL(/\/login\?next=%2Fapp/);
  await expect(page.getByTestId("desktop-login")).toBeVisible();
  await expect(page.getByTestId("google-login")).toHaveCount(0);
  const bridge = await page.evaluate(() => {
    const d = (window as unknown as { interviewloopDesktop?: { isDesktop: boolean; platform: string; openLogin: unknown } }).interviewloopDesktop;
    return d ? { isDesktop: d.isDesktop, platform: d.platform, hasOpenLogin: typeof d.openLogin === "function", hasNode: typeof (window as unknown as { require?: unknown }).require !== "undefined" } : null;
  });
  expect(bridge).toEqual({ isDesktop: true, platform: "darwin", hasOpenLogin: true, hasNode: false });
  const f = await windowFlags(app);
  expect(f).toMatchObject({ contentProtected: false, alwaysOnTop: false, allWorkspaces: false, opacity: 1, kiosk: false, focusable: true, visible: true });
  await app.close();
});

// 在程式裡按「用瀏覽器登入」：攔下要交給系統瀏覽器的網址（測試不真的打開瀏覽器），回傳登入頁路徑
async function startDesktopLogin(app: ElectronApplication, win: Page): Promise<string> {
  await app.evaluate(({ shell }) => {
    (globalThis as unknown as { __opened: string[] }).__opened = [];
    shell.openExternal = async (u: string) => {
      (globalThis as unknown as { __opened: string[] }).__opened.push(u);
    };
  });
  await win.evaluate(() => (window as unknown as { interviewloopDesktop: { openLogin: () => Promise<void> } }).interviewloopDesktop.openLogin());
  const opened = await app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
  expect(opened).toHaveLength(1);
  const u = new URL(opened[0]);
  expect(u.pathname).toBe("/desktop-login");
  expect(u.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return `${u.pathname}${u.search}`;
}

test("登入交接：程式發起登入 → 瀏覽器登入後取得一次性代碼 → interviewloop:// 交回程式 → 程式已登入；別人的連結與重用的代碼都無效", async ({ page }) => {
  // 系統瀏覽器這一段以 Chrome 模擬
  await signUp(page);
  // 沒有程式產生的 state：不發代碼
  await page.goto("/desktop-login");
  await expect(page.getByTestId("handoff-missing-state")).toBeVisible();
  await expect(page.getByTestId("handoff-link")).toHaveCount(0);

  const app = await launch();
  const win = await app.firstWindow();
  await expect(win).toHaveURL(/\/login/);
  const loginPath = await startDesktopLogin(app, win);
  await page.goto(loginPath);
  const href = await page.getByTestId("handoff-link").getAttribute("href");
  expect(href).toMatch(/^interviewloop:\/\/auth\?code=[A-Za-z0-9_-]{32}$/);

  // 另一個沒有發起登入的程式收到同一個連結（例如別人網頁上的連結）：不理會
  const other = await launch();
  const ow = await other.firstWindow();
  await expect(ow).toHaveURL(/\/login/);
  await other.evaluate(({ app: a }, url) => a.emit("open-url", { preventDefault() {} }, url), href!);
  await ow.waitForTimeout(1500);
  await expect(ow).toHaveURL(/\/login/);
  await expect(ow.getByTestId("desktop-login")).toBeVisible();
  await other.close();

  // 發起登入的程式收到連結：登入成功
  await app.evaluate(({ app: a }, url) => a.emit("open-url", { preventDefault() {} }, url), href!);
  await expect(win).toHaveURL(/\/app$/);
  await expect(win.getByTestId("quota-card")).toContainText("試用方案");
  await app.close();

  // 新的程式自己發起登入，但收到的是已用過（而且 state 不同）的代碼：失效
  const app2 = await launch();
  const w2 = await app2.firstWindow();
  await expect(w2).toHaveURL(/\/login/);
  await startDesktopLogin(app2, w2);
  await app2.evaluate(({ app: a }, url) => a.emit("open-url", { preventDefault() {} }, url), href!);
  await expect(w2).toHaveURL(/\/login\?error=/);
  await expect(w2.getByRole("alert")).toContainText("已使用或已過期");
  await app2.close();
});

test("安裝檔：已建置未簽章 .dmg，Info.plist 有權限說明、最低版本與連結協定，打包後的程式可啟動且是一般視窗", async () => {
  test.skip(!fs.existsSync(PACKAGED), `尚未建置安裝檔（先執行 npm --prefix desktop run dist）：${PACKAGED}`);
  const dmgs = fs.readdirSync(DIST).filter((f) => f.endsWith(".dmg"));
  expect(dmgs.length).toBeGreaterThan(0);
  const plist = path.join(PACKAGED, "Contents/Info.plist");
  const read = (key: string) => execFileSync("plutil", ["-extract", key, "raw", "-o", "-", plist]).toString().trim();
  expect(read("LSMinimumSystemVersion")).toBe("13.0");
  expect(read("NSMicrophoneUsageDescription")).toContain("麥克風");
  expect(read("NSAudioCaptureUsageDescription")).toContain("不會被保存");
  expect(read("CFBundleURLTypes.0.CFBundleURLSchemes.0")).toBe("interviewloop");
  // 未簽章：沒有開發者身分（只有連結器自動加的 ad-hoc 簽章或沒有簽章），也沒有 Team ID
  const cs = spawnSync("codesign", ["-dv", PACKAGED], { encoding: "utf8" });
  const info = `${cs.stdout}${cs.stderr}`;
  expect(/Signature=adhoc|not signed at all/.test(info)).toBe(true);
  expect(info).not.toMatch(/Authority=Developer ID/);

  const app = await launch(path.join(PACKAGED, "Contents/MacOS/InterviewLoop"));
  const page = await app.firstWindow();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByTestId("desktop-login")).toBeVisible();
  expect(await windowFlags(app)).toMatchObject({ contentProtected: false, alwaysOnTop: false, allWorkspaces: false, visible: true });
  // 程式包裡沒有任何金鑰
  const asar = path.join(PACKAGED, "Contents/Resources/app.asar");
  const blob = fs.readFileSync(asar).toString("latin1");
  for (const k of ["SUPABASE_SERVICE_ROLE_KEY", "ANTHROPIC_API_KEY", "DEEPGRAM_API_KEY", "sk-ant-", "service_role"]) expect(blob).not.toContain(k);
  await app.close();
});
