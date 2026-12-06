-- 2026-12-06 地下の階数を指摘で直せるようにする（ユーザー指示「地下何階まであるかも階数のところに出す。指摘も送れるように」）
-- Supabase の SQL Editor で1回だけ実行する。実行するまでは、地下の階数の指摘を反映しようとすると失敗する（ほかの項目はそのまま反映できる）
alter table public.building_overrides drop constraint if exists building_overrides_field_check;
alter table public.building_overrides add constraint building_overrides_field_check check (field in ('name', 'completion_year', 'company', 'height', 'levels', 'basement', 'note'));
