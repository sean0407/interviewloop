// 公開頁的網址與搜尋設定。只有列在 PUBLIC_PAGES 的頁面可以被搜尋引擎收錄。
import type { Metadata } from "next";
import { BRAND } from "@/config/brand";

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3100").replace(/\/$/, "");
}

/** 只有正式網址可以被收錄；本機、測試站與預覽網址整站不收錄。上線時設 SITE_INDEXABLE=1 */
export function indexable(): boolean {
  return process.env.SITE_INDEXABLE === "1";
}

/** 網站地圖列出的頁面與內容最後修改日（只在內容真的改過時更新） */
export const PUBLIC_PAGES: { path: string; updated: string }[] = [
  { path: "/", updated: "2026-12-23" },
  { path: "/guide", updated: "2026-12-23" },
  { path: "/guide/ai-in-interviews", updated: "2026-12-23" },
  { path: "/guide/backend-engineer-questions", updated: "2026-12-23" },
  { path: "/guide/english-interview", updated: "2026-12-23" },
  { path: "/guide/mock-interview", updated: "2026-12-23" },
  { path: "/guide/recording-and-privacy", updated: "2026-12-23" },
  { path: "/privacy", updated: "2026-12-23" },
  { path: "/terms", updated: "2026-12-23" },
];

export function publicPage(path: string, title: string | undefined, description: string, image = "home"): Metadata {
  const ok = indexable() && PUBLIC_PAGES.some((p) => p.path === path);
  return {
    ...(title ? { title } : {}),
    description,
    alternates: { canonical: path },
    robots: { index: ok, follow: ok },
    openGraph: { type: "website", locale: "zh_TW", siteName: BRAND.name, url: path, title: title ?? `${BRAND.name}｜${BRAND.tagline}`, description, images: [{ url: `/og/${image}.png`, width: 1200, height: 630, alt: title ?? BRAND.name }] },
    twitter: { card: "summary_large_image" },
  };
}
