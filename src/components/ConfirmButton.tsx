"use client";
// 會刪掉東西或結束場次的按鈕：先從底部滑出一張面板，講清楚會發生什麼，再按一次才執行。
import { useState, useTransition } from "react";
import { attempt } from "./attempt";
import { Sheet } from "./Sheet";

export function ConfirmButton({
  children,
  title,
  detail,
  yes,
  pendingText = "處理中…",
  danger = true,
  onConfirm,
  className = "btn btn-danger",
  disabled,
  testId,
}: {
  children: React.ReactNode;
  title: string;
  detail?: string;
  yes: string;
  pendingText?: string;
  danger?: boolean;
  /** 回傳 error 時，在按鈕下面說明 */
  onConfirm: () => Promise<{ error: string | null } | void> | void;
  className?: string;
  disabled?: boolean;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled || pending} aria-busy={pending} data-testid={testId} onClick={() => setOpen(true)}>
        {pending ? pendingText : children}
      </button>
      {err && !pending && <p className="mt-2 text-bad" role="alert">{err}</p>}
      <Sheet open={open} onClose={() => setOpen(false)} label={title} closeText="取消" focusClose={danger}>
        <h2 className="display text-xl">{title}</h2>
        {detail && <p className="mt-2">{detail}</p>}
        <button
          type="button"
          className={`btn mt-5 w-full ${danger ? "btn-danger" : "btn-hi"}`}
          data-testid="confirm-yes"
          onClick={() => {
            setOpen(false);
            start(async () => {
              const r = await attempt(async () => (await onConfirm()) ?? { error: null }, "連線中斷，沒有完成。請確認網路後再按一次。");
              setErr(r.error);
            });
          }}
        >
          {yes}
        </button>
      </Sheet>
    </>
  );
}
