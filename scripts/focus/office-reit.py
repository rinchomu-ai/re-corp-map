# J-REIT（上場不動産投資法人）の公開開示資料から、関東のオフィスビルの企業関係を集める
#
#   python -I scripts/focus/office-reit.py crawl    各投資法人の公式サイトのニュース一覧から「取得／譲渡のお知らせ」PDFを集め、
#                                                   資料ページから最新の有価証券報告書（なければ資産運用報告）を探す
#   python -I scripts/focus/office-reit.py parse    PDFを読み、物件名・所在地・用途・施工者・建築主・PM会社・譲渡先・取得日など、
#                                                   有価証券報告書の保有物件一覧を抜き出す
#   python -I scripts/focus/office-reit.py match2   全国の建物（data/focus の一覧・hints-full・poi-names）と名前・位置で対応付け、
#                                                   前回分と重ならないものを data/focus/pending/office-reit2.json に出す
#   （match は1回目の形式で data/focus/pending/office-reit.json に出す旧工程）
#
#   環境変数 RCM_CACHE_MAX_AGE_DAYS=N を付けると、N日より新しいニュース一覧・資料一覧ページは保存分を使い回す。
#   PDF は内容が変わらないので、一度落としたものを常に使い回す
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

# 2回目で足した投資法人（オフィス・商業・複合を関東に持つもの）
REITS.update({
 "3279": {"name": "アクティビア・プロパティーズ投資法人", "home": "https://www.activia-reit.co.jp/", "years": "https://www.activia-reit.co.jp/ja/ir/press-{Y}.html"},
 "3292": {"name": "イオンリート投資法人", "home": "https://www.aeon-jreit.co.jp/", "years": "https://www.aeon-jreit.co.jp/ja/ir/press-{Y}.html"},
 "8964": {"name": "三井不動産商業ファンド投資法人", "home": "https://www.mrf-r.co.jp/", "skip": "ニュース一覧が eir-parts.net 配信（robots.txt で全面禁止）。有価証券報告書だけ読む"},
})

# 有価証券報告書・資産運用報告を置いている資料ページ（自社ドメイン）。eir-parts・xj-storage 配信のものは読まない
LIBRARY = {
 "8951": "https://www.nbf-m.com/nbf/ir/library.html", "8952": "https://www.j-re.co.jp/ja_cms/ir/library.html",
 "8954": "https://www.orixjreit.com/ja/ir/library.html", "8955": "https://www.jpr-reit.co.jp/ja/ir/library.html",
 "8956": "https://nud-reit.co.jp/ja/ir/library.html", "8957": "https://www.tokyu-reit.co.jp/ir/library",
 "8958": "https://www.go-reit.co.jp/ja/ir/library.html", "8960": "https://www.united-reit.co.jp/ja/ir/library.html",
 "8961": "https://www.mt-reit.jp/ja/ir/library.html", "8966": "https://www.heiwa-re.co.jp/ja/ir/disclosure.html",
 "8972": "https://www.kdx-reit.com/ja/ir/library.html", "8975": "https://www.ichigo-office.co.jp/ir/library/",
 "8976": "https://www.daiwa-office.co.jp/ja/ir/disclosure.html", "8987": "https://www.excellent-reit.co.jp/ja/ir/library.html",
 "3234": "https://www.mori-hills-reit.co.jp/ja/ir/library.html", "3462": "https://www.nre-mf.co.jp/ja/ir/library.html",
 "3309": "https://sekisuihouse-reit.co.jp/ja/ir/library.html", "3295": "https://www.hulic-reit.co.jp/ja/ir/library.html",
 "3296": "https://www.nippon-reit.com/ja/ir/library.html", "3468": "https://starasia-reit.com/ja/ir/library.html",
 "3476": "https://3476.jp/ja/ir/library.html", "2972": "https://www.s-reit.co.jp/ja/ir/library.html",
 "3451": "https://tosei-reit.co.jp/ja/ir/library.html", "3290": "https://one-reit.com/ja/ir/library.html",
 "8984": "https://www.daiwahouse-reit.co.jp/ja/ir/library.html", "3279": "https://www.activia-reit.co.jp/ja/ir/library.html",
 "3292": "https://www.aeon-jreit.co.jp/ja/ir/library.html", "8964": "https://www.mrf-r.co.jp/ja/ir/library.html",
}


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


PAGES = os.path.join(WORK, "pages")


def get_list_page(url):
    """ニュース一覧・資料一覧のページ。環境変数 RCM_CACHE_MAX_AGE_DAYS があれば、それより新しい保存分を使い回し、
    古いものだけ取り直す。未指定なら毎回取り直す（PDFは別：一度落としたものは常に使い回す）"""
    os.makedirs(PAGES, exist_ok=True)
    f = os.path.join(PAGES, re.sub(r"[^\w.-]", "_", url)[-180:] + ".html")
    age = os.environ.get("RCM_CACHE_MAX_AGE_DAYS")
    if age and os.path.exists(f):
        try:
            if time.time() - os.path.getmtime(f) < float(age) * 86400:
                return open(f, encoding="utf-8").read()
        except ValueError:
            pass
    h = get(url)
    if h is not None:
        open(f, "w", encoding="utf-8").write(h)
    elif os.path.exists(f):
        return open(f, encoding="utf-8").read()  # 取れなかったときは前回分を使う
    return h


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
    crawl_news()
    if not sys.argv[2:]:
        library()  # 有価証券報告書の置き場も、この工程で探す


def crawl_news():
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
            h = get_list_page(u)
            if not h:
                continue
            for v, t in links(h, u):
                if want(t):
                    pdfs.setdefault(v.split("#")[0], t)
                elif s.get("pages") and u in s["pages"] and re.search(r"[?&](page|p|year)=\d+", v) and urllib.parse.urlsplit(v).path == urllib.parse.urlsplit(u).path:
                    pages.append(v)
        if s.get("json"):
            try:
                j = json.loads(get_list_page(s["json"]) or "[]")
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
        # 表紙の「不動産投資信託証券発行者名」欄の名前。文中の「本投資法人」などは使わない
        m = re.search(r"発\s*行\s*者\s*名?\s*[:：]?\s*\n?\s*([^\s　「」()（）:：]{2,30}?投\s*資\s*法\s*人)", t) \
            or re.search(r"(?:^|\n)\s*([^\s　「」()（）:：、。]{2,30}?投\s*資\s*法\s*人)\s*(?:\n|$)", t[:1500])
        name = re.sub(r"\s+", "", m.group(1)) if m else ""
        if not name or re.search(r"(本投資法人|以下|注意|必ず)", name) or name == "投資法人":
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
    # 譲渡先：「譲渡先の概要」の名称欄、なければ概要表の「譲渡先」欄。非開示・「国内の事業法人」などは出さない
    buyer = ""
    sec = re.search(k("譲渡先の概要") + r"([\s\S]{0,600})", t)
    if sec:
        body = re.split(r"(媒介|\n\s*\d+\s*[.．、]|\n\s*[(（]\d+[)）])", sec.group(1))[0]
        buyer = field(body, "(?:" + k("名称") + "|" + k("商号") + ")")
    if not buyer:
        buyer = field(t, k("譲渡先") + r"(?!" + SP + "[のと])")
    buyer = clean_co(buyer)
    if re.search(r"(開示|同意|得られ|国内|海外|事業法人|一般|個人|投資家|後記|参照|概要|価格|媒介|決済)", buyer) \
            or not re.search(r"(株式会社|合同会社|有限会社|特定目的会社|投資法人|一般社団法人|相互会社|\(株\))", buyer) \
            or re.search(r"媒介[^\n]{0,40}" + re.escape(buyer[:8]), t):
        buyer = ""
    for o in out:
        o["doc_date"] = dd
        o["buyer"] = buyer if o["kind"] == "譲渡" else ""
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
    # 有価証券報告書の物件一覧も、この工程で読む（crawl で見つけたPDF）
    if os.path.exists(os.path.join(WORK, "library.json")):
        yuho()


# ---------------------------------------------------------------- 2b. 有価証券報告書の物件一覧
def library():
    """資料ページから最新の有価証券報告書（なければ資産運用報告）のPDFを1件ずつ探す"""
    p = os.path.join(WORK, "library.json")
    prev = json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}
    out = {}
    for code, u in LIBRARY.items():
        host = urllib.parse.urlsplit(u).netloc.split(".", 1)[-1]
        found = None
        h = get_list_page(u) or ""
        for label in ("有価証券報告書", "資産運用報告"):
            # 見出し（<th>有価証券報告書</th> など）の直後にある最初のPDF。訂正・正誤表は除く
            for m in re.finditer(label + r"(?!\s*(?:&nbsp;)?\s*(?:訂正|正誤|の訂正))", h):
                for v in re.finditer(r'href="([^"]+\.pdf)"', h[m.end():m.end() + 2500]):
                    url = urllib.parse.urljoin(u, v.group(1))
                    if re.search(r"(errata|teisei|correct|表紙|目次)", url, re.I) or not urllib.parse.urlsplit(url).netloc.endswith(host):
                        continue
                    found = (url, label)
                    break
                if found:
                    break
            if found:
                break
        # 見出しの直後で見つからなければ、資料ページ・トップページで、リンク文字に「有価証券報告書」があるPDF（表紙・目次・訂正は除く）
        for page in ((u, REITS[code]["home"]) if not found else ()):
            h = get_list_page(page) or ""
            for label in ("有価証券報告書", "資産運用報告"):
                for v, t in links(h, page):
                    if label in t and not re.search(r"(訂正|正誤|表紙|目次)", t + v) and v.lower().split("?")[0].endswith(".pdf") \
                            and urllib.parse.urlsplit(v).netloc.endswith(host) and not re.search(r"(errata|teisei|correct)", v, re.I):
                        found = (v, label)
                        break
                if found:
                    break
            if found:
                break
        if found:
            out[code] = {"name": REITS[code]["name"], "url": found[0], "label": found[1]}
        elif code in prev:
            out[code] = prev[code]  # 今回ページが取れなかったときは前回見つけたものを使う
            found = (prev[code]["url"], prev[code]["label"] + "（前回分）")
        print(f"{code} {REITS[code]['name']}: {found[1] + ' ' + found[0] if found else '見つからず'}", flush=True)
    json.dump(out, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


NAME_NG = re.compile(r"(立地|^-\s*\d+\s*-$|注|。|保有物件|^<|ます|です|取得|信託|所在|^\d|^\(|地積|面積|構造|用途|賃貸|テナント|鑑定|価格|期末|^[A-Za-z ]+$)")


def parse_yuho(code, name, url, label):
    t = pdf_text(url)
    if not t:
        return []
    t = re.sub(r"[ 　]*\n[ 　]*", "\n", zen(t))
    asof = ymd((re.search(r"至\s*((?:20\d\d|令和\s*\d+|平成\s*\d+)\s*年\s*\d+\s*月\s*\d+\s*日)", t) or [None, ""])[1])
    L = t.split("\n")
    out = []
    starts = [i for i, l in enumerate(L) if re.match(k("特定資産の種類"), l)]
    for n, i in enumerate(starts):
        nm = ""
        for j in range(i - 1, max(i - 10, 0), -1):
            c = L[j].strip()
            if 2 <= len(c) <= 60 and not NAME_NG.search(re.sub(r"[(（]物件番号[^)）]*[)）]", "", c)):
                nm = c
                break
        if not nm:
            continue
        nm = re.sub(r"\s*[(（]物件番号[^)）]*[)）]", "", nm).strip()
        end = starts[n + 1] if n + 1 < len(starts) else i + 60
        blk = "\n".join(L[i:min(end, i + 60)])
        addr = field(blk, k("所在")) or field(blk, r"[（(]?" + k("住居表示") + SP + r"[)）]?")
        kind_v = field(blk, k("特定資産の種類"))
        share = re.search(r"((?:準)?共有持分[^\n]{0,25}?\d+(?:\.\d+)?\s*%|区分所有(?:権)?[^\n]{0,30}|持分割合[^\n]{0,20}?\d+(?:\.\d+)?\s*%)", blk)
        out.append({
            "reit": name, "code": code, "url": url, "doc_title": f"{label}（{asof}時点）", "kind": "保有", "property": nm,
            "addr": addr, "use": field(blk, k("用途") + "(?!" + SP + "地" + SP + "域)"), "acq_date": ymd(field(blk, k("取得年月日"))),
            "trust": "信託" in kind_v, "trustee": clean_co(field(blk, "(?:" + k("信託受託者") + ")")), "share": share.group(1).strip() if share else "",
            "gc": "", "client": "", "designer": "", "pm": "", "tk": False, "doc_date": asof, "asof": asof,
        })
    # 一覧表の形：「物件名 (東京都中央区)」「物件名 東京都中央区…」または物件名の次の行に所在
    seen = set()  # 一覧表は個別欄と別に読み、あとで突き合わせる
    pref_rx = r"(北海道|東京都|京都府|大阪府|(?:青森|岩手|宮城|秋田|山形|福島|茨城|栃木|群馬|埼玉|千葉|神奈川|新潟|富山|石川|福井|山梨|長野|岐阜|静岡|愛知|三重|滋賀|兵庫|奈良|和歌山|鳥取|島根|岡山|広島|山口|徳島|香川|愛媛|高知|福岡|佐賀|長崎|熊本|大分|宮崎|鹿児島|沖縄)県)\s*[^\s()（）]{1,12}?[区市町村郡]"
    # 表の行が「Of-05 水天宮平和ビル 東京都」「中央区 信託受益権 …」のように都道府県と区市で折り返すので、つないでから読む
    pref_only = pref_rx.split(r")\s*")[0] + ")"
    L2, skip = [], False
    for i, l in enumerate(L):
        if skip:
            skip = False
            continue
        if i + 1 < len(L) and re.search(pref_only + r"\s*$", l) and re.match(r"\s*[^\s()（）]{1,12}?[区市町村郡]", L[i + 1]):
            L2.append(l + L[i + 1].strip())
            skip = True
        else:
            L2.append(l)
    L = L2
    for i, l in enumerate(L):
        m = re.search(r"[(（]?\s*(" + pref_rx + r"[^\s()（）]*)\s*[)）]?", l)
        if not m:
            continue
        nm = l[:m.start()].strip()
        if len(nm) < 2 and i > 0:
            nm = L[i - 1].strip()
        nm = re.sub(r"^([A-Za-z]{1,3}-?[A-Za-z]?-?\d+|\d+)\s+", "", nm)
        nm = re.sub(r"\s*[(（]物件番号[^)）]*[)）]", "", nm).strip()
        if not (2 <= len(nm) <= 40) or NAME_NG.search(nm) or re.search(r"(株式会社|銀行|会社|法人|組合|信託|口\)|本店|支店|代表|連絡|場所|\d{2,}\s*$)", nm):
            continue
        if not re.search(r"(ビル|タワー|スクエア|センター|プラザ|ヒルズ|モール|フロント|テラス|ゲート|館|SC|ガーデン|シティ|ハウス|ビルディング|ビルヂング|コート|ポート|フォレスト|クロス|ステージ|アネックス)", nm):
            continue
        if norm(nm) in seen:
            continue
        seen.add(norm(nm))
        out.append({
            "reit": name, "code": code, "url": url, "doc_title": f"{label}（{asof}時点）", "kind": "保有", "property": nm,
            "addr": m.group(1), "use": "", "acq_date": "", "trust": "信託受益権" in l[m.end():], "trustee": "", "share": "",
            "gc": "", "client": "", "designer": "", "pm": "", "tk": False, "doc_date": asof, "asof": asof, "table": True,
            # 同じ行に「信託受益権」「不動産」と書いてあれば、保有の形が分かる
            "trust_known": bool(re.search(r"(信託受益権|不動産)", l[m.end():])),
        })
    # 個別欄の物件名と住所がずれて読めていないか、一覧表の所在（区・市）と突き合わせる。食い違いが多い資料は個別欄を捨てる
    table = {norm(o["property"]): o["addr"] for o in out if o.get("table")}
    blocks = [o for o in out if not o.get("table")]
    pairs = [(o, table[norm(o["property"])]) for o in blocks if norm(o["property"]) in table]
    bad = [o for o, ta in pairs if re.sub(r"^.*?[都道府県]", "", ta)[:3] not in zen(o["addr"])]
    if blocks and (len(bad) > 0.3 * max(len(pairs), 1) or len(pairs) < 3 and len(blocks) > 10 and any(re.search(r"(種別|特記|責任|パス・スルー)", o["property"]) for o in blocks)):
        print(f"  {name}: 個別欄の物件名と住所がずれているため個別欄は使わない（突合 {len(pairs)} 件中 {len(bad)} 件が不一致）", flush=True)
        out = [o for o in out if o.get("table")]
    else:
        out = [o for o in out if o not in bad and not re.search(r"(種別|特記|責任|パス・スルー)", o["property"])]
        kept = {norm(o["property"]) for o in out if not o.get("table")}
        out = [o for o in out if not (o.get("table") and norm(o["property"]) in kept)]  # 個別欄がある物件は一覧表の行を重ねない
    return out


def yuho():
    lib = json.load(open(os.path.join(WORK, "library.json"), encoding="utf-8"))
    out = []
    for code, r in lib.items():
        rows = parse_yuho(code, r["name"], r["url"], r["label"])
        print(f"{code} {r['name']}: 物件 {len(rows)}（{r['label']}）", flush=True)
        out += rows
    json.dump(out, open(os.path.join(WORK, "yuho.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)


# ---------------------------------------------------------------- 3. 地図の建物と対応付ける
AREAS = {"東京都": "tokyo", "神奈川県": "kanagawa", "埼玉県": "saitama", "千葉県": "chiba", "茨城県": "ibaraki", "栃木県": "tochigi", "群馬県": "gunma"}
CITY_HINT = [(r"^(千代田|中央|港|新宿|文京|台東|墨田|江東|品川|目黒|大田|世田谷|渋谷|中野|杉並|豊島|北|荒川|板橋|練馬|足立|葛飾|江戸川)区", "東京都"),
             (r"^(八王子|立川|武蔵野|三鷹|府中|調布|町田|小金井|小平|日野|国分寺|国立|多摩|稲城)市", "東京都"),
             (r"^(横浜|川崎|相模原|藤沢|厚木|横須賀|平塚|大和|海老名)市", "神奈川県"), (r"^(さいたま|川口|川越|所沢|越谷|草加)市", "埼玉県"),
             (r"^(千葉|船橋|市川|柏|松戸|浦安|習志野)市", "千葉県"), (r"^(水戸|つくば|日立)市", "茨城県"), (r"^(宇都宮|小山)市", "栃木県"), (r"^(前橋|高崎|太田)市", "群馬県")]
NOT_OFFICE = re.compile(r"(共同住宅|住宅|寄宿舎|ホテル|旅館|倉庫|物流|老人|病院|診療|保育|駐車場|工場|学校)")
NAME_NOT_OFFICE = re.compile(r"(レジデンス|ホテル|イン$|ロジ|物流|倉庫|ホーム|マンション|寮|ハイツ|コート$|パーク(?!ビル|タワー|スクエア)|モール|SC$|ショッピング|プラザ$|底地)")


PREFS = ["北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県", "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県",
         "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県", "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県",
         "奈良県", "和歌山県", "鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県",
         "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"]
CITY_HINT += [(r"^(札幌)市", "北海道"), (r"^(仙台)市", "宮城県"), (r"^(名古屋)市", "愛知県"), (r"^(京都)市", "京都府"), (r"^(大阪|堺|吹田|豊中)市", "大阪府"),
              (r"^(神戸|尼崎|西宮|姫路)市", "兵庫県"), (r"^(広島)市", "広島県"), (r"^(福岡|北九州)市", "福岡県"), (r"^(静岡|浜松)市", "静岡県"),
              (r"^(新潟)市", "新潟県"), (r"^(岡山)市", "岡山県"), (r"^(熊本)市", "熊本県"), (r"^(那覇)市", "沖縄県")]
# 物件名に入っている地名と、その都道府県（住所欄の取り違えを見つけるため）
PLACE_PREF = [(r"札幌", "北海道"), (r"仙台", "宮城県"), (r"名古屋|名駅", "愛知県"), (r"京都(?!府)|四条烏丸", "京都府"),
              (r"大阪|梅田|難波|なんば|淀屋橋|心斎橋|堺筋|御堂筋|天王寺", "大阪府"), (r"神戸|三宮|尼崎|西宮", "兵庫県"), (r"広島", "広島県"),
              (r"岡山", "岡山県"), (r"博多|天神|福岡", "福岡県"), (r"熊本", "熊本県"), (r"鹿児島", "鹿児島県"), (r"那覇", "沖縄県"),
              (r"新潟", "新潟県"), (r"金沢", "石川県"), (r"富山", "富山県"), (r"静岡|浜松", "静岡県"), (r"高松", "香川県"), (r"松山", "愛媛県")]


class Candidates:
    """地図が持つ全国の建物（名前・位置）。0.25度の格子で引く"""

    def __init__(self):
        self.all, self.grid, self.by_name = {}, {}, {}

    def add(self, cid, lng, lat, name, kind, levels=None):
        if not (lng and lat and name):
            return
        r = self.all.get(cid)
        if not r:
            r = self.all[cid] = {"cid": cid, "name": name, "lng": lng, "lat": lat, "levels": levels, "names": []}
            self.grid.setdefault((int(lat * 4 // 1), int(lng * 4 // 1)), []).append(r)
        if levels and not r.get("levels"):
            r["levels"] = levels
        n = norm(name)
        if len(n) >= 2 and all(x[0] != n for x in r["names"]):
            r["names"].append((n, name, kind))
            self.by_name.setdefault(n, []).append(r)

    def near(self, pos):
        y, x = int(pos[1] * 4 // 1), int(pos[0] * 4 // 1)
        return [r for dy in (-1, 0, 1) for dx in (-1, 0, 1) for r in self.grid.get((y + dy, x + dx), [])]


def load_candidates():
    C = Candidates()
    fd = os.path.join(ROOT, "data", "focus")
    for f in sorted(os.listdir(fd)):
        if f.endswith(".json") and f not in ("research.json",) and not f.startswith("muni-"):
            try:
                rows = json.load(open(os.path.join(fd, f), encoding="utf-8")).get("rows") or []
            except Exception:
                continue
            for r in rows:
                C.add(r.get("cid"), r.get("lng"), r.get("lat"), r.get("name"), "map", r.get("levels"))
    # 関係を持つ全国の建物（public/data/hints の元）
    hp = os.path.join(ROOT, "data", "ingest", "hints-full.json")
    if os.path.exists(hp):
        for cid, b in json.load(open(hp, encoding="utf-8"))["buildings"].items():
            C.add(cid, b.get("lng"), b.get("lat"), b.get("building_label"), "map")
    # 建物内の施設名（public/data/names の元）
    pp = os.path.join(ROOT, "data", "ingest", "osm", "poi-names.json")
    if os.path.exists(pp):
        for cid, b in json.load(open(pp, encoding="utf-8"))["buildings"].items():
            for nm, _ in b.get("pois", [])[:5]:
                C.add(cid, b.get("lng"), b.get("lat"), nm, "poi")
    print(f"照合先の建物 {len(C.all)} 棟", flush=True)
    return C


def pref_of(addr):
    a = re.sub(r"^\s*((地番|住居表示|土地|建物)\s*[:：)）]?\s*)+", "", zen(addr))
    for p in PREFS:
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


ROLE_JA = {"owner": "所有者", "developer": "建築主", "general_contractor": "施工者", "property_manager": "PM会社", "designer": "設計者"}

# 名前の一部一致（2回目）で共通部分から外す一般語
GENERIC = ["ビル", "タワー", "センター", "スクエア", "プラザ", "ビジネス", "オフィス", "東京", "号館", "本館", "新館", "別館", "building", "tower",
           "ガーデン", "パーク", "フロント", "ヒルズ", "シティ", "テラス", "ゲート", "ステーション", "駅前", "駅", "第", "が入る建物", "棟"]


def lcs(a, b):
    best, at = 0, 0
    prev = [0] * (len(b) + 1)
    for i in range(1, len(a) + 1):
        cur = [0] * (len(b) + 1)
        for j in range(1, len(b) + 1):
            if a[i - 1] == b[j - 1]:
                cur[j] = prev[j - 1] + 1
                if cur[j] > best:
                    best, at = cur[j], i
        prev = cur
    return a[at - best:at]


def name_overlap(a, b, addr):
    """一般語を除いた名前どうしに3文字以上の共通部分があり、それが住所の地名ではないとき、その共通部分を返す"""
    for g in GENERIC:
        a, b = a.replace(g, " "), b.replace(g, " ")
    a, b = re.sub(r"\s+", "", a), re.sub(r"\s+", "", b)
    short, long = (a, b) if len(a) <= len(b) else (b, a)
    # 短い方の名前（一般語を除く）が長い方にまるごと含まれること。地名だけの重なり（「虎ノ門」「市ヶ谷」など）を避けるため、
    # 短い方はカタカナ・英字を含むか6文字以上で、住所に出てくる地名そのものではないこと
    if len(short) < 3 or short not in long or short in norm(addr):
        return ""
    if not re.search(r"[ァ-ヶa-z]", short) and len(short) < 6:
        return ""
    # ブランド名だけの重なり（「NTT」「イオンモール」「PMO」など）は同じ建物の根拠にならない
    if len(short) < 4 or short in ("ntt", "pmo", "イオン", "イオンモル", "イオンモール", "イオンタウン", "ダイエ", "ダイエー", "bizcore", "jre", "nbf", "kdx"):
        return ""
    return short


def is_target2(o):
    # 2回目：オフィス・商業・複合。住宅・ホテル・物流・工場・ヘルスケア・底地は外す
    if re.search(r"(工場|倉庫|物流|ロジ|ホテル|hotel|ステイ|イン$|レジデンス|底地|土地|敷地|ホーム|マンション|寮|プライムアーバン|カスタリア|コート)", o["property"], re.I):
        return False
    u = zen(o.get("use", ""))
    if u:
        if re.search(r"(事務所|店舗|商業|百貨店|映画館|飲食)", u):
            return True
        if NOT_OFFICE.search(u):
            return False
    # 用途が分からないものは、名前にオフィス・商業らしい語があり、住宅のブランド名でないものだけ
    if re.search(r"(パークアクシス|アクシス|ルネ(?!新宿御苑)|レジデンス|アパートメント|ハイム|メゾン|ドミトリー|ドーミー|クレスト|フラット|グランフォンテ|都民住宅|ステージ|ヴィラ|荘)", o["property"]):
        return False
    return bool(re.search(r"(ビル|オフィス|タワー|スクエア|センター|プラザ|モール|ショッピング|SC|ヒルズ|フロント|テラス|ゲート|館|店|フォレスト|クロス|ポート|BIZ|PMO|QFRONT|UDX|ビジネス)", o["property"], re.I))


def strip_kk(c):
    # 反映先の表記にそろえて「株式会社」を外す
    return re.sub(r"\s+", "", re.sub(r"株式会社|\(株\)|（株）", "", c or ""))


def match2():
    match(round2=True)


def match(round2=False):
    parsed = json.load(open(os.path.join(WORK, "parsed.json"), encoding="utf-8"))
    if round2:
        yp = os.path.join(WORK, "yuho.json")
        parsed += json.load(open(yp, encoding="utf-8")) if os.path.exists(yp) else []
        target = is_target2
    else:
        target = is_office
    C = load_candidates()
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
        if target(o):
            g["office"] = True
    stat = {"物件（全国・対象用途）": 0, "対応できた物件": 0, "対応する可能性（memo）": 0, "対応できず": 0}
    by_reit, by_pref = {}, {}
    rel_count = {}
    out, log = {}, []

    def label(r, n):
        return f"建物内の施設名「{n[1]}」" if n[2] == "poi" else "名前"

    for (reit, nk), g in props.items():
        if not g["addrs"] or not g["office"] or len(nk) < 3:
            continue
        # 物件名の地名と住所の都道府県が食い違うもの（別欄の住所を拾っている）は外す
        hint = next((pf for rx, pf in PLACE_PREF if re.search(rx, g["property"])), None)
        if hint and all(pf != hint for pf, _ in g["addrs"]):
            continue
        stat["物件（全国・対象用途）"] += 1
        best, how = None, ""
        first_pos = None
        for pref, addr in g["addrs"]:
            pos = geocode(addr)
            if pos and not first_pos:
                first_pos, g["pref"], g["addr"] = pos, pref, addr
            coarse = not re.search(r"(\d|丁目|番)", addr)  # 区・市までしか分からない所在（有報の一覧表）
            if pos:
                cand = C.near(pos)
                exact = [(dist(pos, (r["lng"], r["lat"])), r, n) for r in cand for n in r["names"] if n[0] == nk]
                exact.sort(key=lambda x: x[0])
                exact = [x for i, x in enumerate(exact) if all(x[1] is not y[1] for y in exact[:i])]
                if exact and exact[0][0] < (6000 if coarse else 400) and (not coarse or len(exact) == 1 or exact[1][0] > 6000):
                    d, best, n = exact[0]
                    how = f"{label(best, n)}が一致・住所（{addr}）の位置から{int(d)}m"
                else:
                    part = []
                    for r in cand:
                        for n in r["names"]:
                            if len(n[0]) >= 5 and len(nk) >= 5 and same_building(nk, n[0]):
                                d = dist(pos, (r["lng"], r["lat"]))
                                if d < (6000 if coarse else 250 if min(len(n[0]), len(nk)) >= 6 else 150):
                                    part.append((d, r, n))
                    part.sort(key=lambda x: x[0])
                    if part and not coarse:  # 区・市までの所在では部分一致は使わない（完全一致だけ）
                        d, best, n = part[0]
                        how = f"{label(best, n)}の部分一致・住所（{addr}）の位置から{int(d)}m"
            else:
                exact = C.by_name.get(nk, [])
                if len(exact) == 1 and len(nk) >= 6:
                    best, how = exact[0], "名前一致（住所の位置は出せず、全国で同名の建物は1棟だけ）"
            if best:
                g["pref"], g["addr"] = pref, addr
                first_pos = pos or first_pos
                break
        if not first_pos and not best:
            g["pref"], g["addr"] = g["addrs"][0]
        pos = first_pos
        cand = C.near(pos) if pos else []
        g_coarse = not re.search(r"(\d|丁目|番)", g["addr"])
        if not best and round2 and pos and not g_coarse:
            # 2回目：住所の位置から70m以内で、名前の一部が一致する建物（name_overlap の条件）
            near = []
            for r in cand:
                d = dist(pos, (r["lng"], r["lat"]))
                if d <= 70:
                    for n in r["names"]:
                        s_ = name_overlap(nk, n[0], g["addr"])
                        if s_:
                            near.append((d, r, s_, n))
            near.sort(key=lambda x: x[0])
            if near:
                d, best, s_, n = near[0]
                how = f"住所（{g['addr']}）の位置から{int(d)}mで、{label(best, n)}の一部「{s_}」が一致"
        br = by_reit.setdefault(reit, [0, 0])
        bp = by_pref.setdefault(g["pref"], [0, 0])
        br[0] += 1
        bp[0] += 1
        if not best:
            near = []
            if pos and not g_coarse:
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
            log.append({"reit": reit, "property": g["property"], "addr": g["addr"], "pref": g["pref"], "pos": pos, "matched": None, "maybe": near[0][1]["cid"] if near else None})
            continue
        stat["対応できた物件"] += 1
        br[1] += 1
        bp[1] += 1
        log.append({"reit": reit, "property": g["property"], "addr": g["addr"], "pref": g["pref"], "matched": best["cid"], "map_name": best.get("name"), "how": how})
        e = out.setdefault(best["cid"], {"name": best.get("name"), "relations": [], "unknown": [], "memo": ""})
        docs = sorted(g["docs"], key=lambda o: o.get("acq_date") or o.get("doc_date") or "")
        acq = [o for o in docs if o["kind"] == "取得"]
        sold = [o for o in docs if o["kind"] == "譲渡"]
        held = [o for o in docs if o["kind"] == "保有"]
        last_acq = max([o.get("acq_date") or o.get("doc_date") or "" for o in acq] + [o.get("asof") or "" for o in held] or [""])
        last_sold = max([o.get("acq_date") or o.get("doc_date") or "" for o in sold] or [""])
        disposed = bool(sold) and last_sold >= last_acq
        # 一部（持分・区分の一部）だけの譲渡なら、投資法人はまだ残りを持っているので所有者は消さない
        partial_sale = bool(sold) and bool(re.search(r"(一部|持分|準共有|区分)", sold[-1]["doc_title"] + sold[-1]["property"]))
        if partial_sale and round2:
            disposed = False
        share_txt = next((o["share"] for o in docs if o.get("share")), "")
        share_note = f"持分：{share_txt}（資料の記載のまま。100%に補正していない）。" if share_txt else ""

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

        def designer_rel(o):
            # 2026-11-20 設計者も関係として出す（開示の「設計者」欄）
            if not o.get("designer"):
                return
            for co in cos(o["designer"]):
                add("designer", co, o, f"記載全体：{o['designer']}。" if co != o["designer"] else "")

        def trust_note(o, verb):
            if not o.get("trust"):
                return ""
            return f"信託受益権として{verb}（建物の登記上の所有者は信託受託者" + (f"「{o['trustee']}」" if o.get("trustee") else "") + "で、投資法人は受益者）。"

        for o in acq:
            if o.get("tk"):
                m = f"{reit}が匿名組合出資等を通じて関与（建物の所有ではない。開示 {o['url']}）。"
                if f"{reit}が匿名組合出資等" not in e["memo"]:
                    e["memo"] = (e["memo"] + "／" if e["memo"] else "") + m
            if not disposed and not o.get("tk"):
                when = f"取得時点（{o.get('acq_date') or o.get('doc_date') or '日付不明'}）の所有者。" if round2 else ""
                add("owner", reit, o, when + trust_note(o, "取得") + share_note)
            if o.get("client"):
                for co in cos(o["client"]):
                    add("developer", co, o, "建築主として記載" + (f"（記載全体：{o['client']}）" if co != o["client"] else "") + "。")
            gc_rel(o)
            designer_rel(o)
            if o.get("pm") and not disposed:
                add("property_manager", o["pm"], o, f"取得時点（{o.get('acq_date') or o.get('doc_date') or '日付不明'}）のPM会社。" if round2 else "取得時点のPM会社。")
        if not disposed:
            for o in held:
                add("owner", reit, o, f"{o['doc_title']}の保有物件一覧に記載（{o.get('asof')}時点の所有者）。"
                    + ("不動産か信託受益権かはこの一覧では確認していない。" if o.get("table") and not o.get("trust_known") else ("不動産として保有（一覧の記載）。" if o.get("table") and not o.get("trust") else trust_note(o, "保有")) if o.get("table") else trust_note(o, "保有")) + (f"取得年月日 {o['acq_date']}。" if o.get("acq_date") else "") + share_note)
        for o in sold:
            gc_rel(o)
            designer_rel(o)
        if partial_sale and round2:
            last = sold[-1]
            if last.get("buyer"):
                add("owner", last["buyer"], last, f"{reit}からの一部（持分）譲渡の譲渡先として記載（{last_sold}時点。持分の割合は開示本文を参照、100%の所有ではない）。")
            m = f"{reit}が {last_sold} に持分・一部を譲渡（開示 {last['url']}）。残りは引き続き保有している前提で所有者を残している。"
            e["memo"] = (e["memo"] + "／" if e["memo"] else "") + m
        if disposed:
            last = sold[-1]
            if round2 and last.get("buyer"):
                # 譲渡先が開示に書かれていれば、その時点の所有者として出す
                add("owner", last["buyer"], last, f"{reit}からの譲渡先として記載（{last_sold}時点の所有者。その後の異動は未確認）。"
                    + ("信託受益権の譲渡のため、譲渡先は受益者（登記上の所有者は信託受託者）。" if last.get("trust") else ""))
                m = f"{reit}が保有していたが {last_sold} に譲渡（開示 {last['url']}）。譲渡先は開示に記載の「{last['buyer']}」。"
            else:
                m = f"{reit}が保有していたが {last_sold} に譲渡（開示 {last['url']}）。" + ("譲渡先は開示に記載なし（非開示）のため所有者は出していない。" if round2 else "譲渡後の所有者は出していない。")
            e["memo"] = (e["memo"] + "／" if e["memo"] else "") + m
    out = {k: v for k, v in out.items() if v["relations"] or v["memo"]}
    os.makedirs(os.path.join(ROOT, "data", "focus", "pending"), exist_ok=True)
    if round2:
        # 前回分（research.json に反映済み・office-reit.json）と重なる関係・メモは出さない。会社名は「株式会社」を外してそろえる
        db = json.load(open(os.path.join(ROOT, "data", "focus", "research.json"), encoding="utf-8"))["buildings"]
        prev = json.load(open(os.path.join(ROOT, "data", "focus", "pending", "office-reit.json"), encoding="utf-8"))
        rel_count, dropped = {}, 0
        for cid, v in list(out.items()):
            have = {(x["role"], strip_kk(x["company"])) for x in db.get(cid, {}).get("relations", []) + prev.get(cid, {}).get("relations", [])}
            keep = []
            for x in v["relations"]:
                x["company"] = strip_kk(x["company"])
                if len(x["company"]) < 2 or (x["role"], x["company"]) in have or any(y["role"] == x["role"] and y["company"] == x["company"] for y in keep):
                    dropped += 1
                    continue
                keep.append(x)
                rel_count[x["role"]] = rel_count.get(x["role"], 0) + 1
            v["relations"] = keep
            # メモが文字列でなく配列で入っている記録もあるので、文字列にそろえてから比べる
            as_text = lambda m: "／".join(map(str, m)) if isinstance(m, list) else (m or "")
            old_memo = as_text(db.get(cid, {}).get("memo")) + as_text(prev.get(cid, {}).get("memo"))
            v["memo"] = "／".join(m for m in v["memo"].split("／") if m and m[:40] not in old_memo)
            if not v["relations"] and not v["memo"]:
                del out[cid]
        stat["前回分と重なり外した関係"] = dropped
        json.dump(out, open(os.path.join(ROOT, "data", "focus", "pending", "office-reit2.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    else:
        json.dump(out, open(os.path.join(ROOT, "data", "focus", "pending", "office-reit.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(log, open(os.path.join(WORK, "match-log.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    stat["pendingに出した建物"] = len(out)
    stat["関係（役割ごと）"] = rel_count
    stat["投資法人ごと［物件, 対応］"] = by_reit
    stat["都道府県ごと［物件, 対応］"] = dict(sorted(by_pref.items(), key=lambda x: -x[1][0]))
    print(json.dumps(stat, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    {"crawl": crawl, "parse": parse, "match": match, "library": library, "yuho": yuho, "match2": match2}[sys.argv[1]]()
