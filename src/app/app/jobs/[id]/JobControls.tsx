"use client";
import { useState, useTransition } from "react";
import { attempt } from "@/components/attempt";
import { ConfirmButton } from "@/components/ConfirmButton";
import { deleteJob, generateBankAction, reanalyzeAction, updateResumeText } from "../actions";

const OFFLINE = "連線中斷，沒有完成。請確認網路後再按一次。";

export function GenerateBankButton({ jobId, hasBank, generating }: { jobId: string; hasBank: boolean; generating: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const run = () => start(async () => setMsg((await attempt(() => generateBankAction(jobId), OFFLINE)).error));
  return (
    <>
      {hasBank ? (
        <ConfirmButton className="link" danger={false} title="重新出題？" detail="還沒定稿的題目會換掉，已定稿的會留著。" yes="重新出題" onConfirm={run} disabled={pending} testId="generate-bank">
          {pending ? "出題中…" : "重新出題"}
        </ConfirmButton>
      ) : (
        <button className="btn btn-hi" disabled={pending} aria-busy={pending} data-testid="generate-bank" onClick={run}>
          {pending ? "出題中…" : "幫我出題"}
        </button>
      )}
      <p role="status" className="empty:hidden">{!pending && generating ? "上一次的出題還沒完成，稍後重新整理就會看到。" : ""}</p>
      {msg && <p className="mt-2 text-bad" role="alert">{msg}</p>}
    </>
  );
}

export function ReanalyzeButton({ jobId }: { jobId: string }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button
        className="btn"
        disabled={pending}
        aria-busy={pending}
        onClick={() =>
          start(async () => setErr((await attempt(() => reanalyzeAction(jobId), OFFLINE)).error))
        }
      >
        {pending ? "比對中…" : "比對履歷和職缺"}
      </button>
      {err && <p className="mt-2 text-bad" role="alert">{err}</p>}
    </>
  );
}

export function ResumeEditor({ resumeId, jobId, text }: { resumeId: string; jobId: string; text: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(text);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  if (!open)
    return (
      <button className="link mt-2" onClick={() => { setValue(text); setOpen(true); }}>
        修正履歷文字
      </button>
    );
  return (
    <div className="mt-4">
      <label className="label" htmlFor="resume-text">履歷文字</label>
      <textarea id="resume-text" className="field" rows={12} value={value} onChange={(e) => setValue(e.target.value)} />
      {err && <p className="mt-2 text-bad" role="alert">{err}</p>}
      <div className="mt-3 flex flex-wrap gap-3">
        <button
          className="btn"
          disabled={pending || value === text}
          aria-busy={pending}
          onClick={() =>
            start(async () => {
              const r = await attempt(() => updateResumeText(resumeId, jobId, value), OFFLINE);
              setErr(r.error);
              if (!r.error) setOpen(false);
            })
          }
        >
          {pending ? "重新讀取中…" : "儲存並重新讀取"}
        </button>
        <button className="btn btn-line" disabled={pending} onClick={() => setOpen(false)}>取消</button>
      </div>
    </div>
  );
}

export function DeleteJobButton({ jobId }: { jobId: string }) {
  return (
    <ConfirmButton title="刪除這個職缺？" detail="題目、答案、所有面試紀錄、報告和錄音會一起刪除，只用在這個職缺的履歷也會刪除，無法復原。" yes="全部刪除" pendingText="刪除中…" testId="delete-job" onConfirm={() => deleteJob(jobId)}>
      刪除這個職缺
    </ConfirmButton>
  );
}
