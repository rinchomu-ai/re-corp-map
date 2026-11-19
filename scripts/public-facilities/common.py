"""公共施設 Phase 1 収集の共通処理（パス・取得・ログ）。
作業ファイルは %TEMP%/public-facilities/ 、結果は data/public-facilities/ に置く。
取得は robots.txt を確認し、同じホストへのアクセスは 1.5 秒以上空ける。"""
import json, os, time, urllib.request, urllib.robotparser, urllib.parse, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
WORK = os.path.join(os.environ.get("TEMP", "/tmp"), "public-facilities")
RAW = os.path.join(WORK, "raw")
OUT = os.path.join(REPO, "data", "public-facilities")
UA = "re-corp-map/0.1 (public facility research; low-rate)"
DELAY = 1.5
_last = {}
_robots = {}

def today():
    return datetime.date.today().isoformat()

def load_sources():
    with open(os.path.join(HERE, "sources.json"), encoding="utf-8") as f:
        return json.load(f)

def robots_ok(url):
    p = urllib.parse.urlsplit(url)
    host = f"{p.scheme}://{p.netloc}"
    if host not in _robots:
        rp = urllib.robotparser.RobotFileParser()
        try:
            _wait(p.netloc)
            req = urllib.request.Request(host + "/robots.txt", headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read().decode("utf-8", "replace")
            # HTML が返るサイトは robots.txt 無しとみなす
            rp.parse([] if "<html" in body[:500].lower() else body.splitlines())
        except Exception:
            rp.parse([])
        _robots[host] = rp
    return _robots[host].can_fetch(UA, url)

def _wait(netloc):
    t = _last.get(netloc, 0)
    rp = _robots.get(f"https://{netloc}") or _robots.get(f"http://{netloc}")
    gap = max(DELAY, float((rp and rp.crawl_delay(UA)) or 0))
    d = time.time() - t
    if d < gap:
        time.sleep(gap - d)
    _last[netloc] = time.time()

def fetch(url, timeout=60):
    """(status, bytes, content_type) を返す。robots で禁止なら status='robots'。"""
    if not robots_ok(url):
        return "robots", b"", ""
    _wait(urllib.parse.urlsplit(url).netloc)
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read(), r.headers.get("Content-Type", "")
    except urllib.error.HTTPError as e:
        return e.code, b"", ""
    except Exception as e:
        return f"error:{type(e).__name__}", b"", ""

def write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
