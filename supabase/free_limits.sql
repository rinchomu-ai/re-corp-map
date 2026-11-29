-- 無料で見られる件数（月ごと）の仕組み。Supabase の SQL Editor で1回実行する
--
-- 上限を変えるとき：Table Editor の app_settings 表で、key が free_limits の行の value を書き換える
--   例）{"guest": 10, "member": 30}   guest = ログインなし、member = 無料会員（有料プランは無制限）
--   公開し直さなくても、次にサイトを開いたときから反映される

-- 1) サイト全体の設定（誰でも読める。書き換えは管理画面からだけ）
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
grant select on table public.app_settings to anon, authenticated;
drop policy if exists "anyone can read settings" on public.app_settings;
create policy "anyone can read settings"
on public.app_settings for select to anon, authenticated
using (true);

insert into public.app_settings (key, value)
values ('free_limits', '{"guest": 10, "member": 30}')
on conflict (key) do nothing;

-- 2) 無料会員が今月見た建物（本人の行だけ読み書きできる。月が替われば別の月として数える）
create table if not exists public.building_views (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  month text not null,                -- 日本時間の年月（例: 2026-11）
  building_key text not null,         -- 建物のID（同じ建物は月に1件）
  viewed_at timestamptz not null default now(),
  primary key (user_id, month, building_key)
);
alter table public.building_views enable row level security;
grant select, insert on table public.building_views to authenticated;
drop policy if exists "read own views" on public.building_views;
create policy "read own views"
on public.building_views for select to authenticated
using (user_id = auth.uid());
drop policy if exists "insert own views" on public.building_views;
create policy "insert own views"
on public.building_views for insert to authenticated
with check (user_id = auth.uid());
