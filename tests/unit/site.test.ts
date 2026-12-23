import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { GUIDES } from "@/content/guides";
import { PUBLIC_PAGES, publicPage } from "@/lib/site";

afterEach(() => vi.unstubAllEnvs());

describe("搜尋設定", () => {
  it("沒有設定 SITE_INDEXABLE 時整站不收錄，網站地圖是空的", () => {
    vi.stubEnv("SITE_INDEXABLE", "");
    expect(publicPage("/", undefined, "x").robots).toEqual({ index: false, follow: false });
    expect(sitemap()).toEqual([]);
  });
  it("正式站只列公開頁：沒有登入、後台、個人資料頁，網址都是絕對路徑", () => {
    vi.stubEnv("SITE_INDEXABLE", "1");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test/");
    const urls = sitemap().map((x) => x.url);
    expect(urls[0]).toBe("https://example.test");
    for (const u of urls) expect(u).not.toMatch(/\/(app|admin|login|invite|m|desktop-login|pricing|download|dev)(\/|$)/);
    expect(robots().sitemap).toBe("https://example.test/sitemap.xml");
  });
  it("每篇教學都在網站地圖裡，更新日期一致，也有分享圖", () => {
    const pages = new Map(PUBLIC_PAGES.map((p) => [p.path, p.updated]));
    for (const g of GUIDES) {
      expect(pages.get(`/guide/${g.slug}`)).toBe(g.updated);
      expect(fs.existsSync(`public/og/${g.slug}.png`)).toBe(true);
    }
    expect([...pages.keys()].filter((p) => p.startsWith("/guide/"))).toHaveLength(GUIDES.length);
  });
  it("搜尋引用用的爬蟲可以進來，訓練用的不行；noindex 的頁面沒有被擋抓取", () => {
    const rules = robots().rules as { userAgent: string | string[]; allow?: string; disallow?: string }[];
    const blocked = rules.filter((r) => r.disallow === "/").flatMap((r) => r.userAgent);
    for (const b of ["GPTBot", "ClaudeBot", "Google-Extended", "CCBot"]) expect(blocked).toContain(b);
    for (const b of ["OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Claude-SearchBot", "Googlebot", "Bingbot"]) expect(blocked).not.toContain(b);
    expect(rules.find((r) => r.userAgent === "*")).toMatchObject({ allow: "/", disallow: "/api/" });
  });
});
