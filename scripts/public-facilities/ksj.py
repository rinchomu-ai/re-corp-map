"""国土数値情報（国土交通省）の公開データから、公立の施設の点（名称・座標・設置者）を取り出す。
  python -E -P scripts/public-facilities/ksj.py
出力: %TEMP%/public-facilities/ksj-points.json（約30MBなのでリポジトリに入れない。ksj-to-map.ts が地図の建物に結び付ける）

使うのは利用条件が「オープンデータ（CC BY 4.0）」の版だけ（古い版・国や都道府県の機関・公共施設2006年版などの「非商用」は使わない）。
- 学校 P29（2023年度）：管理者コード 2＝都道府県・3＝市区町村 のものだけ（1＝国、4＝私立は除く）
- 市区町村役場等及び公的集会施設 P05（2022年度）：市区町村が設置・管理する施設（設置者は行政区域コードの市区町村）
設置者の名前は行政区域コード → 国土地理院の市区町村コード表（public/data/muni.json）。政令市の区は市にまとめる。
出典表示：「国土数値情報（学校データ・市区町村役場等及び公的集会施設データ）」（国土交通省）を加工して作成。結果はすべて未確認。
取得は1ファイルずつ2秒以上空ける。ダウンロードは %TEMP%/public-facilities/ksj/。"""
import io, json, os, re, sys, time, urllib.request, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import WORK, OUT, REPO, UA, write_json

sys.stdout.reconfigure(encoding="utf-8")
D = os.path.join(WORK, "ksj")
MUNI = json.load(open(os.path.join(REPO, "public", "data", "muni.json"), encoding="utf-8"))
PREFS = "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split()
SOURCES = {
    "P29": {"url": "https://nlftp.mlit.go.jp/ksj/gml/data/P29/P29-23/P29-23_GML.zip", "page": "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P29-2023.html",
            "title": "国土数値情報（学校データ）令和5年度", "credit": "「国土数値情報（学校データ）」（国土交通省）を加工して作成"},
    "P05": {"url": "https://nlftp.mlit.go.jp/ksj/gml/data/P05/P05-22/P05-22_GML.zip", "page": "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P05-2022.html",
            "title": "国土数値情報（市区町村役場等及び公的集会施設データ）令和4年度", "credit": "「国土数値情報（市区町村役場等及び公的集会施設データ）」（国土交通省）を加工して作成"},
}


def fetch(sid):
    os.makedirs(D, exist_ok=True)
    p = os.path.join(D, os.path.basename(SOURCES[sid]["url"]))
    if not os.path.exists(p):
        with urllib.request.urlopen(urllib.request.Request(SOURCES[sid]["url"], headers={"User-Agent": UA}), timeout=120) as r:
            open(p, "wb").write(r.read())
        time.sleep(2)
    return zipfile.ZipFile(p)


def geojsons(z):
    """zip の中の geojson（入れ子の zip も開く）"""
    for n in z.namelist():
        if n.endswith(".geojson"):
            yield json.loads(z.read(n))
        elif n.endswith(".zip"):
            yield from geojsons(zipfile.ZipFile(io.BytesIO(z.read(n))))


def muni_name(code):
    """行政区域コード → 市区町村名（都道府県名を除く）。政令市の区は市にまとめる"""
    full = MUNI.get(str(int(code))) if code and code.isdigit() else None
    if not full:
        return None
    pref = PREFS[int(code[:2]) - 1] if code[:2].isdigit() and 1 <= int(code[:2]) <= 47 else ""
    name = full[len(pref):] if full.startswith(pref) else full
    m = re.match(r"^(.+?市).+区$", name)
    return m.group(1) if m else name


def point(f):
    g = f.get("geometry") or {}
    if g.get("type") == "Point":
        return g["coordinates"][:2]
    return None


def main():
    out, st = [], {}
    z = fetch("P29")
    n = 0
    for g in geojsons(z):
        for f in g["features"]:
            p, pt = f["properties"], point(f)
            if not pt or p.get("P29_006") not in ("2", "3"):
                continue
            code = p.get("P29_001") or ""
            est = PREFS[int(code[:2]) - 1] if p["P29_006"] == "2" and code[:2].isdigit() else muni_name(code)
            if not est or not p.get("P29_004"):
                continue
            out.append({"name": p["P29_004"], "lon": pt[0], "lat": pt[1], "address": p.get("P29_005"), "establisher": est,
                        "level": "都道府県" if p["P29_006"] == "2" else "市区町村", "kind": "学校", "source": "P29"})
            n += 1
    st["学校（公立）"] = n
    z = fetch("P05")
    n = 0
    for g in geojsons(z):
        for f in g["features"]:
            p, pt = f["properties"], point(f)
            est = muni_name(p.get("P05_001") or "")
            if not pt or not est or not p.get("P05_003"):
                continue
            out.append({"name": p["P05_003"], "lon": pt[0], "lat": pt[1], "address": p.get("P05_004"), "establisher": est,
                        "level": "市区町村", "kind": "役場・公的集会施設", "source": "P05"})
            n += 1
    st["役場・公的集会施設"] = n
    write_json(os.path.join(WORK, "ksj-points.json"), {"sources": SOURCES, "points": out})
    print(st, "合計", len(out))


if __name__ == "__main__":
    main()
