import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "./supabase/server";
import { env } from "./env";
import { adminClient } from "@/server/admin";
import { loadProfile, type ProfileRow } from "@/server/plans";
import { isAdminUser, type AdminCandidate } from "@/core/admin-check";

export async function getUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
}

export function isAdmin(user: AdminCandidate | null | undefined): boolean {
  return isAdminUser(user, env.adminEmails(), env.testLoginEnabled());
}

/** 需要登入且已完成邀請碼註冊；否則導向登入頁或邀請碼頁 */
export async function requireProfile(next?: string): Promise<{ user: NonNullable<Awaited<ReturnType<typeof getUser>>>; profile: ProfileRow; isAdmin: boolean }> {
  const user = await getUser();
  if (!user) redirect(`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  const profile = await loadProfile(adminClient(), user.id);
  if (!profile) redirect(`/invite${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  return { user, profile, isAdmin: isAdmin(user) };
}

/** 管理頁：ADMIN_EMAILS 指定、信箱已驗證的 Google 帳號（管理者不需要先用邀請碼建立帳號） */
export async function requireAdmin() {
  const user = await getUser();
  if (!user) redirect("/login?next=%2Fadmin");
  if (!isAdmin(user)) redirect("/app?denied=admin");
  return { user };
}

/** 伺服器動作用：不是管理者就丟出錯誤（不能只靠頁面擋） */
export async function assertAdmin() {
  const user = await getUser();
  if (!user || !isAdmin(user)) throw new Error("forbidden");
  return user;
}

/** API 路由用：回傳使用者或 null（不導向） */
export async function apiUser() {
  const user = await getUser();
  if (!user) return null;
  const profile = await loadProfile(adminClient(), user.id);
  if (!profile) return null;
  return { user, profile, isAdmin: isAdmin(user) };
}
