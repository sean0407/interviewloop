-- 管理者在管理頁選擇的語音辨識服務。null＝沿用環境變數 STT_PROVIDER。
-- 回滾：alter table public.app_settings drop column stt_provider;
alter table public.app_settings
  add column stt_provider text check (stt_provider in ('openai', 'deepgram'));
