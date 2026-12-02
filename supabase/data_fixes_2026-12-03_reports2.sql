-- 2026-12-03 新着の指摘（16件）をまとめて反映する（re-corp-map-work/reports/gen.mjs で作成）
-- 1) 細かい詳細・豆知識（note）を入れられるようにする
alter table public.building_overrides drop constraint if exists building_overrides_field_check;
alter table public.building_overrides add constraint building_overrides_field_check check (field in ('name', 'completion_year', 'company', 'height', 'levels', 'note'));
alter table public.building_overrides drop constraint if exists building_overrides_after_check;
alter table public.building_overrides add constraint building_overrides_after_check check (after is null or char_length(after) <= 1000);

-- 2) 反映（24行）
insert into public.building_overrides (building_key, field, role, action, before, after, floors, valid_from, valid_to, report_id) values
('way/144844483', 'note', null, 'add', null, '三菱地所の中規模オフィスのブランド「CIRCLES」（2019年に始めた、1フロア100〜330㎡のビル。第1弾はCIRCLES汐留）。', null, null, null, 68),
('way/1131154533', 'name', null, 'change', 'サークルズ名古屋錦', 'CIRCLES名古屋錦', null, null, null, 68),
('way/1131154533', 'company', 'operator', 'add', null, '三菱地所', null, null, null, 68),
('way/1131154533', 'company', 'developer', 'add', null, '三菱地所', null, null, null, 68),
('way/1131154533', 'note', null, 'add', null, '三菱地所の中規模オフィスのブランド「CIRCLES」（2019年に始めた、1フロア100〜330㎡のビル。第1弾はCIRCLES汐留）。名古屋での1棟目。', null, null, null, 68),
('way/153156144', 'name', null, 'add', null, 'CIRCLES西新宿', null, null, null, 68),
('way/153156144', 'company', 'operator', 'add', null, '三菱地所', null, null, null, 68),
('way/153156144', 'company', 'developer', 'add', null, '三菱地所', null, null, null, 68),
('way/153156144', 'note', null, 'add', null, '三菱地所の中規模オフィスのブランド「CIRCLES」（2019年に始めた、1フロア100〜330㎡のビル。第1弾はCIRCLES汐留）。', null, null, null, 68),
('way/139488460', 'name', null, 'change', '市ヶ谷 ビル', 'CIRCLES＋市ヶ谷駅前', null, null, null, 68),
('way/139488460', 'completion_year', null, 'add', null, '2024-05', null, null, null, 68),
('way/139488460', 'company', 'operator', 'add', null, '三菱地所', null, null, null, 68),
('way/139488460', 'company', 'developer', 'add', null, '三菱地所', null, null, null, 68),
('way/139488460', 'note', null, 'add', null, '三菱地所の中規模オフィスのブランド「CIRCLES」（2019年に始めた、1フロア100〜330㎡のビル。第1弾はCIRCLES汐留）。千代田区九段南四丁目8-19。', null, null, null, 68),
('way/228938098', 'name', null, 'add', null, 'CIRCLES日本橋浜町', null, null, null, 68),
('way/228938098', 'company', 'operator', 'add', null, '三菱地所', null, null, null, 68),
('way/228938098', 'company', 'developer', 'add', null, '三菱地所', null, null, null, 68),
('way/228938098', 'note', null, 'add', null, '三菱地所の中規模オフィスのブランド「CIRCLES」（2019年に始めた、1フロア100〜330㎡のビル。第1弾はCIRCLES汐留）。', null, null, null, 68),
('way/139488458', 'name', null, 'change', 'いためし', 'K''s五番町ビル', null, null, null, 67),
('way/139488458', 'completion_year', null, 'add', null, '2001-01', null, null, null, 67),
('way/139488458', 'company', 'operator', 'add', null, '野村不動産', null, null, null, 67),
('way/1572448175', 'name', null, 'change', '都営辰巳一丁目アパート', '都営辰巳一丁目アパート9号棟', null, null, null, 59),
('way/717485580', 'company', 'developer', 'add', null, '穴吹工務店', null, null, null, 58),
('way/717485580', 'company', 'general_contractor', 'add', null, '穴吹工務店', null, null, null, 58);

-- 3) 指摘の状態
update public.building_reports set status = 'applied', reviewed_at = now(), admin_note = coalesce(admin_note, '一括反映（2026-12-03）') where id in (69, 66, 65, 64, 63, 62, 61, 60, 68, 67, 59, 58) and status = 'new';
update public.building_reports set status = 'hold', reviewed_at = now() where id in (0) and status = 'new';
update public.building_reports set status = 'discarded', reviewed_at = now() where id in (0) and status = 'new';
update public.building_reports set admin_note = '後の指摘で同じ内容を反映済み' where id = 60;
update public.building_reports set admin_note = '後の指摘で同じ内容を反映済み' where id = 61;
update public.building_reports set admin_note = '後の指摘で同じ内容を反映済み' where id = 62;
update public.building_reports set admin_note = '後の指摘で同じ内容を反映済み' where id = 63;
update public.building_reports set admin_note = '後の指摘で同じ内容を反映済み' where id = 64;
update public.building_reports set admin_note = '後の指摘で同じ内容を反映済み' where id = 65;
update public.building_reports set admin_note = '後の指摘で同じ内容を反映済み' where id = 66;
update public.building_reports set admin_note = '後の指摘で同じ内容を反映済み' where id = 69;
