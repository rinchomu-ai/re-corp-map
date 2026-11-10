"""
全国の OSM データから、名前の付いた「施設の点」（店・会社・ホテル・病院など）を取り出す

  python -I scripts/ingest/osm-pois.py <japan-*.osm.pbf> <出力.jsonl>

- 建物の形そのものに名前がない建物に、中にある施設の名前を補うための材料（poi-names.ts が使う）
- 点（node）だけを読む。建物の形の組み立て（大量のメモリが必要）はしない
- 1行1件: [経度, 緯度, 名前, 種類("shop=convenience" など)]
- ライセンス: ODbL 1.0（© OpenStreetMap contributors）
"""
import json
import sys

import osmium

KEYS = ("tourism", "office", "amenity", "shop", "healthcare", "leisure", "craft", "club", "company")
# 建物の名前の手がかりにならない小物・設備は除く
SKIP = {
    "amenity": {
        "parking", "parking_entrance", "parking_space", "bicycle_parking", "motorcycle_parking", "vending_machine", "bench",
        "toilets", "atm", "post_box", "waste_basket", "waste_disposal", "recycling", "drinking_water", "telephone",
        "charging_station", "shelter", "clock", "fountain", "smoking_area", "taxi", "bus_station", "loading_dock",
        "grit_bin", "letter_box", "water_point", "hunting_stand", "public_bookcase",
    },
    "tourism": {"information", "viewpoint", "artwork", "picnic_site", "attraction"},
    "leisure": {"pitch", "playground", "park", "garden", "picnic_table", "swimming_pool", "track", "slipway", "outdoor_seating"},
}


class H(osmium.SimpleHandler):
    def __init__(self, out):
        super().__init__()
        self.out = out
        self.n = 0

    def node(self, n):
        t = n.tags
        name = t.get("name:ja") or t.get("name")
        if not name:
            return
        for k in KEYS:
            v = t.get(k)
            if v is None:
                continue
            if v in SKIP.get(k, ()):
                return
            if not n.location.valid():
                return
            self.out.write(json.dumps([round(n.location.lon, 6), round(n.location.lat, 6), name, f"{k}={v}"], ensure_ascii=False) + "\n")
            self.n += 1
            return


def main():
    src, dst = sys.argv[1], sys.argv[2]
    with open(dst, "w", encoding="utf-8") as out:
        h = H(out)
        h.apply_file(src, locations=False)
    print(json.dumps({"pois": h.n}))


if __name__ == "__main__":
    main()
