-- 2026-12-17 閲覧制限をサーバー側で守る（第1段階）。Supabase の SQL Editor で1回実行する
-- 建物の詳細（出典URL・注意書き）を /api/detail が返した記録。無料会員は "u:<会員ID>"、未会員は "ip:<接続元の番号>" ごとに月の件数を数える
-- この表ができるまでは /api/detail は数えずに返す（隠しすぎないように）。実行した時点から上限が効く
create table if not exists public.detail_views (
  who text not null check (char_length(who) between 3 and 80),
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  cid text not null check (char_length(cid) <= 200),
  viewed_at timestamptz not null default now(),
  primary key (who, month, cid)
);
alter table public.detail_views enable row level security;   -- ポリシーなし = anon / ログイン中の会員は読めも書けもしない
revoke all on table public.detail_views from anon, authenticated;
grant select, insert on table public.detail_views to service_role;
