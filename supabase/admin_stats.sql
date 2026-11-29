-- 管理ページの集計に使う表とビュー。Supabase の SQL Editor で1回実行する（free_limits.sql の後）
--
-- 未会員の閲覧（端末ごと）：誰でも足せるが、読めるのはサーバー側（service_role）だけ
create table if not exists public.guest_views (
  visitor_id text not null check (char_length(visitor_id) between 8 and 64),  -- 端末の番号（名前やメールとは結び付かない）
  month text not null check (month ~ '^\d{4}-\d{2}$'),                     -- 日本時間の年月
  building_key text not null check (char_length(building_key) <= 200),
  viewed_at timestamptz not null default now(),
  primary key (visitor_id, month, building_key)
);
alter table public.guest_views enable row level security;
grant insert on table public.guest_views to anon, authenticated;
drop policy if exists "anyone can add guest views" on public.guest_views;
create policy "anyone can add guest views"
on public.guest_views for insert to anon, authenticated
with check (true);

-- サーバー側（管理ページの集計）が読めるようにする。新しい Supabase では自動で付かない
grant select on table public.guest_views to service_role;
grant select on table public.building_views to service_role;
grant select on table public.subscriptions to service_role;

-- 日ごとの閲覧件数（日本時間）。member = 会員（user_id）、guest = 未会員（端末の番号）
create or replace view public.admin_daily_views as
  select 'member'::text as kind, user_id::text as who, (viewed_at at time zone 'Asia/Tokyo')::date as day, count(*)::int as n
  from public.building_views group by 2, 3
  union all
  select 'guest'::text as kind, visitor_id as who, (viewed_at at time zone 'Asia/Tokyo')::date as day, count(*)::int as n
  from public.guest_views group by 2, 3;
revoke all on public.admin_daily_views from anon, authenticated;
grant select on public.admin_daily_views to service_role;
