-- 管理ページの「確かめる」：確度の低い関係を管理者が ○・×・修正 した記録。Supabase の SQL Editor で1回実行する（reports_v3.sql の後）
-- ×（間違い）と修正は、building_overrides にも書いてサイトの表示に反映する。この表は正解率の集計と、同じ関係を2度出さないために使う
create table if not exists public.relation_checks (
  id bigint generated always as identity primary key,
  building_key text not null check (char_length(building_key) between 1 and 200),
  role text not null check (char_length(role) <= 40),
  company text not null check (char_length(company) <= 200),
  source text check (source is null or char_length(source) <= 40),   -- 情報源（official_site・wikidata・jawiki・research・osm・brand・houjin）
  estimated boolean not null default false,                           -- 位置や名前から推したものか
  verdict text not null check (verdict in ('ok', 'wrong', 'fixed')),  -- ○ 正しい・× 間違い・修正した
  fixed_to text check (fixed_to is null or char_length(fixed_to) <= 300),
  checked_at timestamptz not null default now(),
  unique (building_key, role, company)
);
alter table public.relation_checks enable row level security;
-- 読み書きはサーバー側（管理者の確認をしたうえで service_role）だけ
grant select, insert, update on table public.relation_checks to service_role;
