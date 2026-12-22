import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/server/admin";
import { loadPlans } from "@/server/plans";
import { mockRemainingSeconds } from "@/core/quota";
import { MockClient, type ResumeState } from "./MockClient";

export const metadata = { title: "模擬面試" };

export default async function MockPage(props: PageProps<"/app/jobs/[id]/mock">) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const { profile } = await requireProfile(`/app/jobs/${id}/mock`);
  const supabase = await createClient();
  const { data: job } = await supabase.from("jobs").select("id,company,title,language").eq("id", id).maybeSingle();
  if (!job) notFound();
  const plans = await loadPlans(adminClient());
  const plan = plans[profile.plan_id] ?? plans.free;
  const remaining = mockRemainingSeconds(profile, plan);
  const caps = [plan.mock_session_max_minutes, remaining != null ? Math.floor(remaining / 60) : null].filter((x): x is number => x != null);
  const maxMinutes = caps.length ? Math.min(...caps) : 30;

  // 斷線或關掉分頁後 5 分鐘內可以回到同一場
  const { data: active } = await supabase
    .from("sessions")
    .select("id,mode,config,started_at,last_active_at")
    .eq("job_id", id)
    .eq("kind", "mock")
    .eq("status", "active")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  let resume: ResumeState | null = null;
  if (active) {
    const { data: segs } = await supabase.from("transcript_segments").select("seq,speaker,text").eq("session_id", active.id).order("seq");
    resume = { sessionId: active.id, mode: active.mode, config: active.config, startedAt: active.started_at, lastActiveAt: active.last_active_at, transcript: segs ?? [] };
  }
  const retry = typeof sp.retry === "string" ? sp.retry.slice(0, 300) : null;
  return (
    <MockClient
      job={{ id: job.id, company: job.company, title: job.title, language: job.language }}
      maxMinutes={maxMinutes}
      retry={retry}
      resume={resume}
      zhAssist={profile.settings?.zh_assist ?? true}
      displayMode={profile.settings?.display_mode ?? "points"}
      saveOwnAudio={profile.settings?.save_own_audio === true}
    />
  );
}
