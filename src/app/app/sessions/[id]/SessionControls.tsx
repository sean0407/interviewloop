"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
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
  if (ok) return <span className="text-sm text-pine" data-testid="in-bank">已在題庫</span>;
  return (
    <span>
      <button
        className="btn btn-ghost !min-h-8 !px-3 text-xs"
        disabled={pending}
        data-testid="add-to-bank"
        onClick={() =>
          start(async () => {
            const r = await addAskedToBank(sessionId, question);
            if (r.error) setErr(r.error);
            else setOk(true);
          })
        }
      >
        加入題庫
      </button>
      {err && <span className="ml-2 text-xs text-rust">{err}</span>}
    </span>
  );
}

export function DeleteSession({ sessionId }: { sessionId: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      className="btn btn-danger"
      disabled={pending}
      data-testid="delete-session"
      onClick={() => {
        if (confirm("刪除這一場的逐字稿、提示紀錄、報告與錄音？刪除後無法復原。")) start(() => deleteSession(sessionId));
      }}
    >
      {pending ? "刪除中…" : "刪除這一場紀錄"}
    </button>
  );
}

export function PrintButton() {
  return (
    <button className="btn btn-ghost" onClick={() => window.print()}>
      列印或存成 PDF
    </button>
  );
}

export function Feedback({ sessionId, value }: { sessionId: string; value: boolean | null }) {
  const [v, setV] = useState(value);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">這場的提示有幫助嗎？</span>
      {[true, false].map((b) => (
        <button
          key={String(b)}
          className={`btn !min-h-8 whitespace-nowrap !px-3 text-xs ${v === b ? "btn-primary" : "btn-ghost"}`}
          onClick={async () => {
            setV(b);
            await sessionFeedback(sessionId, b);
          }}
        >
          {b ? "有幫助" : "沒幫助"}
        </button>
      ))}
    </div>
  );
}
