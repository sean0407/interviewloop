import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { NewJobForm } from "./NewJobForm";

export const metadata = { title: "新增目標職缺" };

export default async function NewJobPage() {
  const supabase = await createClient();
  const { data: resumes } = await supabase.from("resumes").select("id,name,created_at").order("created_at", { ascending: false });
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <Link href="/app" className="text-sm text-muted hover:text-ink">← 目標職缺</Link>
      <p className="folio mt-6">New dossier</p>
      <h1 className="serif text-3xl font-bold">新增目標職缺</h1>
      <p className="mt-2 text-ink-2">每個職缺各自管理履歷版本、職缺描述、題庫與場次紀錄。</p>
      <NewJobForm resumes={resumes ?? []} />
    </main>
  );
}
