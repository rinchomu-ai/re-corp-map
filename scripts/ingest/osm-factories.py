"""
全国の OSM データから、工場の建物に名前を補う材料を取り出す（2026-12-02 ユーザー指示「工場なのに押せない・名前がない」）

  python -I scripts/ingest/osm-factories.py <japan-*.osm.pbf> <作業フォルダ>

出力（作業フォルダ）:
- factory-sites.jsonl     名前の付いた工場の敷地（landuse=industrial・man_made=works・industrial=*）。1行1件 {"name", "rings": [[[経度,緯度],...]], "bbox"}
- factory-buildings.jsonl 名前のない工場の建物（building=industrial・factory・manufacture）。1行1件 {"cid": "way/123", "lng", "lat"}
ライセンス: ODbL 1.0（© OpenStreetMap contributors）
"""
import json
import os
import sys

import osmium

FACTORY = {"industrial", "factory", "manufacture"}


def outer_rings(a):
    rings = []
    for outer in a.outer_rings():
        rings.append([[round(n.lon, 6), round(n.lat, 6)] for n in outer])
    return rings


class H(osmium.SimpleHandler):
    def __init__(self, sites, blds):
        super().__init__()
        self.sites, self.blds = sites, blds
        self.ns = self.nb = 0

    def area(self, a):
        t = a.tags
        try:
            b = t.get("building")
            if b in FACTORY and not (t.get("name:ja") or t.get("name")):
                rings = outer_rings(a)
                if not rings or not rings[0]:
                    return
                xs = [p[0] for p in rings[0]]
                ys = [p[1] for p in rings[0]]
                kind = "way" if a.from_way() else "relation"
                self.blds.write(json.dumps({"cid": f"{kind}/{a.orig_id()}", "lng": round(sum(xs) / len(xs), 6), "lat": round(sum(ys) / len(ys), 6)}) + "\n")
                self.nb += 1
                return
            name = t.get("name:ja") or t.get("name")
            if not name or b:
                return
            if t.get("landuse") == "industrial" or t.get("man_made") == "works" or (t.get("industrial") and t.get("landuse")):
                rings = outer_rings(a)
                if not rings:
                    return
                xs = [p[0] for r in rings for p in r]
                ys = [p[1] for r in rings for p in r]
                self.sites.write(json.dumps({"name": name, "rings": rings, "bbox": [min(xs), min(ys), max(xs), max(ys)]}, ensure_ascii=False) + "\n")
                self.ns += 1
        except osmium.InvalidLocationError:
            return


def main():
    src, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    idx = os.path.join(out, "nodes.idx")
    with open(os.path.join(out, "factory-sites.jsonl"), "w", encoding="utf-8") as s, open(os.path.join(out, "factory-buildings.jsonl"), "w", encoding="utf-8") as b:
        h = H(s, b)
        h.apply_file(src, locations=True, idx=f"sparse_file_array,{idx}")
    try:
        os.remove(idx)
    except OSError:
        pass
    print(json.dumps({"sites": h.ns, "factory_buildings": h.nb}))


if __name__ == "__main__":
    main()
