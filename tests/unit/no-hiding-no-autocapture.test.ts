// 完成條件 6、7 的靜態檢查：
// - 不做任何自動、連續擷取畫面的功能（截圖只能由使用者自己上傳或貼上）
// - 不做任何讓視窗在螢幕分享、錄影或監考軟體中隱藏的功能
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const DIRS = ["src", "realtime", "desktop/src", "desktop/package.json", "desktop/electron-builder.yml", "public"];

function files(p: string): string[] {
  const abs = path.join(ROOT, p);
  if (!fs.existsSync(abs)) return [];
  const st = fs.statSync(abs);
  if (st.isFile()) return [abs];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((d) => {
    if (d.name === "node_modules" || d.name.startsWith(".")) return [];
    return files(path.join(p, d.name));
  });
}

const all = DIRS.flatMap(files).filter((f) => /\.(ts|tsx|js|mjs|cjs|json|ya?ml|plist)$/.test(f));
const read = (f: string) => fs.readFileSync(f, "utf8");

describe("不自動擷取畫面", () => {
  it("程式碼中沒有逐格擷取畫面或分頁畫面的 API", () => {
    const banned = [/ImageCapture/, /grabFrame\s*\(/, /captureVisibleTab/, /desktopCapturer\.getSources\([^)]*thumbnailSize/, /\.captureStream\(/, /drawImage\([^)]*video/i];
    const hits = all.flatMap((f) => banned.filter((b) => b.test(read(f))).map((b) => `${path.relative(ROOT, f)}: ${b}`));
    expect(hits).toEqual([]);
  });
  it("getDisplayMedia 只用在聲音擷取（取分頁或系統聲音）", () => {
    const users = all.filter((f) => /getDisplayMedia/.test(read(f))).map((f) => path.relative(ROOT, f));
    expect(users).toEqual(["src/lib/audio-capture.ts"]);
  });
  it("分享取得聲音後立刻關掉影像軌，只留聲音", () => {
    const src = read(path.join(ROOT, "src/lib/audio-capture.ts"));
    expect(src).toMatch(/for \(const t of stream\.getVideoTracks\(\)\) \{\s*t\.stop\(\);\s*stream\.removeTrack\(t\);/);
  });
});

describe("不隱藏視窗", () => {
  it("沒有啟用任何對螢幕分享、錄影或監考軟體隱藏視窗的選項", () => {
    const banned = [/setContentProtection\s*\(\s*true/, /contentProtection\s*:\s*true/, /NSWindowSharingNone/, /sharingType\s*=\s*\.?none/i, /WDA_EXCLUDEFROMCAPTURE/, /SetWindowDisplayAffinity/, /setVisibleOnAllWorkspaces\([^)]*visibleOnFullScreen/, /skipTaskbar\s*:\s*true/, /setSkipTaskbar\s*\(\s*true/, /type\s*:\s*["']panel["']/, /setIgnoreMouseEvents\s*\(\s*true/];
    const hits = all.flatMap((f) => banned.filter((b) => b.test(read(f))).map((b) => `${path.relative(ROOT, f)}: ${b}`));
    expect(hits).toEqual([]);
  });
});
