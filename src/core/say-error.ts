// 給使用者看的錯誤。只有我們自己用 UserError 丟出的句子會照樣顯示；
// 資料庫、AI 或瀏覽器丟出的訊息一律換成呼叫端給的下一步，不靠內容猜是誰寫的。
export class UserError extends Error {}

export function sayError(e: unknown, fallback: string): string {
  if (e instanceof UserError) return e.message;
  const m = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String(e.message) : "";
  if (m) console.error(m);
  return fallback;
}
