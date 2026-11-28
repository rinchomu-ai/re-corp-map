"""
大規模小売店舗立地法の届出一覧（都道府県・政令市が公表）から、建物の設置者を owner の候補にする
  python -I scripts/focus/daiten.py fetch [県キー ...]   一覧を取得して表を読む（%TEMP%/daiten/ にキャッシュ）
  python -I scripts/focus/daiten.py build [県キー ...]   所在地を座標にして地図の建物と照合 → data/focus/pending/daiten.json
  python -I scripts/focus/daiten.py report               県ごとの件数
一覧の場所は SOURCES に書く（県キーは data/focus/prefs-japan.json・関東6県・tokyo）。
  形式: url が .xls/.xlsx/.pdf ならそのまま、ページ(html)なら中の一覧らしいリンクをたどる。
必要: xlrd・openpyxl（OFFICE_ONDANKA_PYLIB か %TEMP%/office-ondanka/py）、pdftotext（PDFの場合）。
robots.txt を守り、同じホストには2秒以上あける。拒否されたら飛ばす。
"""
import sys, os, re, json, time, math, unicodedata, subprocess, urllib.request, urllib.parse, urllib.robotparser
TMP = os.path.join(os.environ.get('TEMP', '/tmp'), 'daiten')
os.makedirs(TMP, exist_ok=True)
PYLIB = os.environ.get('OFFICE_ONDANKA_PYLIB') or os.path.join(os.environ.get('TEMP', ''), 'office-ondanka', 'py')
sys.path.append(PYLIB)
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
FOCUS = os.path.join(ROOT, 'data', 'focus')
OUT = os.path.join(FOCUS, 'pending', 'daiten.json')
UA = 'Mozilla/5.0 (re-corp-map research; polite)'

# 県キー: (都道府県名, [一覧URL...])
SOURCES = {
    'nagano': ('長野県', ['https://www.pref.nagano.lg.jp/ritti-it/sangyo/shokogyo/keiei/kouryu/ritchiho/documents/ichiran.xls']),
    'ibaraki': ('茨城県', ['https://www.pref.ibaraki.jp/shokorodo/chusho/shogyo/daiten/documents/hp-todokedeitiran.xlsx']),
}
EXTRA = os.path.join(TMP, 'sources.json')  # 追加分（県キー→[名前, [URL]]）をここに置いても読む
if os.path.exists(EXTRA):
    for k, v in json.load(open(EXTRA, encoding='utf-8')).items():
        SOURCES[k] = tuple(v)

_last = {}
_robots = {}
def get(url, binary=True):
    host = urllib.parse.urlparse(url).netloc
    if host not in _robots:
        rp = urllib.robotparser.RobotFileParser()
        try:
            req = urllib.request.Request(f'https://{host}/robots.txt', headers={'User-Agent': UA})
            rp.parse(urllib.request.urlopen(req, timeout=20).read().decode('utf-8', 'ignore').splitlines())
        except Exception:
            rp = None
        _robots[host] = rp
    rp = _robots[host]
    if rp and not rp.can_fetch(UA, url):
        raise PermissionError('robots.txt で不可')
    w = 2.2 - (time.time() - _last.get(host, 0))
    if w > 0: time.sleep(w)
    _last[host] = time.time()
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=60).read()

def cache_path(url):
    return os.path.join(TMP, re.sub(r'[^A-Za-z0-9._-]', '_', url)[-150:])

def fetch_file(url):
    p = cache_path(url)
    if not os.path.exists(p):
        open(p, 'wb').write(get(url))
    return p

def tables_of(path):
    """ファイル→ [行(セル文字列のリスト)]"""
    low = path.lower()
    rows = []
    if low.endswith('.xls'):
        import xlrd
        b = xlrd.open_workbook(path)
        for s in b.sheets():
            for r in range(s.nrows):
                rows.append([str(c).strip() if not isinstance(c, float) else (str(int(c)) if c == int(c) else str(c)) for c in s.row_values(r)])
            rows.append(None)
    elif low.endswith('.xlsx'):
        import openpyxl
        b = openpyxl.load_workbook(path, read_only=True, data_only=True)
        for s in b.worksheets:
            for r in s.iter_rows(values_only=True):
                rows.append(['' if c is None else str(c).strip() for c in r])
            rows.append(None)
    elif low.endswith('.pdf'):
        out = subprocess.run(['pdftotext', '-enc', 'UTF-8', '-layout', path, '-'], capture_output=True).stdout.decode('utf-8', 'ignore')
        return pdf_tables(out)
        for ln in out.splitlines():
            parts = [x.strip() for x in re.split(r'\s{2,}', ln.strip()) if x.strip()]
            if parts: rows.append(parts)
    return rows

def pdf_tables(out):
    """レイアウト付きテキスト→表。見出し行の文字位置で列を切り、面積の数字がある行から新しい行とする"""
    rows, pos, cur = [], None, None
    def flush():
        nonlocal cur
        if cur: rows.append([c.strip() for c in cur])
        cur = None
    for ln in out.splitlines():
        if '設置者' in ln and ('店舗名' in ln or '名称' in ln) and ('所在地' in ln or '住所' in ln):
            flush()
            ks = [k for k in ['市町村', '店舗名', '名称', '所在地', '住所', '設置者', '面積'] if k in ln]
            pos = sorted({ln.index(k) for k in ks} | {0})
            hdr = [ln[a:b].strip() for a, b in zip(pos, pos[1:] + [len(ln) + 80])]
            rows.append(hdr); continue
        if pos is None: continue
        if not ln.strip(): continue
        cells = [ln[a:b].strip() for a, b in zip(pos, pos[1:] + [len(ln) + 80])]
        if re.search(r'(?<![\d,])\d{1,3}(,\d{3})+(?![\d,])|(?<![\d,])\d{4,6}(?![\d,])', ln):
            flush(); cur = cells
        elif cur:
            for i, c in enumerate(cells):
                if c: cur[i] = cur[i] + c
    flush()
    rows.append(None)
    return rows

def read_stores(path):
    """表から (店舗名, 所在地, 設置者, 届出日) を取り出す。見出し行を探して列を決める"""
    out = []
    hdr = None
    for r in tables_of(path):
        if r is None:
            hdr = None; continue
        js = '|'.join(r)
        if '設置者' in js and ('所在地' in js or '住所' in js or '位置' in js) and ('名称' in js or '店舗名' in js or '店舗' in js):
            def find(cond, skip=()):
                for i, c in enumerate(r):
                    cc = re.sub(r'\s', '', c)
                    if cond(cc) and i not in skip: return i
                return None
            o = find(lambda c: '設置者' in c and not re.search('住所|所在|氏名', c)) or find(lambda c: '設置者' in c)
            n = find(lambda c: re.search('店舗名|店舗の名称|大規模小売店舗の名称|名称', c) and '設置者' not in c)
            l = find(lambda c: re.search('所在地|位置', c) and '設置者' not in c, (o,))
            m = find(lambda c: re.search('市町村|市区町村', c))
            d = find(lambda c: re.search('届出|年月|新設', c))
            if o is not None and n is not None and l is not None:
                hdr = (o, n, l, m, d)
            continue
        if not hdr: continue
        o, n, l, m, d = hdr
        if len(r) <= max(o, n, l): continue
        name, loc, own = r[n], r[l], r[o]
        if not (name and loc and own): continue
        if m is not None and r[m] and not loc.startswith(r[m]): loc = r[m] + loc
        out.append({'name': name, 'addr': loc, 'owner': own, 'date': (r[d] if d is not None and d < len(r) else '')})
    return out

def discover(url):
    if re.search(r'\.(xlsx?|pdf)(\?|$)', url, re.I): return [url]
    html = get(url).decode('utf-8', 'ignore')
    res = []
    for h, t in re.findall(r'href="([^"]+\.(?:xlsx?|pdf))"[^>]*>([^<]*)', html, re.I):
        if re.search('一覧|届出状況|届出|ichiran', t + h):
            res.append(urllib.parse.urljoin(url, h))
    return res[:6]

def cmd_fetch(keys):
    summary = {}
    for k in keys:
        pref, urls = SOURCES[k]
        stores, err = [], None
        try:
            files = []
            for u in urls: files += discover(u)
            for f in files:
                try: stores += read_stores(fetch_file(f))
                except Exception as e: err = f'{f}: {e}'
        except Exception as e:
            err = str(e)
        json.dump({'pref': pref, 'stores': stores, 'error': err}, open(os.path.join(TMP, f'stores-{k}.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        print(k, pref, len(stores), err or '')

GEO = os.path.join(TMP, 'geocode.json')
geo = json.load(open(GEO, encoding='utf-8')) if os.path.exists(GEO) else {}
def geocode(addr):
    if addr in geo: return geo[addr]
    time.sleep(1.1)
    try:
        j = json.loads(urllib.request.urlopen(urllib.request.Request('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + urllib.parse.quote(addr), headers={'User-Agent': UA}), timeout=30).read())
        geo[addr] = j[0]['geometry']['coordinates'] if j else None
    except Exception:
        return None
    if len(geo) % 50 == 0: json.dump(geo, open(GEO, 'w', encoding='utf-8'), ensure_ascii=False)
    return geo[addr]

def norm(s):
    s = unicodedata.normalize('NFKC', s or '').lower()
    s = re.sub(r'[\s・･\-ー_()（）【】「」\[\]]', '', s)
    s = re.sub(r'(ショッピングセンター|ショッピングモール|ショッピングプラザ|店|ビル|館|棟|新館|本館)', '', s)
    return s
def bigr(s): return {s[i:i+2] for i in range(len(s)-1)} if len(s) > 1 else {s}
def similar(a, b):
    a, b = norm(a), norm(b)
    if len(a) < 2 or len(b) < 2: return False
    if a in b or b in a: return True
    x, y = bigr(a), bigr(b)
    return len(x & y) / min(len(x), len(y)) >= 0.6 and len(x & y) >= 3

CORP = re.compile(r'株式会社|有限会社|合同会社|合資会社|\(株\)|（株）|㈱|法人|組合|公社|公団|協会|銀行|金庫|信託|生協|農協|機構|センター|市$|町$|村$|県$|都$|商店街|振興会|ホールディングス|不動産|リート|投資')
def clean_owner(s):
    s = unicodedata.normalize('NFKC', s or '')
    s = s.replace('(株)', '株式会社').replace('(有)', '有限会社')
    s = re.split(r'[\n、,／/]| 他', s)[0].strip()
    s = re.sub(r'\s+', '', s)
    s = re.sub(r'^(代表取締役|取締役).*', '', s)
    if not s or not CORP.search(s) or len(s) > 40: return None
    return s

def dist(lng1, lat1, lng2, lat2):
    dx = (lng2 - lng1) * 111320 * math.cos(math.radians(lat1)); dy = (lat2 - lat1) * 110540
    return math.hypot(dx, dy)

def cmd_build(keys):
    res = json.load(open(OUT, encoding='utf-8')) if os.path.exists(OUT) else {}
    for k in keys:
        sp = os.path.join(TMP, f'stores-{k}.json')
        fp = os.path.join(FOCUS, f'{k}.json')
        if not (os.path.exists(sp) and os.path.exists(fp)): print(k, 'skip'); continue
        d = json.load(open(sp, encoding='utf-8')); pref = d['pref']
        rows = json.load(open(fp, encoding='utf-8'))['rows']
        grid = {}
        for b in rows:
            grid.setdefault((int(b['lng'] * 200), int(b['lat'] * 200)), []).append(b)
        def near(lng, lat, r):
            out = []
            for gx in (int(lng*200)-1, int(lng*200), int(lng*200)+1):
                for gy in (int(lat*200)-1, int(lat*200), int(lat*200)+1):
                    for b in grid.get((gx, gy), []):
                        dd = dist(lng, lat, b['lng'], b['lat'])
                        if dd <= r: out.append((dd, b))
            return sorted(out, key=lambda x: x[0])
        hit = unk = 0
        for s in d['stores']:
            own = clean_owner(s['owner'])
            if not own: continue
            addr = s['addr'] if s['addr'].startswith(pref) else pref + s['addr']
            addr = re.split(r'[（(]', addr)[0]
            c = geocode(addr)
            if not c: continue
            ym = unicodedata.normalize('NFKC', s['date'] or '')
            base = '大規模小売店舗立地法の建物設置者（届出時点' + (f'・{ym}' if ym else '') + '）'
            cand = [b for dd, b in near(c[0], c[1], 80) if b.get('name') and similar(b['name'], s['name'])]
            note = base
            if cand: b = cand[0]
            else:
                un = [b for dd, b in near(c[0], c[1], 30) if not b.get('name')]
                if len(un) != 1: continue
                b = un[0]; note = '未確認（位置だけで対応）。' + base; unk += 1
            e = res.setdefault(b['cid'], {'name': b.get('name') or s['name'], 'relations': [], 'unknown': []})
            if not any(r['company'] == own and r['role'] == 'owner' for r in e['relations']):
                e['relations'].append({'role': 'owner', 'company': own, 'source_url': SOURCES[k][1][0], 'note': note + f'。届出の店舗名: {s["name"]}'})
                hit += 1
        d['hit'] = hit; d['unconfirmed'] = unk
        json.dump(d, open(sp, 'w', encoding='utf-8'), ensure_ascii=False)
        print(k, pref, '一覧', len(d['stores']), '結び付き', hit, '(うち未確認', unk, ')')
    json.dump(geo, open(GEO, 'w', encoding='utf-8'), ensure_ascii=False)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(res, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

def cmd_report():
    for k in SOURCES:
        p = os.path.join(TMP, f'stores-{k}.json')
        if os.path.exists(p):
            d = json.load(open(p, encoding='utf-8'))
            print(k, d['pref'], len(d['stores']), d.get('hit', '-'), d.get('error') or '')

if __name__ == '__main__':
    c = sys.argv[1] if len(sys.argv) > 1 else 'report'
    ks = sys.argv[2:] or list(SOURCES)
    {'fetch': cmd_fetch, 'build': cmd_build}.get(c, lambda _: cmd_report())(ks)
