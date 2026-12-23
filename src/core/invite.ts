// 邀請碼被拒絕的原因，換成使用者看得懂、知道下一步的句子。
export type InviteRow = { disabled: boolean; expires_at: string | null; uses: number; max_uses: number };

export function inviteProblem(row: InviteRow | null, now: Date): "unknown" | "disabled" | "expired" | "used_up" {
  if (!row) return "unknown";
  if (row.disabled) return "disabled";
  if (row.expires_at && new Date(row.expires_at) < now) return "expired";
  return "used_up";
}

const ASK = "請向邀請你的人要一組新的。";
export const INVITE_MESSAGES: Record<string, string> = {
  unknown: "邀請碼無效。請對照收到的訊息，看有沒有打錯。",
  disabled: `邀請碼無效，這一組已經停用。${ASK}`,
  expired: `邀請碼無效，這一組已經過期。${ASK}`,
  used_up: `邀請碼無效，這一組已經用完。${ASK}`,
  not_logged_in: "登入已經失效，請重新登入。",
  too_many: "試太多次了，請 10 分鐘後再試。",
};
