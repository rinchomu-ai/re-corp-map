"""
PLATEAU の建物3Dモデル（3D Tiles）の区画ごとに、入っている建物の代表点（経度・緯度）を書き出す
  python scripts/tiles/plateau-centroids.py [--area=shinagawa]

入力: ../re-corp-map-work/plateau/<area>/raw/（plateau-optimize.py が保存した元のファイル）
出力: ../re-corp-map-work/plateau/<area>/centroids.json  { "data/data72.b3dm": [[経度, 緯度], ...], ... }
用途: scripts/tiles/plateau-heights.ts が、地図の OSM の建物がどの区画の3Dモデルで描かれるかを決める
      （地図では、その区画の3Dモデルが届いてから OSM の箱を消す）
"""
import json
import os
import struct
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", ".."))
WORK = os.path.normpath(os.path.join(ROOT, "..", "re-corp-map-work", "plateau"))


def main():
    area = next((a.split("=", 1)[1] for a in sys.argv[1:] if a.startswith("--area=")), "shinagawa")
    raw = os.path.join(WORK, area, "raw")
    ts = json.load(open(os.path.join(raw, "tileset.json"), encoding="utf-8"))
    uris = []

    def walk(n):
        if "content" in n:
            uris.append(n["content"]["uri"])
        for c in n.get("children", []):
            walk(c)

    walk(ts["root"])
    out = {}
    n = 0
    for u in uris:
        b = open(os.path.join(raw, u), "rb").read()
        _, _, _, ftj, ftb, btj, btb = struct.unpack("<4sIIIIII", b[:28])
        ft = json.loads(b[28 : 28 + ftj])
        cnt = ft.get("BATCH_LENGTH", 0)
        bt = json.loads(b[28 + ftj + ftb : 28 + ftj + ftb + btj])
        binb = b[28 + ftj + ftb + btj : 28 + ftj + ftb + btj + btb]

        def col(k):
            v = bt[k]
            if isinstance(v, list):
                return v
            assert v["componentType"] == "DOUBLE"
            return list(struct.unpack_from(f"<{cnt}d", binb, v["byteOffset"]))

        xs, ys = col("_x"), col("_y")
        out[u] = [[round(x, 6), round(y, 6)] for x, y in zip(xs, ys)]
        n += cnt
    with open(os.path.join(WORK, area, "centroids.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"{area}: {len(uris)} 区画、建物 {n} 棟")


if __name__ == "__main__":
    main()
