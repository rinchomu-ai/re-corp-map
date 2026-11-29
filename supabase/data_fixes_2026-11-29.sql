-- 2026-11-29 に送られた指摘（9件）と、サピアタワーの直しを反映する。reports_v3.sql の後に1回実行する
-- 文章だけの指摘は、今のデータ（public/data/hints）と見比べて「追加・削除・変更」に直した
-- テナント（入居企業）が「運営」に入っていたものは消す

insert into public.building_overrides (building_key, field, role, action, before, after, floors, report_id) values
-- #11 RENAISSANCE TOWER 上野池之端：管理会社と設計を足す（開発3社・施工は今のままで合っている）
('way/174315922', 'company', 'property_manager', 'add', null, '森ビルエステートサービス', null, 11),
('way/174315922', 'company', 'designer', 'add', null, '竹中工務店', null, 11),
-- #10 建物名と竣工年
('way/170419732', 'name', null, 'change', 'ファミリーマートが入る建物', 'センチュリオンホテル上野別館ヴィンテージタワー', null, 10),
('way/170419732', 'completion_year', null, 'add', null, '2017', null, 10),
-- #9 文京シビックセンター：所有者
('way/322358860', 'company', 'owner', 'change', '東京都庁', '東京都文京区', null, 9),
-- #7 大手町パークビルディング：運営のテナントを消し、ホテル部分の運営に階を付ける。設計・竣工年を足す
('relation/4250815', 'company', 'operator', 'remove', '東京MN1特定目的会社', null, null, 7),
('relation/4250815', 'company', 'operator', 'remove', '日本オープンエンド不動産投資法人', null, null, 7),
('relation/4250815', 'company', 'operator', 'remove', 'ジャパンリアルエステイト投資法人', null, null, 7),
('relation/4250815', 'company', 'operator', 'remove', 'PwC Japan有限責任監査法人', null, null, 7),
('relation/4250815', 'company', 'operator', 'remove', 'シティグループ証券', null, null, 7),
('relation/4250815', 'company', 'operator', 'remove', 'アンダーソン・毛利・友常法律事務所外国法共同事業', null, null, 7),
('relation/4250815', 'company', 'operator', 'change', 'アスコットジャパン', 'アスコットジャパン', '22階以上・サービスアパートメント', 7),
('relation/4250815', 'company', 'designer', 'add', null, '三菱地所設計', null, 7),
('relation/4250815', 'completion_year', null, 'add', null, '2017', null, 7),
-- #6 太陽生命日本橋ビル：管理会社と竣工年を足し、重複した再開発組合を消す
('way/187643714', 'company', 'property_manager', 'add', null, '三井不動産ビルマネジメント', null, 6),
('way/187643714', 'company', 'developer', 'remove', '日本橋二丁目地区再開発組合', null, null, 6),
('way/187643714', 'completion_year', null, 'add', null, '2018', null, 6),
-- #5 錦町トラッドスクエア：運営
('way/341313362', 'company', 'operator', 'add', null, '安田不動産', null, 5),
-- #4 神保町三井ビルディング：運営のテナントを消し、三井不動産を運営に
('way/139089043', 'company', 'operator', 'remove', 'ジェイシティ', null, null, 4),
('way/139089043', 'company', 'operator', 'remove', '三井不動産プライベートリート投資法人', null, null, 4),
('way/139089043', 'company', 'operator', 'remove', '旭化成ホームズ', null, null, 4),
('way/139089043', 'company', 'operator', 'remove', 'ジェイエイシーリクルートメント', null, null, 4),
('way/139089043', 'company', 'operator', 'add', null, '三井不動産', null, 4),
-- #3 テラススクエア：運営のテナント7社を消す
('way/369318438', 'company', 'operator', 'remove', 'テラススクエア管理組合', null, null, 3),
('way/369318438', 'company', 'operator', 'remove', '博報堂', null, null, 3),
('way/369318438', 'company', 'operator', 'remove', '住友商事', null, null, 3),
('way/369318438', 'company', 'operator', 'remove', '大修館A.S.', null, null, 3),
('way/369318438', 'company', 'operator', 'remove', '安田不動産', null, null, 3),
('way/369318438', 'company', 'operator', 'remove', 'パシフィックコンサルタンツ', null, null, 3),
('way/369318438', 'company', 'operator', 'remove', 'イオンフィナンシャルサービス', null, null, 3),
-- サピアタワー（チャットでの指摘）：管理・運営はジェイアール東日本ビルディングの1社。ほかの重複・テナントを消す
('way/91264848', 'company', 'operator', 'remove', '東日本旅客鉄道', null, null, null),
('way/91264848', 'company', 'operator', 'remove', 'JR東日本ビルディング', null, null, null),
('way/91264848', 'company', 'operator', 'remove', '日本ホテル', null, null, null),
('way/91264848', 'company', 'operator', 'remove', '石油資源開発', null, null, null),
('way/91264848', 'company', 'property_manager', 'remove', '日本ホテル', null, null, null),
('way/91264848', 'company', 'developer', 'remove', 'ジェイアール東日本ビルディング', null, null, null),
('way/91264848', 'company', 'developer', 'remove', '日本ホテル', null, null, null),
('way/91264848', 'company', 'designer', 'remove', '東日本旅客鉄道', null, null, null),
('way/91264848', 'company', 'designer', 'remove', 'ジェイアール東日本建築設計事務所', null, null, null);

-- 指摘の状態を「反映済み」にする（#8 竹橋合同ビルは、今のデータのままで内容と合っているので変更なし）
update public.building_reports set status = 'applied', reviewed_at = now(), admin_note = '文章の指摘を項目ごとの修正に直して反映' where id in (3, 4, 5, 6, 7, 9, 10, 11) and status = 'new';
update public.building_reports set status = 'applied', reviewed_at = now(), admin_note = '今のデータ（所有：国際協力銀行・国際協力機構・国家公務員共済組合連合会、運営なし）のままで内容と合っているため変更なし' where id = 8 and status = 'new';
