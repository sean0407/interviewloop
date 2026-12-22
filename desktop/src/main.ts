// InterviewLoop Mac 版主程式。
// - 載入與網頁版相同的網站功能；視窗是一般視窗，沒有任何對螢幕分享、錄影或監考軟體隱藏的設定。
// - 對方的聲音：電腦播放的系統聲音（ScreenCaptureKit 迴路音訊，需要「螢幕與系統錄音」權限）；自己的聲音：麥克風。兩條分開處理。
// - 登入：在系統瀏覽器登入後，以一次性代碼經 interviewloop:// 跳回程式。
import { app, BrowserWindow, desktopCapturer, ipcMain, session, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { PROTOCOL, appUrl, parseDeepLink, sameOrigin } from "./config";

// macOS 13+：讓螢幕分享可以帶系統聲音（Chromium 的 ScreenCaptureKit 迴路音訊）
app.commandLine.appendSwitch("enable-features", "MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride");

// 自動測試用：每次啟動用獨立的資料夾（cookie、設定），不碰使用者自己的資料
if (process.env.INTERVIEWLOOP_USER_DATA) app.setPath("userData", process.env.INTERVIEWLOOP_USER_DATA);

let win: BrowserWindow | null = null;
let pendingLink: string | null = process.argv.find((a) => a.startsWith(`${PROTOCOL}://`)) ?? null;
const BASE = () => appUrl(app.getPath("userData"));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    const link = argv.find((a) => a.startsWith(`${PROTOCOL}://`));
    if (link) handleLink(link);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

// 註冊 interviewloop:// 連結（自動測試時不寫入系統設定）
if (process.env.INTERVIEWLOOP_NO_PROTOCOL !== "1") {
  if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
  else app.setAsDefaultProtocolClient(PROTOCOL);
}

// macOS：點 interviewloop:// 連結時觸發（程式可能還沒準備好，先記下來）
app.on("open-url", (e, url) => {
  e.preventDefault();
  if (app.isReady() && win) handleLink(url);
  else pendingLink = url;
});

// 登入的 state：按「用瀏覽器登入」時產生，存在程式自己的資料夾（10 分鐘有效）。
// interviewloop:// 連結只有在程式自己發起過登入時才處理，並把 state 一起送去兌換；
// 別人做的連結（帶他自己帳號的代碼）會因為 state 不符而失敗，程式不會被登入成別人的帳號。
const STATE_TTL_MS = 10 * 60_000;
const statePath = () => path.join(app.getPath("userData"), "login-state.json");

function newLoginState(): string {
  const state = randomBytes(32).toString("base64url");
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(statePath(), JSON.stringify({ state, at: Date.now() }), { mode: 0o600 });
  return state;
}

function takeLoginState(): string | null {
  try {
    const { state, at } = JSON.parse(fs.readFileSync(statePath(), "utf8"));
    fs.rmSync(statePath(), { force: true });
    return typeof state === "string" && Date.now() - at < STATE_TTL_MS ? state : null;
  } catch {
    return null;
  }
}

function exchangeUrl(base: string, code: string): string | null {
  const state = takeLoginState();
  if (!state) return null;
  return `${base}/api/desktop/exchange?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;
}

function handleLink(url: string) {
  const link = parseDeepLink(url);
  if (!link || !win) return;
  const target = exchangeUrl(BASE(), link.code);
  if (!target) return; // 程式沒有發起登入：不理會這個連結
  void win.loadURL(target);
  win.show();
  win.focus();
}

function createWindow() {
  const base = BASE();
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: "InterviewLoop",
    backgroundColor: "#0d1117",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.once("ready-to-show", () => win?.show());
  win.on("closed", () => {
    win = null;
  });

  // 只在自己的網站內瀏覽；外部連結交給系統瀏覽器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (sameOrigin(url, base)) void win?.loadURL(url);
    else if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (sameOrigin(url, base)) return;
    // Supabase 登入流程等外部網址：改在系統瀏覽器開
    e.preventDefault();
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
  });

  const link = pendingLink ? parseDeepLink(pendingLink) : null;
  const target = link ? exchangeUrl(base, link.code) : null;
  void win.loadURL(target ?? `${base}/app`);
  pendingLink = null;
}

app.whenReady().then(() => {
  const base = BASE();
  const ses = session.defaultSession;
  // 網站要求麥克風或螢幕分享時：只允許自己的網站。macOS 的系統權限仍由使用者在系統設定中決定，程式不會自行核准。
  ses.setPermissionRequestHandler((_wc, permission, cb, details) => {
    const ok = sameOrigin(details.requestingUrl, base) && ["media", "display-capture", "clipboard-sanitized-write", "fullscreen"].includes(permission);
    cb(ok);
  });
  ses.setPermissionCheckHandler((_wc, permission, origin) => sameOrigin(origin, base) && ["media", "display-capture", "clipboard-sanitized-write", "fullscreen"].includes(permission));
  // 網站要「分享分頁或螢幕的聲音」時：改給整個螢幕＋系統聲音（我們只用聲音，畫面不處理也不傳送）
  ses.setDisplayMediaRequestHandler(
    async (req, cb) => {
      if (!sameOrigin(req.securityOrigin, base)) return cb({});
      try {
        const sources = await desktopCapturer.getSources({ types: ["screen"] });
        if (!sources.length) return cb({});
        cb({ video: sources[0], audio: "loopback" });
      } catch {
        cb({});
      }
    },
    { useSystemPicker: false },
  );

  ipcMain.handle("open-login", () => shell.openExternal(`${base}/desktop-login?state=${newLoginState()}`));
  ipcMain.handle("open-privacy-settings", (_e, pane: "microphone" | "screen") =>
    shell.openExternal(pane === "microphone" ? "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone" : "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"),
  );

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
