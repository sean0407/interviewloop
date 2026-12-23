import Link from "next/link";
import { Message } from "@/components/Message";

export const metadata = { title: "找不到這一頁" };

export default function NotFound() {
  return (
    <Message title="這一頁不在了。" testId="not-found">
      <Link href="/app" className="btn btn-hi">看我的面試</Link>
      <Link href="/" className="btn btn-line">回首頁</Link>
    </Message>
  );
}
