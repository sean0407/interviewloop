import { notFound } from "next/navigation";
import { Showcase } from "./Showcase";

export const metadata = { title: "元件總覽", robots: { index: false } };

/** 一頁看完所有共用元件和它們的狀態。只在開發環境存在，正式版回 404。 */
export default function DevUi() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Showcase />;
}
