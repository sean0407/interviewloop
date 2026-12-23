"use client";
import { arrows } from "@/components/arrows";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { createJob } from "../actions";
import { T } from "@/copy/zh";
import { attempt } from "@/components/attempt";
import { newJobDraft } from "@/lib/drafts";

const MAX = 10 * 1024 * 1024;
type Mode = "upload" | "paste" | "existing";
const MODE: Record<Mode, string> = { existing: "用上次的履歷", upload: "上傳檔案", paste: "貼上文字" };

export function NewJobForm({ resumes, userId }: { resumes: { id: string; name: string }[]; userId: string }) {
  const [state, action, pending] = useActionState(
    async (prev: { error: string | null; jobId?: string }, data: FormData) => attempt<{ error: string | null; jobId?: string }>(() => createJob(prev, data), "連線中斷，還沒建立。請確認網路後再按一次。"),
    { error: null },
  );
  const router = useRouter();
  const created = "jobId" in state ? state.jobId : undefined;
  const busy = pending || !!created; // 建立好了、還在轉頁時也不能再送一次
  const [mode, setMode] = useState<Mode>(resumes.length ? "existing" : "upload");
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const tooBig = file && file.size > MAX ? `這個檔案 ${(file.size / 1024 / 1024).toFixed(1)} MB，上限是 10 MB。請壓縮，或改用貼上文字。` : null;

  // 填到一半離開或重新整理，回來時內容還在（只存在這個分頁、只給同一個帳號；檔案要重新選）
  useEffect(() => {
    const saved = newJobDraft.read(userId);
    if (!saved) return;
    const fill = () => {
      for (const [k, v] of Object.entries(saved)) {
        const el = form.current?.elements.namedItem(k);
        if ((el instanceof HTMLInputElement && !["hidden", "file", "radio"].includes(el.type)) || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) el.value = v;
      }
    };
    const id = requestAnimationFrame(() => {
      if (saved.resume_mode === "paste" || saved.resume_mode === "upload" || (saved.resume_mode === "existing" && resumes.length)) setMode(saved.resume_mode as Mode);
      requestAnimationFrame(fill); // 等履歷欄位依選項換好再填
    });
    return () => cancelAnimationFrame(id);
  }, [resumes.length, userId]);
  useEffect(() => {
    if (!created) return;
    newJobDraft.forget(userId);
    router.push(`/app/jobs/${created}`);
  }, [created, userId, router]);
  function remember() {
    const now = Object.fromEntries([...new FormData(form.current!)].filter((e): e is [string, string] => typeof e[1] === "string"));
    newJobDraft.write(userId, { ...newJobDraft.read(userId), ...now });
  }

  return (
    <form
      ref={form}
      className="mt-8 grid gap-x-12 gap-y-8 lg:grid-cols-2"
      method="post" // 程式還沒載完就按送出時，內容不會跑到網址上
      onInput={remember}
      onSubmit={(e) => {
        // 自己送出：用 form 的 action 屬性時，送出後瀏覽器會清空所有欄位，出錯就得全部重填
        e.preventDefault();
        if (busy || tooBig) return;
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <div className="grid content-start gap-5 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="company">公司</label>
          <input id="company" name="company" className="field" required maxLength={100} autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="title">職稱</label>
          <input id="title" name="title" className="field" required maxLength={100} autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="category">職務類別</label>
          <select id="category" name="category" className="field" defaultValue="tech">
            {Object.entries(T.category).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="language">面試語言</label>
          <select id="language" name="language" className="field" defaultValue="zh">
            <option value="zh">中文</option>
            <option value="en">英文</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="interview_date">面試日期（選填）</label>
          <input id="interview_date" name="interview_date" type="date" className="field" />
        </div>

        <fieldset className="min-w-0 sm:col-span-2">
          <legend className="label">履歷</legend>
          <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" onKeyDown={arrows} aria-label="履歷來源">
            {(Object.keys(MODE) as Mode[]).filter((m) => m !== "existing" || resumes.length).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => { if (m !== mode) setFile(null); setMode(m); requestAnimationFrame(remember); }} className="choice">
                {MODE[m]}
              </button>
            ))}
          </div>
          <input type="hidden" name="resume_mode" value={mode} />
          {mode === "existing" && (
            <select name="resume_id" className="field" aria-label="選擇履歷">
              {resumes.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          )}
          {mode === "upload" && (
            <label
              className={`flex min-h-32 cursor-pointer flex-col items-center justify-center gap-1 border-2 border-dashed border-ink p-4 text-center transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-3 ${over ? "bg-hi" : file ? "bg-paper-2" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                if (!e.dataTransfer.files.length || !fileInput.current) return;
                fileInput.current.files = e.dataTransfer.files;
                setFile(e.dataTransfer.files[0]);
              }}
            >
              <span className="font-bold">{file ? file.name : "選擇檔案，或拖到這裡"}</span>
              <span className="text-muted">{file ? "按一下換檔案" : "PDF、Word、純文字，10 MB 以內"}</span>
              <input
                ref={fileInput}
                name="resume_file"
                type="file"
                accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                className="sr-only"
                aria-label="履歷檔案"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
          )}
          {tooBig && mode === "upload" && <p role="alert" className="mt-2 text-bad">{tooBig}</p>}
          {mode === "paste" && <textarea name="resume_text" rows={8} className="field" aria-label="履歷文字" />}
        </fieldset>
      </div>

      <div className="flex flex-col">
        <label className="label" htmlFor="jd_text">職缺描述（JD）</label>
        <textarea id="jd_text" name="jd_text" rows={12} className="field flex-1" required minLength={10} maxLength={20000} placeholder="把職缺頁面整段貼上來" />
      </div>

      <div className="lg:col-span-2">
        {state.error && !pending && <p role="alert" className="note note-bad mb-4">{state.error}</p>}
        <button className="btn btn-hi w-full sm:w-auto" disabled={busy || !!(tooBig && mode === "upload")} aria-busy={busy}>
          {busy ? "正在讀履歷和職缺…" : "建立職缺"}
        </button>
        <span role="status" className="mt-3 block empty:hidden">{busy ? "需要一點時間，請留在這一頁。" : ""}</span>
      </div>
    </form>
  );
}
