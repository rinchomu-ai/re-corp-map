-- Security Advisor 警告2件（public.rls_auto_enable() を anon / authenticated が実行できる）の解消
-- この関数は Supabase の「新しい表のRLSを自動で有効にする」イベントトリガー（ensure_rls）専用。
-- イベントトリガーは EXECUTE 権限を確認せずに関数を呼ぶため、権限を外しても自動RLSは動き続ける。
-- アプリ（src/・functions/）からは呼んでいない（リポジトリ内に該当なし）。
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;

-- 確認（anon / authenticated が false になっていればよい）
select r.rolname, has_function_privilege(r.rolname, 'public.rls_auto_enable()', 'execute') as can_execute
from pg_roles r where r.rolname in ('anon', 'authenticated');
