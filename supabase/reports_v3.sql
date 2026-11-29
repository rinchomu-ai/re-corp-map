-- 指摘の追加分：会社の「関わる階」、高さ・階数の修正、送った端末の番号。Supabase の SQL Editor で1回実行する（reports_v2.sql の後）
alter table public.building_overrides add column if not exists floors text check (floors is null or char_length(floors) <= 60);
alter table public.building_overrides drop constraint if exists building_overrides_field_check;
alter table public.building_overrides add constraint building_overrides_field_check check (field in ('name', 'completion_year', 'company', 'height', 'levels'));
alter table public.building_reports add column if not exists visitor_id text check (visitor_id is null or char_length(visitor_id) <= 64);
