-- 這一場實際使用的語音辨識服務：第一次連線時寫入，伺服器重啟或重連後沿用，不受管理頁之後的切換影響。
-- 回滾：alter table public.sessions drop column stt_provider;
alter table public.sessions add column stt_provider text;
