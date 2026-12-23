// 還沒送到伺服器的內容，先放在這個瀏覽器分頁裡（關掉分頁或登出就清掉）。
const SENT = "il-new-job-sent";
const NEW_JOB = "il-new-job:";
const ANSWER = "il-answer:";
export type AnswerDraft = { draft: string; points: string };

function read<T>(key: string): T | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}
function write(key: string, v: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(v));
  } catch {
    // 空間不足時不記，不影響填寫
  }
}

export const newJobDraft = {
  read: (userId: string) => read<Record<string, string>>(NEW_JOB + userId),
  write: (userId: string, v: Record<string, string>) => write(NEW_JOB + userId, v),
  /** 送出時記下，建立成功轉到職缺頁才清；送出失敗就取消這個記號 */
  sent: (yes: boolean) => (yes ? write(SENT, 1) : sessionStorage.removeItem(SENT)),
};
export function forgetNewJob() {
  if (!read(SENT)) return;
  for (const k of Object.keys(sessionStorage)) if (k.startsWith(NEW_JOB)) sessionStorage.removeItem(k);
  sessionStorage.removeItem(SENT);
}

export const answerDraft = {
  read: (id: string) => read<AnswerDraft>(ANSWER + id),
  write: (id: string, v: AnswerDraft) => write(ANSWER + id, v),
  /** 只清掉和已儲存內容相同的那一份；儲存途中又改過的留著 */
  saved: (id: string, v: AnswerDraft) => {
    const now = read<AnswerDraft>(ANSWER + id);
    if (now && now.draft === v.draft && now.points === v.points) sessionStorage.removeItem(ANSWER + id);
  },
  forget: (id: string) => sessionStorage.removeItem(ANSWER + id),
};
