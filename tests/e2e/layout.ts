// 手機寬度版面檢查（全域規則「改到畫面」的四項）：
// 1. 沒有東西超出右邊、不能橫向捲動  2. 捲到頂端看得到第一個內容
// 3. 每個按鈕與欄位都捲得到、點得到  4. 文字沒有被擠成一行一兩個字，內容區沒有被壓扁
import fs from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

export const WIDTHS = [
  { width: 320, height: 568 },
  { width: 375, height: 667 },
];

export async function auditLayout(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    // 面板開著時只檢查面板：底下的畫面本來就被蓋住
    const root = Array.from(document.querySelectorAll<HTMLElement>("dialog[open]")).at(-1) ?? document.body;
    const all = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))].filter((e) => !e.closest("nextjs-portal,script,style,svg,.skip")); // .skip：按 Tab 才出現的「跳到主要內容」，另有測試
    const visible = (e: HTMLElement) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    };
    const name = (e: HTMLElement) => `<${e.tagName.toLowerCase()}${e.dataset.testid ? ` ${e.dataset.testid}` : ""}> 「${(e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 24)}」`;
    const scrolls = (e: HTMLElement) => /auto|scroll/.test(getComputedStyle(e).overflowY) || /auto|scroll/.test(getComputedStyle(e).overflowX);
    // 刻意做成左右捲動的區塊（表格、程式碼）要明寫 overflow-x-auto
    const sideways = (e: HTMLElement) => !!e.closest(".overflow-x-auto,pre");
    const textOf = (e: HTMLElement) => Array.from(e.childNodes).filter((n) => n.nodeType === 3 && n.textContent!.trim()) as Text[];

    window.scrollTo(0, 0);
    for (const e of all) if (e.scrollTop) e.scrollTop = 0;

    if (document.documentElement.scrollWidth > vw + 1) out.push(`整頁可以橫向捲動：${document.documentElement.scrollWidth} > ${vw}`);
    for (const e of all) {
      if (!visible(e)) continue;
      const r = e.getBoundingClientRect();
      if (!sideways(e)) {
        if ((r.right > vw + 1 || r.left < -1) && (textOf(e).length || e.matches("button,a,input,select,textarea,img"))) out.push(`超出畫面左右：${name(e)} ${Math.round(r.left)}–${Math.round(r.right)}`);
        if (scrolls(e) && !e.matches("textarea,input,select") && e.scrollWidth > e.clientWidth + 1) out.push(`區塊可以橫向捲動：${name(e)} ${e.scrollWidth} > ${e.clientWidth}`);
      }
      if (r.bottom < 1 && textOf(e).length && !e.matches(".sr-only")) out.push(`捲到頂端仍看不到：${name(e)}`);
      if (scrolls(e) && !e.matches("textarea,input,select,pre") && e.scrollHeight > e.clientHeight + 1 && e.clientHeight < 120) out.push(`可捲動區被壓扁，只剩 ${e.clientHeight}px：${name(e)}`);
      for (const t of textOf(e)) {
        const text = t.textContent!.trim();
        const range = document.createRange();
        range.selectNodeContents(t);
        const lines = new Set(Array.from(range.getClientRects()).filter((x) => x.width > 0).map((x) => Math.round(x.top))).size;
        const control = e.closest("button,.btn,nav a");
        if (control && lines >= 2 && text.length <= 6) out.push(`短按鈕文字被折行：${name(e)}`);
        if (lines >= 3 && text.length / lines < 3) out.push(`文字被擠成 ${lines} 行：${name(e)}`);
      }
    }
    // 表格欄位整格量：一格裡的文字常由好幾段組成，逐段量看不出被擠扁
    for (const e of all.filter((x) => x.matches("td,th") && visible(x))) {
      const range = document.createRange();
      range.selectNodeContents(e);
      const lines = new Set(Array.from(range.getClientRects()).filter((x) => x.width > 0).map((x) => Math.round(x.bottom / 6))).size;
      const length = e.innerText.trim().length;
      if (lines >= 4 && length / lines < 8) out.push(`表格欄位被擠成 ${lines} 行：${name(e)}`);
    }
    for (const e of all.filter((x) => x.matches("button,a,input,select,textarea") && visible(x) && !(x as HTMLButtonElement).disabled)) {
      if (e.matches("input[type=file],input[type=hidden],.sr-only")) continue;
      // 比畫面還高的按鈕對齊頂端，才量得到它的上半部
      e.scrollIntoView({ block: e.offsetHeight > vh ? "start" : "center", inline: "nearest", behavior: "instant" });
      const r = e.getClientRects()[0];
      if (!r) continue;
      const x = r.left + r.width / 2;
      const y = r.top + Math.min(r.height / 2, 20);
      if (x < 0 || x > vw || y < 0 || y > vh) {
        out.push(`捲不到：${name(e)}`);
        continue;
      }
      const hit = document.elementFromPoint(x, y);
      if (hit && hit !== e && !e.contains(hit) && !hit.contains(e) && !hit.closest("nextjs-portal")) out.push(`被蓋住點不到：${name(e)}，上面是 ${name(hit as HTMLElement)}`);
    }
    window.scrollTo(0, 0);
    for (const e of all) e.scrollTo({ top: 0, left: 0, behavior: "instant" });
    return Array.from(new Set(out));
  });
}

/** 在兩種手機寬度檢查目前的畫面。設定 LAYOUT_SHOTS 資料夾時另存截圖供人工檢視 */
const SHOT_HEIGHT = 8000;

export async function checkLayout(page: Page, label: string) {
  const original = page.viewportSize();
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    await page.waitForTimeout(700); // 等進場動畫結束
    const problems = await auditLayout(page);
    if (process.env.LAYOUT_SHOTS) {
      fs.mkdirSync(process.env.LAYOUT_SHOTS, { recursive: true });
      // 瀏覽器單張截圖超過 16384 像素會從頁首重複，長頁面要分段拍
      const shot = async (suffix = "") => {
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        for (let y = 0, n = 1; y < height; y += SHOT_HEIGHT, n++) {
          const part = height > SHOT_HEIGHT ? `-p${n}` : "";
          await page.screenshot({
            path: path.join(process.env.LAYOUT_SHOTS!, `${label}-${size.width}${suffix}${part}.png`),
            fullPage: true,
            clip: { x: 0, y, width: size.width, height: Math.min(SHOT_HEIGHT, height - y) },
          });
        }
      };
      await shot();
      // 表格在框內左右捲動，另拍捲到最右邊的樣子
      const wide = await page.evaluate(() => {
        const boxes = [...document.querySelectorAll<HTMLElement>(".overflow-x-auto")].filter((b) => b.scrollWidth > b.clientWidth + 1);
        boxes.forEach((b) => (b.scrollLeft = b.scrollWidth));
        return boxes.length > 0;
      });
      if (wide) {
        await shot("-right");
        await page.evaluate(() => document.querySelectorAll(".overflow-x-auto").forEach((b) => (b.scrollLeft = 0)));
      }
      // 滿版畫面自己捲動，另拍捲到底的樣子
      const moved = await page.evaluate(() => {
        const s = document.querySelector('dialog[open], [data-testid="live-main"], [data-testid="live-shell"] > div');
        if (!s) return false;
        s.scrollTop = s.scrollHeight;
        return s.scrollTop > 0;
      });
      if (moved) {
        await shot("-bottom");
        await page.evaluate(() => document.querySelector('dialog[open], [data-testid="live-main"], [data-testid="live-shell"] > div')!.scrollTo(0, 0));
      }
    }
    expect.soft(problems, `${label} @${size.width}`).toEqual([]);
  }
  if (original) await page.setViewportSize(original);
}
