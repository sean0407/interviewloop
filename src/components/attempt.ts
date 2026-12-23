// 呼叫伺服器動作：斷線或伺服器出錯時回傳一句話，讓畫面留在原地，不會整頁換成錯誤頁、把打好的內容弄丟。
import { unstable_rethrow } from "next/navigation";

export async function attempt<T extends { error: string | null }>(run: () => Promise<T>, fallback: string): Promise<T | { error: string }> {
  try {
    return await run();
  } catch (e) {
    unstable_rethrow(e); // 轉頁也是用丟出的方式，要放行
    return { error: fallback };
  }
}
