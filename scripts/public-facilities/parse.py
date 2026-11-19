"""raw/ の資料から施設候補の行を取り出し、%TEMP%/public-facilities/parsed/<id>.json に書く。
  python -E -P scripts/public-facilities/parse.py [--only=id,id]
- designation_list（指定管理者一覧の表：PDF/Excel/CSV）… 見出し行（「施設」と「指定管理者」を含む行）を探して列を決める
- selection_report（品川区の選定結果報告書）… 「選定した指定管理者候補者」の節から名称・対象施設・所在地・指定期間を取る
  代表者名・委員名などの個人名は取らない
- facility_list（自治体の公共施設オープンデータ）… 名称・所在地・座標・種別（住所補完用）
出力はすべて原文のまま。正規化は normalize.py で行う。"""
import csv, io, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import RAW, WORK, load_sources, write_json

sys.stdout.reconfigure(encoding="utf-8")
PARSED = os.path.join(WORK, "parsed")


def cell(v):
    if v is None:
        return ""
    return re.sub(r"[ \t　]*\n[ \t　]*", "", str(v)).strip()


def read_tables(path, fmt):
    """[(page, rows)]。rows はセル文字列のリスト。"""
    if fmt == "pdf":
        import pdfplumber
        out = []
        with pdfplumber.open(path) as pdf:
            for i, p in enumerate(pdf.pages):
                for t in p.extract_tables():
                    out.append((i + 1, [[cell(c) for c in r] for r in t]))
        return out
    if fmt == "xlsx":
        import openpyxl
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        return [(ws.title, [[cell(c) for c in r] for r in ws.iter_rows(values_only=True)]) for ws in wb.worksheets]
    if fmt == "csv":
        b = open(path, "rb").read()
        for enc in ("utf-8-sig", "cp932"):
            try:
                txt = b.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        return [(1, [[cell(c) for c in r] for r in csv.reader(io.StringIO(txt))])]
    if fmt == "html":
        return [(1, rows) for rows in html_tables(open(path, "rb").read())]
    raise ValueError(fmt)


def html_tables(b):
    """HTML の <table> を行×セルの文字列にする（標準ライブラリのみ）。"""
    from html.parser import HTMLParser
    txt = b.decode("utf-8", "replace")
    if "shift_jis" in txt[:3000].lower():
        txt = b.decode("cp932", "replace")

    class P(HTMLParser):
        def __init__(self):
            super().__init__()
            self.tables, self.row, self.cell, self.depth = [], None, None, 0

        def handle_starttag(self, tag, a):
            if tag == "table":
                self.depth += 1
                self.tables.append([])
            elif tag == "tr" and self.depth:
                self.row = []
            elif tag in ("td", "th") and self.row is not None:
                self.cell = []
            elif tag == "br" and self.cell is not None:
                self.cell.append("")

        def handle_endtag(self, tag):
            if tag in ("td", "th") and self.cell is not None and self.row is not None:
                self.row.append(cell("".join(self.cell)))
                self.cell = None
            elif tag == "tr" and self.row is not None:
                if self.row and self.tables:
                    self.tables[-1].append(self.row)
                self.row = None
            elif tag == "table" and self.depth:
                self.depth -= 1

        def handle_data(self, d):
            if self.cell is not None:
                self.cell.append(d)

    p = P()
    p.feed(txt)
    return p.tables


def find_header(row):
    """見出し行なら {'name': i, 'op': i, 'period': i, 'dept': i, 'method': i} を返す。"""
    m = {}
    for i, c in enumerate(row):
        c2 = re.sub(r"\s", "", c)  # 全角空白で字間を空けた見出し（船橋市「施　設　名」）も読む
        if "name" not in m and "施設" in c2 and "名" in c2:
            m["name"] = i
        elif "op" not in m and "指定管理者" in c2 and "期間" not in c2 and "制度" not in c2:
            m["op"] = i
        elif "period" not in m and ("指定期間" in c2 or "現指定期間" in c2 or c2 == "開始"):
            m["period"] = i
        elif "dept" not in m and re.search(r"所管|担当課|局名|担当", c2):
            m["dept"] = i
        elif "method" not in m and "選定" in c2:
            m["method"] = i
    return m if "name" in m and "op" in m else None


def parse_designation(s, path):
    rows_out = []
    hdr = None
    carry_dept = ""
    for page, rows in read_tables(path, s["format"]):
        for r in rows:
            h = find_header(r)
            if h:
                hdr = h
                continue
            if not hdr or len(r) <= max(hdr.values()):
                continue
            op = r[hdr["op"]]
            # 施設名の見出しが複数列にまたがる表（北海道の「-1」「一体管理」など）は、名前らしい最長のセルを使う
            span = [x for x in r[hdr["name"]:max(min([hdr["op"]] + [v for k, v in hdr.items() if k != "name" and v > hdr["name"]]), hdr["name"] + 1)] if x and not re.fullmatch(r"-?\d+|一体管理|【.*】", x)]
            name = max(span, key=len) if span else ""
            if not name or not op or name in ("施設名", "施設の名称"):
                continue
            # 指定期間は「開始～終了」が複数セルに分かれていることがあるので、期間列から右へ数セル連結
            per = ""
            if "period" in hdr:
                stop = hdr.get("dept") if hdr.get("dept", -1) > hdr["period"] else len(r)
                per = " ".join(x for x in r[hdr["period"]:min(stop, hdr["period"] + 5)] if x)
            dept = r[hdr["dept"]] if "dept" in hdr else ""
            if "dept" in hdr:
                # 東京都の「局名」のように結合セルで空になる場合は前の値を引き継ぐ
                dept = dept or carry_dept
                carry_dept = dept
            rows_out.append({
                "facility_name_raw": name, "operator_raw": op, "period_raw": per, "dept_raw": dept,
                "selection_method_raw": r[hdr["method"]] if "method" in hdr else "",
                "locator": f"p.{page}" if s["format"] == "pdf" else f"sheet:{page}",
            })
    return rows_out, (None if hdr else "見出し行（施設名・指定管理者）が見つからない")


def page_texts(sid, path):
    """PDF のページごとの文字列。抽出が遅いので %TEMP%/public-facilities/text/ にキャッシュする。"""
    cp = os.path.join(WORK, "text", f"{sid}.json")
    if os.path.exists(cp) and os.path.getmtime(cp) >= os.path.getmtime(path):
        return json.load(open(cp, encoding="utf-8"))
    import pdfplumber
    with pdfplumber.open(path) as pdf:
        texts = [p.extract_text() or "" for p in pdf.pages]
    write_json(cp, texts)
    return texts


def parse_selection_report(s, path):
    """品川区の報告書。「Ⅰ 選定した指定管理者候補者について」の節だけを読む（代表者・委員の個人名は取らない）。"""
    out, text_pages = [], 0
    texts = page_texts(s["id"], path)
    for i, t in enumerate(texts):
        if len(t.strip()) > 50:
            text_pages += 1
        lines = [l.strip() for l in t.splitlines() if l.strip()]
        st = next((j for j, l in enumerate(lines) if re.match(r"^[0-9０-９]\s*選定した指定管理者候補者$", l)), None)
        if st is None:
            continue
        en = next((j for j in range(st + 1, len(lines)) if re.match(r"^[0-9０-９]\s*指定期間", lines[j])), None)
        if en is None:
            continue
        sec = lines[st + 1:en]
        op = ""
        for l in sec:
            m = re.search(r"(?:^名\s*称|（名称）)\s*(.+)", l)
            if m:
                op = re.split(r"\s*（代表者）|\s+代表者", m.group(1))[0].strip()
                break
        if not op and sec and re.search(r"法人|会社|共同事業体|組合|協会|事業団", sec[0]) and not re.search(r"所在地|代表", sec[0]):
            op = sec[0]  # 「名称」の見出しが無い書式は1行目が団体名
        fk = next((j for j, l in enumerate(sec) if re.search(r"対象施設|^施設(の)?名称", l)), 0)
        facs = []
        body = sec[fk:]
        for j, l in enumerate(body):
            if l == "品川区立":  # 施設名が「品川区立」と残りに分かれて折り返した書式
                nxt = next((x for x in body[j + 1:] if not x.startswith("東京都")), "")
                body[j] = l + nxt
        for l in body:
            for m in re.finditer(r"(品川区立[^\s（(、]+)", l):
                if m.group(1) not in facs:
                    facs.append(m.group(1))
        addrs = []
        for l in sec[fk:]:
            if "（所在地）" in l:
                continue
            addrs += re.findall(r"東京都品川区[^\s）)]+", l)
        if not addrs and fk == 0:
            addrs = []
        per = ""
        rest = lines[en:en + 3]
        per = next((l for l in rest if re.search(r"から|～", l)), rest[0] if rest else "")
        per = re.sub(r"^[0-9０-９]\s*指定期間\s*", "", per)
        tail = " ".join(lines[en + 1:en + 8])
        meth = "非公募" if re.search(r"非公募|公募によらず|公募方式によらず", tail) else ("公募" if "公募" in tail else "")
        if not op or not facs:
            continue
        for k, name in enumerate(facs):
            addr = addrs[k] if len(addrs) == len(facs) else (addrs[0] if len(addrs) == 1 else "")
            out.append({"facility_name_raw": name, "operator_raw": op, "period_raw": per, "address_raw": addr,
                        "selection_method_raw": meth, "locator": f"p.{i + 1}", "stage": "候補者選定"})
    if text_pages == 0:
        return [], f"画像PDF（文字情報なし・全{len(texts)}ページ）。OCRしないと読めない"
    return out, None


def parse_facility_list(s, path):
    _, rows = read_tables(path, "csv")[0]
    h = rows[0]
    def col(*names):
        for n in names:
            if n in h:
                return h.index(n)
        return None
    ci = {"name": col("名称", "施設名"), "addr": col("所在地_連結表記", "所在地", "住所"), "lat": col("緯度"), "lon": col("経度"),
          "cat": col("カテゴリ", "種別", "分類")}
    out = []
    for r in rows[1:]:
        if ci["name"] is None or len(r) <= ci["name"] or not r[ci["name"]]:
            continue
        g = lambda k: (r[ci[k]] if ci[k] is not None and ci[k] < len(r) else "")
        out.append({"name": g("name"), "address": g("addr"), "lat": g("lat"), "lon": g("lon"), "category": g("cat")})
    return out, (None if ci["name"] is not None else "名称列なし")


def main():
    only = next((a.split("=", 1)[1].split(",") for a in sys.argv[1:] if a.startswith("--only=")), None)
    os.makedirs(PARSED, exist_ok=True)
    sp = os.path.join(PARSED, "_summary.json")
    summary = json.load(open(sp, encoding="utf-8")) if os.path.exists(sp) else {}
    for s in load_sources():
        if s["kind"] == "reference" or (only and s["id"] not in only):
            continue
        path = os.path.join(RAW, f"{s['id']}.{s['format']}")
        if not os.path.exists(path):
            summary[s["id"]] = {"rows": 0, "error": "未取得"}
            continue
        fn = {"designation_list": parse_designation, "selection_report": parse_selection_report,
              "facility_list": parse_facility_list}[s["kind"]]
        try:
            rows, err = fn(s, path)
        except Exception as e:
            rows, err = [], f"解析エラー: {type(e).__name__}: {e}"
        write_json(os.path.join(PARSED, f"{s['id']}.json"), rows)
        summary[s["id"]] = {"rows": len(rows), "error": err}
        print(s["id"], len(rows), err or "")
    write_json(os.path.join(PARSED, "_summary.json"), summary)


if __name__ == "__main__":
    main()
