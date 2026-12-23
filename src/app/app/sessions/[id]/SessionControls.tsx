"use client";
import { arrows } from "@/components/arrows";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ConfirmButton } from "@/components/ConfirmButton";
import { addAskedToBank, deleteSession, sessionFeedback } from "../actions";

export function ReportPoller({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const iv = setInterval(() => router.refresh(), 2000);
    return () => clearInterval(iv);
  }, [active, router]);
  return null;
}

export function AddToBank({ sessionId, question, done }: { sessionId: string; question: string; done: boolean }) {
  const [pending, start] = useTransition();
  const [ok, setOk] = useState(done);
  const [err, setErr] = useState<string | null>(null);
  if (ok) return <span className="shrink-0 font-bold text-good" data-testid="in-bank">已在題目裡</span>;
  return (
    <span className="shrink-0">
      <button
        className="btn btn-line btn-sm"
        disabled={pending}
        aria-busy={pending}
        data-testid="add-to-bank"
        onClick={() =>
          start(async () => {
            const r = await addAskedToBank(sessionId, question);
            if (r.error) setErr(r.error);
            else setOk(true);
          })
        }
      >
        加入題目
      </button>
      {err && <span className="ml-2 text-bad" role="alert">{err}</span>}
    </span>
  );
}

export function DeleteSession({ sessionId }: { sessionId: string }) {
  return (
    <ConfirmButton title="刪除這場紀錄？" detail="逐字稿、提示、報告和錄音都會刪除，無法復原。" yes="刪除" pendingText="刪除中…" testId="delete-session" onConfirm={() => deleteSession(sessionId)}>
      刪除這場紀錄
    </ConfirmButton>
  );
}

export function PrintButton() {
  // 列印或存成 PDF 時把收起來的內容都打開，印完再收回去
  useEffect(() => {
    let opened: HTMLDetailsElement[] = [];
    const before = () => {
      opened = [...document.querySelectorAll<HTMLDetailsElement>("main details:not([open])")];
      for (const d of opened) d.open = true;
    };
    const after = () => {
      for (const d of opened) d.open = false;
      opened = [];
    };
    addEventListener("beforeprint", before);
    addEventListener("afterprint", after);
    return () => {
      removeEventListener("beforeprint", before);
      removeEventListener("afterprint", after);
    };
  }, []);
  return (
    <button className="btn btn-line" onClick={() => window.print()}>
      列印或存成 PDF
    </button>
  );
}

export function Feedback({ sessionId, value }: { sessionId: string; value: boolean | null }) {
  const [v, setV] = useState(value);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span id="fb" className="font-bold">這場的提示有幫助嗎？</span>
      <div className="flex gap-2" role="radiogroup" onKeyDown={arrows} aria-labelledby="fb">
        {[true, false].map((b) => (
          <button
            key={String(b)}
            type="button"
            role="radio"
            aria-checked={v === b}
            className="choice"
            onClick={async () => {
              setV(b);
              await sessionFeedback(sessionId, b);
            }}
          >
            {b ? "有幫助" : "沒幫助"}
          </button>
        ))}
      </div>
    </div>
  );
}
