"use client";
import { useActionState } from "react";
import { redeemInvite } from "./actions";

export function InviteForm({ next, required }: { next: string; required: boolean }) {
  const [state, action, pending] = useActionState(redeemInvite, { error: null, code: "" } as { error: string | null; code: string });
  return (
    <form action={action} className="mt-6 space-y-4">
      <input type="hidden" name="next" value={next} />
      {required && (
        <input
          id="code"
          name="code"
          className="field text-center text-2xl font-bold uppercase tracking-widest"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          required
          aria-label="邀請碼"
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? "code-err" : undefined}
          placeholder="IL-XXXX-XXXX"
          defaultValue={state.code} // 輸錯時留著原本的內容，改一個字就能再送
        />
      )}
      {state.error && (
        <p role="alert" id="code-err" className="text-bad">
          {state.error}
        </p>
      )}
      <button className="btn btn-hi w-full" disabled={pending} aria-busy={pending}>
        {pending ? "建立中…" : "建立帳號"}
      </button>
    </form>
  );
}
