"""
PLATEAU の建物3Dモデル（3D Tiles, b3dm）をスマホ向けに軽くする
  python scripts/tiles/plateau-optimize.py [--area=shinagawa] [--only=data72.b3dm]

やること（形はそのまま。地図に出すのに要らないものを外し、写真を縮める）:
  1. 建物ごとの属性の表（batch table。浸水想定など。1区画の半分以上を占める）を外す。BATCH_LENGTH は 0 にする
  2. 外壁の写真（WebP、4096四方など）を 1/4（最小256）に縮めて WebP で入れ直す。スマホの画面用メモリが 1/16 になる
  3. 素材を「金属でない・つや消し」にする（映り込む景色がないと黒く見えるため）
  形（Draco 圧縮済み）・テクスチャ座標・タイルの分け方（tileset.json）はそのまま

入力: PLATEAU の配信（area ごとの URL）。元のファイルは ../re-corp-map-work/plateau/<area>/raw/ に保存し、2回目以降は再取得しない
出力: ../re-corp-map-work/plateau/<area>/opt/（tileset.json と data/*.b3dm）。scripts/tiles/plateau-upload.mjs で R2 に置く
出典: 3D都市モデル（Project PLATEAU）国土交通省、CC BY 4.0（加工して配信する）
"""
import io
import json
import os
import struct
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

AREAS = {
    "shinagawa": "https://assets.cms.plateau.reearth.io/assets/e3/6b15f6-43f5-442f-abb8-dea27f5b16c3/13109_shinagawa-ku_pref_2025_citygml_1_op_bldg_3dtiles_13109_shinagawa-ku_lod2/",
}
UA = os.environ.get("INGEST_USER_AGENT", "re-corp-map-ingest/0.1")
ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", ".."))
WORK = os.path.normpath(os.path.join(ROOT, "..", "re-corp-map-work", "plateau"))
SCALE = 4  # 写真を 1/SCALE に
MIN_TEX = 256
WEBP_QUALITY = 72


def arg(name, default=None):
    for a in sys.argv[1:]:
        if a.startswith(f"--{name}="):
            return a.split("=", 1)[1]
    return default


def fetch(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for i in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as r:
                data = r.read()
            with open(path + ".part", "wb") as f:
                f.write(data)
            os.replace(path + ".part", path)
            return
        except Exception as e:  # 通信の失敗は少し待って取り直す
            print(f"  取得に失敗（{i + 1}回目）: {url} {e}", file=sys.stderr)
            time.sleep(3 * (i + 1))
    raise RuntimeError(f"取得できません: {url}")


def pad4(b, fill=b"\x00"):
    return b + fill * ((4 - len(b) % 4) % 4)


def optimize_glb(glb):
    """glb の写真を縮め、素材をつや消しにして、バッファを詰め直す"""
    magic, ver, _ = struct.unpack("<4sII", glb[:12])
    assert magic == b"glTF" and ver == 2
    jl, jt = struct.unpack("<II", glb[12:20])
    J = json.loads(glb[20 : 20 + jl])
    rest = glb[20 + jl :]
    bin_ = b""
    if rest:
        bl, bt = struct.unpack("<II", rest[:8])
        bin_ = rest[8 : 8 + bl]
    views = J.get("bufferViews", [])
    # 写真の bufferView を縮めた WebP に差し替える
    new_data = {}
    for im in J.get("images", []):
        vi = im.get("bufferView")
        if vi is None:
            continue
        v = views[vi]
        raw = bin_[v.get("byteOffset", 0) : v.get("byteOffset", 0) + v["byteLength"]]
        img = Image.open(io.BytesIO(raw))
        img.load()
        w, h = img.size
        nw, nh = max(MIN_TEX, w // SCALE), max(MIN_TEX, h // SCALE)
        if (nw, nh) != (w, h):
            img = img.convert("RGB").resize((min(nw, w), min(nh, h)), Image.LANCZOS)
        out = io.BytesIO()
        img.save(out, "WEBP", quality=WEBP_QUALITY, method=4)
        new_data[vi] = out.getvalue()
        im["mimeType"] = "image/webp"
    # バッファを詰め直す（各 bufferView を4バイト境界で並べる）
    parts = []
    off = 0
    for i, v in enumerate(views):
        data = new_data.get(i)
        if data is None:
            data = bin_[v.get("byteOffset", 0) : v.get("byteOffset", 0) + v["byteLength"]]
        v["byteOffset"] = off
        v["byteLength"] = len(data)
        data = pad4(data)
        parts.append(data)
        off += len(data)
    newbin = b"".join(parts)
    if J.get("buffers"):
        J["buffers"][0]["byteLength"] = len(newbin)
    for m in J.get("materials", []):
        pbr = m.setdefault("pbrMetallicRoughness", {})
        pbr["metallicFactor"] = 0
        pbr["roughnessFactor"] = 1
    js = pad4(json.dumps(J, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), b" ")
    body = struct.pack("<II", len(js), 0x4E4F534A) + js
    if newbin:
        body += struct.pack("<II", len(newbin), 0x004E4942) + newbin
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body


def optimize_b3dm(b):
    magic, ver, _, ftj, ftb, btj, btb = struct.unpack("<4sIIIIII", b[:28])
    assert magic == b"b3dm"
    ft = json.loads(b[28 : 28 + ftj]) if ftj else {}
    ftbin = b[28 + ftj : 28 + ftj + ftb]
    glb = b[28 + ftj + ftb + btj + btb :]
    # 建物ごとの属性の表は地図では使わない。外す
    ft["BATCH_LENGTH"] = 0
    ftjs = pad4(json.dumps(ft, separators=(",", ":")).encode("utf-8"), b" ")
    # 本体（glb）は8バイト境界から始める
    head_len = 28 + len(ftjs) + len(ftbin)
    pad = (8 - head_len % 8) % 8
    ftjs += b" " * pad
    newglb = optimize_glb(glb)
    total = 28 + len(ftjs) + len(ftbin) + len(newglb)
    return struct.pack("<4sIIIIII", b"b3dm", 1, total, len(ftjs), len(ftbin), 0, 0) + ftjs + ftbin + newglb


def main():
    area = arg("area", "shinagawa")
    base = AREAS[area]
    raw_dir = os.path.join(WORK, area, "raw")
    opt_dir = os.path.join(WORK, area, "opt")
    ts_raw = os.path.join(raw_dir, "tileset.json")
    fetch(base + "tileset.json", ts_raw)
    ts = json.load(open(ts_raw, encoding="utf-8"))
    uris = []

    def walk(n):
        if "content" in n:
            uris.append(n["content"]["uri"])
        for c in n.get("children", []):
            walk(c)

    walk(ts["root"])
    only = arg("only")
    if only:
        uris = [u for u in uris if u.endswith(only)]
    print(f"{area}: {len(uris)} 区画")

    def one(u):
        src = os.path.join(raw_dir, u)
        fetch(base + u, src)
        dst = os.path.join(opt_dir, u)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        b = open(src, "rb").read()
        nb = optimize_b3dm(b)
        open(dst, "wb").write(nb)
        return len(b), len(nb)

    with ThreadPoolExecutor(6) as ex:
        res = list(ex.map(one, uris))
    os.makedirs(opt_dir, exist_ok=True)
    with open(os.path.join(opt_dir, "tileset.json"), "w", encoding="utf-8") as f:
        json.dump(ts, f, ensure_ascii=False, separators=(",", ":"))
    a = sum(r[0] for r in res)
    o = sum(r[1] for r in res)
    mx = max(r[1] for r in res)
    print(f"元 {a / 1e6:.1f}MB → {o / 1e6:.1f}MB（最大の区画 {mx / 1e6:.2f}MB）")


if __name__ == "__main__":
    main()
