-- 用量記帳可以安全重試：每批用量帶固定的識別碼，同一批只入帳一次。
-- 情境：資料庫已經寫入、但回應在路上遺失，伺服器重送同一批。
-- 回滾：把 add_session_usage 換回 20261207000003_hardening.sql 的 5 個參數版本，
--       再 drop table public.usage_batches; alter table public.usage_events drop column batch_id;
create table public.usage_batches (
  id uuid primary key,
  created_at timestamptz not null default now()
);
create index usage_batches_created_at on public.usage_batches (created_at);
alter table public.usage_batches enable row level security;
-- 沒有給使用者的政策：只有伺服器函式會用到

alter table public.usage_events add column batch_id uuid unique;

drop function public.add_session_usage(uuid, jsonb, jsonb, jsonb, numeric);
create function public.add_session_usage(p_id uuid, p_llm jsonb, p_stt jsonb, p_tts jsonb, p_cost numeric, p_batch uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid;
begin
  if p_batch is not null then
    insert into public.usage_batches (id) values (p_batch) on conflict do nothing;
    if not found then return; end if; -- 這批已經入帳
    delete from public.usage_batches where created_at < now() - interval '1 day';
  end if;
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
revoke all on function public.add_session_usage(uuid, jsonb, jsonb, jsonb, numeric, uuid) from public, anon, authenticated;
grant execute on function public.add_session_usage(uuid, jsonb, jsonb, jsonb, numeric, uuid) to service_role;
