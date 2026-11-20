"""candidates.json の施設に座標と住所を付ける（normalize.py の後に実行。candidates.json を上書き更新）。
  python -E -P scripts/public-facilities/geocode.py [--skip-osm]
1. 住所はあるが座標が無い施設 → 国土地理院 AddressSearch で座標化
2. 住所も座標も無い施設 → 手元の OSM 全国データ（../re-corp-map-work/osm/*.osm.pbf）で施設名が一致する要素を探す
   - name / official_name / alt_name を正規化して照合（自治体名・「都立」等の接頭辞と括弧内は除く。4文字未満は照合しない）
   - 一致候補が3か所以内で、地理院の逆ジオコーダの結果が設置自治体（都道府県、市区町村の施設なら市区町村まで）と一致し、
     それらが 500m 以内にまとまるときだけ採用
   - 住所は逆ジオコーダの「市区町村＋町字」（番地なし）。address_source にその旨を書く
3. 結果はすべて未確認。location_source に方法と OSM 要素 ID を残す（OSM は ODbL 1.0、© OpenStreetMap contributors）
OSM の読み込みは 3 パス（relation → way → node）。結果は %TEMP%/public-facilities/osm-match.json にキャッシュ。
地理院への問い合わせは 1.1 秒間隔、結果は %TEMP%/public-facilities/gsi-cache.json にキャッシュ。"""
import glob, json, math, os, re, sys, time, unicodedata, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import WORK, OUT, REPO, UA, write_json

sys.stdout.reconfigure(encoding="utf-8")
CAND = os.path.join(OUT, "candidates.json")
OSM_CACHE = os.path.join(WORK, "osm-match.json")
GSI_CACHE = os.path.join(WORK, "gsi-cache.json")
MUNI = json.load(open(os.path.join(REPO, "public", "data", "muni.json"), encoding="utf-8"))
PREFIX = re.compile(r"^(東京都|北海道|秋田県|長崎県|長崎市|品川区|世田谷区)?(立)?|^(都|道|府|県|市|区|町|村)立")


def key(s):
    s = unicodedata.normalize("NFKC", s or "")
    s = re.sub(r"[（(【\[].*?[）)】\]]", "", s)
    s = re.sub(r"[\s・･\-‐ー－―〜~「」『』]", "", s)
    s = PREFIX.sub("", s)
    s = PREFIX.sub("", s)
    return s if len(s) >= 4 else ""


SUFFIX = re.compile(r"([A-ZＡ-Ｚ]館|本館|別館|新館|旧館|東館|西館|南館|北館|分館|[(（].*?[)）])$")


def keys_of(name):
    """照合キー：そのまま／末尾の「A館・本館・別館」などを外したもの（例：マリンメッセ福岡A館 → マリンメッセ福岡）"""
    k1 = key(name)
    k2 = key(SUFFIX.sub("", unicodedata.normalize("NFKC", name or "").strip()))
    return [k for k in dict.fromkeys([k1, k2]) if k]


# ---------- OSM ----------
def osm_scan(keys):
    import osmium
    pbf = sorted(glob.glob(os.path.join(REPO, "..", "re-corp-map-work", "osm", "*.osm.pbf")))[-1]

    def match(tags):
        for t in ("name", "official_name", "alt_name", "name:ja"):
            v = tags.get(t)
            if v:
                for part in v.split(";"):
                    k = key(part)
                    if k in keys:
                        return k, v
        return None

    rel, rel_ways, ways, need_nodes, nodes = [], {}, [], set(), {}

    class R(osmium.SimpleHandler):
        def relation(self, r):
            m = match(r.tags)
            if m:
                ws = [x.ref for x in r.members if x.type == "w"][:400]
                rel.append({"id": f"r{r.id}", "key": m[0], "name": m[1], "ways": ws})
                for w in ws:
                    rel_ways.setdefault(w, []).append(len(rel) - 1)

    class W(osmium.SimpleHandler):
        def way(self, w):
            m = match(w.tags)
            if m or w.id in rel_ways:
                refs = [n.ref for n in w.nodes]
                refs = refs[:: max(1, len(refs) // 50)]
                need_nodes.update(refs)
                ways.append({"id": f"w{w.id}", "wid": w.id, "key": m[0] if m else None, "name": m[1] if m else None, "refs": refs})

    class N(osmium.SimpleHandler):
        def node(self, n):
            if n.id in need_nodes:
                nodes[n.id] = (n.location.lon, n.location.lat)
            m = match(n.tags)
            if m:
                found.append({"id": f"n{n.id}", "key": m[0], "name": m[1], "lon": n.location.lon, "lat": n.location.lat})

    found = []
    t = time.time()
    R().apply_file(pbf)
    print("relation", len(rel), int(time.time() - t), "s", flush=True)
    W().apply_file(pbf)
    print("way", len(ways), int(time.time() - t), "s", flush=True)
    N().apply_file(pbf)
    print("node", len(found), int(time.time() - t), "s", flush=True)

    def center(refs):
        pts = [nodes[r] for r in refs if r in nodes]
        if not pts:
            return None
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        return ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)

    wc = {}
    for w in ways:
        c = center(w["refs"])
        wc[w["wid"]] = c
        if w["key"] and c:
            found.append({"id": w["id"], "key": w["key"], "name": w["name"], "lon": c[0], "lat": c[1]})
    for r in rel:
        cs = [wc[w] for w in r["ways"] if wc.get(w)]
        if cs:
            xs, ys = [c[0] for c in cs], [c[1] for c in cs]
            found.append({"id": r["id"], "key": r["key"], "name": r["name"], "lon": (min(xs) + max(xs)) / 2, "lat": (min(ys) + max(ys)) / 2})
    by = {}
    for f in found:
        by.setdefault(f["key"], []).append(f)
    return by


# ---------- 地理院 ----------
gsi = json.load(open(GSI_CACHE, encoding="utf-8")) if os.path.exists(GSI_CACHE) else {}
_last = [0.0]


def gsi_get(url):
    if url in gsi:
        return gsi[url]
    d = time.time() - _last[0]
    if d < 1.1:
        time.sleep(1.1 - d)
    _last[0] = time.time()
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=30) as r:
            v = json.loads(r.read() or b"null")
    except Exception:
        return None
    gsi[url] = v
    if len(gsi) % 25 == 0:
        write_json(GSI_CACHE, gsi)
    return v


def reverse(lon, lat):
    j = gsi_get(f"https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat={lat:.6f}&lon={lon:.6f}") or {}
    r = j.get("results") if isinstance(j, dict) else None
    if not r:
        return None
    muni = MUNI.get(str(int(r.get("muniCd", "0") or 0)), "")
    return muni, (muni + (r.get("lv01Nm") or "").replace("－", "")) if muni else None


def forward(addr):
    j = gsi_get("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + urllib.parse.quote(addr))
    if j:
        lon, lat = j[0]["geometry"]["coordinates"]
        return lon, lat, j[0]["properties"].get("title")
    return None


def dist(a, b):
    return math.hypot((a[0] - b[0]) * 91000, (a[1] - b[1]) * 111000)


def main():
    d = json.load(open(CAND, encoding="utf-8"))
    facs = d["facilities"]
    st = {"forward": 0, "osm": 0, "osm_ambiguous": 0, "osm_mismatch": 0, "osm_none": 0}
    # 1. 住所あり・座標なし
    for f in facs:
        if f["address"] and f["latitude"] is None:
            a = re.sub(r"（.*?）|\(.*?\)", "", f["address"])
            g = forward(a)
            if g:
                f["latitude"], f["longitude"] = g[1], g[0]
                f["location_source"] = {"method": "国土地理院 AddressSearch（住所から）", "matched": g[2], "verification_status": "未確認"}
                st["forward"] += 1
    # 2. OSM 名称一致
    todo = [f for f in facs if not f["address"] and f["latitude"] is None and keys_of(f["facility_name"])]
    if "--skip-osm" not in sys.argv:
        idx = os.path.join(WORK, "osm-names.sqlite")
        if os.path.exists(idx):
            # osm_index.py で作った全国の施設名索引を引く（OSM を読み直さない）
            import sqlite3
            db = sqlite3.connect(idx)
            by = {}
            for k in {k for f in todo for k in keys_of(f["facility_name"])}:
                rows = db.execute("select name, osm_id, lon, lat from names where key=?", (k,)).fetchall()
                if rows:
                    by[k] = [{"id": r[1], "key": k, "name": r[0], "lon": r[2], "lat": r[3]} for r in rows]
        else:
            # 索引が無いときは従来どおり（新しいキーだけ OSM を読む）
            cache = json.load(open(OSM_CACHE, encoding="utf-8")) if os.path.exists(OSM_CACHE) else {}
            if "by" not in cache:
                cache = {"keys": sorted(cache), "by": cache}
            want = {k for f in todo for k in keys_of(f["facility_name"])} - set(cache["keys"])
            if want:
                cache["by"].update(osm_scan(want))
                cache["keys"] = sorted(set(cache["keys"]) | want)
                write_json(OSM_CACHE, cache)
            by = cache["by"]
        for f in todo:
            cands = next((by[k] for k in keys_of(f["facility_name"]) if by.get(k)), [])
            if not cands:
                st["osm_none"] += 1
                continue
            if len(cands) > 3:
                # 同名が多いものは、近接して1か所にまとまる場合だけ（例：同じ公園の node と way）
                c0 = (cands[0]["lon"], cands[0]["lat"])
                if not all(dist(c0, (c["lon"], c["lat"])) < 500 for c in cands):
                    st["osm_ambiguous"] += 1
                    continue
                cands = cands[:1]
            want = (f["pref"] + f["muni"]) if f["muni"] else f["pref"]
            ok = []
            for c in cands:
                rv = reverse(c["lon"], c["lat"])
                if rv and rv[0].startswith(want):
                    ok.append((c, rv[1]))
            if not ok:
                st["osm_mismatch"] += 1
                continue
            p0 = (ok[0][0]["lon"], ok[0][0]["lat"])
            if not all(dist(p0, (c["lon"], c["lat"])) < 500 for c, _ in ok):
                st["osm_ambiguous"] += 1
                continue
            c, addr = ok[0]
            f["latitude"], f["longitude"] = round(c["lat"], 6), round(c["lon"], 6)
            f["address"] = addr
            f["address_source"] = "国土地理院 逆ジオコーダ（OSM の位置から。町字まで・番地なし）"
            f["location_source"] = {"method": "OSM 施設名一致", "osm_ids": [x["id"] for x, _ in ok], "osm_name": c["name"],
                                    "license": "ODbL 1.0 © OpenStreetMap contributors", "verification_status": "未確認"}
            st["osm"] += 1
    write_json(GSI_CACHE, gsi)
    d["geocoded_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    write_json(CAND, d)
    print(st)
    print("住所あり", sum(1 for f in facs if f["address"]), "/ 座標あり", sum(1 for f in facs if f["latitude"] is not None), "/ 全", len(facs))


if __name__ == "__main__":
    main()
