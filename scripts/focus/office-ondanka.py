"""
自治体が公開している大規模事業所の温暖化対策計画書・報告書から、建物と企業の関係の候補を作る
  python -I scripts/focus/office-ondanka.py fetch <tokyo|saitama|kawasaki|all>
  python -I scripts/focus/office-ondanka.py build
  python -I scripts/focus/office-ondanka.py report
  年1回の更新（全国。出力 data/focus/pending/office-ondanka2.json）は次の3つを順に：
    python -I scripts/focus/office-ondanka.py fetch all
    python -I scripts/focus/office-ondanka.py fetch2
    python -I scripts/focus/office-ondanka.py build2
  環境変数 RCM_CACHE_MAX_AGE_DAYS（日数）を指定したときだけ、それより古いキャッシュを取り直す（未指定なら無期限）。
  東京都の公開所は開庁日の9〜24時しか使えないので、fetch all はその時間に動かす。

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


def fresh(dest, url=""):
    """キャッシュが使えるか。環境変数 RCM_CACHE_MAX_AGE_DAYS があるときだけ、それより古いものは取り直す（未指定なら無期限）。
    国土地理院の住所検索の結果は住所が同じなら変わらないので、期限の対象にしない"""
    dest = Path(dest)
    if not dest.exists() or dest.stat().st_size == 0:
        return False
    days = os.environ.get("RCM_CACHE_MAX_AGE_DAYS")
    if days and "msearch.gsi.go.jp" not in url:
        return (time.time() - dest.stat().st_mtime) < float(days) * 86400
    return True


def get(url, dest=None, binary=False):
    """1.2秒間隔で取得。dest があればそこにキャッシュ。robots.txt で拒否されたら取得しない。
    期限切れで取り直しに失敗したときは、古いキャッシュを使う"""
    if dest is None:
        dest = CACHE / "http" / hashlib.sha1(url.encode()).hexdigest()
    dest = Path(dest)
    old = dest.exists() and dest.stat().st_size > 0
    if fresh(dest, url):
        return dest.read_bytes() if binary else dest.read_text("utf-8", "replace")

    def stale():
        if old:
            return dest.read_bytes() if binary else dest.read_text("utf-8", "replace")
        return None

    if not allowed(url):
        print("robots.txt で拒否:", url)
        return stale()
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
        return stale()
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
    if len(parts) > 1 and CORP.search(s) and re.search(r"(工場|事業所|製造所|本社|支社|支店|東京本社|事業部|本部|営業所|事業本部|製作所)$|事業|ユニット", parts[-1]):
        short = " ".join(parts[:-1])
    short = re.sub(r"(?<=[^\s])(川崎工場|川崎事業所)$", "", short).strip()
    short = re.sub(r"\s+", " ", short)
    # 「株式会社 ジェイ エイ シー リクルートメント」のように文字の間に空白が入った名前は詰める
    toks = short.split(" ")
    if len(toks) >= 2 and all(len(t) <= 2 for t in toks):  # 「白　　　興」
        short = "".join(toks)
        toks = [short]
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


# =====================================================================
# 2回目（build2）：対象を広げ、1回目で地図と対応できなかった事業所を拾い直す
#   python -I scripts/focus/office-ondanka.py fetch2
#   python -I scripts/focus/office-ondanka.py build2
# 出力 data/focus/pending/office-ondanka2.json（1回目の出力・research.json と重なる関係は出さない）
#
# 追加した資料（2026-11-17 確認）
#   埼玉県   地球温暖化対策計画・実施状況報告の公表（令和6年度提出分、事業者番号ごとのPDF）。
#            「B,C事業所用」の様式（C事業所＝他の事業所の一部〔区分所有部分・テナント部分等〕を除く1,500kL以上の事業所）の
#            事業所名・市区町村・字地番と、その事業者。テナント等事業所用の様式は使わない。
#   神奈川県 建築物温暖化対策計画書（CASBEEかながわ）の公表。新しい年度は概要一覧PDF、古い年度は建物ごとのページ。
#            建築物の名称・所在地・建築主（→ developer。note に「建築主（新築・増改築時）」）。代表者の役職・氏名は使わない。
# 方針
#   - テナント（東京都の特定テナント等事業者、埼玉県のテナント等事業所）は出さない。memo も書かない
#   - 1回目に対応できなかった事業所は、所在地の座標から NEAR m 以内の地図の建物と「名前の一部一致」で拾う
#     （正規化した名前の共通部分が3文字以上で、「ビル」「東京都」などの一般語を除いても3文字以上残るもの）
#   - 1つの事業所が地図の複数の建物に当たるときは note に「事業所は複数棟にまたがる」と書く
# 使わなかった資料（理由は report2 の出力とメモを参照）
#   東京都の過年度の計画書：都のサイト・公開所とも最新の提出分しかなく、国立国会図書館WARPは robots.txt で取得禁止、
#   Internet Archive には事業所一覧Excelしか残っていない。中小規模事業所の報告書は検索システムのみで、提出者の多くがテナント。
# =====================================================================
NEAR = 70
GENERIC = ["株式会社", "東京都", "神奈川県", "埼玉県", "千葉県", "東京", "神奈川", "横浜", "川崎", "埼玉", "さいたま", "千葉",
           "ビル", "タワー", "センター", "本社", "本館", "別館", "新館", "新築", "工事", "計画", "仮称", "共同住宅", "事業所", "事務所",
           "工場", "倉庫", "物流", "合同", "庁舎", "第一", "第二", "都立", "県立", "市立", "区立", "国立", "日本", "ホール", "プラザ",
           "パーク", "ハウス", "レジデンス", "マンション", "キャンパス", "大学", "学校", "病院", "ホテル", "会館", "研究所", "棟", "館"]


def lcs(a, b):
    best, bi = 0, 0
    prev = [0] * (len(b) + 1)
    for i in range(1, len(a) + 1):
        cur = [0] * (len(b) + 1)
        for j in range(1, len(b) + 1):
            if a[i - 1] == b[j - 1]:
                cur[j] = prev[j - 1] + 1
                if cur[j] > best:
                    best, bi = cur[j], i
        prev = cur
    return a[bi - best : bi]


def partial(names, mapname):
    """名前の一部一致：共通部分（一般語を除いて3文字以上）を返す。なければ空"""
    b = norm(mapname).replace("ー", "")  # 全国の名前索引は長音を消した形なので、そろえる
    best = ""
    for n in names:
        a = norm(n).replace("ー", "")
        a = re.sub(r"仮称|新築工事|増築工事|改築工事|新築|工事|計画|プロジェクト", "", a)
        s = lcs(a, b)
        rest = s
        for g in sorted(GENERIC, key=len, reverse=True):
            rest = rest.replace(norm(g), "")
        # 地名だけの一致（「海老名」「御殿山」）を避けるため、4文字以上かつ短いほうの名前の4割以上
        if len(s) >= 4 and len(rest) >= 3 and len(s) >= 0.4 * min(len(a), len(b)) and len(s) > len(best):
            best = s
    return best


# ---------- 埼玉県 地球温暖化対策計画（事業所の様式） ----------
SAITAMA_K_PAGE = "https://www.pref.saitama.lg.jp/a0502/kouhyou/r06.html"


def fetch_saitama_keikaku():
    h = get(SAITAMA_K_PAGE) or ""
    for u, x in links(h, SAITAMA_K_PAGE):
        if re.search(r"/documents/\d+/\d{4}-\d{4}\.pdf$", u):
            name = Path(u).stem
            txt = CACHE / "saitama_keikaku" / (name + ".txt")
            if fresh(txt, u):
                continue
            pdf = CACHE / "saitama_keikaku" / (name + ".pdf")
            if get(u, pdf, binary=True) is not None:
                txt.write_text(pdftext(pdf), "utf-8")
                pdf.unlink()  # 1ファイル100MB前後あるので、テキストだけ残す


def parse_saitama_keikaku():
    res = []
    for f in sorted((CACHE / "saitama_keikaku").glob("*.txt")):
        t = f.read_text("utf-8")
        company = {}
        for m in re.finditer(r"事\s*業\s*者\s*名\s+(\S.*?)\s*\n.*?事業者番号\s+(\d{4})", t, re.S):
            if len(m.group(0)) < 600:
                company[m.group(2)] = m.group(1).strip()
        for m in re.finditer(r"（B,C事業所用）[^\n]*?([BC])事業所（１）(.*?)（２）事業所及び事業内容(.*?)産業分類名", t, re.S):
            kind, head, body = m.group(1), m.group(2), m.group(3)
            nos = re.search(r"事業者番号\s*(\d{4}).*?事業所番号\s*(\d{6})", head, re.S)
            nm = re.search(r"事\s*業\s*所\s*名\s+(\S.*)", body)
            city = re.search(r"市\s*区\s*町\s*村\s+(\S+)", body)
            chiban = re.search(r"字\s*・\s*地\s*番\s+(\S.*)", body)
            if not (nos and nm and city):
                continue
            addr = "埼玉県" + city.group(1) + (re.sub(r"\s+", "", chiban.group(1)) if chiban else "")
            co = company.get(nos.group(1))
            if not co:
                continue
            res.append({
                "src": "saitama_k", "area": "saitama", "no": nos.group(2), "name": unicodedata.normalize("NFKC", nm.group(1)).strip(),
                "addr": unicodedata.normalize("NFKC", addr), "use": kind + "事業所", "year": "2024",
                "url": f"https://www.pref.saitama.lg.jp/documents/277454/{f.stem}.pdf",
                "companies": [{"kind": "submitter", "raw": co}],
            })
    return res


# ---------- 神奈川県 建築物温暖化対策計画書（CASBEEかながわ） ----------
KN_PUB = "https://www.pref.kanagawa.jp/docs/ap4/cnt/f6675/p20416.html"


def kanagawa_years():
    h = get(KN_PUB) or ""
    out = []
    for u, x in links(h, KN_PUB):
        m = re.match(r"(\d{4})年度.*受付分", x)
        if m and "/f6675/" in u:
            out.append((m.group(1), u))
    return out


def kanagawa_items():
    """[(年度, 種類 'pdf'|'page', URL)]"""
    items = []
    for yr, u in kanagawa_years():
        h = get(u) or ""
        pdfs = [pu for pu, px in links(h, u) if pu.endswith(".pdf") and "概要一覧" in px]
        if pdfs:
            items += [(yr, "pdf", p) for p in pdfs]
        else:
            for pu, px in links(h, u):
                if pu.startswith("https://www.pref.kanagawa.jp/") and re.search(r"/f6675/p\d+\.html$", pu) and pu not in (KN_PUB, u) and not re.search(r"p20414|p453962|p20450|p20451", pu):
                    items.append((yr, "page", pu))
    return items


def fetch_kanagawa():
    for yr, kind, u in kanagawa_items():
        if kind == "pdf":
            get(u, CACHE / "kanagawa" / (hashlib.sha1(u.encode()).hexdigest() + ".pdf"), binary=True)
        else:
            get(u)


TITLE = re.compile(r"^(代表|取締役|社長|理事|所長|支社長|支店長|会長|執行|専務|常務|学長|院長|局長|館長|組合長|頭取|総長|管理者|病院長|校長|園長)")


def owner_orgs(lines):
    """建築主欄の行から法人・団体名だけを取り出す（役職・氏名の行は捨てる。「神奈川県知事 氏名」は「神奈川県」）"""
    out = []
    # 折り返した社名（「Meiji Seika」「ファルマ株式会社」）をつなぐ
    corp_end = re.compile(r"(会社|法人|組合|機構|公社|[都道府県市区町村]|局|庁|省|L\.?L\.?C\.?|エルエルシー)$")
    joined = []
    for ln in (unicodedata.normalize("NFKC", x).strip() for x in lines):
        if joined and ln and corp_end.search(ln) and not corp_end.search(joined[-1]) and not TITLE.match(ln)                 and not re.search(r"(会社|法人)", joined[-1]) and len(joined[-1]) <= 20 and not re.search(r"\S長(\s|$)", joined[-1])                 and not TITLE.match(joined[-1]) and not re.search(r"[一-龥々]+ [一-龥々ぁ-ん]+", joined[-1]):
            joined[-1] = joined[-1] + ln
        else:
            joined.append(ln)
    for ln in joined:
        if not ln or TITLE.match(ln) or re.search(r"設計|建築士事務所", ln):
            continue
        ln = re.sub(r"\s+(執行役員|代表社員|職務執行者|代表理事|理事長|代表取締役\S*|取締役\S*|社長\S*)(\s.*)?$", "", ln)
        if re.search(r"\S長\s+\S", ln) and not re.match(r"^\S+?(都知事|道知事|府知事|県知事|市長|区長|町長|村長)", ln):
            # 役職名＋氏名の行（「東日本事業部長 氏名」）。局長・庁長は役所の名前だけ残す
            m = re.match(r"^(\S+?(局|庁|省))長\s", ln)
            if m:
                out.append(m.group(1))
            continue
        m = re.match(r"^(\S+?)(都知事|道知事|府知事|県知事|市長|区長|町長|村長)", ln)
        if m:
            out.append(m.group(1) + m.group(2)[0])
            continue
        first = ln.split(" ")[0]
        if first.endswith("長") and " " in ln:
            # 「南関東防衛局長 氏名」は「南関東防衛局」。「住宅開発部長 氏名」のような部署長の行は捨てる
            if re.search(r"(局|庁|省)長$", first):
                out.append(first[:-1])
            continue
        ln = re.split(r"\s(代表|取締役|理事長|社長|所長|支社長|学長)", ln)[0]
        if is_org(ln) and len(ln) >= 3:
            out.append(ln)
    return out


def parse_kanagawa_pdf(path, yr, url):
    """概要一覧PDF。列見出しは列の中央に寄っているので、列の左端はデータの語の左端（いちばん多い位置）から決める。
    セルは縦に中央寄せなので、行の境目は番号と番号の中間で切る"""
    import pdfplumber
    from collections import Counter

    res = []
    with pdfplumber.open(str(path)) as pdf:
        for page in pdf.pages:
            ws = page.extract_words(x_tolerance=1.5)
            hx, ht = {}, {}
            for w in sorted(ws, key=lambda w: w["top"]):
                if w["text"] in ("番号", "建築物の名称", "建築物の所在地", "建築主", "設計者") and w["text"] not in hx:
                    hx[w["text"]] = (w["x0"] + w["x1"]) / 2
                    ht[w["text"]] = w["top"]
            if len(hx) < 5:
                continue
            htop = max(ht.values())
            nums = [w for w in ws if re.fullmatch(r"\d{3}", w["text"]) and w["top"] > htop and abs((w["x0"] + w["x1"]) / 2 - hx["番号"]) < 30]
            if not nums:
                continue
            data = [w for w in ws if w["top"] > htop]

            def mode_x(lo, hi, pat=None):
                c = Counter(round(w["x0"]) for w in data if lo < w["x0"] < hi and (pat is None or re.fullmatch(pat, w["text"])))
                return c.most_common(1)[0][0] if c else None

            x_eval = mode_x(hx["建築物の名称"], hx["建築物の所在地"], r"\d+\.\d+") or hx["建築物の所在地"] - 150
            x_addr = mode_x(x_eval + 60, hx["建築物の所在地"] + 5)
            x_own = mode_x(hx["建築物の所在地"] + 5, hx["建築主"] + 5)
            x_des = mode_x(hx["建築主"] + 5, hx["設計者"] + 5)
            # 設計者の列の右端：次の列（区分「新築」など）のいちばん多い左端。2026-11-20 設計者も取る
            x_next = mode_x(hx["設計者"] + 30, hx["設計者"] + 160) or hx["設計者"] + 80
            if not (x_addr and x_own and x_des):
                continue
            nums.sort(key=lambda w: w["top"])
            for i, nw in enumerate(nums):
                lo_y = (nums[i - 1]["top"] + nw["top"]) / 2 if i else max(htop + 5, nw["top"] - ((nums[1]["top"] - nw["top"]) / 2 if len(nums) > 1 else 30))
                hi_y = (nw["top"] + nums[i + 1]["top"]) / 2 if i + 1 < len(nums) else 1e9
                row = [w for w in data if lo_y <= w["top"] < hi_y]

                def col(lo, hi):
                    lines = {}
                    for w in row:
                        if lo - 3 <= w["x0"] < hi - 3 and w is not nw and not re.fullmatch(r"[\d.]+%?|★+\S*|[SABC][+-]?", w["text"]):
                            lines.setdefault(round(w["top"] / 4), []).append(w)
                    return [" ".join(x["text"] for x in sorted(v, key=lambda w: w["x0"])) for k, v in sorted(lines.items())]

                name = "".join(col(nw["x1"] + 1, x_eval)).strip()
                addr = "".join(col(x_addr, x_own))
                owners = owner_orgs(col(x_own, x_des))
                designers = owner_orgs(col(x_des, x_next))
                if name and addr:
                    res.append({"src": "kanagawa_casbee", "area": "kanagawa", "no": f"{yr}-{nw['text']}", "name": name, "addr": addr,
                                "use": "", "year": yr, "url": url, "companies": [{"kind": "builder", "raw": o} for o in owners] + [{"kind": "designer", "raw": o} for o in designers]})
    return res


def parse_kanagawa_page(html, yr, url):
    t = re.sub(r"<[^>]+>", "\n", html)
    t = re.sub(r"[ \t　]+", " ", re.sub(r"&nbsp;", " ", t))
    lines = [x.strip() for x in t.splitlines() if x.strip()]

    def after(label):
        for i, x in enumerate(lines):
            if x == label and i + 1 < len(lines):
                return lines[i + 1]
        return ""

    name, addr, own, des = after("建築物の名称"), after("建築物の所在地"), after("建築主"), after("設計者")
    if not name or not addr:
        return []
    no = re.search(r"受付番号\s*(\d+)", "\n".join(lines))
    return [{"src": "kanagawa_casbee", "area": "kanagawa", "no": f"{yr}-{no.group(1) if no else ''}", "name": name, "addr": addr,
             "use": after("建物用途"), "year": yr, "url": url, "companies": [{"kind": "builder", "raw": o} for o in owner_orgs([own])] + [{"kind": "designer", "raw": o} for o in owner_orgs([des])]}]


def parse_kanagawa():
    res = []
    for yr, kind, u in kanagawa_items():
        if kind == "pdf":
            p = CACHE / "kanagawa" / (hashlib.sha1(u.encode()).hexdigest() + ".pdf")
            if p.exists():
                res += parse_kanagawa_pdf(p, yr, u)
        else:
            h = get(u)
            if h:
                res += parse_kanagawa_page(h, yr, u)
    for r in res:
        a = unicodedata.normalize("NFKC", r["addr"])
        a = re.split(r"[、,/]|外\d|の一部|及び|ほか", a)[0]
        r["addr"] = a if a.startswith("神奈川県") else "神奈川県" + a
        r["name"] = re.sub(r"^[（(]仮称[）)]\s*", "", unicodedata.normalize("NFKC", r["name"])).strip()
    return res


def label2(src):
    return {"tokyo": "東京都 地球温暖化対策計画書", "kawasaki": "川崎市 事業活動脱炭素化取組計画書", "saitama": label("saitama"),
            "saitama_k": "埼玉県 地球温暖化対策計画・実施状況報告（事業所の様式）",
            "kanagawa_casbee": "神奈川県 建築物温暖化対策計画書（CASBEEかながわ）",
            "nagoya": "名古屋市 地球温暖化対策計画書",
            "sendai": "仙台市 事業者温室効果ガス削減計画書概要",
            "mie": "三重県 地球温暖化対策計画書（各事業所の計画概要）",
            "okayama": "岡山県 温室効果ガス排出削減計画（県内の主な工場等）"}[src]


def relation2(f, c, hit_word, n_bld, multi_name):
    short, full = clean_company(c["raw"])
    yr = f"（{f['year']}年度{'受付' if f['src'] == 'kanagawa_casbee' else ''}）" if f["year"] else ""
    base = f"{label2(f['src'])}{yr}・{'建築物' if f['src'] == 'kanagawa_casbee' else '事業所'}「{f['name']}」（{f['addr']}）"
    if f["src"] == "tokyo":
        base += f"・主たる用途 {f['use']}・区分：指定地球温暖化対策事業者（建物＝事業所全体。所有者か管理権原者かは計画書に記載なし）"
        if f["year"] and f.get("latest") and f["year"] < f["latest"]:
            base += f"・{f['year']}年度の計画書（{f['latest']}年度分は未掲載）"
    elif f["src"] == "saitama_k":
        base += f"・{f['use']}（他の事業所の一部〔区分所有部分・テナント部分等〕を除く事業所）・計画の提出事業者（所有かどうかの区分は資料に記載なし）"
    elif f["src"] == "kanagawa_casbee":
        base += "・設計者（新築・増改築時）" if c["kind"] == "designer" else "・建築主（新築・増改築時）"
    elif f["src"] == "nagoya":
        base += f"・建築物の主たる用途 {f['use'] or '記載なし'}・建築物の所有形態「{f['own'] or '記載なし'}」"
        if c["kind"] == "self":
            base += "（資料の区分により、届出者が所有し使用する建築物）"
        elif c["kind"] == "lessor":
            base += "（届出者が賃貸ししている建築物。所有か転貸かは記載なし）"
    else:
        base += "・計画の提出事業者（事業所単位。所有かテナントかの区分は資料に記載なし）"
    if hit_word == "@形":
        base += "・未確認（地図との対応は、所在地の点を含む建物の形による。地図の建物に名前がなく、名前では確かめていない）"
    elif hit_word == "@近接":
        base += f"・未確認（地図との対応は、所在地の{MEMO_RADIUS}m以内にある4階以上の建物が1棟だけだったことによる。名前では確かめていない）"
    elif hit_word:
        base += f"・未確認（地図との対応は、所在地から{NEAR}m以内で名前の一部「{hit_word}」が一致したことによる）"
    if n_bld > 1 or multi_name:
        base += f"・事業所は複数棟にまたがる（地図では{n_bld}棟に対応）" if n_bld > 1 else "・事業所は複数棟にまたがる（資料の名称から）"
    if full != short:
        base += f"・資料上の名称「{full}」"
    role = ("designer" if c["kind"] == "designer" else "developer") if f["src"] == "kanagawa_casbee" else ("owner" if c["kind"] == "self" else "operator")
    return {"role": role, "company": short, "source_url": f["url"], "note": base}


# ---------- 名古屋市 地球温暖化対策計画書（事業所ごとのPDF） ----------
NAGOYA_PUB = "https://www.city.nagoya.jp/jigyou/gomi/1026075/1026076/1026077/1034645/1026095.html"


def nagoya_pdfs():
    """用途別ページから、事業所ごとの計画書PDFを新しい順に。
    令和7年度からの公表版には「1 事業者の概要」（届出者）が載っていないものがあるので、前の計画期間の分も使う"""
    h = get(NAGOYA_PUB) or ""
    cats = sorted({u for u, x in links(h, NAGOYA_PUB) if "/1034645/" in u and "地球温暖化対策計画書等の公表" in x and u != NAGOYA_PUB})
    by = {}
    for c in cats:
        ch = get(c) or ""
        for u, x in links(ch, c):
            m = re.match(r"(.+?)\s*計画書（計画期間：(令和|平成)(\d+|元)年度", x)
            if u.endswith(".pdf") and m:
                yr = (2018 if m.group(2) == "令和" else 1988) + (1 if m.group(3) == "元" else int(m.group(3)))
                by.setdefault(m.group(1).strip(), {})[u] = yr
    out = []
    for k, d in by.items():
        for u, yr in sorted(d.items(), key=lambda kv: -kv[1]):
            out.append({"name": k, "year": str(yr), "url": u})
    return out


def fetch_nagoya():
    for o in nagoya_pdfs():
        get(o["url"], CACHE / "nagoya" / (hashlib.sha1(o["url"].encode()).hexdigest() + ".pdf"), binary=True)


def parse_nagoya():
    import pdfplumber

    res, done = [], set()
    for o in nagoya_pdfs():
        if o["name"] in done:
            continue
        p = CACHE / "nagoya" / (hashlib.sha1(o["url"].encode()).hexdigest() + ".pdf")
        if not p.exists():
            continue
        try:
            with pdfplumber.open(str(p)) as pdf:
                # 事業者の概要（届出者の名称）のあるページを探す。1ページ目が別の章から始まるPDFもある
                t = ""
                for pg in pdf.pages:
                    x = pg.extract_text(layout=True) or ""
                    if re.search(r"届\s*出\s*者", unicodedata.normalize("NFKC", x)):
                        t = x
                        break
        except Exception:
            continue
        t = unicodedata.normalize("NFKC", t)
        lines = [x.strip() for x in t.splitlines()]

        def field(pat):
            for i, x in enumerate(lines):
                m = re.search(pat + r"\s+(\S.*)$", x)
                if m:
                    return re.sub(r"\s+", " ", m.group(1).strip())
            return ""

        # 届出者の名称は、見出しの行の1つ上の行にある（PDFの組版のため）
        co = ""
        for i, x in enumerate(lines):
            if re.search(r"\(\s*届\s*出\s*者\s*\)\s*の\s*名\s*称", x) and i > 0:
                co = re.sub(r"\s+", " ", lines[i - 1].strip())
                break
        name = field(r"工\s*場\s*等\s*の\s*名\s*称")
        addr = field(r"工\s*場\s*等\s*の\s*所\s*在\s*地")
        own = field(r"建\s*築\s*物\s*の\s*所\s*有\s*形\s*態")
        use = ""
        for i, x in enumerate(lines):
            if re.search(r"建築物の主たる用途", x) and i > 0:
                use = re.split(r"\s{2,}", lines[i - 1].strip())[0]
        if not (co and name and addr):
            continue
        if addr and not addr.startswith("愛知県"):
            addr = ("愛知県" if addr.startswith("名古屋市") else "愛知県名古屋市") + addr
        kind = "tenant" if re.search(r"テナント|賃借", own) else ("self" if "自社" in own else ("lessor" if "賃貸し" in own else "submitter"))
        done.add(o["name"])
        res.append({"src": "nagoya", "area": "aichi", "no": "", "name": name, "addr": addr, "use": use, "own": own,
                    "year": o["year"], "url": o["url"], "companies": [{"kind": kind, "raw": co}]})
    return res


# ---------- 仙台市 温室効果ガス削減アクションプログラム（事業所ごとの計画書概要） ----------
SENDAI_PUB = "https://www.city.sendai.jp/ondanka/jigyosha/actionprogram/kouhyou02.html"


def fetch_sendai():
    h = get(SENDAI_PUB) or ""
    for u, x in links(h, SENDAI_PUB):
        if u.endswith(".zip"):
            get(u, CACHE / "sendai" / Path(u).name, binary=True)


def parse_sendai():
    import zipfile, io, pdfplumber

    res = []
    for z in sorted((CACHE / "sendai").glob("*.zip")):
        url = "https://www.city.sendai.jp/ondanka/jigyosha/actionprogram/documents/" + z.name
        zf = zipfile.ZipFile(z)
        plans = {}
        for i in zf.infolist():
            m = re.search(r"/(\d+)_[^/]*/\d+_R(\d+)Plan[^/]*\.pdf$", i.filename)
            if m and (m.group(1) not in plans or int(m.group(2)) > plans[m.group(1)][0]):
                plans[m.group(1)] = (int(m.group(2)), i)
        for no, (r, info) in plans.items():
            try:
                with pdfplumber.open(io.BytesIO(zf.read(info))) as pdf:
                    t = unicodedata.normalize("NFKC", pdf.pages[0].extract_text() or "")
                    # PDFに部首の字（「⻘葉区」「⻄工場」）が入っていることがあるので通常の字にそろえる
                    t = t.translate({0x2ED8: "青", 0x2EC4: "西", 0x2ED1: "長", 0x2EE9: "黄", 0x2EAA: "飯", 0x2EBB: "見"})
            except Exception:
                continue

            def field(pat):
                m = re.search(pat + r"\s*(\S.*)", t)
                return m.group(1).strip() if m else ""

            co = field(r"事\s*業\s*者\s*の\s*名\s*称")
            name = field(r"事\s*業\s*所\s*の\s*名\s*称")
            addr = field(r"事\s*業\s*所\s*の\s*所\s*在\s*地")
            if addr.startswith("仙台市"):
                addr = "宮城県" + addr
            if co and name and addr:
                res.append({"src": "sendai", "area": "miyagi", "no": no, "name": name, "addr": addr, "use": "",
                            "year": str(2018 + r), "url": url, "companies": [{"kind": "submitter", "raw": co}]})
    return res


# ---------- 三重県 地球温暖化対策計画書（各事業所の計画概要の一覧） ----------
MIE_PUB = "https://www.pref.mie.lg.jp/eco/ondanka/82273006515.htm"


def mie_pdfs():
    h = get(MIE_PUB) or ""
    return [u for u, x in links(h, MIE_PUB) if u.endswith(".pdf") and "各事業所の計画概要" in x]


def fetch_mie():
    for u in mie_pdfs():
        get(u, CACHE / "mie" / Path(u).name, binary=True)


def parse_mie():
    import pdfplumber

    res = []
    for u in mie_pdfs():
        p = CACHE / "mie" / Path(u).name
        if not p.exists():
            continue
        with pdfplumber.open(str(p)) as pdf:
            for page in pdf.pages:
                for line in (page.extract_text(layout=True) or "").splitlines():
                    line = unicodedata.normalize("NFKC", line)
                    m = re.match(r"^\s*\S+\s+\d+\s*-\s*\d+\s+(\S.*?)\s{2,}(\S.*?)\s{2,}(\S.*?)\s{2,}", line)
                    if m:
                        co, fac, addr = (x.strip() for x in m.groups())
                        if not re.search(r"(市|町|村|郡).*\d", addr):
                            addr = ""  # 所在地の欄が空で、業種の列がずれた行
                        res.append({"src": "mie", "area": "mie", "no": "", "name": fac if co in fac else f"{co} {fac}", "addr": ("三重県" + addr) if addr else "",
                                    "use": "", "year": "2025", "url": u, "companies": [{"kind": "submitter", "raw": co}]})
    return res


# ---------- 岡山県 温室効果ガス排出削減計画（事業者ごとのPDFの「県内の主な工場等」） ----------
OKAYAMA_PUB = "https://www.pref.okayama.jp/page/1017750.html"


def okayama_pdfs():
    h = get(OKAYAMA_PUB) or ""
    return [u for u, x in links(h, OKAYAMA_PUB) if u.endswith(".pdf") and "計画書" in x]


def fetch_okayama():
    for u in okayama_pdfs():
        get(u, CACHE / "okayama" / Path(u).name, binary=True)


def parse_okayama():
    import pdfplumber

    res = []
    for u in okayama_pdfs():
        p = CACHE / "okayama" / Path(u).name
        if not p.exists():
            continue
        try:
            with pdfplumber.open(str(p)) as pdf:
                t = unicodedata.normalize("NFKC", pdf.pages[0].extract_text(layout=True) or "")
        except Exception:
            continue
        lines = t.splitlines()
        co = ""
        for i, x in enumerate(lines):
            if "法人にあっては名称" in x:
                for y in lines[i + 1 : i + 6]:
                    y = re.sub(r"^\s*(名|氏)\s+", "", y.strip())
                    y = re.split(r"\s{2,}", y)[0]
                    if y and not y.startswith("〒") and is_org(y):
                        co = y
                        break
                break
        yr = re.search(r"計画期間\s*令和\s*(\d+)\s*年度", t)  # 計画期間の始まりの年度
        start = next((i for i, x in enumerate(lines) if re.search(r"番号\s+工場等の名称\s+所\s*在\s*地", x)), None)
        if not co or start is None:
            continue
        for x in lines[start + 1 : start + 15]:
            if re.search(r"特定事業者|計画期間", x):
                break
            m = re.match(r"^\s*(?:\S+\s+)?(?:[①-⑳]|\d{1,2})\s+(\S.*?)\s+(岡山県\S+)", x)  # NFKC で「①」は「1」になる
            if m:
                res.append({"src": "okayama", "area": "okayama", "no": "", "name": m.group(1).strip(), "addr": m.group(2),
                            "use": "", "year": str(2018 + int(yr.group(1))) if yr else "", "url": u,
                            "companies": [{"kind": "submitter", "raw": co}]})
    return res


# ---------- 全国の名前付き建物（照合先） ----------
NAME_INDEX = Path(os.environ.get("OSM_NAME_INDEX", str(ROOT.parent / "re-corp-map-work" / "out" / "osm-name-index-plus.json")))


def national_grid():
    """OSM の名前付き建物の索引（名前→建物の位置。全国）と、関東の data/focus/<エリア>.json の行を合わせる"""
    rows, seen = [], set()
    idx = json.loads(NAME_INDEX.read_text("utf-8"))
    for name, lst in idx.items():
        for x in lst:
            k = (x["cid"], name)
            if k not in seen:
                seen.add(k)
                rows.append({"cid": x["cid"], "name": name, "lng": x["lng"], "lat": x["lat"], "normalized": True})
    for a in AREAS:
        p = ROOT / "data" / "focus" / f"{a}.json"
        if p.exists():
            for r in json.loads(p.read_text("utf-8"))["rows"]:
                # 名前のない行も入れる（「すぐ近くに4階以上の建物が1棟だけ」の判定に使う）
                if (r["cid"], r.get("name")) not in seen:
                    seen.add((r["cid"], r.get("name")))
                    rows.append(r)
    return Grid(rows)


def build2():
    # 1回目（build）の事業所も、ここで読み直して全部を照合する（年1回の更新で build を挟まずに済むように）。
    # すでに research.json・1回目の出力にある関係は、下の have で除く
    facs1 = parse_tokyo() + parse_kawasaki()
    latest = max((f["year"] for f in facs1 if f["src"] == "tokyo" and f["year"]), default="")
    for f in facs1:
        if f["src"] == "tokyo":
            f["latest"] = latest
    # 1回目に地図と対応できなかった東京都・川崎市の事業所（テナントは除く）
    todo = list(facs1)
    sk = parse_saitama_keikaku()
    kn = parse_kanagawa()
    ng = parse_nagoya()
    sd = parse_sendai()
    mi = parse_mie()
    ok = parse_okayama()
    (WORK / "facilities2.json").write_text(json.dumps(sk + kn + ng + sd + mi + ok, ensure_ascii=False, indent=1), "utf-8")
    todo += sk + kn + ng + sd + mi + ok
    have = set()
    for p in (ROOT / "data" / "focus" / "research.json", OUT):
        if not p.exists():
            continue
        d = json.loads(p.read_text("utf-8"))
        for cid, b in (d.get("buildings", d)).items():
            for r in b.get("relations", []):
                have.add((cid, r["role"], r["company"]))
    grid = national_grid()
    # 全国の建物の形（2026-11-29 追加）：ONDANKA_TILES=1 のとき、所在地の点を含む建物をまとめて引き、名前で対応できなかった事業所に使う
    tile = {}
    if os.environ.get("ONDANKA_TILES"):
        import subprocess
        pts = []
        for f in todo:
            if f["addr"] and re.search(r"\d|[一二三四五六七八九十]+(丁目|番)", f["addr"]):
                g = geocode(f["addr"])
                if g:
                    pts.append([g[0], g[1]])
        (WORK / "tiles-in.json").write_text(json.dumps(pts), "utf-8")
        subprocess.run(["npx", "tsx", "scripts/focus/tiles-at.ts", str(WORK / "tiles-in.json"), str(WORK / "tiles-out.json")], cwd=ROOT, shell=os.name == "nt", check=True)
        for pt, t in zip(pts, json.loads((WORK / "tiles-out.json").read_text("utf-8"))):
            tile[(pt[0], pt[1])] = t
    out, log = {}, []
    for f in todo:
        cos = [c for c in f["companies"] if c["kind"] != "tenant" and is_org(c["raw"])]
        rec = {"src": f["src"], "no": f["no"], "name": f["name"], "addr": f["addr"], "companies": [c["raw"] for c in cos], "hits": []}
        log.append(rec)
        if not cos or not re.search(r"\d|[一二三四五六七八九十]+(丁目|番)", f["addr"]):
            continue
        g = geocode(f["addr"])
        rec["geo"] = g
        if not g:
            continue
        wide = [(d, r) for d, r in grid.near(g[0], g[1], RADIUS) if r.get("name")]
        near = [(d, r) for d, r in wide if d <= NEAR]
        cn = [c["raw"] for c in cos] + [clean_company(c["raw"])[0] for c in cos]
        # まず1回目と同じ強い一致（新しく加えた資料の分）、なければ名前の一部一致
        nolong = re.sub(r"[ー－\-]", "", f["name"])  # 全国の名前索引（長音なし）と比べるとき
        strong = [(match_score(nolong if r.get("normalized") else f["name"], r["name"], cn), r) for d, r in wide]  # 強い一致は1回目と同じ RADIUS m 以内
        best = max([s for s, _ in strong], default=0)
        word = ""
        if best >= NAME_OK:
            top = {norm(r["name"]) for s, r in strong if s == best}
            hits = [r for s, r in strong if norm(r["name"]) in top]
        else:
            names = [f["name"]] + segments(f["name"])
            cand = [(partial(names, r["name"]), r) for d, r in near]
            longest = max((len(w) for w, _ in cand), default=0)
            hits = [r for w, r in cand if w and len(w) == longest]
            word = next((w for w, r in cand if w and len(w) == longest), "")
            if not hits:
                # 名前では確かめられないが、所在地の点のすぐ近く（MEMO_RADIUS m）に4階以上の建物が1棟だけあるもの。
                # 7割がた合っていそうな情報は「未確認」と書いて出す（2026-11-17 ユーザー方針。誤りはアプリの指摘機能で直す）
                close = [r for d, r in grid.near(g[0], g[1], MEMO_RADIUS) if (r.get("levels") or 0) >= 4]
                if len(close) == 1:
                    hits = close
                    word = "@近接"
        t = tile.get((g[0], g[1])) if not hits else None
        if t:
            if t["name"] and match_score(f["name"], t["name"], cn) >= NAME_OK:
                hits, word = [{"cid": t["cid"], "name": t["name"]}], ""
            elif not t["name"]:
                hits, word = [{"cid": t["cid"], "name": f["name"]}], "@形"
        rec["hits"] = [h["cid"] for h in hits]
        rec["word"] = word
        multi = bool(re.search(r"[・、]|及び|棟", f["name"])) and f["src"] == "tokyo" and len(hits) == 1
        for h in hits:
            for c in cos:
                r = relation2(f, c, word, len(hits), multi)
                if (h["cid"], r["role"], r["company"]) in have:
                    continue
                # 全国の名前索引の名前は正規化した形（長音・空白なし）なので、表示名には資料の建物名を使う
                b = out.setdefault(h["cid"], {"name": f["name"] if h.get("normalized") else h["name"], "relations": [], "unknown": []})
                if not any(x["role"] == r["role"] and x["company"] == r["company"] for x in b["relations"]):
                    b["relations"].append(r)
    out = {k: v for k, v in out.items() if v["relations"]}
    OUT2 = OUT.parent / "office-ondanka2.json"
    OUT2.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", "utf-8")
    (WORK / "match-log2.json").write_text(json.dumps(log, ensure_ascii=False, indent=1), "utf-8")
    report2(log, out)


def report2(log=None, out=None):
    if log is None:
        log = json.loads((WORK / "match-log2.json").read_text("utf-8"))
        out = json.loads((OUT.parent / "office-ondanka2.json").read_text("utf-8"))
    for src in ("tokyo", "kawasaki", "saitama_k", "kanagawa_casbee", "nagoya", "sendai", "mie", "okayama"):
        L = [x for x in log if x["src"] == src]
        cids = {c for x in L for c in x["hits"]}
        roles = {}
        for cid in cids:
            for r in out.get(cid, {}).get("relations", []):
                if label2(src) in r["note"]:
                    roles[r["role"]] = roles.get(r["role"], 0) + 1
        print(f"{label2(src)}: 事業所 {len(L)}・座標化 {sum(1 for x in L if x.get('geo'))}・対応 {sum(1 for x in L if x['hits'])} 事業所 / {len(cids)} 棟"
              f"（うち名前の一部一致 {sum(1 for x in L if x['hits'] and x.get('word'))}）・新しい関係 {roles}")
    print("出力:", OUT.parent / "office-ondanka2.json", "建物", len(out), "関係", sum(len(b["relations"]) for b in out.values()))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "fetch2":
        fetch_saitama_keikaku()
        fetch_kanagawa()
        fetch_nagoya()
        fetch_sendai()
        fetch_mie()
        fetch_okayama()
    elif cmd == "build2":
        build2()
    elif cmd == "report2":
        report2()
    elif cmd == "fetch":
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
