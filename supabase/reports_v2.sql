-- 誤りの指摘の作り直し・反映（上書き）・未会員の接続元ごとの上限。Supabase の SQL Editor で1回実行する
-- （building_reports.sql・admin_stats.sql・admin_members.sql の後）

-- 1) 指摘：項目ごとの「修正前→修正後」（changes）と、管理者の判断（status）
alter table public.building_reports add column if not exists changes jsonb;
alter table public.building_reports add column if not exists source_url text check (source_url is null or char_length(source_url) <= 500);
alter table public.building_reports add column if not exists status text not null default 'new';
alter table public.building_reports add column if not exists admin_note text check (admin_note is null or char_length(admin_note) <= 500);
alter table public.building_reports add column if not exists reviewed_at timestamptz;
alter table public.building_reports drop constraint if exists building_reports_status_check;
alter table public.building_reports add constraint building_reports_status_check check (status in ('new', 'applied', 'partial', 'hold', 'discarded'));
-- 種類に「項目ごとの修正（edit）」を足す。本文は任意にする
alter table public.building_reports drop constraint if exists building_reports_kind_check;
alter table public.building_reports add constraint building_reports_kind_check check (kind in ('name', 'relation', 'location', 'other', 'edit'));
alter table public.building_reports alter column message drop not null;
alter table public.building_reports drop constraint if exists building_reports_message_check;
alter table public.building_reports add constraint building_reports_message_check check (message is null or char_length(message) <= 2000);

-- 送る人は「新しい指摘」しか作れない（状態を自分で採用済みにはできない）
drop policy if exists "anyone can report" on public.building_reports;
create policy "anyone can report"
on public.building_reports for insert to anon, authenticated
with check (user_id is not distinct from auth.uid() and status = 'new' and reviewed_at is null);
-- 会員は自分の指摘の状態を読める（マイページの「今月採用された指摘」）
grant select on table public.building_reports to authenticated;
drop policy if exists "read own reports" on public.building_reports;
create policy "read own reports"
on public.building_reports for select to authenticated
using (user_id = auth.uid());
-- 管理ページ（サーバー側）が読み書きできるようにする
grant select, update on table public.building_reports to service_role;

-- 2) 反映した修正（サイトの表示に上書きする）。誰でも読める。書き込みはサーバー側だけ
create table if not exists public.building_overrides (
  id bigint generated always as identity primary key,
  building_key text not null check (char_length(building_key) between 1 and 200),  -- 建物の cid（例：way/123）
  field text not null check (field in ('name', 'completion_year', 'company')),
  role text check (role is null or char_length(role) <= 40),                    -- 会社のとき：役割（operator など）
  action text not null check (action in ('change', 'add', 'remove')),
  before text check (before is null or char_length(before) <= 200),
  after text check (after is null or char_length(after) <= 200),
  report_id bigint references public.building_reports (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists building_overrides_key on public.building_overrides (building_key);
alter table public.building_overrides enable row level security;
grant select on table public.building_overrides to anon, authenticated;
drop policy if exists "anyone can read overrides" on public.building_overrides;
create policy "anyone can read overrides"
on public.building_overrides for select to anon, authenticated
using (true);
grant select, insert, delete on table public.building_overrides to service_role;

-- 3) 未会員の接続元（IPアドレスから作った元に戻せない番号）ごとの上限：サーバー側が guest_views に書く
grant insert on table public.guest_views to service_role;
-- 管理ページの集計では、接続元の行（ip:）は端末として数えない
create or replace view public.admin_daily_views as
  select 'member'::text as kind, user_id::text as who, (viewed_at at time zone 'Asia/Tokyo')::date as day, count(*)::int as n
  from public.building_views group by 2, 3
  union all
  select 'guest'::text as kind, visitor_id as who, (viewed_at at time zone 'Asia/Tokyo')::date as day, count(*)::int as n
  from public.guest_views where visitor_id not like 'ip:%' group by 2, 3;
revoke all on public.admin_daily_views from anon, authenticated;
grant select on public.admin_daily_views to service_role;
