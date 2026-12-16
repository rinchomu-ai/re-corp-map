-- 2026-12-16 管理ページ「未会員の閲覧者数」。Supabase の SQL Editor で1回実行する（guest_views の後）
-- 1) 管理者が「自分の端末」として登録した端末番号を入れる表。読み書きできるのはサーバー側（service_role）だけ
create table if not exists public.admin_devices (
  visitor_id text primary key check (char_length(visitor_id) between 8 and 64 and visitor_id not like 'ip:%'),
  label text check (label is null or char_length(label) <= 40),
  created_at timestamptz not null default now()
);
alter table public.admin_devices enable row level security;   -- ポリシーなし = anon / ログイン中の会員は読めも書けもしない
revoke all on table public.admin_devices from anon, authenticated;
grant select, insert, delete on table public.admin_devices to service_role;

-- 2) 集計関数。端末の番号ごとに1人と数える（登録した自分の端末と、"ip:" 始まりの接続元記録は除く）
--    "ip:" 始まりは別の参考値（接続元の数）として分けて返す。日付は日本時間。直近7日・30日は今日を含む
create or replace function public.admin_guest_visitors()
returns jsonb
language sql
security definer
set search_path = public
as $$
  with t as (select (now() at time zone 'Asia/Tokyo')::date as today),
  v as (
    select g.visitor_id, (g.viewed_at at time zone 'Asia/Tokyo')::date as day
    from public.guest_views g
    where g.visitor_id not in (select visitor_id from public.admin_devices)
  )
  select jsonb_build_object(
    'today',  (select count(distinct visitor_id) from v, t where visitor_id not like 'ip:%' and day = t.today),
    'yesterday', (select count(distinct visitor_id) from v, t where visitor_id not like 'ip:%' and day = t.today - 1),
    'd7',     (select count(distinct visitor_id) from v, t where visitor_id not like 'ip:%' and day >= t.today - 6),
    'd30',    (select count(distinct visitor_id) from v, t where visitor_id not like 'ip:%' and day >= t.today - 29),
    'total',  (select count(distinct visitor_id) from v where visitor_id not like 'ip:%'),
    'ip_today', (select count(distinct visitor_id) from v, t where visitor_id like 'ip:%' and day = t.today),
    'ip_yesterday', (select count(distinct visitor_id) from v, t where visitor_id like 'ip:%' and day = t.today - 1),
    'ip_d7',    (select count(distinct visitor_id) from v, t where visitor_id like 'ip:%' and day >= t.today - 6),
    'ip_d30',   (select count(distinct visitor_id) from v, t where visitor_id like 'ip:%' and day >= t.today - 29),
    'ip_total', (select count(distinct visitor_id) from v where visitor_id like 'ip:%')
  );
$$;
revoke all on function public.admin_guest_visitors() from public, anon, authenticated;
grant execute on function public.admin_guest_visitors() to service_role;
