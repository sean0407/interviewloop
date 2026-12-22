"use client";
import { useState, useTransition } from "react";
import { deleteJob, generateBankAction, updateResumeText } from "../actions";

export function GenerateBankButton({ jobId, hasBank }: { jobId: string; hasBank: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-3">
      {msg && <span className="text-sm text-rust" role="alert">{msg}</span>}
      <button
        className={`btn ${hasBank ? "btn-ghost" : "btn-brass"}`}
        disabled={pending}
        data-testid="generate-bank"
        onClick={() =>
          start(async () => {
            if (hasBank && !confirm("重新產生會取代所有未定稿的題目（定稿的題目會保留），確定嗎？")) return;
            const r = await generateBankAction(jobId);
            setMsg(r.error);
          })
        }
      >
        {pending ? "產生中…" : hasBank ? "重新產生題庫" : "產生題庫與擬答"}
      </button>
    </div>
  );
}

export function ResumeEditor({ resumeId, jobId, text }: { resumeId: string; jobId: string; text: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(text);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  if (!open)
    return (
      <button className="mt-4 text-sm text-brass underline-offset-4 hover:underline" onClick={() => setOpen(true)}>
        解析有誤？修正履歷文字
      </button>
    );
  return (
    <div className="mt-4">
      <label className="label" htmlFor="resume-text">履歷文字（修正後會重新解析）</label>
      <textarea id="resume-text" className="field font-mono text-xs" rows={12} value={value} onChange={(e) => setValue(e.target.value)} />
      {err && <p className="text-sm text-rust">{err}</p>}
      <div className="mt-2 flex gap-2">
        <button
          className="btn btn-primary !min-h-9 text-sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await updateResumeText(resumeId, jobId, value);
              setErr(r.error);
              if (!r.error) setOpen(false);
            })
          }
        >
          {pending ? "解析中…" : "儲存並重新解析"}
        </button>
        <button className="btn btn-ghost !min-h-9 text-sm" onClick={() => setOpen(false)}>取消</button>
      </div>
    </div>
  );
}

export function DeleteJobButton({ jobId }: { jobId: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      className="btn btn-danger w-full"
      disabled={pending}
      data-testid="delete-job"
      onClick={() => {
        if (!confirm("刪除這個目標職缺，以及它的題庫、所有場次、逐字稿、報告與錄音？刪除後無法復原。")) return;
        start(() => deleteJob(jobId));
      }}
    >
      {pending ? "刪除中…" : "刪除整個目標職缺"}
    </button>
  );
}
