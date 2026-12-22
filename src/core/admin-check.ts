// 管理者判斷（純函式，方便測試）。
// 只比對信箱不夠：如果正式環境允許用 email／密碼註冊，任何人都能用管理者的信箱註冊一個帳號。
// 所以還要求：信箱已驗證，而且是 Google 登入（或本機開發的測試登入帳號）。
export type AdminCandidate = {
  email?: string | null;
  email_confirmed_at?: string | null;
  app_metadata?: { provider?: string; providers?: string[] } | null;
  identities?: { provider: string }[] | null;
};

export function isAdminUser(user: AdminCandidate | null | undefined, adminEmails: string[], testLoginEnabled: boolean): boolean {
  const email = user?.email?.toLowerCase();
  if (!user || !email || !adminEmails.includes(email)) return false;
  if (!user.email_confirmed_at) return false;
  const providers = new Set<string>([...(user.app_metadata?.providers ?? []), ...(user.app_metadata?.provider ? [user.app_metadata.provider] : []), ...(user.identities ?? []).map((i) => i.provider)]);
  if (providers.has("google")) return true;
  // 本機開發與自動測試：測試登入只在非正式建置且明確開啟時存在，而且只接受虛構網域
  return testLoginEnabled && email.endsWith("@example.test");
}
