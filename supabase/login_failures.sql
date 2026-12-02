-- ログインの失敗の記録（2026-12-03 ユーザー指示「パスワードを試す上限を1日10回に」）
-- メールアドレスはそのまま残さず、小文字にした SHA-256 だけを残す。読み書きはサーバー（service_role）だけ
create table if not exists public.login_failures (
  id bigserial primary key,
  email_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists login_failures_email_time on public.login_failures (email_hash, created_at desc);
alter table public.login_failures enable row level security;
revoke all on public.login_failures from anon, authenticated;
grant select, insert, delete on public.login_failures to service_role;
grant usage, select on sequence public.login_failures_id_seq to service_role;
