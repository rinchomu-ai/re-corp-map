"""parsed/ の行を正規化して data/public-facilities/candidates.json を作る（候補。地図・research.json には入れない）。
  python -E -P scripts/public-facilities/normalize.py
- 設置者：一覧を公表した自治体（その自治体の「指定管理者制度導入施設一覧」に載る＝その自治体の公の施設）
- 指定管理者：一覧の記載どおり。法人種別は名称から判定（略称は展開）。共同事業体は「共同事業体」として残す
- 所有者は推測しない（設置者から補完しない）
- 施設種別は名称のキーワードからの推定（category_basis に明記）
- 住所：資料に書かれていればそれ、無ければ同じ自治体の公共施設オープンデータと施設名が一致したものだけ補う
- 品川区の選定結果報告書は「候補者選定」の段階なので verification_status=未確認、note に明記"""
import datetime, hashlib, json, os, re, sys, unicodedata
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import RAW, WORK, OUT, load_sources, write_json

sys.stdout.reconfigure(encoding="utf-8")
PARSED = os.path.join(WORK, "parsed")

ABBR = [("公財", "公益財団法人"), ("一財", "一般財団法人"), ("公社", "公益社団法人"), ("一社", "一般社団法人"),
        ("社福", "社会福祉法人"), ("福", "社会福祉法人"), ("株", "株式会社"), ("有", "有限会社"), ("NPO", "特定非営利活動法人"),
        ("特非", "特定非営利活動法人"), ("学", "学校法人"), ("医", "医療法人"), ("合", "合同会社"), ("独", "独立行政法人")]
TYPES = ["公益財団法人", "一般財団法人", "公益社団法人", "一般社団法人", "社会福祉法人", "特定非営利活動法人", "株式会社", "有限会社",
         "合同会社", "合資会社", "合名会社", "学校法人", "医療法人", "地方独立行政法人", "国立研究開発法人", "独立行政法人", "社会医療法人",
         "社会福祉協議会", "協同組合", "生活協同組合", "農業協同組合", "漁業協同組合", "森林組合"]
CATS = [("文化", r"ホール|会館|劇場|文化|美術館|博物館|資料館|記念館|音楽|芸術|能楽|郷土館|歴史館|ミュージアム"),
        ("展示・会議", r"コンベンション|展示場|会議場|国際会議|メッセ|産業支援交流|産業会館"),
        ("スポーツ", r"体育|プール|競技場|スポーツ|野球場|テニス|武道|運動|球技|スタジアム|アリーナ|スケート|射撃|弓道|トレーニング|漕艇|ゴルフ"),
        ("公園", r"公園|庭園|動物園|植物園|緑地|霊園|水族館"),
        ("教育", r"図書館|学習|少年自然の家|青少年|公民館|生涯学習|研修|科学館|天文|教育"),
        ("福祉", r"福祉|老人|高齢|特別養護|介護|保育|児童|障害|つばさの家|グループホーム|子育て|多機能|デイ|療育|ケア|ホーム|乳幼児|援護|更生|母子"),
        ("観光", r"観光|温泉|キャンプ|宿泊|ロッジ|物産|道の駅|海水浴|ビジターセンター|交流館|ふれあい"),
        ("交流", r"コミュニティ|市民活動|区民|市民センター|交流|集会|地区センター|男女共同参画|ボランティア|国際"),
        ("駐車場・駐輪場", r"駐車場|駐輪場|自転車"),
        ("住宅", r"住宅|団地"),
        ("医療・保健", r"病院|診療所|健康|保健|医療")]


def nfkc(s):
    return unicodedata.normalize("NFKC", s or "").strip()


def norm_name(s):
    s = nfkc(s)
    s = re.sub(r"\s+", "", s)
    return s


def key_name(s, muni=None, pref=None):
    k = norm_name(s)
    for p in filter(None, [f"{muni}立" if muni else None, muni, f"{pref}立" if pref else None, pref, "都立", "道立", "県立", "市立", "区立"]):
        if k.startswith(p):
            k = k[len(p):]
    return re.sub(r"[()（）・\-ー]", "", k)


def norm_org(raw):
    s = nfkc(raw)
    s = re.sub(r"\s+", " ", s).strip(" 　")
    s = s.replace("㈱", "株式会社").replace("㈲", "有限会社").replace("㈶", "財団法人").replace("㈳", "社団法人").replace("(福)", "社会福祉法人")
    for a, full in ABBR:
        s = re.sub(rf"\({re.escape(a)}\)\s*", full, s)
    s = re.sub(r"(公益財団法人|一般財団法人|公益社団法人|一般社団法人|社会福祉法人|特定非営利活動法人|株式会社|有限会社|学校法人)\s+", r"\1", s)
    s = re.sub(r"\s+(株式会社|有限会社)$", r"\1", s)
    return s


def org_type(name):
    if re.search(r"共同事業体|グループ|JV|コンソーシアム|共同企業体", name):
        return "共同事業体"
    for t in TYPES:
        if t in name:
            return t
    if re.search(r"NPO法人", name):
        return "特定非営利活動法人"
    if re.fullmatch(r".+?(都|道|府|県|市|区|町|村)", name) and len(name) <= 8:
        return "地方公共団体"
    if re.search(r"組合$|組合連合会$", name):
        return "組合"
    if re.search(r"パートナーズ$|マネージメントチーム$|マネジメントチーム$", name):
        return "共同事業体（名称から推定）"
    if name == "日本赤十字社":
        return "日本赤十字社"
    if name.endswith("住宅供給公社"):
        return "地方住宅供給公社"
    if re.search(r"協議会$|自治会|町会|連合会$|委員会$|振興会$", name):
        return "任意団体等（要確認）"
    return "不明"


ERA = {"R": 2018, "令和": 2018, "H": 1988, "平成": 1988}


def parse_date(s):
    s = nfkc(s).replace("元年", "1年").replace("元.", "1.")
    m = re.search(r"(令和|平成|R|H)\s*(\d{1,2})\s*[年.]\s*(\d{1,2})\s*[月.]\s*(\d{1,2})", s)
    if m:
        y = ERA[m.group(1)] + int(m.group(2))
        try:
            return datetime.date(y, int(m.group(3)), int(m.group(4))).isoformat()
        except ValueError:
            return None
    m = re.search(r"(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})", s)
    if m:
        return datetime.date(*map(int, m.groups())).isoformat()
    return None


def parse_ym(s, end):
    """「R5.4」のように日の無い書き方（福岡県）。開始は1日、終了は月末"""
    m = re.search(r"(令和|平成|R|H)\s*(\d{1,2})\s*[年.]\s*(\d{1,2})(?!\d|\s*[.月]\s*\d)", nfkc(s).replace("元", "1"))
    if not m:
        return None
    y, mo = ERA[m.group(1)] + int(m.group(2)), int(m.group(3))
    if not 1 <= mo <= 12:
        return None
    if not end:
        return datetime.date(y, mo, 1).isoformat()
    nx = datetime.date(y + (mo == 12), mo % 12 + 1, 1)
    return (nx - datetime.timedelta(days=1)).isoformat()


def parse_period(raw):
    s = nfkc(raw)
    parts = re.split(r"～|~|〜|から|-(?=\s*[RH令平])", s, maxsplit=1)
    if len(parts) == 2:
        return parse_date(parts[0]) or parse_ym(parts[0], False), parse_date(parts[1]) or parse_ym(parts[1], True)
    return parse_date(s), None


def category(name):
    n = nfkc(name)
    for c, rx in CATS:
        if re.search(rx, n):
            return c
    return "その他"


def clean_fac(name):
    s = nfkc(name)
    s = re.sub(r"^\d+\s+", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def main():
    sources = load_sources()
    log = json.load(open(os.path.join(RAW, "_log.json"), encoding="utf-8"))
    summ = json.load(open(os.path.join(PARSED, "_summary.json"), encoding="utf-8"))
    # 住所補完用の公共施設一覧
    fl = {}
    for s in sources:
        if s["kind"] == "facility_list" and os.path.exists(os.path.join(PARSED, f"{s['id']}.json")):
            for r in json.load(open(os.path.join(PARSED, f"{s['id']}.json"), encoding="utf-8")):
                fl.setdefault(s["muni"], {}).setdefault(key_name(r["name"], s["muni"], s["pref"]), []).append({**r, "source_id": s["id"]})
    facilities = {}
    src_report = []
    for s in sources:
        if s["kind"] in ("facility_list", "reference"):
            continue
        p = os.path.join(PARSED, f"{s['id']}.json")
        rows = json.load(open(p, encoding="utf-8")) if os.path.exists(p) else []
        gov = s["muni"] or s["pref"]
        gov_name = gov if not s["muni"] else s["muni"]
        rep = {"source_id": s["id"], "title": s["title"], "rows": len(rows), "facilities": 0, "with_operator": 0,
               "with_period": 0, "with_address": 0, "unusable_reason": summ.get(s["id"], {}).get("error")}
        seen_here = set()
        for r in rows:
            fname = clean_fac(r["facility_name_raw"])
            op = norm_org(r["operator_raw"])
            if not fname or not op or re.fullmatch(r"[-－―ー・]+|未定|直営", op):
                continue
            k = (gov, key_name(fname, s["muni"], s["pref"]))
            fid = "pf-" + hashlib.sha1("|".join(k).encode()).hexdigest()[:12]
            f = facilities.get(fid)
            if not f:
                f = facilities[fid] = {
                    "facility_id": fid, "facility_name": fname, "facility_aliases": [],
                    "facility_category": category(fname), "category_basis": "施設名のキーワードから推定",
                    "pref": s["pref"], "muni": s["muni"], "address": None, "address_source": None, "latitude": None, "longitude": None,
                    "establisher": {"name": gov_name, "level": s["level"], "basis": "設置自治体の指定管理者関係資料に掲載", "source_id": s["id"]},
                    "relationships": [], "data_status": "候補"}
            elif fname != f["facility_name"] and fname not in f["facility_aliases"]:
                f["facility_aliases"].append(fname)
            vf, vt = parse_period(r.get("period_raw", ""))
            addr = nfkc(r.get("address_raw", "")) or None
            if addr and not f["address"]:
                f["address"], f["address_source"] = addr, s["id"]
            stage = r.get("stage")
            rel = {"relationship_type": "指定管理者", "organization_name": op, "organization_name_raw": r["operator_raw"],
                   "organization_type": org_type(op), "designation_period": {"from": vf, "to": vt, "raw": r.get("period_raw", "")},
                   "selection_method": nfkc(r.get("selection_method_raw", "")) or None,
                   "source": {"source_id": s["id"], "url": s["url"], "page_url": s.get("page_url"), "title": s["title"],
                              "publisher": s["publisher"], "as_of": s.get("as_of"), "locator": r.get("locator"),
                              "fetched_at": log.get(s["id"], {}).get("fetched_at")},
                   "verification_status": "未確認",
                   "confidence": "中" if stage else "高",
                   "note": "選定委員会の候補者選定結果（議会の指定議決は未確認）" if stage else "自治体公表の一覧に記載"}
            dup = next((x for x in f["relationships"] if x["organization_name"] == op and x["designation_period"]["from"] == vf), None)
            if not dup:
                f["relationships"].append(rel)
            if fid not in seen_here:
                seen_here.add(fid)
                rep["facilities"] += 1
                rep["with_operator"] += 1
                rep["with_period"] += 1 if vf else 0
        src_report.append(rep)
    # 住所補完（同じ自治体の公共施設オープンデータと名称一致のみ）
    for f in facilities.values():
        if f["address"] or not f["muni"]:
            continue
        hit = fl.get(f["muni"], {}).get(key_name(f["facility_name"], f["muni"], f["pref"]))
        if hit and len(hit) == 1:
            h = hit[0]
            f["address"], f["address_source"] = h["address"], h["source_id"] + "（施設名一致で補完）"
            if h.get("lat") and h.get("lon"):
                try:
                    f["latitude"], f["longitude"] = float(h["lat"]), float(h["lon"])
                except ValueError:
                    pass
    for f in facilities.values():
        f["relationships"].sort(key=lambda x: x["designation_period"]["from"] or "")
    for rep in src_report:
        ids = [f for f in facilities.values() if any(r["source"]["source_id"] == rep["source_id"] for r in f["relationships"])]
        rep["with_address"] = sum(1 for f in ids if f["address"])
    refs = [{"source_id": s["id"], "title": s["title"], "publisher": s["publisher"], "url": s["url"],
             "counts": s.get("reference_counts"), "note": s.get("note")} for s in sources if s["kind"] == "reference"]
    fac = sorted(facilities.values(), key=lambda f: (f["pref"], f["muni"] or "", f["facility_name"]))
    out = {"generated_at": datetime.datetime.now().isoformat(timespec="seconds"),
           "note": "Phase 1 の候補。地図・research.json には未反映。関係はすべて未確認（出典URLあり）。所有者は記録していない。",
           "sources": src_report, "population_reference": refs, "facilities": fac}
    write_json(os.path.join(OUT, "candidates.json"), out)
    # 集計
    ot = {}
    for f in fac:
        for r in f["relationships"][-1:]:
            ot[r["organization_type"]] = ot.get(r["organization_type"], 0) + 1
    print("facilities", len(fac), "with_address", sum(1 for f in fac if f["address"]), "with_latlon", sum(1 for f in fac if f["latitude"]))
    for rep in src_report:
        print(f"  {rep['source_id']}: 施設{rep['facilities']} 運営者{rep['with_operator']} 期間{rep['with_period']} 住所{rep['with_address']}" + (f" / 使えず: {rep['unusable_reason']}" if rep["unusable_reason"] else ""))
    print("  法人種別（最新の指定）:", dict(sorted(ot.items(), key=lambda x: -x[1])))
    cats = {}
    for f in fac:
        cats[f["facility_category"]] = cats.get(f["facility_category"], 0) + 1
    print("  種別:", dict(sorted(cats.items(), key=lambda x: -x[1])))


if __name__ == "__main__":
    main()
