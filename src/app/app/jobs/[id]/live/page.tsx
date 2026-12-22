import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { loadPlans } from "@/server/plans";
import { liveRemainingSeconds } from "@/core/quota";
import { LiveClient } from "./LiveClient";

export const metadata = { title: "即時面試協助" };

export default async function LivePage(props: PageProps<"/app/jobs/[id]/live">) {
  const { id } = await props.params;
  const { profile } = await requireProfile(`/app/jobs/${id}/live`);
  const supabase = await createClient();
  const { data: job } = await supabase.from("jobs").select("id,company,title,language").eq("id", id).maybeSingle();
  if (!job) notFound();
  const [{ count: finalized }, plans] = await Promise.all([
    supabase.from("questions").select("id", { count: "exact", head: true }).eq("job_id", id).eq("status", "finalized"),
    loadPlans(adminClient()),
  ]);
  const plan = plans[profile.plan_id] ?? plans.free;
  const s = profile.settings ?? {};
  return (
    <LiveClient
      job={{ id: job.id, company: job.company, title: job.title, language: job.language }}
      finalizedCount={finalized ?? 0}
      remainingSeconds={liveRemainingSeconds(profile, plan)}
      initialSettings={{ displayMode: s.display_mode ?? "points", zhAssist: s.zh_assist ?? true, saveOwnAudio: s.save_own_audio === true }}
      rulesAccepted={!!profile.live_rules_accepted_at}
    />
  );
}
