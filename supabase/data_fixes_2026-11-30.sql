-- 2026-11-30 実行済み：NEC玉川ルネッサンスシティ（N棟・S棟とも会社の情報がなかった）
-- 出典：大林組 実績（https://www.obayashi.co.jp/chronicle/works/42810.html）、PC Watch 2005-05-11（サウスタワー 2000年4月・ノースタワー 2005年5月開業）、NEC 2013-09-30 お知らせ（信託受益権の取得）
insert into public.building_overrides (building_key, field, role, action, before, after) values
('way/123458557','name',null,'change',null,'NEC玉川ルネッサンスシティ サウスタワー（S棟）'),
('way/123458557','completion_year',null,'add',null,'2000-04'),
('way/123458557','company','owner','add',null,'日本電気'),
('way/123458557','company','developer','add',null,'日本電気'),
('way/123458557','company','operator','add',null,'日本電気'),
('way/123458557','company','general_contractor','add',null,'大林組'),
('way/123458551','name',null,'change',null,'NEC玉川ルネッサンスシティ ノースタワー（N棟）'),
('way/123458551','completion_year',null,'add',null,'2005-05'),
('way/123458551','company','owner','add',null,'日本電気'),
('way/123458551','company','developer','add',null,'日本電気'),
('way/123458551','company','operator','add',null,'日本電気'),
('way/123458551','company','general_contractor','add',null,'大林組');
