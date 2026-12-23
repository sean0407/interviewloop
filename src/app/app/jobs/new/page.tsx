import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { NewJobForm } from "./NewJobForm";

export const metadata = { title: "新增職缺" };

export default async function NewJobPage() {
  const { user } = await requireProfile("/app/jobs/new");
  const supabase = await createClient();
  const { data: resumes } = await supabase.from("resumes").select("id,name,created_at").order("created_at", { ascending: false });
  return (
    <main id="main" className="page">
      <h1 className="title">新增職缺</h1>
      <NewJobForm userId={user.id} resumes={resumes ?? []} />
    </main>
  );
}
