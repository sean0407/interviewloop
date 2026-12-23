"use client";
// 按下去就有反應的連結與按鈕：換頁或送出還沒完成前，文字變淡並標示忙碌。
import Link, { useLinkStatus } from "next/link";
import { useFormStatus } from "react-dom";

function Inner({ children }: { children: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return <span className={`transition-opacity ${pending ? "opacity-50" : ""}`}>{children}</span>;
}

export function LinkButton({ children, ...p }: React.ComponentProps<typeof Link>) {
  return (
    <Link {...p}>
      <Inner>{children}</Inner>
    </Link>
  );
}

/** 表單送出鈕：送出中保持寬度、不能重複按 */
export function SubmitButton({ children, className = "btn", ...p }: React.ComponentProps<"button">) {
  const { pending } = useFormStatus();
  return (
    <button {...p} className={className} disabled={p.disabled || pending} aria-busy={pending}>
      <span className={`transition-opacity ${pending ? "opacity-50" : ""}`}>{children}</span>
    </button>
  );
}
