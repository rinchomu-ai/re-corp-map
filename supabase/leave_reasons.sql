-- 退会の理由（任意）。誰のものか分からない形で残す。Supabase の SQL Editor で1回だけ実行する
create table if not exists public.leave_reasons (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  reason text not null,
  was_paid boolean not null default false
);
alter table public.leave_reasons enable row level security;
-- 画面からは読み書きできない（サーバーの service role だけが書き込む）
