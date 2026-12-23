import type { Metadata, Viewport } from "next";
import "./globals.css";
import { BRAND } from "@/config/brand";
import { siteUrl } from "@/lib/site";

const description = "給台灣求職者的 AI 面試助手。依履歷和職缺準備題目、練習模擬面試，正式面試時聽到問題就顯示你自己練過的答案。";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: `${BRAND.name}｜${BRAND.tagline}`, template: `%s｜${BRAND.name}` },
  description,
  openGraph: { type: "website", locale: "zh_TW", siteName: BRAND.name, title: `${BRAND.name}｜${BRAND.tagline}`, description },
  twitter: { card: "summary_large_image" },
  // 預設不收錄；要被搜尋到的公開頁各自打開（見 src/lib/site.ts 的 publicPage）
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#ffffff", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-Hant-TW">
      <body>
        <a href="#main" className="skip">跳到主要內容</a>
        {children}
      </body>
    </html>
  );
}
