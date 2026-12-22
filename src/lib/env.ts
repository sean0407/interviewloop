// 環境變數集中在這裡讀取。金鑰類的變數只在伺服器端使用。

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`環境變數 ${name} 未設定（請參考 .env.example）`);
  return v;
}

export const env = {
  supabaseUrl: () => req("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () => req("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  serviceRoleKey: () => req("SUPABASE_SERVICE_ROLE_KEY"),
  siteUrl: () => process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3100",
  /** 測試登入只在非正式建置、且明確開啟時存在 */
  testLoginEnabled: () => process.env.NODE_ENV !== "production" && process.env.ENABLE_TEST_LOGIN === "1",
  adminEmails: () =>
    (process.env.ADMIN_EMAILS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  viewerSecret: () => req("VIEWER_TOKEN_SECRET"),
  cronSecret: () => process.env.CRON_SECRET || "",
};
