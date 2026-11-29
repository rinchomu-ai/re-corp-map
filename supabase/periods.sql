-- 会社が関わっていた期間（いつから・いつまで）を、指摘の反映（上書き）に持たせる。Supabase の SQL Editor で1回実行する（reports_v3.sql の後）
-- 値は "2019"（年だけ）か "2019-04"（年と月）。どちらも空でよい
alter table public.building_overrides add column if not exists valid_from text check (valid_from is null or valid_from ~ '^[0-9]{4}(-[0-9]{2})?$');
alter table public.building_overrides add column if not exists valid_to text check (valid_to is null or valid_to ~ '^[0-9]{4}(-[0-9]{2})?$');
