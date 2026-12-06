"""
全国の OSM データから、ブランド・運営会社の付いた「施設の点」（店・銀行・事務所など）を取り出す

  python -I scripts/ingest/osm-brand-pois.py <japan-*.osm.pbf> <出力.jsonl>

- 建物に入っている支店・店舗の会社（入居）を付けるための材料（scripts/focus/osm-tenants.ts が使う）
- 点（node）だけを読む
- 1行1件: [経度, 緯度, 名前, 種類, brand, brand:wikidata, operator]
- 2026-12-06 ユーザー指示「テナントも、本店でも支店でも大事」
- ライセンス: ODbL 1.0（© OpenStreetMap contributors）
"""
import json
import sys

import osmium

KEYS = ("shop", "amenity", "office", "tourism", "healthcare", "leisure")


class H(osmium.SimpleHandler):
    def __init__(self, out):
        super().__init__()
        self.out = out
        self.n = 0

    def node(self, n):
        t = n.tags
        brand = t.get("brand:ja") or t.get("brand")
        op = t.get("operator:ja") or t.get("operator")
        if not brand and not op:
            return
        kind = next((f"{k}={t.get(k)}" for k in KEYS if t.get(k)), None)
        if not kind:
            return
        self.out.write(json.dumps([round(n.location.lon, 6), round(n.location.lat, 6), t.get("name:ja") or t.get("name") or "", kind, brand or "", t.get("brand:wikidata") or "", op or ""], ensure_ascii=False) + "\n")
        self.n += 1


with open(sys.argv[2], "w", encoding="utf-8") as f:
    h = H(f)
    h.apply_file(sys.argv[1], locations=False)
    print("点", h.n)
