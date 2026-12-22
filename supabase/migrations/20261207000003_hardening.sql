-- 交叉審查後的加固：
-- 1. 用量帳本：額度、7 天場次數、每日分鐘、當月花費改讀使用者碰不到的帳本，刪除場次或職缺不會重置。
-- 2. 只有完成邀請碼註冊的會員能寫入自己的資料；建立與刪除職缺、刪除場次改由伺服器執行（連帶刪除檔案）。
-- 3. 每人每種場次同時只能有一場進行中；計時與用量累加改成原子操作。
-- 4. 資料庫裡的頻率限制（多台伺服器共用），邀請碼兌換失敗次數上限。
-- 5. 免費方案的擬答與完整報告限制在資料庫與伺服器端執行。
-- 6. 自己的錄音只能由伺服器上傳與刪除（排程與刪除流程掌握所有檔案）。

-- ---------------------------------------------------------------
-- 1. 用量帳本
-- ---------------------------------------------------------------
create table public.session_ledger (
  session_id uuid primary key,
  user_id uuid references auth.users(id) on delete set null,
  kind text not null,
  started_at timestamptz not null,
  billable_seconds int not null default 0,
  est_cost_usd numeric not null default 0,
  usage jsonb not null default '{}'::jsonb,
  deleted_at timestamptz
);
create index session_ledger_user_idx on public.session_ledger(user_id, kind, started_at);
create index session_ledger_started_idx on public.session_ledger(started_at);
alter table public.session_ledger enable row level security;
-- 沒有給使用者的政策：只有伺服器可讀寫。只存用量數字，不存任何內容。

create or replace function public.sessions_to_ledger() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update public.session_ledger set deleted_at = now() where session_id = old.id;
    return old;
  end if;
  insert into public.session_ledger (session_id, user_id, kind, started_at, billable_seconds, est_cost_usd, usage)
  values (new.id, new.user_id, new.kind, new.started_at, new.billable_seconds, new.est_cost_usd, new.usage)
  on conflict (session_id) do update set
    billable_seconds = excluded.billable_seconds,
    est_cost_usd = excluded.est_cost_usd,
    usage = excluded.usage,
    started_at = excluded.started_at;
  return new;
end $$;
revoke all on function public.sessions_to_ledger() from public, anon, authenticated;

create trigger sessions_ledger
  after insert or update of billable_seconds, est_cost_usd, usage, started_at or delete
  on public.sessions for each row execute function public.sessions_to_ledger();

insert into public.session_ledger (session_id, user_id, kind, started_at, billable_seconds, est_cost_usd, usage)
select id, user_id, kind, started_at, billable_seconds, est_cost_usd, usage
from public.sessions
on conflict (session_id) do nothing;

-- 當月估算花費：帳本（含已刪除的場次）＋場次以外的用量
create or replace function public.month_spend_usd(p_at timestamptz default now())
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  with bounds as (
    select date_trunc('month', p_at at time zone 'Asia/Taipei') at time zone 'Asia/Taipei' as s,
           (date_trunc('month', p_at at time zone 'Asia/Taipei') + interval '1 month') at time zone 'Asia/Taipei' as e
  )
  select coalesce((select sum(est_cost_usd) from public.session_ledger, bounds where started_at >= bounds.s and started_at < bounds.e), 0)
       + coalesce((select sum(est_cost_usd) from public.usage_events, bounds where created_at >= bounds.s and created_at < bounds.e), 0);
$$;
revoke all on function public.month_spend_usd(timestamptz) from public, anon, authenticated;
grant execute on function public.month_spend_usd(timestamptz) to service_role;

-- 免費方案「完整報告」的使用次數（依方案期間計算，方案變更或到期時重設）
alter table public.profiles add column full_reports_used int not null default 0;
alter table public.sessions add column report_started_at timestamptz;

-- ---------------------------------------------------------------
-- 2. 會員才能寫入；建立與刪除職缺、刪除場次只由伺服器
-- ---------------------------------------------------------------
create or replace function public.is_member() returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from public.profiles where id = (select auth.uid())) $$;
revoke all on function public.is_member() from public, anon;
grant execute on function public.is_member() to authenticated, service_role;

drop policy resumes_own on public.resumes;
create policy resumes_own on public.resumes for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_member()))
  with check (user_id = (select auth.uid()) and (select public.is_member()));

drop policy jobs_own on public.jobs;
create policy jobs_select_own on public.jobs for select to authenticated
  using (user_id = (select auth.uid()));
create policy jobs_update_own on public.jobs for update to authenticated
  using (user_id = (select auth.uid()) and (select public.is_member()))
  with check (user_id = (select auth.uid()) and (select public.is_member()));

drop policy questions_own on public.questions;
create policy questions_own on public.questions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (select public.is_member())
              and exists (select 1 from public.jobs j where j.id = job_id and j.user_id = (select auth.uid())));

drop policy question_variants_own on public.question_variants;
create policy question_variants_own on public.question_variants for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (select public.is_member())
              and exists (select 1 from public.questions q where q.id = question_id and q.user_id = (select auth.uid())));

drop policy sessions_delete_own on public.sessions;

drop policy waitlist_insert_own on public.waitlist;
create policy waitlist_insert_own on public.waitlist for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_member()));

-- 擬答全文：使用者不能直接讀（免費方案只顯示前幾題，由伺服器依方案決定要送哪些）
revoke select on public.questions from authenticated, anon;
grant select (id, user_id, job_id, category, text, why, key_points, pitfalls, missing_facts, confidence, status, origin, embedding, sort, created_at, updated_at)
  on public.questions to authenticated;

-- 儲存桶：履歷由會員上傳與刪除；錄音只由伺服器上傳與刪除，使用者只能讀自己的
drop policy storage_own_select on storage.objects;
drop policy storage_own_insert on storage.objects;
drop policy storage_own_delete on storage.objects;
create policy storage_own_select on storage.objects for select to authenticated
  using (bucket_id in ('resumes','recordings') and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy storage_resume_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.is_member()));
create policy storage_resume_delete on storage.objects for delete to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------
-- 3. 同時一場、原子計時與用量
-- ---------------------------------------------------------------
-- 既有資料若有重複的進行中場次，每人每種只保留最新一場（開始時間相同時以 id 決定）
with ranked as (
  select id, row_number() over (partition by user_id, kind order by started_at desc, id desc) as rn
  from public.sessions where status = 'active'
)
update public.sessions s set status = 'ended', ended_at = now()
from ranked r where r.id = s.id and r.rn > 1;
create unique index sessions_one_active on public.sessions(user_id, kind) where status = 'active';

-- 累加計費秒數；回傳場次目前的狀態（不是 active 就沒有累加）
create or replace function public.tick_session(p_id uuid, p_seconds int)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v text;
begin
  update public.sessions
     -- 主控端斷線（沒有計時）時不更新最後活動時間，被遺忘的場次才會照常結算
     set billable_seconds = billable_seconds + greatest(p_seconds, 0),
         last_active_at = case when p_seconds > 0 then now() else last_active_at end
   where id = p_id and status = 'active'
  returning status into v;
  if v is null then
    select status into v from public.sessions where id = p_id;
  end if;
  return coalesce(v, 'missing');
end $$;
revoke all on function public.tick_session(uuid, int) from public, anon, authenticated;
grant execute on function public.tick_session(uuid, int) to service_role;

-- 場次已從別處結束（網頁的結束按鈕、開了新的一場）後，即時伺服器才結算到的最後一段時間：補記到場次與額度，欠額一併更新
create or replace function public.settle_late_seconds(p_id uuid, p_seconds int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.sessions%rowtype;
  v_rem int;
  v_over int;
begin
  if p_seconds is null or p_seconds <= 0 then
    return;
  end if;
  select * into s from public.sessions where id = p_id and status = 'ended' for update;
  if not found then
    -- 場次已被使用者刪除（刪除時先結算、再刪）：最後一段時間記到帳本與額度（帳本沒有開場時的剩餘額度，不另算欠額）
    if not exists (select 1 from public.sessions where id = p_id) then
      update public.session_ledger set billable_seconds = billable_seconds + p_seconds
       where session_id = p_id and deleted_at is not null
      returning user_id, kind into s.user_id, s.kind;
      if s.user_id is not null then
        perform public.add_usage(s.user_id, s.kind, p_seconds, 0);
      end if;
    end if;
    return;
  end if;
  v_rem := nullif(s.state->>'remaining_at_start', '')::int;
  v_over := case when v_rem is null then 0 else greatest(0, s.billable_seconds + p_seconds - v_rem) end;
  update public.sessions set billable_seconds = billable_seconds + p_seconds, overage_seconds = v_over where id = p_id;
  perform public.add_usage(s.user_id, s.kind, p_seconds, greatest(v_over - s.overage_seconds, 0));
end $$;
revoke all on function public.settle_late_seconds(uuid, int) from public, anon, authenticated;
grant execute on function public.settle_late_seconds(uuid, int) to service_role;

-- 把一批用量接到場次上、加上這批的估算成本（多個程序同時寫也不會互相覆蓋）
create or replace function public.add_session_usage(p_id uuid, p_llm jsonb, p_stt jsonb, p_tts jsonb, p_cost numeric)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.sessions
     set usage = jsonb_build_object(
           'llm', coalesce(usage->'llm', '[]'::jsonb) || coalesce(p_llm, '[]'::jsonb),
           'stt', coalesce(usage->'stt', '[]'::jsonb) || coalesce(p_stt, '[]'::jsonb),
           'tts', coalesce(usage->'tts', '[]'::jsonb) || coalesce(p_tts, '[]'::jsonb)),
         est_cost_usd = est_cost_usd + coalesce(p_cost, 0)
   where id = p_id;
$$;
revoke all on function public.add_session_usage(uuid, jsonb, jsonb, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.add_session_usage(uuid, jsonb, jsonb, jsonb, numeric) to service_role;

-- 完整報告次數（原子累加；回傳累加後的值）
create or replace function public.use_full_report(p_user uuid)
returns int
language sql
security definer
set search_path = ''
as $$
  update public.profiles set full_reports_used = full_reports_used + 1 where id = p_user returning full_reports_used;
$$;
revoke all on function public.use_full_report(uuid) from public, anon, authenticated;
grant execute on function public.use_full_report(uuid) to service_role;

-- 報告產生失敗時退回這次使用的完整報告次數
create or replace function public.refund_full_report(p_user uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles set full_reports_used = greatest(full_reports_used - 1, 0) where id = p_user;
$$;
revoke all on function public.refund_full_report(uuid) from public, anon, authenticated;
grant execute on function public.refund_full_report(uuid) to service_role;

-- ---------------------------------------------------------------
-- 4. 頻率限制（多台伺服器共用）
-- ---------------------------------------------------------------
create table public.rate_limits (
  key text primary key,
  window_start timestamptz not null,
  hits int not null
);
alter table public.rate_limits enable row level security;

-- 記一次嘗試；回傳是否仍在上限內
create or replace function public.rate_hit(p_key text, p_limit int, p_window_sec int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_hits int;
begin
  insert into public.rate_limits as r (key, window_start, hits) values (p_key, now(), 1)
  on conflict (key) do update set
    window_start = case when r.window_start < now() - make_interval(secs => p_window_sec) then now() else r.window_start end,
    hits = case when r.window_start < now() - make_interval(secs => p_window_sec) then 1 else r.hits + 1 end
  returning hits into v_hits;
  if random() < 0.01 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;
  return v_hits <= p_limit;
end $$;
revoke all on function public.rate_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rate_hit(text, int, int) to service_role;

-- 邀請碼兌換：每人 10 分鐘內最多嘗試 10 次
create or replace function public.redeem_invite(p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_required boolean;
  v_code public.invite_codes%rowtype;
begin
  if v_uid is null then
    return 'not_logged_in';
  end if;
  if exists (select 1 from public.profiles where id = v_uid) then
    return 'already_registered';
  end if;
  if not public.rate_hit('invite:' || v_uid::text, 10, 600) then
    return 'too_many';
  end if;
  select invite_required into v_required from public.app_settings where id = 1;
  select email into v_email from auth.users where id = v_uid;

  if v_required then
    select * into v_code from public.invite_codes where code = upper(trim(coalesce(p_code, ''))) for update;
    if not found or v_code.disabled or (v_code.expires_at is not null and v_code.expires_at < now()) or v_code.uses >= v_code.max_uses then
      return 'invalid_code';
    end if;
    update public.invite_codes set uses = uses + 1 where code = v_code.code;
    insert into public.invite_redemptions (code, user_id) values (v_code.code, v_uid);
    insert into public.profiles (id, email, plan_id) values (v_uid, coalesce(v_email, ''), 'trial');
  else
    insert into public.profiles (id, email, plan_id) values (v_uid, coalesce(v_email, ''), 'free');
  end if;
  return 'ok';
end $$;
revoke all on function public.redeem_invite(text) from public, anon;
grant execute on function public.redeem_invite(text) to authenticated;

-- ---------------------------------------------------------------
-- 5. Mac 版登入交接：綁定程式自己發起的登入（state 的雜湊）
-- ---------------------------------------------------------------
alter table public.desktop_handoffs add column state_hash text;

-- ---------------------------------------------------------------
-- 6. 花費依實際發生時間入帳（跨月的場次不會整場算在開場的月份）
-- ---------------------------------------------------------------
create table public.spend_events (
  id bigint generated always as identity primary key,
  session_id uuid,
  user_id uuid references auth.users(id) on delete set null,
  cost_usd numeric not null,
  created_at timestamptz not null default now()
);
create index spend_events_created_idx on public.spend_events(created_at);
alter table public.spend_events enable row level security;
-- 沒有給使用者的政策：只有伺服器可讀寫

-- 既有場次的花費以開場時間補登
insert into public.spend_events (session_id, user_id, cost_usd, created_at)
select id, user_id, est_cost_usd, started_at from public.sessions where est_cost_usd > 0;

create or replace function public.add_session_usage(p_id uuid, p_llm jsonb, p_stt jsonb, p_tts jsonb, p_cost numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid;
begin
  update public.sessions
     set usage = jsonb_build_object(
           'llm', coalesce(usage->'llm', '[]'::jsonb) || coalesce(p_llm, '[]'::jsonb),
           'stt', coalesce(usage->'stt', '[]'::jsonb) || coalesce(p_stt, '[]'::jsonb),
           'tts', coalesce(usage->'tts', '[]'::jsonb) || coalesce(p_tts, '[]'::jsonb)),
         est_cost_usd = est_cost_usd + coalesce(p_cost, 0)
   where id = p_id
  returning user_id into v_user;
  if v_user is null then
    -- 場次已被刪除（即時伺服器還沒結束前的最後一批用量）：花費照樣記到帳本與花費紀錄
    update public.session_ledger set est_cost_usd = est_cost_usd + coalesce(p_cost, 0)
     where session_id = p_id
    returning user_id into v_user;
  end if;
  if v_user is not null and coalesce(p_cost, 0) > 0 then
    insert into public.spend_events (session_id, user_id, cost_usd) values (p_id, v_user, p_cost);
  end if;
end $$;
revoke all on function public.add_session_usage(uuid, jsonb, jsonb, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.add_session_usage(uuid, jsonb, jsonb, jsonb, numeric) to service_role;

-- 當月估算花費：場次用量（依發生時間，含已刪除場次）＋場次以外的用量
create or replace function public.month_spend_usd(p_at timestamptz default now())
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  with bounds as (
    select date_trunc('month', p_at at time zone 'Asia/Taipei') at time zone 'Asia/Taipei' as s,
           (date_trunc('month', p_at at time zone 'Asia/Taipei') + interval '1 month') at time zone 'Asia/Taipei' as e
  )
  select coalesce((select sum(cost_usd) from public.spend_events, bounds where created_at >= bounds.s and created_at < bounds.e), 0)
       + coalesce((select sum(est_cost_usd) from public.usage_events, bounds where created_at >= bounds.s and created_at < bounds.e), 0);
$$;
revoke all on function public.month_spend_usd(timestamptz) from public, anon, authenticated;
grant execute on function public.month_spend_usd(timestamptz) to service_role;

-- ---------------------------------------------------------------
-- 7. 結束場次與扣額度在同一個交易裡完成（不會出現「已結束但沒扣額度」）
-- ---------------------------------------------------------------
create or replace function public.end_session(p_id uuid, p_retention_days int default 30)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.sessions%rowtype;
  v_rem int;
  v_over int;
  v_now timestamptz := now();
begin
  select * into s from public.sessions where id = p_id for update;
  if not found or s.status <> 'active' then
    return false;
  end if;
  v_rem := nullif(s.state->>'remaining_at_start', '')::int;
  v_over := case when v_rem is null then 0 else greatest(0, s.billable_seconds - v_rem) end;
  update public.sessions
     set status = 'ended',
         ended_at = v_now,
         overage_seconds = v_over,
         -- 進行中就上傳的錄音：保存期限改從場次結束起算
         recording_expires_at = case when recording_path is not null then v_now + make_interval(days => p_retention_days) else recording_expires_at end
   where id = p_id;
  perform public.add_usage(s.user_id, s.kind, s.billable_seconds, v_over);
  return true;
end $$;
revoke all on function public.end_session(uuid, int) from public, anon, authenticated;
grant execute on function public.end_session(uuid, int) to service_role;

-- ---------------------------------------------------------------
-- 8. 即時協助的使用規則：確認時間放在使用者不能直接改的欄位，開場時由伺服器檢查
-- ---------------------------------------------------------------
alter table public.profiles add column live_rules_accepted_at timestamptz;
update public.profiles set live_rules_accepted_at = (settings->>'live_rules_accepted_at')::timestamptz
 where settings ? 'live_rules_accepted_at' and nullif(settings->>'live_rules_accepted_at', '') is not null;

-- ---------------------------------------------------------------
-- 9. 方案的職缺數上限在資料庫執行（同時建立多個也不會超過）
-- ---------------------------------------------------------------
create or replace function public.jobs_enforce_max() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan text;
  v_max int;
  v_count int;
begin
  -- 鎖住這個人的個人資料列，同一個人的建立請求依序執行
  select case when plan_expires_at is not null and plan_expires_at <= now() then 'free' else plan_id end
    into v_plan from public.profiles where id = new.user_id for update;
  if v_plan is null then
    raise exception 'not a member' using errcode = 'P0001';
  end if;
  select max_jobs into v_max from public.plan_configs where id = v_plan;
  if v_max is not null then
    select count(*) into v_count from public.jobs where user_id = new.user_id;
    if v_count >= v_max then
      raise exception 'max_jobs' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.jobs_enforce_max() from public, anon, authenticated;
create trigger jobs_enforce_max before insert on public.jobs for each row execute function public.jobs_enforce_max();

-- ---------------------------------------------------------------
-- 10. 模擬面試同一場一次只處理一輪
-- ---------------------------------------------------------------
alter table public.sessions add column turn_lock_at timestamptz;
