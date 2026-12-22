import type { Metadata, Viewport } from "next";
import "./globals.css";
import { BRAND } from "@/config/brand";

export const metadata: Metadata = {
  title: { default: `${BRAND.name}｜${BRAND.tagline}`, template: `%s｜${BRAND.name}` },
  description: "給中文母語求職者的 AI 面試助手：依履歷與職缺準備題庫、練習模擬面試、正式面試當下即時提示、面試後檢討。",
};

export const viewport: Viewport = { themeColor: "#17202c", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-Hant-TW">
      <body>{children}</body>
    </html>
  );
}
