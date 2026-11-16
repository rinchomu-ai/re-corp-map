# J-REIT（上場不動産投資法人）の公開開示資料から、関東のオフィスビルの企業関係を集める
#
#   python -I scripts/focus/office-reit.py crawl   各投資法人の公式サイトのニュース一覧から「取得／譲渡のお知らせ」PDFを集める
#   python -I scripts/focus/office-reit.py parse   PDFを読み、物件名・所在地・用途・設計者・施工者・建築主・取得日などを抜き出す
#   python -I scripts/focus/office-reit.py match   data/focus/<エリア>.json の建物と名前・位置で対応付け、
#                                                  data/focus/pending/office-reit.json に出す
#
# 守ること
#  - robots.txt を守る。同じサイトへのアクセスは1秒以上空ける。自動アクセスを拒むサイトは回避しない（飛ばす）
#  - 出典URL（開示PDF）のない関係は出さない。推測の社名は出さない
#  - 名前で確かめられない建物は relations に入れず、memo に「対応する可能性」として残す
#  - 作業ファイル（PDF・一覧）はリポジトリの外（%TEMP%/office-reit）に置く
import json, os, re, sys, time, unicodedata, urllib.parse, urllib.request, urllib.robotparser
from html.parser import HTMLParser

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
WORK = os.path.join(os.environ.get("TEMP", "/tmp"), "office-reit")
PDF = os.path.join(WORK, "pdf")
os.makedirs(PDF, exist_ok=True)
sys.stdout.reconfigure(encoding="utf-8")
UA = "re-corp-map-research/0.1 (+public-disclosure-reader)"

# 関東にオフィスを持つ上場REIT（公式サイト）。news は既知のニュース一覧ページ（なければトップから探す）
# years: 年別ページのURL（{Y} を年に置き換える）／ json: 記事一覧JSON／ pages: 一覧ページ／ skip: 読まない理由
REITS = {
 "8951": {
  "name": "日本ビルファンド投資法人",
  "home": "https://www.nbf-m.com/nbf/",
  "years": "https://www.nbf-m.com/nbf/ir/press-{Y}.html"
 },
 "8952": {
  "name": "ジャパンリアルエステイト投資法人",
  "home": "https://www.j-re.co.jp/",
  "years": "https://www.j-re.co.jp/ja_cms/ir/index-{Y}.html"
 },
 "8954": {
  "name": "オリックス不動産投資法人",
  "home": "https://www.orixjreit.com/",
  "skip": "ニュース一覧が eir-parts.net 配信（robots.txt で全面禁止）"
 },
 "8955": {
  "name": "日本プライムリアルティ投資法人",
  "home": "https://www.jpr-reit.co.jp/",
  "skip": "ニュース一覧が eir-parts.net 配信（robots.txt で全面禁止）"
 },
 "8956": {
  "name": "NTT都市開発リート投資法人",
  "home": "https://nud-reit.co.jp/",
  "json": "https://nud-reit.co.jp/ja/ir/press.json"
 },
 "8957": {
  "name": "東急リアル・エステート投資法人",
  "home": "https://www.tokyu-reit.co.jp/",
  "years": "https://www.tokyu-reit.co.jp/ir/index?year={Y}"
 },
 "8958": {
  "name": "グローバル・ワン不動産投資法人",
  "home": "https://www.go-reit.co.jp/",
  "skip": "ニュース一覧が eir-parts.net 配信（robots.txt で全面禁止）"
 },
 "8960": {
  "name": "ユナイテッド・アーバン投資法人",
  "home": "https://www.united-reit.co.jp/",
  "years": "https://www.united-reit.co.jp/ja/ir/press-{Y}.html"
 },
 "8961": {
  "name": "森トラストリート投資法人",
  "home": "https://www.mt-reit.jp/",
  "years": "https://www.mt-reit.jp/ja/ir/press-{Y}.html"
 },
 "8966": {
  "name": "平和不動産リート投資法人",
  "home": "https://www.heiwa-re.co.jp/",
  "years": "https://www.heiwa-re.co.jp/ja/ir/press-{Y}.html"
 },
 "8972": {
  "name": "KDX不動産投資法人",
  "home": "https://www.kdx-reit.com/",
  "skip": "ニュース一覧が eir-parts.net 配信（robots.txt で全面禁止）"
 },
 "8975": {
  "name": "いちごオフィスリート投資法人",
  "home": "https://www.ichigo-office.co.jp/",
  "pages": [
   "https://www.ichigo-office.co.jp/ir/news/estate/"
  ]
 },
 "8976": {
  "name": "大和証券オフィス投資法人",
  "home": "https://www.daiwa-office.co.jp/",
  "years": "https://www.daiwa-office.co.jp/ja/news/news-{Y}.html"
 },
 "8977": {
  "name": "阪急阪神リート投資法人",
  "home": "https://www.hankyuhanshinreit.co.jp/",
  "skip": "年別ニュースページにPDFへのリンクが見つからない（関西主体）"
 },
 "8987": {
  "name": "ジャパンエクセレント投資法人",
  "home": "https://www.excellent-reit.co.jp/",
  "years": "https://www.excellent-reit.co.jp/ja/ir/press-{Y}.html"
 },
 "8953": {
  "name": "日本都市ファンド投資法人",
  "home": "https://www.jmf-reit.com/",
  "skip": "ニュースが記事ページ経由（PDF直リンクなし）で未対応。商業施設主体"
 },
 "3234": {
  "name": "森ヒルズリート投資法人",
  "home": "https://www.mori-hills-reit.co.jp/",
  "years": "https://www.mori-hills-reit.co.jp/ja/ir/press-{Y}.html"
 },
 "3462": {
  "name": "野村不動産マスターファンド投資法人",
  "home": "https://www.nre-mf.co.jp/",
  "years": "https://www.nre-mf.co.jp/ja/ir/index-{Y}.html"
 },
 "3309": {
  "name": "積水ハウス・リート投資法人",
  "home": "https://sekisuihouse-reit.co.jp/",
  "skip": "ニュース一覧が eir-parts.net 配信（robots.txt で全面禁止）"
 },
 "3295": {
  "name": "ヒューリックリート投資法人",
  "home": "https://www.hulic-reit.co.jp/",
  "years": "https://www.hulic-reit.co.jp/ja/news/news-{Y}.html"
 },
 "3296": {
  "name": "日本リート投資法人",
  "home": "https://www.nippon-reit.com/",
  "skip": "ニュース一覧が eir-parts.net 配信（robots.txt で全面禁止）"
 },
 "3468": {
  "name": "スターアジア不動産投資法人",
  "home": "https://starasia-reit.com/",
  "pages": [
   "https://starasia-reit.com/ja/ir/index.html"
  ]
 },
 "3476": {
  "name": "投資法人みらい",
  "home": "https://3476.jp/",
  "years": "https://3476.jp/ja/ir/press-{Y}.html"
 },
 "2972": {
  "name": "サンケイリアルエステート投資法人",
  "home": "https://www.s-reit.co.jp/",
  "years": "https://www.s-reit.co.jp/ja/ir/press-{Y}.html"
 },
 "3451": {
  "name": "トーセイ・リート投資法人",
  "home": "https://tosei-reit.co.jp/",
  "json": "https://tosei-reit.co.jp/ja/ir/press.json"
 },
 "3290": {
  "name": "One リート投資法人",
  "home": "https://one-reit.com/",
  "years": "https://one-reit.com/ja/ir/press-{Y}.html"
 },
 "8984": {
  "name": "大和ハウスリート投資法人",
  "home": "https://www.daiwahouse-reit.co.jp/",
  "json": "https://www.daiwahouse-reit.co.jp/ja/ir/press.json"
 },
 "3470": {
  "name": "マリモ地方創生リート投資法人",
  "home": "https://www.marimo-reit.co.jp/",
  "years": "https://www.marimo-reit.co.jp/ja/ir/index-{Y}.html"
 }
}

# 追加入力：以前の試作で集めた JPX（www2.jpx.co.jp/disc/）の開示PDFのURL
EXTRA_URLS = [
 "https://www2.jpx.co.jp/disc/29720/140120210812485065.pdf",
 "https://www2.jpx.co.jp/disc/29720/140120230317532782.pdf",
 "https://www2.jpx.co.jp/disc/29890/140120230929560601.pdf",
 "https://www2.jpx.co.jp/disc/32340/140120210219466947.pdf",
 "https://www2.jpx.co.jp/disc/32490/140120220120569971.pdf",
 "https://www2.jpx.co.jp/disc/32490/140120230311529014.pdf",
 "https://www2.jpx.co.jp/disc/32490/140120240912584106.pdf",
 "https://www2.jpx.co.jp/disc/32790/140120210823489273.pdf",
 "https://www2.jpx.co.jp/disc/32820/140120170727440576.pdf",
 "https://www2.jpx.co.jp/disc/32870/140120220615579796.pdf",
 "https://www2.jpx.co.jp/disc/32900/140120201120426718.pdf",
 "https://www2.jpx.co.jp/disc/32920/140120230116589805.pdf",
 "https://www2.jpx.co.jp/disc/32950/140120180327498292.pdf",
 "https://www2.jpx.co.jp/disc/32950/140120210326485132.pdf",
 "https://www2.jpx.co.jp/disc/32950/140120230627511676.pdf",
 "https://www2.jpx.co.jp/disc/32960/140120190815488931.pdf",
 "https://www2.jpx.co.jp/disc/32980/140120190508416943.pdf",
 "https://www2.jpx.co.jp/disc/32980/140120200327485952.pdf",
 "https://www2.jpx.co.jp/disc/33090/140120211018412674.pdf",
 "https://www2.jpx.co.jp/disc/33090/140120231221506887.pdf",
 "https://www2.jpx.co.jp/disc/34550/140120170112472406.pdf",
 "https://www2.jpx.co.jp/disc/34550/140120190111459208.pdf",
 "https://www2.jpx.co.jp/disc/34550/140120190201468681.pdf",
 "https://www2.jpx.co.jp/disc/34590/140120241121527220.pdf",
 "https://www2.jpx.co.jp/disc/34620/140120191203433562.pdf",
 "https://www2.jpx.co.jp/disc/34620/140120250325599473.pdf",
 "https://www2.jpx.co.jp/disc/34720/140120171109413681.pdf",
 "https://www2.jpx.co.jp/disc/34920/140120230213509068.pdf",
 "https://www2.jpx.co.jp/disc/89510/140120190215478360.pdf",
 "https://www2.jpx.co.jp/disc/89510/140120200217466276.pdf",
 "https://www2.jpx.co.jp/disc/89510/140120200218466527.pdf",
 "https://www2.jpx.co.jp/disc/89510/140120200817482690.pdf",
 "https://www2.jpx.co.jp/disc/89510/140120201009401870.pdf",
 "https://www2.jpx.co.jp/disc/89510/140120220815520396.pdf",
 "https://www2.jpx.co.jp/disc/89510/140120220816520120.pdf",
 "https://www2.jpx.co.jp/disc/89510/140120230907551837.pdf",
 "https://www2.jpx.co.jp/disc/89520/140120181115438130.pdf",
 "https://www2.jpx.co.jp/disc/89520/140120181115438132.pdf",
 "https://www2.jpx.co.jp/disc/89520/140120190121461649.pdf",
 "https://www2.jpx.co.jp/disc/89520/140120200325484071.pdf",
 "https://www2.jpx.co.jp/disc/89520/140120201029411607.pdf",
 "https://www2.jpx.co.jp/disc/89520/140120240306549757.pdf",
 "https://www2.jpx.co.jp/disc/89530/140120221019546400.pdf",
 "https://www2.jpx.co.jp/disc/89530/140120240521502653.pdf",
 "https://www2.jpx.co.jp/disc/89550/140120190214476962.pdf",
 "https://www2.jpx.co.jp/disc/89550/140120190625460803.pdf",
 "https://www2.jpx.co.jp/disc/89550/140120200214464956.pdf",
 "https://www2.jpx.co.jp/disc/89550/140120200311477980.pdf",
 "https://www2.jpx.co.jp/disc/89550/140120221221581756.pdf",
 "https://www2.jpx.co.jp/disc/89550/140120240216538489.pdf",
 "https://www2.jpx.co.jp/disc/89550/140120240816573098.pdf",
 "https://www2.jpx.co.jp/disc/89560/140120210325484218.pdf",
 "https://www2.jpx.co.jp/disc/89560/140120211018412522.pdf",
 "https://www2.jpx.co.jp/disc/89560/140120240229545216.pdf",
 "https://www2.jpx.co.jp/disc/89600/140120190115459772.pdf",
 "https://www2.jpx.co.jp/disc/89600/140120190604446151.pdf",
 "https://www2.jpx.co.jp/disc/89600/140120240130522041.pdf",
 "https://www2.jpx.co.jp/disc/89750/140120180926410452.pdf",
 "https://www2.jpx.co.jp/disc/89750/140120200129452526.pdf",
 "https://www2.jpx.co.jp/disc/89750/140120201214434399.pdf",
 "https://www2.jpx.co.jp/disc/89750/140120220209584847.pdf",
 "https://www2.jpx.co.jp/disc/89760/140120190122461826.pdf",
 "https://www2.jpx.co.jp/disc/89760/140120190718473059.pdf",
 "https://www2.jpx.co.jp/disc/89760/140120210929403769.pdf",
 "https://www2.jpx.co.jp/disc/89760/140120211020413772.pdf",
 "https://www2.jpx.co.jp/disc/89760/140120230721525283.pdf",
 "https://www2.jpx.co.jp/disc/89760/140120250717516396.pdf",
 "https://www2.jpx.co.jp/disc/89870/140120220216591526.pdf",
 "https://www2.jpx.co.jp/disc/89870/140120230815543042.pdf"
]


# ---------------------------------------------------------------- 通信
_last = {}
_robots = {}


def allowed(url):
    u = urllib.parse.urlsplit(url)
    base = f"{u.scheme}://{u.netloc}"
    if base not in _robots:
        rp = urllib.robotparser.RobotFileParser()
        try:
            wait(base)
            req = urllib.request.Request(base + "/robots.txt", headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=20) as r:
                body = r.read().decode("utf-8", "replace")
                rp.parse(body.splitlines() if "<html" not in body.lower()[:500] else [])
        except Exception:
            rp.parse([])
        _robots[base] = rp
    return _robots[base].can_fetch(UA, url)


def wait(base):
    t = _last.get(base, 0) + 1.2 - time.time()
    if t > 0:
        time.sleep(t)
    _last[base] = time.time()


def get(url, binary=False):
    if not allowed(url):
        print("  robots.txt で不可:", url, flush=True)
        return None
    url = urllib.parse.quote(url, safe=":/?&=%#+,;~@!$*'()")
    u = urllib.parse.urlsplit(url)
    wait(f"{u.scheme}://{u.netloc}")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ja"})
        with urllib.request.urlopen(req, timeout=40) as r:
            b = r.read()
            if binary:
                return b
            cs = r.headers.get_content_charset() or (re.search(rb'charset=["\']?([\w-]+)', b[:3000]) or [None, b"utf-8"])[1].decode()
            return b.decode(cs, "replace")
    except Exception as e:
        print("  取得失敗:", url, type(e).__name__, flush=True)
        return None


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.out, self.cur, self.txt = [], None, []

    def handle_starttag(self, tag, a):
        if tag == "a":
            self.cur, self.txt = dict(a).get("href"), []

    def handle_data(self, d):
        if self.cur is not None:
            self.txt.append(d)

    def handle_endtag(self, tag):
        if tag == "a" and self.cur:
            self.out.append((self.cur, re.sub(r"\s+", " ", "".join(self.txt)).strip()))
            self.cur = None


def links(html, base):
    p = Links()
    try:
        p.feed(html)
    except Exception:
        pass
    return [(urllib.parse.urljoin(base, h.strip()), t) for h, t in p.out if h and not h.startswith(("javascript", "mailto", "#"))]


def zen(s):
    return unicodedata.normalize("NFKC", s or "")


# ---------------------------------------------------------------- 1. 巡回
TITLE_OK = re.compile(r"(取得|譲渡|売却|購入)")
TITLE_NG = re.compile(r"(借入|決算|投資法人債|分配|役員|規約|自己投資口|資金|格付|金利|スワップ|変更|完了|延期|解約|訂正|補足|募集|売出|価格|発行|運用状況|予想|鑑定|ＥＳＧ|ESG|認証|グリーン)")
NAV = re.compile(r"(ニュース|プレス|リリース|お知らせ|IR|ＩＲ|news|press|release|適時開示|開示資料)", re.I)
PAGE = re.compile(r"^(\d{4}年?度?|20\d\d|\d{1,3}|次へ|次の|過去|以前|もっと|一覧|›|»|>|NEXT|Next|next|more|More|アーカイブ|バックナンバー|すべて|全て)")


def want(t):
    t = zen(t)
    return bool(TITLE_OK.search(t)) and not TITLE_NG.search(t) and "お知らせ" in t


def crawl():
    """REITS の設定ごとに一覧を読む
    years: 年別ページのURL（{Y} を年に置き換える）／ json: 記事一覧JSON（title・file）／ pages: 一覧ページ（ページ送りも1段たどる）
    skip: 読まない理由（robots.txt で全面禁止の配信サービス経由など）"""
    out = {}
    only = sys.argv[2:]
    p = os.path.join(WORK, "crawl.json")
    if os.path.exists(p):
        out = json.load(open(p, encoding="utf-8"))
    for code, s in REITS.items():
        if only and code not in only:
            continue
        if s.get("skip"):
            print(f"{code} {s['name']}: 飛ばす（{s['skip']}）", flush=True)
            continue
        pdfs, pages = {}, []
        if s.get("years"):
            pages = [s["years"].replace("{Y}", str(y)) for y in range(2026, 2000, -1)]
        pages += s.get("pages", [])
        seen = set()
        while pages:
            u = pages.pop(0)
            if u in seen:
                continue
            seen.add(u)
            h = get(u)
            if not h:
                continue
            for v, t in links(h, u):
                if want(t):
                    pdfs.setdefault(v.split("#")[0], t)
                elif s.get("pages") and u in s["pages"] and re.search(r"[?&](page|p|year)=\d+", v) and urllib.parse.urlsplit(v).path == urllib.parse.urlsplit(u).path:
                    pages.append(v)
        if s.get("json"):
            try:
                j = json.loads(get(s["json"]) or "[]")
            except Exception:
                j = []
            for x in j:
                if want(x.get("title", "")) and x.get("file"):
                    pdfs.setdefault(urllib.parse.urljoin(s["json"], x["file"]), x["title"])
        print(f"{code} {s['name']}: ページ{len(seen)} 取得・譲渡のお知らせ {len(pdfs)}", flush=True)
        out[code] = {"name": s["name"], "pdfs": pdfs}
        json.dump(out, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


# ---------------------------------------------------------------- 2. PDFを読む
def pdf_text(url):
    sp = urllib.parse.urlsplit(url)
    f = os.path.join(PDF, re.sub(r"[^\w.-]", "_", sp.netloc + sp.path + ("_" + sp.query if sp.query else ""))[-150:])
    if not f.endswith(".pdf"):
        f += ".pdf"
    if not os.path.exists(f):
        b = get(url, binary=True) or b""
        open(f, "wb").write(b)
    b = open(f, "rb").read(5)
    if not b.startswith(b"%PDF"):
        return None
    if os.path.exists(f + ".txt"):
        return open(f + ".txt", encoding="utf-8").read()
    import pypdf
    try:
        t = "\n".join(p.extract_text() or "" for p in pypdf.PdfReader(f).pages)
    except Exception:
        return None
    open(f + ".txt", "w", encoding="utf-8").write(t)
    return t


SP = r"[ 　]*"


NOTE_MARK = r"(?:[（(](?:注|※)?" + SP + r"\d*[)）]|※\d+)"


def field(blk, key):
    # 「キー（注N）：値」を取る。値が同じ行になければ次の行を見る。「（登記簿上の表示）」などの添え書きは外す
    m = re.search(r"(?:^|\n|\s)" + key + r"(?:" + SP + NOTE_MARK + r")*" + SP + r"[:：]?" + SP + r"([^\n]*)\n?([^\n]*)", blk)
    if not m:
        return ""
    v = m.group(1)
    v = re.sub(r"^(\s*[（(][^)）\n]{0,12}[)）])+\s*", "", v).strip()
    if not v:
        v = re.sub(r"^(\s*[（(][^)）\n]{0,12}[)）])+\s*", "", m.group(2)).strip()
    v = re.sub(r"\s+", " ", v).strip()
    v = re.sub(NOTE_MARK, "", v).strip()
    v = re.sub(r"^(土地|建物)\s*[:：]\s*", "", v)
    # 和文の間に入った空白を詰める（「三菱 UFJ 信託銀行」→「三菱UFJ信託銀行」）
    v = re.sub(r"(?<=[^\x00-\x7f]) (?=\S)|(?<=\S) (?=[^\x00-\x7f])", "", v)
    v = re.sub(r"^(土地|建物)\s*[:：]?\s*", "", v)
    return v


def k(word):
    return SP.join(word)


ROLE_KEYS = {
    "designer": k("設計者"),
    "gc": k("施工者") + r"|" + k("施工会社") + r"|" + k("施工業者"),
    "client": k("建築主") + r"|" + k("事業主") + r"|" + k("発注者"),
    "pm": r"(?:" + k("プロパティ") + SP + r"[・･]?" + SP + k("マネジメント") + SP + r"(?:会社|業務委託先)|" + k("ＰＭ会社") + "|PM会社)",
    "trustee": "(?:" + k("信託受託者") + "|" + k("受託者") + ")(?:名称|名)?",
}


BAD_PROP = re.compile(r"(所在地|取得(予定)?(価格|日)|用途|鑑定|面積|物件名|合計|^[\d,.]+$|注\s*\d|の概要|です|ます)")
CUT = re.compile(r"\s*(建築確認|確認検査|構造設計|検査機関|竣工|PML|地震|建築時期|延床|構造|用途|※|\(注|（注).*$")


def clean_co(v):
    v = CUT.sub("", v or "").strip(" 　:：・/")
    if re.search(r"[一-龥ぁ-んァ-ヶ]", v):
        v = v.replace(" ", "")
    # 「本館:」「商号」などの頭書き、「（予定）」「同左」、PM欄に続けて書かれたマスターリース会社・信託期間などを外す
    v = re.sub(r"^(本館|別館|新館|商号|名称|未定)\s*[:：]?", "", v)
    v = re.sub(r"(マスターリース|信託期間|同左|[(（]予定[)）]|[(（]確認申請時.*$).*$", "", v)
    v = re.sub(r"[、,，]+$", "", v).strip()
    if re.search(r"(^[にとをがはでの]|設計者|施工者|及び$|^個人|国内の|事業法人$|非開示|未定|株式会$|株$|^[^一-龥ァ-ヶA-Za-z]*$)", v):
        return ""
    if not v or len(v) > 80 or re.search(r"(。|ます|です|該当|なし|－$|^-$|不明|^注|を|である|により|について|とする|ため|おり|れる|られ|^\W)", v) or not re.search(r"[一-龥ァ-ヶA-Za-z]", v):
        return ""
    return v


def ymd(v):
    m = re.search(r"(20\d\d|19\d\d)\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日", v or "")
    if m:
        return f"{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}"
    m = re.search(r"(令和|平成)\s*(\d+|元)\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日", v or "")
    if m:
        y = (1 if m[2] == "元" else int(m[2])) + (2018 if m[1] == "令和" else 1988)
        return f"{y}-{int(m[3]):02d}-{int(m[4]):02d}"
    return ""


def parse_one(code, name, url, title):
    t = pdf_text(url)
    if not t:
        return []
    t = zen(t)
    if not title:
        # 追加入力（JPXのURLだけ分かっている資料）は本文から表題と投資法人名を取る
        title = (re.search(r"([^\n]{0,60}(取得|譲渡)[^\n]{0,40}お知らせ)", t) or [""])[0].strip()
        if not title:
            return []
    if not name:
        name = re.sub(r"\s+", "", (re.search(r"([^\s　]{2,30}投\s*資\s*法\s*人)", t) or ["", ""])[1])
        if not name:
            return []
    issuer = name
    kind = "譲渡" if re.search(r"(譲渡|売却)", title) and not re.search(r"取得", title) else "取得"
    # 匿名組合出資・優先出資証券の取得は建物の所有ではない（ファンド・SPCへの出資）ので所有者には使わない
    tk = bool(re.search(r"(匿名組合|優先出資|出資持分)", zen(title)))
    t = re.sub(r"[ 　]*\n[ 　]*", "\n", t)
    head = "(?:" + "|".join(k(w) for w in ["取得予定資産の名称", "譲渡予定資産の名称", "取得資産の名称", "譲渡資産の名称", "物件名称", "物件の名称", "物件名", "資産の名称"]) + ")"
    parts = re.split(r"\n(?=[^\n]{0,8}?" + head + ")", "\n" + t)
    # 取得日は「取得の概要」の表にしかないことが多いので、書類全体からも拾っておく
    doc_acq = ymd(field(t, "(?:" + k("取得") + SP + r"(?:予定)?" + SP + r"(?:年月日|日)|" + k("引渡") + SP + r"(?:予定)?" + SP + r"日)"))
    out = []
    for blk in parts:
        blk = blk[:4000]
        m = re.match(r"[^\n]{0,8}?(" + head + r")(?:" + SP + NOTE_MARK + r")*" + SP + r"[:：]?" + SP + r"([^\n]+)", blk.strip("\n"))
        if not m or not re.search(r"(所在地|住居表示|地番)", blk):
            continue
        bk = "譲渡" if "譲渡" in m.group(1) else ("取得" if "取得" in m.group(1) else kind)
        prop = re.sub(NOTE_MARK + r"|\s+", " ", m.group(2)).strip()
        prop = re.sub(r"^\s*[(（]?[A-Z]{0,2}-?\d*[)）]?\s+", "", prop).strip()
        # 物件名の後ろに続いた「(以下「本物件」という。)」や次の欄の見出しを外す
        prop = re.sub(r"\s*[(（]以下.*$|\s+(特定資産の種類|取得価格|所在地|用途).*$", "", prop).strip()
        if re.match(r"^[、。,，:：]", prop):
            continue
        addr = field(blk, r"[（(]?" + k("住居表示") + SP + r"[)）]?") or field(blk, k("所在地"))
        share = re.search(r"((?:準)?共有持分(?:割合)?[^\n。]{0,25}?\d+(?:\.\d+)?\s*%)", blk)
        o = {
            "reit": issuer, "code": code, "url": url, "doc_title": title, "kind": bk, "property": prop,
            "addr": addr, "share": share.group(1) if share else "",
            "use": field(blk, k("用途") + "(?!" + SP + "地" + SP + "域)") or field(blk, "(?:" + k("建物の種類") + "|" + k("種類") + ")"),
            "structure": field(blk, r"(?:" + k("構造") + "|" + k("階数") + r")"),
            "built": field(blk, r"(?:" + k("建築時期") + "|" + k("竣工") + r"(?:年月日?|日)?|" + k("建築年月日?") + r")"),
            "acq_date": field(blk, r"(?:" + k("取得") + r"(?:予定)?" + k("年月日") + "|" + k("取得") + r"(?:予定)?日|" + k("譲渡") + r"(?:予定)?日|" + k("引渡") + r"(?:予定)?日)"),
            "asset_type": field(blk, r"(?:" + k("特定資産の種類") + "|" + k("取得資産") + "|" + k("資産の種類") + r")"),
            "trust": "信託受益権" in blk,
        }
        if BAD_PROP.search(prop) or len(prop) < 2:
            continue
        combo = field(blk, k("設計者") + SP + r"[／/・]" + SP + k("施工者"))
        for key, rx in ROLE_KEYS.items():
            o[key] = clean_co(field(blk, r"(?:" + rx + r")(?!" + SP + r"[／/・]" + SP + k("施工者") + ")"))
        if combo:
            a, _, b = combo.replace("／", "/").partition("/")
            o["designer"], o["gc"] = clean_co(a), clean_co(b)
        # 譲渡の資料の「取得日」は投資法人が昔取得した日なので使わない（譲渡の時期は書類の日付で見る）
        o["acq_date"] = (ymd(o["acq_date"]) or doc_acq) if bk == "取得" else ""
        if not o["share"]:
            sm = re.search(r"(持分割合\s*[:：]\s*\d+(?:\.\d+)?\s*%)", prop)
            o["share"] = sm.group(1) if sm else ""
        if o["trustee"] and not re.search(r"(信託|銀行)", o["trustee"]):
            o["trustee"] = ""
        o["tk"] = tk
        o["designer"] = re.sub(r"(一級|二級)建築士.*$|一級$", "", o["designer"])
        # 2社が区切りなしでつながった値（「A株式会社B株式会社」）は切り方を推測せず捨てる
        for key in ("gc", "client", "pm"):
            if len(re.findall(r"株式会社|有限会社", o[key])) >= 2 and not re.search(r"[、,，・/／]|共同企業体|JV", o[key]):
                o[key] = ""
        if not (o["gc"] or o["client"] or o["designer"] or o["addr"]):
            continue
        out.append(o)
    # 書類の日付（取得日が取れないときの補い）
    dd = ymd(t[:1500])
    for o in out:
        o["doc_date"] = dd
    return out


def parse():
    c = json.load(open(os.path.join(WORK, "crawl.json"), encoding="utf-8"))
    out = []
    for code, r in c.items():
        n0 = len(out)
        for url, title in r["pdfs"].items():
            out += parse_one(code, r["name"], url, title)
        print(f"{code} {r['name']}: PDF {len(r['pdfs'])} 物件 {len(out) - n0}", flush=True)
        json.dump(out, open(os.path.join(WORK, "parsed.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    # 追加入力：JPX（www2.jpx.co.jp/disc/）の開示PDFのURL一覧
    n0 = len(out)
    extra = EXTRA_URLS
    for url in extra:
        code = url.split("/")[4][:4]
        out += parse_one(code, REITS.get(code, {}).get("name", ""), url, "")
    print(f"追加入力（JPX）: PDF {len(extra)} 物件 {len(out) - n0}", flush=True)
    json.dump(out, open(os.path.join(WORK, "parsed.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)


# ---------------------------------------------------------------- 3. 地図の建物と対応付ける
AREAS = {"東京都": "tokyo", "神奈川県": "kanagawa", "埼玉県": "saitama", "千葉県": "chiba", "茨城県": "ibaraki", "栃木県": "tochigi", "群馬県": "gunma"}
CITY_HINT = [(r"^(千代田|中央|港|新宿|文京|台東|墨田|江東|品川|目黒|大田|世田谷|渋谷|中野|杉並|豊島|北|荒川|板橋|練馬|足立|葛飾|江戸川)区", "東京都"),
             (r"^(八王子|立川|武蔵野|三鷹|府中|調布|町田|小金井|小平|日野|国分寺|国立|多摩|稲城)市", "東京都"),
             (r"^(横浜|川崎|相模原|藤沢|厚木|横須賀|平塚|大和|海老名)市", "神奈川県"), (r"^(さいたま|川口|川越|所沢|越谷|草加)市", "埼玉県"),
             (r"^(千葉|船橋|市川|柏|松戸|浦安|習志野)市", "千葉県"), (r"^(水戸|つくば|日立)市", "茨城県"), (r"^(宇都宮|小山)市", "栃木県"), (r"^(前橋|高崎|太田)市", "群馬県")]
NOT_OFFICE = re.compile(r"(共同住宅|住宅|寄宿舎|ホテル|旅館|倉庫|物流|老人|病院|診療|保育|駐車場|工場|学校)")
NAME_NOT_OFFICE = re.compile(r"(レジデンス|ホテル|イン$|ロジ|物流|倉庫|ホーム|マンション|寮|ハイツ|コート$|パーク(?!ビル|タワー|スクエア)|モール|SC$|ショッピング|プラザ$|底地)")


def pref_of(addr):
    a = re.sub(r"^\s*((地番|住居表示|土地|建物)\s*[:：)）]?\s*)+", "", zen(addr))
    for p in AREAS:
        if a.startswith(p):
            return p, a
    for rx, p in CITY_HINT:
        if re.match(rx, a):
            return p, p + a
    return None, a


def norm(n):
    n = zen(n).lower()
    n = re.sub(r"[(（\[【][^)）\]】]*[)）\]】]", "", n)
    n = re.sub(r"(追加取得分?|底地|準共有持分|共有持分)", "", n)
    n = n.replace("ビルディング", "ビル").replace("ビルヂング", "ビル")
    return re.sub(r"[\s・･\-‐ー−―_.,'’&＆]", "", n)


def is_office(o):
    if re.search(r"(工場|倉庫|物流|ロジ|ホテル|レジデンス|底地)", o["property"]):
        return False
    u = zen(o.get("use", ""))
    if u:
        if "事務所" in u:
            return True
        if NOT_OFFICE.search(u) or "店舗" in u:
            return False
    return bool(re.search(r"(ビル|オフィス|タワー|スクエア|センター|フロント|ゲート|ヒルズ|テラス)", o["property"])) and not NAME_NOT_OFFICE.search(o["property"])


_geo = None


def geocode(addr):
    # 国土地理院の住所検索で位置を出す（結果は作業フォルダに保存して再利用）
    global _geo
    p = os.path.join(WORK, "geo.json")
    if _geo is None:
        _geo = json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}
    q = re.split(r"[、,(（ ]|ほか|他", addr)[0]
    q = re.sub(r"(番地?|号)$", "", q)
    if q in _geo:
        return _geo[q]
    h = get("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + urllib.parse.quote(q))
    r = None
    try:
        j = json.loads(h or "[]")
        if j:
            r = j[0]["geometry"]["coordinates"] + [j[0]["properties"]["title"]]
    except Exception:
        pass
    _geo[q] = r
    json.dump(_geo, open(p, "w", encoding="utf-8"), ensure_ascii=False)
    return r


def dist(a, b):
    import math
    dx = (a[0] - b[0]) * 111320 * math.cos(math.radians(a[1]))
    dy = (a[1] - b[1]) * 110540
    return (dx * dx + dy * dy) ** 0.5


# 部分一致で許す違い：投資法人の物件番号・ブランドの頭書き・地図側の「〜が入る建物」「オフィス棟」・棟の記号だけ
BRANDS = ["nbf", "jre", "いちご", "kdx", "hf", "nrt", "mt", "go", "jpr", "orix", "ur", "sp", "ofc"]


def core(n):
    n = re.sub(r"^(of|ot|a|b|c|i|ii|iii)?\d*[\-‐]?\d+", "", n)
    n = re.sub(r"(が入る建物|オフィス棟|事務所棟|業務棟|本館|[a-zａ-ｚ]棟)$", "", n)
    return n


def same_building(a, b):
    ca, cb = core(a), core(b)
    if ca == cb and len(ca) >= 4:
        return True
    long, short = (ca, cb) if len(ca) > len(cb) else (cb, ca)
    return len(short) >= 4 and any(long == br + short for br in BRANDS)


def cos(v):
    # 「A株式会社、B株式会社」は会社ごとに分ける（「A・B共同企業体」はそのまま1社として扱う）
    out = []
    for c in re.split(r"[、,，]", v):
        c = re.sub(r"^(施行者|特定建築者|参加組合員|事業者|建築主)\s*[:：]\s*", "", c.strip())
        c = re.sub(r"(株式会社|建設|組|工務店|工業)\S{1,6}(本店|支店|支社)$", r"\1", c)
        if len(c) >= 2 and c not in out:
            out.append(c)
    return out


ROLE_JA = {"owner": "所有者", "developer": "建築主", "general_contractor": "施工者", "property_manager": "PM会社"}


def match():
    parsed = json.load(open(os.path.join(WORK, "parsed.json"), encoding="utf-8"))
    rows = {}
    for p, a in AREAS.items():
        rows[p] = [r for r in json.load(open(os.path.join(ROOT, "data", "focus", a + ".json"), encoding="utf-8"))["rows"] if r.get("lat") and r.get("lng")]
    # 物件ごとにまとめる（同じ投資法人・同じ物件名）
    props = {}
    for o in parsed:
        pref, addr = pref_of(o["addr"])
        key = (o["reit"], norm(o["property"]))
        g = props.setdefault(key, {"reit": o["reit"], "property": o["property"], "docs": [], "addrs": [], "office": False})
        g["docs"].append(o)
        # 同じ物件名の欄でも、取得先などの住所を拾っている場合があるので、住所の候補は全部持っておく
        if pref and (pref, addr) not in g["addrs"]:
            g["addrs"].append((pref, addr))
        if is_office(o):
            g["office"] = True
    stat = {"物件（関東・オフィス）": 0, "対応できた物件": 0, "対応する可能性（memo）": 0, "対応できず": 0}
    rel_count = {}
    out, log = {}, []
    for (reit, nk), g in props.items():
        # 物件名に関東以外の地名が入っているもの（別欄の住所を拾っている）は外す
        if re.search(r"(札幌|仙台|名古屋|京都|大阪|梅田|難波|淀屋橋|心斎橋|堺筋|神戸|三宮|尼崎|西宮|広島|岡山|博多|天神|福岡|熊本|鹿児島|那覇|新潟|金沢|富山|静岡|浜松|高松|松山)", g["property"]):
            continue
        if not g["addrs"] or not g["office"] or len(nk) < 3:
            continue
        stat["物件（関東・オフィス）"] += 1
        best, how = None, ""
        first_pos = None
        for pref, addr in g["addrs"]:
            pos = geocode(addr)
            if pos and not first_pos:
                first_pos, g["pref"], g["addr"] = pos, pref, addr
            cand = rows[pref]
            exact = [r for r in cand if r.get("name") and norm(r["name"]) == nk]
            if pos:
                near = sorted(((dist(pos, (r["lng"], r["lat"])), r) for r in exact), key=lambda x: x[0])
                if near and near[0][0] < 400:
                    best, how = near[0][1], f"名前一致・住所（{addr}）の位置から{int(near[0][0])}m"
                else:
                    part = []
                    for r in cand:
                        if not r.get("name"):
                            continue
                        rn = norm(r["name"])
                        if len(rn) >= 5 and len(nk) >= 5 and same_building(nk, rn):
                            d = dist(pos, (r["lng"], r["lat"]))
                            if d < (250 if min(len(rn), len(nk)) >= 6 else 150):
                                part.append((d, r))
                    part.sort(key=lambda x: x[0])
                    if part:
                        best, how = part[0][1], f"名前の部分一致・住所（{addr}）の位置から{int(part[0][0])}m"
            elif len(exact) == 1 and len(nk) >= 6:
                best, how = exact[0], "名前一致（住所の位置は出せず、同じ都県で同名の建物は1棟だけ）"
            if best:
                break
        if not first_pos:
            g["pref"], g["addr"] = g["addrs"][0]
        pos, cand = first_pos, rows[g["pref"]]
        if not best:
            near = []
            if pos:
                near = sorted(((dist(pos, (r["lng"], r["lat"])), r) for r in cand if (r.get("levels") or 0) >= 4), key=lambda x: x[0])
                near = [x for x in near if x[0] < 60][:1]
            if near:
                d, r = near[0]
                e = out.setdefault(r["cid"], {"name": r.get("name"), "relations": [], "unknown": [], "memo": ""})
                m = f"対応する可能性：{reit}の「{g['property']}」（{g['addr']}、住所の位置から{int(d)}m。名前で確認できず関係は入れていない）出典 {g['docs'][0]['url']}"
                e["memo"] = (e["memo"] + "／" if e["memo"] else "") + m
                stat["対応する可能性（memo）"] += 1
            else:
                stat["対応できず"] += 1
            log.append({"reit": reit, "property": g["property"], "addr": g["addr"], "pos": pos, "matched": None, "maybe": near[0][1]["cid"] if near else None})
            continue
        stat["対応できた物件"] += 1
        log.append({"reit": reit, "property": g["property"], "addr": g["addr"], "matched": best["cid"], "map_name": best.get("name"), "how": how})
        e = out.setdefault(best["cid"], {"name": best.get("name"), "relations": [], "unknown": [], "memo": ""})
        docs = sorted(g["docs"], key=lambda o: o.get("acq_date") or o.get("doc_date") or "")
        acq = [o for o in docs if o["kind"] == "取得"]
        sold = [o for o in docs if o["kind"] == "譲渡"]
        last_acq = max([o.get("acq_date") or o.get("doc_date") or "" for o in acq] or [""])
        last_sold = max([o.get("acq_date") or o.get("doc_date") or "" for o in sold] or [""])
        disposed = bool(sold) and last_sold >= last_acq

        def add(role, company, o, extra=""):
            company = (company or "").strip()
            if not company or any(x["role"] == role and x["company"] == company for x in e["relations"]):
                return
            d = o.get("acq_date") or ""
            note = f"物件名「{g['property']}」。{reit}の開示「{o['doc_title'][:60]}」（{o.get('doc_date', '')}）の{ROLE_JA[role]}欄。" + extra
            if d and o["kind"] == "取得":
                note += f"取得日 {d}。"
            note += f"地図との対応付け：{how}。"
            e["relations"].append({"role": role, "company": company, "source_url": o["url"], "note": note})
            rel_count[role] = rel_count.get(role, 0) + 1

        def gc_rel(o):
            if not o.get("gc"):
                return
            for co in cos(o["gc"]):
                ex = f"記載全体：{o['gc']}。" if co != o["gc"] else ""
                add("general_contractor", co, o, ex + (f"設計者：{o['designer']}。" if o.get("designer") else ""))

        for o in acq:
            if o.get("tk"):
                m = f"{reit}が匿名組合出資等を通じて関与（建物の所有ではない。開示 {o['url']}）。"
                if m not in e["memo"]:
                    e["memo"] = (e["memo"] + "／" if e["memo"] else "") + m
            if not disposed and not o.get("tk"):
                tr = ""
                if o.get("trust"):
                    tr = "信託受益権として取得（建物の登記上の所有者は信託受託者" + (f"「{o['trustee']}」" if o.get("trustee") else "") + "で、投資法人は受益者）。"
                add("owner", reit, o, tr)
            if o.get("client"):
                for co in cos(o["client"]):
                    add("developer", co, o, "建築主として記載" + (f"（記載全体：{o['client']}）" if co != o["client"] else "") + "。")
            gc_rel(o)
            if o.get("pm") and not disposed:
                add("property_manager", o["pm"], o, "取得時点のPM会社。")
        for o in sold:
            gc_rel(o)
        if disposed:
            m = f"{reit}が保有していたが {last_sold} に譲渡（開示 {sold[-1]['url']}）。譲渡後の所有者は出していない。"
            e["memo"] = (e["memo"] + "／" if e["memo"] else "") + m
    out = {k: v for k, v in out.items() if v["relations"] or v["memo"]}
    os.makedirs(os.path.join(ROOT, "data", "focus", "pending"), exist_ok=True)
    json.dump(out, open(os.path.join(ROOT, "data", "focus", "pending", "office-reit.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(log, open(os.path.join(WORK, "match-log.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    stat["pendingに出した建物"] = len(out)
    stat["関係（役割ごと）"] = rel_count
    print(json.dumps(stat, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    {"crawl": crawl, "parse": parse, "match": match}[sys.argv[1]]()
