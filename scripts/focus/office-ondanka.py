"""
自治体が公開している大規模事業所の温暖化対策計画書・報告書から、建物と企業の関係の候補を作る
  python -I scripts/focus/office-ondanka.py fetch <tokyo|saitama|kawasaki|all>
  python -I scripts/focus/office-ondanka.py build
  python -I scripts/focus/office-ondanka.py report

必要なもの
  - pdftotext（poppler。Git for Windows に同梱）
  - Python パッケージ xlrd・openpyxl。リポジトリには入れず、作業フォルダに入れて使う：
      pip install --target "%TEMP%/office-ondanka/py" xlrd openpyxl
    （別の場所なら環境変数 OFFICE_ONDANKA_PYLIB で指定）

作業ファイルはすべて %TEMP%/office-ondanka/ の下（取得したPDF・Excel、住所検索の結果、事業所一覧）。
出力は data/focus/pending/office-ondanka.json（scripts/focus/merge-research.mjs で research.json に合流できる形）。

資料（2026-11-16 確認）
  東京都   地球温暖化対策計画書（環境確保条例・総量削減義務と排出量取引制度）。
           公開所 https://www10.kankyo.metro.tokyo.lg.jp/koukai/koukai.html の対象事業所一覧Excelから、事業所ごとの計画書PDF（本体）を読む。
           公開所の利用時間は「開庁日の9時から24時まで」。この時間内に取得する。
           1ページ目の「指定地球温暖化対策事業者」「特定テナント等事業者」・事業所の名称・所在地・主たる用途を使う。
  埼玉県   目標設定型排出量取引制度「大規模事業所の排出状況」PDF（事業所番号・事業者名・事業所名・区分。所在地なし）。
  川崎市   事業活動脱炭素化取組計画書（事業者ごとのPDF）の「事業所単位」の表（原油換算1,500kL以上の事業所の名称・所在地）。

役割の決め方（資料に所有の区分は書かれていないので owner にはしない）
  - 東京都の指定地球温暖化対策事業者 … operator。note に「建物（事業所全体）」
  - 東京都の特定テナント等事業者     … operator。note に「事業所（テナント区画）」
  - 埼玉県の事業者名・川崎市の提出事業者 … operator。note に「事業所の計画提出事業者。所有かテナントかの区分なし」
  法人・団体と読めない名前（個人名の可能性があるもの）は使わない。

地図との対応づけ
  - 所在地を国土地理院の住所検索で座標にし（1.1秒間隔・結果はキャッシュ）、半径 RADIUS m 以内の地図の建物（data/focus/<エリア>.json の rows）と名前を比べる
  - 名前が一致（正規化後の一致・包含・文字2つ組の類似度）した建物にだけ relations を付ける
  - 名前で確かめられないが、所在地の点のすぐ近く（MEMO_RADIUS m 以内）に4階以上の建物が1棟だけあるときは、その建物の memo に残す（relations には入れない）
  - 埼玉県は所在地がないため、名前だけで埼玉県の行と比べ、一意に強く一致したものだけを使う
"""
import sys, os, re, json, time, math, unicodedata, subprocess, hashlib, urllib.request, urllib.parse, urllib.robotparser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORK = Path(os.environ.get("TEMP", "/tmp")) / "office-ondanka"
CACHE = WORK / "cache"
PYLIB = os.environ.get("OFFICE_ONDANKA_PYLIB", str(WORK / "py"))
sys.path.insert(0, PYLIB)
sys.stdout.reconfigure(encoding="utf-8")
OUT = ROOT / "data" / "focus" / "pending" / "office-ondanka.json"
UA = "re-corp-map-research/0.1"
WAIT = 1.2  # 秒。資料サイト・国土地理院とも1秒以上空ける
RADIUS = 250
MEMO_RADIUS = 40
AREAS = ["tokyo", "kanagawa", "saitama", "chiba", "ibaraki", "tochigi", "gunma"]

TOKYO_LIST = "https://www10.kankyo.metro.tokyo.lg.jp/koukai/download/jigyoshoichiran.xls"
SAITAMA_PDF = "https://www.pref.saitama.lg.jp/documents/52241/daikibo2023.pdf"
SAITAMA_PAGE = "https://www.pref.saitama.lg.jp/a0502/sakugen.html"
KAWASAKI_TOP = "https://www.city.kawasaki.jp/kurashi/category/29-4-26-1-1-0-0-0-0-0.html"

_last = [0.0]
_robots = {}


def allowed(url):
    p = urllib.parse.urlparse(url)
    base = f"{p.scheme}://{p.netloc}"
    if base not in _robots:
        rp = urllib.robotparser.RobotFileParser()
        try:
            req = urllib.request.Request(base + "/robots.txt", headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=20) as r:
                rp.parse(r.read().decode("utf-8", "replace").splitlines())
        except Exception:
            rp.parse([])  # robots.txt がない（403/404）ときは制限なしとして扱う
        _robots[base] = rp
        time.sleep(WAIT)
    return _robots[base].can_fetch(UA, url)


def get(url, dest=None, binary=False):
    """1.2秒間隔で取得。dest があればそこにキャッシュ。robots.txt で拒否されたら取得しない"""
    if dest is None:
        dest = CACHE / "http" / hashlib.sha1(url.encode()).hexdigest()
    dest = Path(dest)
    if dest.exists() and dest.stat().st_size > 0:
        return dest.read_bytes() if binary else dest.read_text("utf-8", "replace")
    if not allowed(url):
        print("robots.txt で拒否:", url)
        return None
    wait = WAIT - (time.time() - _last[0])
    if wait > 0:
        time.sleep(wait)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
    except Exception as e:
        print("取得失敗:", url, e)
        _last[0] = time.time()
        return None
    _last[0] = time.time()
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)
    return data if binary else data.decode("utf-8", "replace")


def pdftext(path, first=None, last=None):
    cmd = ["pdftotext", "-layout", "-enc", "UTF-8"]
    if first:
        cmd += ["-f", str(first)]
    if last:
        cmd += ["-l", str(last)]
    cmd += [str(path), "-"]
    r = subprocess.run(cmd, capture_output=True)
    return r.stdout.decode("utf-8", "replace")


# ---------- 名前の正規化 ----------
CORP = re.compile(r"株式会社|有限会社|合同会社|合資会社|合名会社|\(株\)|（株）|㈱|\(有\)|㈲")
ORG_HINT = re.compile(
    r"会社|㈱|\(株\)|法人|組合|機構|公社|公団|事業団|協会|財団|社団|学園|学校|大学|病院|銀行|金庫|信託|"
    r"省|庁|局|都|道|府|県|市|区|町|村|国|センター|ホテル|ホールディングス|研究所|放送|新聞|電力|ガス|鉄道|電鉄|"
    r"[A-Za-zＡ-Ｚａ-ｚ]{2,}|日本|東京|製作所|工業|商事|産業|生命|保険|証券|投資|リート|特定目的|議院|官房|内閣|裁判所|"
    r"インク|エルピー|エルエルシー|リミテッド|コーポレーション|カンパニー|ファンド|トラスト|プロパティ|インベストメント|ホールディング|"
    r"キャピタル|リアルティ|ビル|不動産|地所|建物|開発|興業|実業|商会|企業|物産|製薬|化学|電機|電気|自動車|運輸|倉庫|物流|サービス|"
    r"システム|マネジメント|パートナーズ|協同|連合|会館|神社|寺|教会|共済|放送|通信|百貨店|ストア|商店|院|会$|㈲|(有)|有限|L\.P\.|法律事務所|自衛隊|基地"
)


def clean_company(s):
    s = unicodedata.normalize("NFKC", s).strip()
    s = re.sub(r"\s+", " ", s)
    short = CORP.sub(" ", s).strip(" 　")
    # 「味の素株式会社 川崎事業所」のように後ろに付いた事業所名は外す
    parts = short.split(" ")
    if len(parts) > 1 and re.search(r"(工場|事業所|製造所|本社|支社|支店|東京本社)$", parts[-1]):
        short = " ".join(parts[:-1])
    short = re.sub(r"(?<=[^\s])(川崎工場|川崎事業所)$", "", short).strip()
    short = re.sub(r"\s+", " ", short)
    # 「株式会社 ジェイ エイ シー リクルートメント」のように文字の間に空白が入った名前は詰める
    toks = short.split(" ")
    if len(toks) >= 3 and sum(len(t) <= 2 for t in toks) >= 3 and re.fullmatch(r"[ァ-ヶー・ ]+", short):
        short = short.replace(" ", "")
    return short, s


def is_org(name):
    """法人・団体として読める名前か（個人名の可能性があるものは使わない）"""
    return bool(ORG_HINT.search(unicodedata.normalize("NFKC", name)))


def norm(s):
    s = unicodedata.normalize("NFKC", s or "").lower()
    s = CORP.sub("", s)
    s = s.replace("ビルディング", "ビル").replace("ビルヂング", "ビル")
    # カタカナの後の横棒は長音にそろえる（「ニット－モール」と「ニットーモール」）。長音そのものは消さない
    s = re.sub(r"(?<=[ァ-ヶ])[-－‐―−]", "ー", s)
    s = re.sub(r"[\s・･\-－‐―−_（）()「」『』【】\[\]〈〉<>,，、。.．/／'’\"”&＆]", "", s)
    return s


ROMAN = {"I": "1", "II": "2", "III": "3", "IV": "4", "V": "5", "VI": "6", "VII": "7", "VIII": "8", "IX": "9", "X": "10"}


def digits(s):
    """名前の中の番号（算用数字とローマ数字。「青梅III」「東京Ⅱ」）"""
    t = unicodedata.normalize("NFKC", s or "")
    out = set(re.findall(r"\d+", t))
    out |= {ROMAN[m] for m in re.findall(r"(?<![A-Za-z])(I{1,3}|IV|VI{0,3}|IX|X)(?![A-Za-z])", t)}
    return out


def bigrams(s):
    return {s[i : i + 2] for i in range(len(s) - 1)} if len(s) > 1 else {s}


def name_score(a, b):
    a, b = norm(a), norm(b)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    sh, lo = (a, b) if len(a) <= len(b) else (b, a)
    if len(sh) >= 4 and sh in lo and len(sh) / len(lo) >= 0.5:
        return 0.9
    x, y = bigrams(a), bigrams(b)
    return 2 * len(x & y) / (len(x) + len(y))


def segments(name):
    """「公益財団法人 榊原記念財団 附属 榊原記念病院」「株式会社 ルミネ 新宿店(ルミネ2)」のような名前を区切った部分"""
    n = unicodedata.normalize("NFKC", name)
    parts = re.split(r"[\s　、,()（）]+|附属|付属", n)
    return [p for p in parts if len(norm(p)) >= 5]


def contained(a, b):
    """a が b に含まれ、続く文字で別の名前にならない（「dpl坂戸i」と「dpl坂戸ii」は別）"""
    i = b.find(a)
    if i < 0:
        return False
    nxt = b[i + len(a) : i + len(a) + 1]
    prv = b[i - 1 : i] if i > 0 else ""
    # 「新丸の内ビル」と「丸の内ビル」、「新霞が関ビル」と「霞が関ビル」は別の建物
    if re.fullmatch(r"新|旧|西|東|南|北|第?[0-9一二三四五六七八九十]+|新館|別館|本館", b[:i] or "-"):
        return False
    if nxt and re.match(r"[0-9a-zⅰ-ⅿ]", nxt) and re.match(r"[0-9a-zⅰ-ⅿ]", a[-1]):
        return False
    if prv and re.match(r"[0-9a-z]", prv) and re.match(r"[0-9a-z]", a[0]):
        return False
    return True


def match_score(fac, mapname, companies=(), strict=False):
    """事業所名と地図の名前の一致度。
    - 番号（1号館・4号棟など）が両方にあって食い違うものは0
    - 会社名だけの部分（「富士フイルム株式会社」）では比べない
    - strict（所在地がなく名前だけで比べる資料）では、等しいか「地図の名前が事業所名を含む」ときだけ"""
    df, dm = digits(fac), digits(mapname)
    if df and dm and not (df & dm):
        return 0.0
    co = {norm(c) for c in companies}
    b = norm(mapname)
    # 法人名にあたる部分（「学校法人 北里研究所」の「北里研究所」）では比べない
    cands = [norm(fac)] + [norm(p) for p in segments(fac) if not any(norm(p) in c for c in co)]
    s = 0.0
    for i, a in enumerate(cands):
        if not a:
            continue
        if a == b:
            s = max(s, 1.0 if i == 0 else 0.95)
        elif len(a) >= 4 and contained(a, b) and len(a) / len(b) >= 0.5 and not (
            i > 0 and re.search(r"棟|館|タワー|街区|ウエスト|イースト|ノース|サウス", norm(fac).replace(a, "")) and norm(fac).replace(a, "") not in b
        ):
            # 区切った部分での一致は、残りに棟・館などの名前があり地図の名前と合わないときは使わない（「深川ギャザリア ウエスト2棟」）
            s = max(s, 0.9 if i == 0 else 0.85)
        elif not strict and len(b) >= 4 and contained(b, a) and len(b) / len(a) >= 0.6 and b not in co:
            # 地図の名前のほうが短い向き（「錦糸町アルカイースト」と「アルカイースト」）。
            # 「東京ベイ潮見プリンスホテル」と「プリンスホテル」のような短い一般名は比率で落とす
            s = max(s, 0.9 if i == 0 else 0.85)
    if not strict:
        d = name_score(fac, mapname)
        if 0.85 <= d < 0.9:  # 文字2つ組の類似度だけで決めるのは、ごく近いものに限る
            s = max(s, d)
    return s


NAME_OK = 0.8


# ---------- 東京都 ----------
def tokyo_urls():
    import xlrd

    p = CACHE / "tokyo" / "jigyoshoichiran.xls"
    get(TOKYO_LIST, p, binary=True)
    wb = xlrd.open_workbook(str(p), logfile=open(os.devnull, "w"))
    s = wb.sheet_by_index(0)
    out, seen = [], set()
    for (r, c), l in sorted(s.hyperlink_map.items()):
        u = l.url_or_path
        if c == 2 and u.endswith("keikakusyo.pdf") and "tokutei" not in u and u not in seen:
            seen.add(u)
            out.append({"no": str(s.cell_value(r, 0)), "name": s.cell_value(r, 1), "year": str(s.cell_value(r, 3)), "url": u})
    # 集計用シート：所在地の区市町村と主たる用途
    s2 = wb.sheet_by_index(1)
    city = {}
    for r in range(3, s2.nrows):
        city[str(s2.cell_value(r, 0))] = (s2.cell_value(r, 2), s2.cell_value(r, 5))
    for o in out:
        o["city"], o["use"] = city.get(o["no"], ("", ""))
    return out


def fetch_tokyo():
    for i, o in enumerate(tokyo_urls()):
        get(o["url"], CACHE / "tokyo" / Path(o["url"]).name, binary=True)
        if i % 100 == 0:
            print("東京都", i)


ROLE_LINE = re.compile(r"^\s*(指定地球温暖化対策事業者|特定テナント等事業者)\s+(\S.*?)\s*$")


def parse_tokyo():
    res = []
    for o in tokyo_urls():
        f = CACHE / "tokyo" / Path(o["url"]).name
        if not f.exists():
            continue
        t = pdftext(f, 1, 1)
        m = re.search(r"\(1\)(.*?)\(2\)", t, re.S)
        if not m:
            continue
        cos = []
        for line in m.group(1).splitlines():
            mm = ROLE_LINE.match(line)
            if mm and not mm.group(2).startswith("氏名"):
                cos.append({"kind": "designated" if mm.group(1).startswith("指定") else "tenant", "raw": mm.group(2)})
        nm = re.search(r"事\s*業\s*所\s*の\s*名\s*称\s+(\S.*)", t)
        ad = re.search(r"事\s*業\s*所\s*の\s*所\s*在\s*地\s+(\S.*)", t)
        yr = re.search(r"(\d{4})\s*年度", t)
        addr = re.sub(r"\s+", "", unicodedata.normalize("NFKC", ad.group(1))) if ad else ""
        if addr and not addr.startswith("東京都"):
            addr = "東京都" + addr
        res.append({
            "src": "tokyo", "area": "tokyo", "no": o["no"],
            "name": unicodedata.normalize("NFKC", nm.group(1)).strip() if nm else o["name"],
            "addr": addr, "use": o["use"], "year": yr.group(1) if yr else o["year"], "url": o["url"], "companies": cos,
        })
    return res


# ---------- 埼玉県 ----------
def fetch_saitama():
    get(SAITAMA_PDF, CACHE / "saitama" / "daikibo2023.pdf", binary=True)


KUBUN = re.compile(r"(第1区分①|第1区分②|第2区分)")


def parse_saitama():
    f = CACHE / "saitama" / "daikibo2023.pdf"
    if not f.exists():
        return []
    res = []
    lines = pdftext(f).splitlines()
    for i, line in enumerate(lines):
        m = re.match(r"^(\d{6})\s+(.*)$", line)
        if not m:
            continue
        body = m.group(2)
        k = KUBUN.search(body)
        if not k:
            continue
        head = body[: k.start()].rstrip()
        parts = re.split(r"\s{2,}", head.strip())
        if len(parts) < 2:
            continue  # 事業者名と事業所名の境目が読めない行は使わない
        company, fac = parts[0], " ".join(parts[1:])
        # 次の行が事業所名の折り返し（数字を含まない短い断片）なら足す
        if i + 1 < len(lines) and not re.match(r"^\d{6}", lines[i + 1]):
            nx = lines[i + 1].strip().split()
            if nx and not re.search(r"[\d,]", nx[0]) and len(nx[0]) <= 12:
                fac += nx[0]
        res.append({
            "src": "saitama", "area": "saitama", "no": m.group(1), "name": unicodedata.normalize("NFKC", fac).strip(),
            "addr": "", "use": k.group(1), "year": "2023", "url": SAITAMA_PDF,
            "companies": [{"kind": "submitter", "raw": company}],
        })
    return res


# ---------- 川崎市 ----------
def links(html, base):
    for m in re.finditer(r'href="([^"]+)"[^>]*>(.*?)</a>', html, re.S):
        yield urllib.parse.urljoin(base, m.group(1)), re.sub(r"<[^>]+>|\s+", " ", m.group(2)).strip()


def kawasaki_pdfs():
    top = get(KAWASAKI_TOP) or ""
    cats = sorted({u for u, x in links(top, KAWASAKI_TOP) if re.search(r"/kurashi/category/29-4-26-1-1-\d+-0", u) and "提出事業者" in x})
    pages = []
    for c in cats:
        h = get(c) or ""
        pages += [(u, x) for u, x in links(h, c) if re.search(r"/300/page/\d+\.html", u)]
    pdfs = []
    for u, x in dict(pages).items():
        h = get(u) or ""
        for pu, px in links(h, u):
            if pu.endswith(".pdf") and "計画書" in px:
                pdfs.append({"page": u, "company_page": x, "url": pu})
    return pdfs


def fetch_kawasaki():
    for o in kawasaki_pdfs():
        get(o["url"], CACHE / "kawasaki" / (hashlib.sha1(o["url"].encode()).hexdigest() + ".pdf"), binary=True)


def parse_kawasaki():
    res = []
    for o in kawasaki_pdfs():
        f = CACHE / "kawasaki" / (hashlib.sha1(o["url"].encode()).hexdigest() + ".pdf")
        if not f.exists():
            continue
        t = pdftext(f)
        cm = re.search(r"事\s*業\s*者\s*の\s*氏\s*名\s+(\S.*)", t)
        company = cm.group(1).strip() if cm else o["company_page"]
        yr = re.search(r"計\s*画\s*期\s*間\s*(\d{4})", t) or re.search(r"(20\d\d)\s*年度\s*[～~〜]", t)
        m = re.search(r"事業所の名称\s+事業所の所在地.*?\n(.*?)\n\s*[（(][0-9０-９]+[）)]", t, re.S)
        if not m:
            continue
        cur = []  # [名前, 住所, 住所の列位置]
        for line in m.group(1).splitlines():
            line = unicodedata.normalize("NFKC", line).replace("※", " ").rstrip()
            if not line.strip() or "基準年度" in line:
                continue
            w = re.search(r"(?:神奈川県)?(?:川崎市)?(?:川崎区|幸区|中原区|高津区|宮前区|多摩区|麻生区)", line)
            if w and line[: w.start()].strip():
                fac = line[: w.start()].strip()
                addr = re.split(r"\s{2,}", line[w.start():])[0]
                cur.append([fac, re.sub(r"\s+他$", "", addr), w.start()])
            elif cur and not w:
                # 折り返しの続き：住所の列より左は名前、右は住所（排出量の数字は捨てる）
                for p in re.finditer(r"\S+(?: \S+)*", line):
                    txt = p.group(0)
                    if re.fullmatch(r"[\d,.\s-]+", txt):
                        continue
                    if p.start() < cur[-1][2] - 2:
                        cur[-1][0] += txt
                    elif p.start() < cur[-1][2] + 20:
                        cur[-1][1] += txt
        for fac, addr, _ in cur:
            fac = fac.strip()
            if fac.startswith("その他") or re.search(r"\d{3,}", fac) or "施設(指定" in fac:
                continue
            addr = re.sub(r"^(神奈川県)?(川崎市)?", "", addr.replace(" ", ""))
            res.append({
                "src": "kawasaki", "area": "kanagawa", "no": "", "name": fac,
                "addr": "神奈川県川崎市" + addr, "use": "", "year": yr.group(1) if yr else "",
                "url": o["url"], "companies": [{"kind": "submitter", "raw": company}],
            })
    return res


# ---------- 住所検索・地図との対応づけ ----------
def geocode(addr):
    if not addr:
        return None
    a = re.sub(r"[（(].*?[）)]", "", addr)
    a = re.sub(r"\s+", "", a)
    u = "https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + urllib.parse.quote(a)
    t = get(u)
    try:
        j = json.loads(t or "[]")
    except Exception:
        return None
    if not j:
        return None
    lng, lat = j[0]["geometry"]["coordinates"]
    return lng, lat, j[0]["properties"].get("title", "")


def dist(a, b):
    return math.hypot((a[0] - b[0]) * math.cos(math.radians(a[1])), a[1] - b[1]) * 111000


class Grid:
    def __init__(self, rows):
        self.g = {}
        for r in rows:
            if r.get("lng") is None:
                continue
            self.g.setdefault((int(r["lng"] * 200), int(r["lat"] * 200)), []).append(r)

    def near(self, lng, lat, m):
        out = []
        cx, cy = int(lng * 200), int(lat * 200)
        for dx in (-2, -1, 0, 1, 2):
            for dy in (-2, -1, 0, 1, 2):
                for r in self.g.get((cx + dx, cy + dy), []):
                    d = dist((lng, lat), (r["lng"], r["lat"]))
                    if d <= m:
                        out.append((d, r))
        return sorted(out, key=lambda x: x[0])


def label(src):
    return {"tokyo": "東京都 地球温暖化対策計画書", "saitama": "埼玉県 目標設定型排出量取引制度 大規模事業所の排出状況", "kawasaki": "川崎市 事業活動脱炭素化取組計画書"}[src]


def relation_for(f, c):
    short, full = clean_company(c["raw"])
    base = f"{label(f['src'])}{('（' + f['year'] + '年度）') if f['year'] else ''}・事業所「{f['name']}」"
    if f["addr"]:
        base += f"（{f['addr']}）"
    if f["use"]:
        base += f"・{'主たる用途' if f['src'] == 'tokyo' else '区分'} {f['use']}"
    if c["kind"] == "designated":
        note = base + "・区分：指定地球温暖化対策事業者（建物＝事業所全体。所有者か管理権原者かは計画書に記載なし）"
    elif c["kind"] == "tenant":
        note = base + "・区分：特定テナント等事業者（事業所＝テナント区画）"
    else:
        note = base + "・区分：計画の提出事業者（事業所単位。所有かテナントかの区分は資料に記載なし）"
    if full != short:
        note += f"・資料上の名称「{full}」"
    return {"role": "operator", "company": short, "source_url": f["url"], "note": note}


def build():
    facs = parse_tokyo() + parse_saitama() + parse_kawasaki()
    (WORK / "facilities.json").write_text(json.dumps(facs, ensure_ascii=False, indent=1), "utf-8")
    rows = {}
    for a in AREAS:
        p = ROOT / "data" / "focus" / f"{a}.json"
        if p.exists():
            rows[a] = json.loads(p.read_text("utf-8"))["rows"]
    grids = {a: Grid(r) for a, r in rows.items()}
    named = {a: [r for r in rs if r.get("name")] for a, rs in rows.items()}
    out, log, pairs = {}, [], []
    for f in facs:
        cos = [c for c in f["companies"] if is_org(c["raw"])]
        dropped = [c["raw"] for c in f["companies"] if not is_org(c["raw"])]
        rec = {"src": f["src"], "no": f["no"], "name": f["name"], "addr": f["addr"], "companies": [c["raw"] for c in cos], "dropped": dropped}
        hits, memo_to = [], None
        if f["addr"] and not re.search(r"\d|[一二三四五六七八九十]+(丁目|番)", f["addr"]):
            # 「東京都墨田区」のように区市町村までしかない所在地は、役所の位置になるので使わない
            rec["skip"] = "所在地が区市町村まで"
        elif f["addr"]:
            g = geocode(f["addr"])
            rec["geo"] = g
            if g:
                near = grids[f["area"]].near(g[0], g[1], RADIUS)
                cn = [c["raw"] for c in cos] + [clean_company(c["raw"])[0] for c in cos]
                sc = [(match_score(f["name"], r["name"], cn), d, r) for d, r in near if r.get("name")]
                best = max([s for s, _, _ in sc], default=0)
                if best >= NAME_OK:
                    # 同じ名前の棟（低層部・高層部が別の行）をまとめて拾う
                    top = {norm(r["name"]) for s, _, r in sc if s == best}
                    hits = [r for s, d, r in sc if norm(r["name"]) in top]
                else:
                    close = [r for d, r in near if d <= MEMO_RADIUS and (r.get("levels") or 0) >= 4]
                    if len(close) == 1:
                        memo_to = close[0]
        else:
            # 所在地のない資料（埼玉県）：エリア内の名前だけで一意に強く一致したもの
            cn = [c["raw"] for c in cos] + [clean_company(c["raw"])[0] for c in cos]
            sc = sorted(((match_score(f["name"], r["name"], cn, strict=True), r) for r in named[f["area"]]), key=lambda x: -x[0])
            if sc and sc[0][0] >= 0.85 and len(norm(sc[0][1]["name"])) >= 5:
                top = norm(sc[0][1]["name"])
                same = [r for s, r in sc if norm(r["name"]) == top]
                others = [r for s, r in sc if s >= 0.85 and norm(r["name"]) != top]
                if not others and all(dist((same[0]["lng"], same[0]["lat"]), (r["lng"], r["lat"])) < 300 for r in same):
                    hits = same
        rec["hits"] = [h["cid"] for h in hits]
        rec["memo_to"] = memo_to["cid"] if memo_to else None
        log.append(rec)
        pairs.append((f, cos, hits, memo_to, rec))
    # 名前だけで対応づけた資料では、同じ建物を2つ以上の事業所が指すとき（「イオンモール」のような一般的な名前）はどれも使わない
    claim = {}
    for f, cos, hits, memo_to, rec in pairs:
        if not f["addr"]:
            for h in hits:
                claim.setdefault(h["cid"], set()).add(f["no"])
    for f, cos, hits, memo_to, rec in pairs:
        if not f["addr"] and any(len(claim[h["cid"]]) > 1 for h in hits):
            hits.clear()
            rec["hits"] = []
            rec["rejected"] = "同じ建物を複数の事業所が指す"
        for h in hits:
            b = out.setdefault(h["cid"], {"name": h["name"], "relations": [], "unknown": [], "memo": ""})
            for c in cos:
                r = relation_for(f, c)
                if not any(x["company"] == r["company"] and x["source_url"] == r["source_url"] for x in b["relations"]):
                    b["relations"].append(r)
        if memo_to is not None and cos and memo_to["cid"] not in out:
            names = "・".join(clean_company(c["raw"])[0] for c in cos[:5]) + ("ほか" if len(cos) > 5 else "")
            out[memo_to["cid"]] = {
                "name": memo_to.get("name"), "relations": [], "unknown": [],
                "memo": f"{label(f['src'])}{('（' + f['year'] + '年度）') if f['year'] else ''}の事業所「{f['name']}」（{f['addr']}）の所在地のすぐ近く。提出事業者：{names}。"
                f"名前で同じ建物と確かめられないため関係には入れていない。出典 {f['url']}",
            }
    # memo だけの建物に、別の事業所から関係が付いた場合は memo を消す
    for b in out.values():
        if b["relations"] and b["memo"]:
            b["memo"] = ""
    for b in out.values():
        if not b["memo"]:
            del b["memo"]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", "utf-8")
    (WORK / "match-log.json").write_text(json.dumps(log, ensure_ascii=False, indent=1), "utf-8")
    report(log, out)


def report(log=None, out=None):
    if log is None:
        log = json.loads((WORK / "match-log.json").read_text("utf-8"))
        out = json.loads(OUT.read_text("utf-8"))
    for src in ("tokyo", "saitama", "kawasaki"):
        L = [x for x in log if x["src"] == src]
        if not L:
            continue
        cids = {c for x in L for c in x["hits"]}
        rel = {}
        for cid in cids:
            for r in out.get(cid, {}).get("relations", []):
                if label(src) in r["note"]:
                    k = "テナント区画" if "特定テナント" in r["note"] else "建物（事業所全体）"
                    rel[k] = rel.get(k, 0) + 1
        print(f"{label(src)}: 事業所 {len(L)}・住所の座標化 {sum(1 for x in L if x.get('geo'))}・名前で対応 {sum(1 for x in L if x['hits'])} 事業所 / {len(cids)} 棟・"
              f"memoのみ {sum(1 for x in L if x['memo_to'])}・関係(operator) {rel}・使わなかった名前 {sum(len(x['dropped']) for x in L)}")
    print("出力:", OUT, "建物", len(out), "関係", sum(len(b["relations"]) for b in out.values()))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "fetch":
        what = sys.argv[2] if len(sys.argv) > 2 else "all"
        for k, fn in (("tokyo", fetch_tokyo), ("saitama", fetch_saitama), ("kawasaki", fetch_kawasaki)):
            if what in (k, "all"):
                fn()
    elif cmd == "build":
        build()
    elif cmd == "report":
        report()
    else:
        print(__doc__)
