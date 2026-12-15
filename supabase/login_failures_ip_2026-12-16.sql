-- 2026-12-16 セキュリティ点検：他人のメールアドレス宛に失敗を送ってログインを止める悪用への対策。Supabase の SQL Editor で1回実行する
-- 失敗を記録した接続元（IPアドレスの SHA-256 の一部。元には戻せない）も残し、同じ接続元からは1日に記録できる失敗を10回までにする
alter table public.login_failures add column if not exists ip_hash text;
create index if not exists login_failures_ip_time on public.login_failures (ip_hash, created_at desc);
