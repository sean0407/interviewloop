"use client";
import { useActionState, useState } from "react";
import { createJob } from "../actions";
import { T } from "@/copy/zh";

const MAX = 10 * 1024 * 1024;

export function NewJobForm({ resumes }: { resumes: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState(createJob, { error: null as string | null });
  const [mode, setMode] = useState<"upload" | "paste" | "existing">(resumes.length ? "existing" : "upload");
  const [fileErr, setFileErr] = useState<string | null>(null);
  return (
    <form action={action} className="panel mt-8 space-y-6 p-6">
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className="label" htmlFor="company">公司</label>
          <input id="company" name="company" className="field" required maxLength={100} />
        </div>
        <div>
          <label className="label" htmlFor="title">職稱</label>
          <input id="title" name="title" className="field" required maxLength={100} />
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
        <div>
          <label className="label" htmlFor="interview_date">面試日期（選填）</label>
          <input id="interview_date" name="interview_date" type="date" className="field" />
        </div>
      </div>

      <fieldset className="rule pt-5">
        <legend className="label">履歷</legend>
        <div className="mb-3 flex flex-wrap gap-2 text-sm" role="radiogroup" aria-label="履歷來源">
          {resumes.length > 0 && (
            <button type="button" role="radio" aria-checked={mode === "existing"} onClick={() => setMode("existing")} className={`btn ${mode === "existing" ? "btn-primary" : "btn-ghost"} !min-h-9`}>
              用已上傳的履歷
            </button>
          )}
          <button type="button" role="radio" aria-checked={mode === "upload"} onClick={() => setMode("upload")} className={`btn ${mode === "upload" ? "btn-primary" : "btn-ghost"} !min-h-9`}>
            上傳檔案
          </button>
          <button type="button" role="radio" aria-checked={mode === "paste"} onClick={() => setMode("paste")} className={`btn ${mode === "paste" ? "btn-primary" : "btn-ghost"} !min-h-9`}>
            貼上文字
          </button>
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
          <div>
            <input
              name="resume_file"
              type="file"
              accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
              className="field"
              aria-label="履歷檔案"
              onChange={(e) => {
                const f = e.target.files?.[0];
                setFileErr(f && f.size > MAX ? `檔案 ${(f.size / 1024 / 1024).toFixed(1)} MB，超過 10 MB 上限。請壓縮或改用貼上文字。` : null);
              }}
            />
            <p className="mt-1 text-xs text-muted">支援 PDF、DOCX、純文字，上限 10 MB。</p>
            {fileErr && <p role="alert" className="mt-1 text-sm text-rust">{fileErr}</p>}
          </div>
        )}
        {mode === "paste" && <textarea name="resume_text" rows={10} className="field font-mono text-sm" placeholder="把履歷內容貼在這裡" aria-label="履歷文字" />}
      </fieldset>

      <div className="rule pt-5">
        <label className="label" htmlFor="jd_text">職缺描述（JD）</label>
        <textarea id="jd_text" name="jd_text" rows={10} className="field text-sm" required placeholder="貼上職缺頁面的工作內容、必要條件與加分條件" />
      </div>
      <div>
        <label className="label" htmlFor="notes">備註（選填）</label>
        <input id="notes" name="notes" className="field" maxLength={500} />
      </div>

      {state.error && <p role="alert" className="text-sm text-rust">{state.error}</p>}
      <div className="flex justify-end">
        <button className="btn btn-primary" disabled={pending || !!fileErr}>
          {pending ? "解析中…" : "建立並解析"}
        </button>
      </div>
    </form>
  );
}
