// 還沒送到伺服器的內容，先放在這個瀏覽器分頁裡（關掉分頁或登出就清掉）。
const NEW_JOB = "il-new-job:";
const ANSWER = "il-answer:";
export type AnswerText = { draft: string; points: string };
/** base：開始改時伺服器上的內容，用來判斷別處有沒有存過更新的版本 */
export type AnswerDraft = AnswerText & { base: AnswerText };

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
  forget: (userId: string) => sessionStorage.removeItem(NEW_JOB + userId),
};

const norm = (p: string) => p.split("\n").map((x) => x.trim()).filter(Boolean).join("\n");
export const sameAnswer = (a: AnswerText, b: AnswerText) => a.draft === b.draft && norm(a.points) === norm(b.points);

export const answerDraft = {
  read: (id: string) => read<AnswerDraft>(ANSWER + id),
  write: (id: string, v: AnswerText, base: AnswerText) => write(ANSWER + id, { draft: v.draft, points: v.points, base }),
  /** 存好了：內容相同就清掉；儲存途中又改過的留著，改以剛存好的版本為準 */
  saved: (id: string, v: AnswerText) => {
    const now = read<AnswerDraft>(ANSWER + id);
    if (!now) return;
    if (sameAnswer(now, v)) sessionStorage.removeItem(ANSWER + id);
    else write(ANSWER + id, { ...now, base: v });
  },
  /** 沒有東西要存：草稿和已存的內容相同才清。不能改 base，否則還沒選的舊版本之後會蓋掉新版本 */
  settled: (id: string, v: AnswerText) => {
    const now = read<AnswerDraft>(ANSWER + id);
    if (now && sameAnswer(now, v)) sessionStorage.removeItem(ANSWER + id);
  },
  forget: (id: string) => sessionStorage.removeItem(ANSWER + id),
};
