// 面試官說的話常把問候、過場和題目連在一起（「你好，我們開始吧。你為什麼想來？」）。
// 報告和重練只需要題目本身。
const LEAD = [
  /^(你好|您好|嗨|哈囉)[，,。！!\s]+/,
  /^(謝謝|感謝)(你|您)?[^。！？?]{0,20}[。！]\s*/,
  /^(謝謝|感謝)(你|您)?(今天)?(來面試|撥空前來|過來|參加面試)[，,]\s*/,
  /^(那|那麼|好|好的|OK)?[，,。\s]*(我們)?(現在)?(就)?開始(吧|囉)?[。！，,]\s*/i,
  /^(好|好的|了解|OK)[，,。]\s*/i,
  /^(下一題|接下來)(是)?[：:，,]\s*/,
  // 英文只剝固定的問候與過場，而且標點後面要有空白：Node.js、3.5x 裡的點不是句尾
  /^(hi|hello|hey|good (morning|afternoon))( there| everyone)?[,.!]\s+/i,
  /^(thanks|thank you)( so much| very much)?( for [^.!?,]{0,50})?[.!,]\s+/i,
  /^(great|okay|ok|alright|got it|sounds good|perfect)[,.!]\s+/i,
  /^let'?s (begin|start|get started)[.!]\s+/i,
  /^next question\s*[:：,]\s*/i,
];

export function bareQuestion(text: string): string {
  const original = text.trim();
  let s = original;
  for (let i = 0; i < 8; i++) {
    const before = s;
    for (const r of LEAD) s = s.replace(r, "");
    if (s === before) break;
  }
  // 剝到幾乎沒剩時，寧可保留原句
  if (s.length < 4) return original;
  return s === original ? s : s[0].toUpperCase() + s.slice(1);
}
