// 產生社群分享圖（public/og/*.png）。教學標題改了才需要重跑：npx tsx scripts/make-og.ts
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { BRAND } from "../src/config/brand";
import { GUIDES } from "../src/content/guides";

const css = fs.readFileSync("node_modules/@fontsource/noto-sans-tc/900.css", "utf8").replaceAll("url(./files/", `url(file://${path.resolve("node_modules/@fontsource/noto-sans-tc/files")}/`);
const pages: [string, string][] = [["home", "你練過的答案，<br>面試時<mark>直接看到。</mark>"], ["guide", "面試教學"], ...GUIDES.map((g): [string, string] => [g.slug, g.title])];

async function main() {
  const tmp = path.resolve("test-results/og.html");
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  const b = await chromium.launch({ channel: "chrome" });
  const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
  for (const [name, title] of pages) {
    fs.writeFileSync(tmp, `<meta charset="utf-8"><style>${css}
      body{margin:0;width:1200px;height:630px;box-sizing:border-box;padding:72px;background:#0b0b0b;color:#fff;font-family:"Noto Sans TC";font-weight:900;display:flex;flex-direction:column;justify-content:space-between}
      h1{margin:0;font-size:${title.length > 20 && name !== "home" ? 76 : 96}px;line-height:1.4;text-wrap:balance;word-break:keep-all}mark{background:#ffe14d;padding:0 .1em}p{margin:0;font-size:36px}</style><h1>${title.replace("常見問題", "<wbr>常見問題")}</h1><p>${BRAND.name}</p>`);
    await p.goto(`file://${tmp}`);
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: `public/og/${name}.png` });
  }
  await b.close();
}
void main();
