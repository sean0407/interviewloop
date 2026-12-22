-- InterviewLoop 第一版資料結構
-- 原則：所有資料表啟用列級安全性；使用者只能存取自己的資料列；
-- 方案、額度、場次、用量等敏感欄位只由伺服器（service role）寫入。

create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------
-- 全站設定與方案
-- ---------------------------------------------------------------
create table public.app_settings (
  id int primary key default 1 check (id = 1),
  monthly_cap_twd numeric not null default 1500,
  usd_to_twd numeric not null default 32,
  warn_ratio numeric not null default 0.8,
  invite_required boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1);

create table public.plan_configs (
  id text primary key,
  name text not null,
  price_twd int not null default 0,
  price_note text not null default '',
  duration_days int,                 -- null = 不會到期
  live_minutes int not null default 0,
  mock_minutes int,                  -- null = 不限總分鐘
  mock_sessions_per_7d int,          -- null = 不限場次
  mock_session_max_minutes int,      -- null = 依場次設定
  mock_daily_minutes int,            -- null = 不限每日
  max_jobs int,                      -- null = 不限
  draft_limit int,                   -- null = 全部擬答
  full_report_limit int,             -- null = 每場完整報告
  purchasable boolean not null default false,
  visible boolean not null default true,
  sort int not null default 0
);

insert into public.plan_configs
  (id, name, price_twd, price_note, duration_days, live_minutes, mock_minutes, mock_sessions_per_7d, mock_session_max_minutes, mock_daily_minutes, max_jobs, draft_limit, full_report_limit, purchasable, visible, sort)
values
  ('free',    '免費',       0,   '',              null, 15,  null, 2,    10,   null, 1,    3,    1,    false, true,  1),
  ('trial',   '試用',       0,   '邀請碼註冊',     null, 30,  60,   null, null, null, null, null, null, false, false, 0),
  ('sprint14','14 天衝刺',  299, '一次付清，不續約', 14,  180, null, null, null, 120,  null, null, null, true,  true,  2),
  ('monthly', '月訂',       490, '每月',           30,   480, null, null, null, 120,  null, null, null, true,  true,  3),
  ('addon',   '加購',       99,  '每小時，用完可加購', null, 60, null, null, null, null, null, null, null, true, true, 4);

-- ---------------------------------------------------------------
-- 使用者
-- ---------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null default '',
  job_category text check (job_category in ('tech','marketing_sales','finance_legal','graduate')),
  plan_id text not null default 'trial' references public.plan_configs(id),
  plan_started_at timestamptz not null default now(),
  plan_expires_at timestamptz,
  live_seconds_used int not null default 0,
  mock_seconds_used int not null default 0,
  live_bonus_minutes int not null default 0,
  mock_bonus_minutes int not null default 0,
  overage_seconds int not null default 0,
  settings jsonb not null default '{"display_mode":"points","zh_assist":true,"save_own_audio":false,"live_rules_accepted_at":null}'::jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------
-- 邀請碼
-- ---------------------------------------------------------------
create table public.invite_codes (
  code text primary key,
  max_uses int not null default 1 check (max_uses > 0),
  uses int not null default 0,
  expires_at timestamptz,
  disabled boolean not null default false,
  note text not null default '',
  created_at timestamptz not null default now()
);

create table public.invite_redemptions (
  id bigint generated always as identity primary key,
  code text not null references public.invite_codes(code),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id)
);

-- ---------------------------------------------------------------
-- 履歷、目標職缺、題庫
-- ---------------------------------------------------------------
create table public.resumes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '我的履歷',
  file_path text,
  text text not null default '',
  parsed jsonb,
  created_at timestamptz not null default now()
);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  company text not null,
  title text not null,
  category text not null check (category in ('tech','marketing_sales','finance_legal','graduate')),
  language text not null default 'zh' check (language in ('zh','en')),
  jd_text text not null default '',
  jd_parsed jsonb,
  resume_id uuid references public.resumes(id) on delete set null,
  fit jsonb,
  interview_date date,
  notes text not null default '',
  bank_status text not null default 'none' check (bank_status in ('none','generating','ready','error')),
  created_at timestamptz not null default now()
);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  category text not null check (category in ('intro','behavioral','professional','situational','reverse')),
  text text not null,
  why text not null default '',
  key_points jsonb not null default '[]'::jsonb,
  draft text not null default '',
  pitfalls jsonb not null default '[]'::jsonb,
  missing_facts jsonb not null default '[]'::jsonb,
  confidence text check (confidence in ('high','medium','low')),
  status text not null default 'draft' check (status in ('draft','finalized')),
  origin text not null default 'bank' check (origin in ('bank','live_asked','manual','report_weak')),
  embedding extensions.vector(256),
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index questions_job_idx on public.questions(job_id);

create table public.question_variants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  text text not null,
  embedding extensions.vector(256)
);
create index question_variants_q_idx on public.question_variants(question_id);

-- ---------------------------------------------------------------
-- 場次（正式面試即時協助、模擬面試）
-- ---------------------------------------------------------------
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  kind text not null check (kind in ('live','mock')),
  mode text not null default 'text' check (mode in ('text','voice')),
  language text not null default 'zh' check (language in ('zh','en')),
  status text not null default 'active' check (status in ('active','ended')),
  config jsonb not null default '{}'::jsonb,
  state jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  last_active_at timestamptz not null default now(),
  billable_seconds int not null default 0,
  overage_seconds int not null default 0,
  usage jsonb not null default '{}'::jsonb,
  est_cost_usd numeric not null default 0,
  report jsonb,
  report_status text not null default 'none' check (report_status in ('none','generating','ready','error')),
  recording_path text,
  recording_expires_at timestamptz,
  feedback_helpful boolean,
  created_at timestamptz not null default now()
);
create index sessions_user_idx on public.sessions(user_id, started_at desc);
create index sessions_job_idx on public.sessions(job_id);

create table public.transcript_segments (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seq int not null,
  speaker text not null check (speaker in ('other','self')),
  text text not null,
  t_ms int not null default 0,
  created_at timestamptz not null default now(),
  unique (session_id, seq)
);

create table public.prompt_cards (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seq int not null,
  question text not null,
  trigger text not null default 'auto' check (trigger in ('auto','manual','typed','code')),
  source text not null check (source in ('finalized','draft','generated','knowledge','code','unavailable')),
  question_id uuid references public.questions(id) on delete set null,
  content jsonb not null,
  latency_first_ms int,
  latency_full_ms int,
  created_at timestamptz not null default now()
);
create index prompt_cards_session_idx on public.prompt_cards(session_id);

create table public.session_metrics (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  value numeric not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index session_metrics_session_idx on public.session_metrics(session_id);

create table public.error_events (
  id bigint generated always as identity primary key,
  session_id uuid references public.sessions(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  source text not null,
  message text not null,
  created_at timestamptz not null default now()
);

-- 手機第二螢幕的一次性配對碼
create table public.pairing_codes (
  code text primary key,
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- Mac 版從系統瀏覽器登入後交回程式的一次性代碼
create table public.desktop_handoffs (
  code text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- 「我要付費」候補名單
create table public.waitlist (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  plan_id text not null references public.plan_configs(id),
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, plan_id)
);

-- ---------------------------------------------------------------
-- 列級安全性
-- ---------------------------------------------------------------
alter table public.app_settings enable row level security;
alter table public.plan_configs enable row level security;
alter table public.profiles enable row level security;
alter table public.invite_codes enable row level security;
alter table public.invite_redemptions enable row level security;
alter table public.resumes enable row level security;
alter table public.jobs enable row level security;
alter table public.questions enable row level security;
alter table public.question_variants enable row level security;
alter table public.sessions enable row level security;
alter table public.transcript_segments enable row level security;
alter table public.prompt_cards enable row level security;
alter table public.session_metrics enable row level security;
alter table public.error_events enable row level security;
alter table public.pairing_codes enable row level security;
alter table public.desktop_handoffs enable row level security;
alter table public.waitlist enable row level security;

-- 全站設定與方案：登入者可讀，寫入只有伺服器
create policy plan_configs_read on public.plan_configs for select to authenticated using (true);
create policy app_settings_read on public.app_settings for select to authenticated using (true);

-- 個人資料：只能讀自己的；只能改顯示名稱、職務類別與偏好設定（欄位權限另外限制）
create policy profiles_select_own on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profiles_update_own on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke update on public.profiles from authenticated, anon;
grant update (display_name, job_category, settings) on public.profiles to authenticated;
revoke insert, delete on public.profiles from authenticated, anon;

-- 使用者自己的準備資料：完整的讀寫刪
create policy resumes_own on public.resumes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy jobs_own on public.jobs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy questions_own on public.questions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.jobs j where j.id = job_id and j.user_id = (select auth.uid())));
create policy question_variants_own on public.question_variants for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.questions q where q.id = question_id and q.user_id = (select auth.uid())));

-- 履歷的 resume_id 必須是自己的履歷
create or replace function public.jobs_check_resume() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.resume_id is not null and not exists (select 1 from public.resumes r where r.id = new.resume_id and r.user_id = new.user_id) then
    raise exception 'resume does not belong to user';
  end if;
  return new;
end $$;
create trigger jobs_check_resume before insert or update on public.jobs for each row execute function public.jobs_check_resume();

-- 場次與其紀錄：使用者可讀、可刪除自己的；新增與更新只由伺服器
create policy sessions_select_own on public.sessions for select to authenticated using (user_id = (select auth.uid()));
create policy sessions_delete_own on public.sessions for delete to authenticated using (user_id = (select auth.uid()));
create policy transcript_select_own on public.transcript_segments for select to authenticated using (user_id = (select auth.uid()));
create policy cards_select_own on public.prompt_cards for select to authenticated using (user_id = (select auth.uid()));
create policy metrics_select_own on public.session_metrics for select to authenticated using (user_id = (select auth.uid()));

-- 候補名單：使用者只能新增與讀自己的
create policy waitlist_insert_own on public.waitlist for insert to authenticated with check (user_id = (select auth.uid()));
create policy waitlist_select_own on public.waitlist for select to authenticated using (user_id = (select auth.uid()));

-- invite_codes、invite_redemptions、error_events、pairing_codes、desktop_handoffs：
-- 不建立任何給 authenticated/anon 的政策，只有伺服器可存取。

-- ---------------------------------------------------------------
-- 函式
-- ---------------------------------------------------------------

-- 以邀請碼建立帳號（不需邀請碼時 p_code 可為 null）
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

-- 題庫向量比對（以呼叫者身分執行，受列級安全性限制）
create or replace function public.match_questions(p_job_id uuid, p_embedding extensions.vector(256), p_limit int default 5)
returns table (question_id uuid, matched_text text, similarity float, status text)
language sql
stable
security invoker
set search_path = ''
as $$
  with candidates as (
    select q.id as question_id, q.text as matched_text, q.status, q.embedding
    from public.questions q where q.job_id = p_job_id and q.embedding is not null
    union all
    select v.question_id, v.text, q.status, v.embedding
    from public.question_variants v join public.questions q on q.id = v.question_id
    where q.job_id = p_job_id and v.embedding is not null
  )
  select c.question_id, c.matched_text, 1 - (c.embedding operator(extensions.<=>) p_embedding) as similarity, c.status
  from candidates c
  order by c.embedding operator(extensions.<=>) p_embedding
  limit p_limit;
$$;
grant execute on function public.match_questions(uuid, extensions.vector, int) to authenticated, service_role;

-- 當月估算花費（美元）
create or replace function public.month_spend_usd(p_at timestamptz default now())
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(est_cost_usd), 0) from public.sessions
  where started_at >= date_trunc('month', p_at at time zone 'Asia/Taipei') at time zone 'Asia/Taipei'
    and started_at < (date_trunc('month', p_at at time zone 'Asia/Taipei') + interval '1 month') at time zone 'Asia/Taipei';
$$;
revoke all on function public.month_spend_usd(timestamptz) from public, anon, authenticated;
grant execute on function public.month_spend_usd(timestamptz) to service_role;

-- ---------------------------------------------------------------
-- 儲存桶：履歷與使用者自己的錄音，路徑第一層必須是自己的 user id
-- ---------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('resumes', 'resumes', false, 10485760), ('recordings', 'recordings', false, 209715200)
on conflict (id) do nothing;

create policy storage_own_select on storage.objects for select to authenticated
  using (bucket_id in ('resumes','recordings') and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy storage_own_insert on storage.objects for insert to authenticated
  with check (bucket_id in ('resumes','recordings') and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy storage_own_delete on storage.objects for delete to authenticated
  using (bucket_id in ('resumes','recordings') and (storage.foldername(name))[1] = (select auth.uid())::text);
