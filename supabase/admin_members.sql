-- 管理ページの会員管理に使う表。Supabase の SQL Editor で1回実行する（admin_stats.sql の後）
--
-- 有料プランを無料で付けた会員（管理ページから付け外しする。Stripe とは別に管理）
create table if not exists public.plan_grants (
  user_id uuid primary key references auth.users (id) on delete cascade,
  until date,                          -- 期限（日本時間のこの日まで有効）。null は期限なし
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now()
);
alter table public.plan_grants enable row level security;

-- 本人は自分の付与だけ読める（画面で有料として扱うため）。書き込みはサーバー側（service_role）だけ
grant select on table public.plan_grants to authenticated;
drop policy if exists "read own grant" on public.plan_grants;
create policy "read own grant"
on public.plan_grants for select to authenticated
using (user_id = auth.uid());
grant select, insert, update, delete on table public.plan_grants to service_role;

-- 管理ページが無料の上限（app_settings）を読めるようにする
grant select on table public.app_settings to service_role;
