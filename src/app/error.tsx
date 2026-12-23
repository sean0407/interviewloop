"use client";
import { useEffect } from "react";
import Link from "next/link";
import { Message } from "@/components/Message";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <Message title="這一頁沒有載入成功。" testId="error-page">
      <button className="btn btn-hi" onClick={() => retry()}>再試一次</button>
      <Link href="/app" className="btn btn-line">回到面試</Link>
    </Message>
  );
}
