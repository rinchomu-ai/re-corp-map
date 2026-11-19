
-- 建物ごとの誤り報告テーブル
create table if not exists public.building_reports (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  building_id text not null check (length(building_id) between 1 and 200),
  building_name text check (building_name is null or length(building_name) <= 200),
  kind text not null check (kind in ('name', 'relation', 'location', 'other')),
  message text not null check (length(message) between 1 and 2000),
  user_id uuid default auth.uid()
);

-- RLSを有効化
alter table public.building_reports enable row level security;

-- 書き込み権限だけを付与
grant insert on table public.building_reports to anon, authenticated;

-- 既存ポリシーを削除
drop policy if exists "anyone can report" on public.building_reports;

-- 報告の新規登録だけ許可
create policy "anyone can report"
on public.building_reports
for insert
to anon, authenticated
with check (user_id is not distinct from auth.uid());

-- 読み取り・更新・削除のポリシーは作成しない
