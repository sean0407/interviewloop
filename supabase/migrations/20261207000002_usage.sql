-- 不屬於任何場次的服務用量（解析履歷、產生題庫等），也計入每月花費上限
create table public.usage_events (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  kind text not null,
  usage jsonb not null default '{}'::jsonb,
  est_cost_usd numeric not null default 0,
  created_at timestamptz not null default now()
);
alter table public.usage_events enable row level security;
-- 沒有給使用者的政策：只有伺服器可讀寫

-- 累加使用者的用量（原子操作）
create or replace function public.add_usage(p_user uuid, p_kind text, p_seconds int, p_overage int default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_kind = 'live' then
    update public.profiles set live_seconds_used = live_seconds_used + p_seconds, overage_seconds = overage_seconds + p_overage where id = p_user;
  elsif p_kind = 'mock' then
    update public.profiles set mock_seconds_used = mock_seconds_used + p_seconds, overage_seconds = overage_seconds + p_overage where id = p_user;
  end if;
end $$;
revoke all on function public.add_usage(uuid, text, int, int) from public, anon, authenticated;
grant execute on function public.add_usage(uuid, text, int, int) to service_role;

-- 當月估算花費（美元）：場次＋場次以外的用量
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
  select coalesce((select sum(est_cost_usd) from public.sessions, bounds where started_at >= bounds.s and started_at < bounds.e), 0)
       + coalesce((select sum(est_cost_usd) from public.usage_events, bounds where created_at >= bounds.s and created_at < bounds.e), 0);
$$;
revoke all on function public.month_spend_usd(timestamptz) from public, anon, authenticated;
grant execute on function public.month_spend_usd(timestamptz) to service_role;
