import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { loadPlans } from "@/server/plans";
import { liveRemainingSeconds } from "@/core/quota";
import { LiveClient } from "./LiveClient";

export const metadata = { title: "面試中" };

/** 即時伺服器在斷線 5 分鐘後會結束場次；更早的不再提供接回 */
const resumableSince = () => new Date(Date.now() - 5 * 60_000).toISOString();

export default async function LivePage(props: PageProps<"/app/jobs/[id]/live">) {
  const { id } = await props.params;
  const { profile } = await requireProfile(`/app/jobs/${id}/live`);
  const supabase = await createClient();
  const { data: job } = await supabase.from("jobs").select("id,company,title,language").eq("id", id).maybeSingle();
  if (!job) notFound();
  const [{ count: finalized }, plans, { data: active }] = await Promise.all([
    supabase.from("questions").select("id", { count: "exact", head: true }).eq("job_id", id).eq("status", "finalized"),
    loadPlans(adminClient()),
    // 重新整理或不小心關掉分頁：場次還在進行就讓使用者接回去
    supabase.from("sessions").select("id,started_at").eq("job_id", id).eq("kind", "live").eq("status", "active").gte("last_active_at", resumableSince()).order("started_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const plan = plans[profile.plan_id] ?? plans.free;
  const s = profile.settings ?? {};
  return (
    <LiveClient
      job={{ id: job.id, company: job.company, title: job.title, language: job.language }}
      finalizedCount={finalized ?? 0}
      remainingSeconds={liveRemainingSeconds(profile, plan)}
      initialSettings={{ displayMode: s.display_mode ?? "points", zhAssist: s.zh_assist ?? true, saveOwnAudio: s.save_own_audio === true }}
      resume={active ? { sessionId: active.id, startedAt: active.started_at } : null}
      rulesAccepted={!!profile.live_rules_accepted_at}
    />
  );
}
