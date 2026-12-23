// 正式建置的公開頁與搜尋設定
import { expect, test } from "@playwright/test";
import { PUBLIC_PAGES } from "../../src/lib/site";

test("公開頁：各自的標題、描述、標準網址、分享圖都有，圖片打得開，每頁一個主標題", async ({ request }) => {
  const titles = new Set<string>(), descs = new Set<string>();
  for (const { path } of PUBLIC_PAGES) {
    const r = await request.get(path);
    expect(r.status(), path).toBe(200);
    const h = await r.text(); // 沒有執行 JavaScript 的內容
    titles.add(h.match(/<title>(.*?)<\/title>/)![1]);
    descs.add(h.match(/name="description" content="(.*?)"/)![1]);
    expect(h.match(/rel="canonical" href="(.*?)"/)![1].replace(/^https?:\/\/[^/]+/, "") || "/", path).toBe(path);
    expect(h.match(/<h1/g), path).toHaveLength(1);
    const img = new URL(h.match(/property="og:image" content="(.*?)"/)![1]);
    expect((await request.get(img.pathname)).status(), img.pathname).toBe(200);
  }
  expect(titles.size).toBe(PUBLIC_PAGES.length);
  expect(descs.size).toBe(PUBLIC_PAGES.length);
});

test("沒有開放收錄時整站 noindex；登入等頁面永遠 noindex；元件總覽不存在；不存在的頁回 404 並有出口", async ({ request, page }) => {
  for (const p of ["/", "/guide/english-interview", "/login", "/pricing", "/download", "/m"]) expect(await (await request.get(p)).text(), p).toMatch(/name="robots" content="noindex/);
  expect((await request.get("/robots.txt")).status()).toBe(200);
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("<loc>");
  expect((await request.get("/dev/ui")).status()).toBe(404);
  expect((await request.get("/guide/no-such")).status()).toBe(404);
  const r = await page.goto("/no-such-page");
  expect(r!.status()).toBe(404);
  await expect(page.getByRole("link", { name: "回首頁" })).toBeVisible();
});
