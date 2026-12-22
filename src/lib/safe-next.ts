/** 登入後要回到的站內路徑。只接受站內絕對路徑，擋掉 //evil.com、/\evil.com 這類會跳到外站的寫法。 */
export function safeNext(value: unknown, fallback = "/app"): string {
  if (typeof value !== "string") return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\r\n\t]/.test(value)) return fallback;
  return value;
}
