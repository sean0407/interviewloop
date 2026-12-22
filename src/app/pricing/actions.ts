"use server";
// 「我要付費」：第一版不收費，按下去只登記候補名單，用來量付費意願。
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth";
import { adminClient } from "@/server/admin";

export async function joinWaitlist(formData: FormData): Promise<void> {
  const user = await getUser();
  if (!user) return;
  const planId = String(formData.get("planId") ?? "");
  const { data: plan } = await adminClient().from("plan_configs").select("id,purchasable").eq("id", planId).maybeSingle();
  if (!plan?.purchasable) return;
  // 以使用者自己的權限寫入（列級安全性只允許寫自己的）；同一方案重複按不會重複登記
  const supabase = await createClient();
  await supabase.from("waitlist").upsert({ user_id: user.id, plan_id: plan.id, note: String(formData.get("reason") ?? "").slice(0, 60) }, { onConflict: "user_id,plan_id", ignoreDuplicates: true });
  revalidatePath("/pricing");
}
