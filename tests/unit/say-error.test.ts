import { describe, expect, it, vi } from "vitest";
import { sayError, UserError } from "@/core/say-error";

describe("給使用者看的錯誤", () => {
  it("只有自己丟的句子照樣顯示；其他服務的訊息不管中文英文都不顯示", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const next = "沒有儲存成功，請再試一次。";
    expect(sayError(new UserError("讀不到這個檔案，請改用貼上文字。"), next)).toBe("讀不到這個檔案，請改用貼上文字。");
    for (const m of ['new row violates row-level security policy for table "jobs"', "模型回傳的格式不對（stop_reason=max_tokens）", "儲存失敗，資料表 profiles 的 user_id 欄位發生衝突", ""]) {
      expect(sayError({ message: m }, next)).toBe(next);
      expect(sayError(new Error(m), next)).toBe(next);
    }
    expect(sayError(undefined, next)).toBe(next);
    expect(log).toHaveBeenCalled(); // 原文留在伺服器紀錄
    log.mockRestore();
  });
});
