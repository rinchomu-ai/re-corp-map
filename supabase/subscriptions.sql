-- 有料プランの契約状態（Stripe の通知を受けたサーバー側だけが書く。本人は自分の行を読むだけ）
-- Supabase の SQL Editor で1回実行する
create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status text not null,                 -- active / trialing / past_due / canceled など（Stripe のまま）
  stripe_customer_id text,
  stripe_subscription_id text,
  current_period_end timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.subscriptions enable row level security;

-- 本人は自分の契約だけ読める。書き込みのポリシーは作らない（service_role キーのサーバー側だけが書く）
grant select on table public.subscriptions to authenticated;
-- サーバー側（service_role キー）が契約状態を書き込めるようにする。新しい Supabase では SQL で作った表に自動では付かない
grant select, insert, update on table public.subscriptions to service_role;
drop policy if exists "read own subscription" on public.subscriptions;
create policy "read own subscription"
on public.subscriptions
for select
to authenticated
using (user_id = auth.uid());
