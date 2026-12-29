-- 2026-12-29：管理ページの「無料の制限」から件数を保存できるようにする。Supabase の SQL Editor で1回実行する
-- 書けるのはサーバー（service_role）だけ。会員・未会員は今までどおり読むだけ
grant select, insert, update on table public.app_settings to service_role;
