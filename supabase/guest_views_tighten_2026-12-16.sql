-- 2026-12-16 セキュリティ点検：未会員の閲覧記録の書き込みを絞る。Supabase の SQL Editor で1回実行する
-- 誰でも書ける点はそのままだが、サーバー側が使う "ip:" 始まりの番号は匿名では書けなくする
-- （他人の接続元の番号を偽造して、その人の上限を使い切らせる攻撃を防ぐ）。端末の番号は従来どおり書ける
drop policy if exists "anyone can add guest views" on public.guest_views;
create policy "anyone can add guest views"
on public.guest_views for insert to anon, authenticated
with check (visitor_id not like 'ip:%');
-- guest-view API は service_role で書くので RLS の対象外（影響なし）
