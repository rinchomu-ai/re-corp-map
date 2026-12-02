-- 指摘を「確実（確認なしですぐ反映）」で送れるアカウント（2026-12-03 ユーザー指示「管理者アカウント＋管理者が付与したアカウントだけ」）
-- 管理者（Cloudflare の ADMIN_EMAILS）はこの表になくても送れる。ほかのアカウントは、管理ページの会員の詳細から付ける・外す
-- 画面からは読めない（サーバーの service_role だけが読み書きする）
create table if not exists public.trusted_reporters (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_by text,
  note text,
  created_at timestamptz not null default now()
);
alter table public.trusted_reporters enable row level security;
revoke all on table public.trusted_reporters from anon, authenticated;
grant select, insert, delete on table public.trusted_reporters to service_role;
