"use client";
import { useActionState } from "react";
import { redeemInvite } from "./actions";

export function InviteForm({ next, required }: { next: string; required: boolean }) {
  const [state, action, pending] = useActionState(redeemInvite, { error: null as string | null });
  return (
    <form action={action} className="mt-6 space-y-3">
      <input type="hidden" name="next" value={next} />
      {required && (
        <div>
          <label className="label" htmlFor="code">邀請碼</label>
          <input id="code" name="code" className="field font-mono uppercase tracking-widest" autoComplete="off" required placeholder="例如 ABCD-1234" />
        </div>
      )}
      {state.error && (
        <p role="alert" className="text-sm text-rust">
          {state.error}
        </p>
      )}
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "建立中…" : "建立帳號"}
      </button>
    </form>
  );
}
