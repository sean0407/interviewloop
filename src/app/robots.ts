import type { MetadataRoute } from "next";
import { indexable, siteUrl } from "@/lib/site";

// 搜尋與引用用的爬蟲可以進來，訓練用的不行（Sean 2026-12-23 決定）。
// 登入、後台等頁面靠 noindex 擋收錄，不寫在這裡：擋了抓取，搜尋引擎就讀不到 noindex。
const TRAINING = ["GPTBot", "ClaudeBot", "anthropic-ai", "Google-Extended", "Applebot-Extended", "CCBot", "Bytespider", "meta-externalagent", "Amazonbot", "cohere-training-data-crawler"];

export const dynamic = "force-dynamic"; // 依執行時的設定決定，不在打包時寫死

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: "/api/" },
      { userAgent: TRAINING, disallow: "/" },
    ],
    ...(indexable() ? { sitemap: `${siteUrl()}/sitemap.xml` } : {}),
  };
}
