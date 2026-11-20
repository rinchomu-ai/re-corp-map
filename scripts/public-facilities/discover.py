"""自治体の指定管理者ページ（index-pages.json）から、添付の「導入施設一覧」を見つけて sources.json に足す。
  python -E -P scripts/public-facilities/discover.py
index-pages.json：[{"pref": "大阪府", "muni": null, "url": "https://..."}]（muni が null なら都道府県の施設）
- url が PDF/Excel/CSV そのものなら、それを一覧として登録する
- HTML なら、リンク文字列に「一覧」を含み、指定管理・導入施設・施設 のいずれかを含む添付（pdf/xlsx/csv）を拾う
  （.xls は読めないので候補にしない。xlsx・csv があればそちらを優先、無ければ PDF）
- 既に sources.json にある URL は足さない。結果は件数だけ表示し、詳細は %TEMP%/public-facilities/discover-log.json"""
import json, os, re, sys, urllib.parse, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import HERE, WORK, fetch, load_sources, write_json

sys.stdout.reconfigure(encoding="utf-8")


def main():
    pages = json.load(open(os.path.join(HERE, "index-pages.json"), encoding="utf-8"))
    # 地域別に探した分（index-pages/<地域>.json）も読む
    d = os.path.join(HERE, "index-pages")
    for fn in sorted(os.listdir(d)) if os.path.isdir(d) else []:
        if fn.endswith(".json"):
            try:
                pages += json.load(open(os.path.join(d, fn), encoding="utf-8"))
            except ValueError:
                print("読めない:", fn)
    sources = load_sources()
    have = {s["url"] for s in sources}
    done_pages = {s.get("page_url") for s in sources if s.get("auto")}
    log, added = [], 0
    for pg in pages:
        u = pg["url"]
        if u in have or u in done_pages:
            continue
        gov = pg["muni"] or pg["pref"]
        base = {"kind": "designation_list", "publisher": gov, "level": "市区町村" if pg["muni"] else "都道府県",
                "pref": pg["pref"], "muni": pg["muni"], "license": f"{gov}サイト利用条件", "auto": True}
        picks = []
        if re.search(r"\.(pdf|xlsx|csv)(\?|$)", u, re.I):
            picks = [(u, pg.get("title") or f"{gov} 指定管理者制度導入施設一覧")]
            page_url = pg.get("page_url")
        else:
            st, b, ct = fetch(u)
            page_url = u
            if st != 200:
                log.append({"url": u, "result": f"HTTP {st}"})
                continue
            t = b.decode("utf-8", "replace")
            if "charset=shift_jis" in t[:2000].lower() or "charset=sjis" in t[:2000].lower():
                t = b.decode("cp932", "replace")
            cands = []
            for m in re.finditer(r'href="([^"]+\.(pdf|xlsx|csv))"[^>]*>(.*?)</a>', t, re.S | re.I):
                txt = re.sub(r"<[^>]+>|\s+", " ", m.group(3)).strip()
                if "一覧" in txt and re.search(r"指定管理|導入施設|施設", txt) and not re.search(r"選定予定|募集|評価|公募予定|モニタリング|直営", txt):
                    cands.append((urllib.parse.urljoin(u, m.group(1)), txt, m.group(2).lower()))
            if not cands:
                # 一覧がページ本体の表になっている（神奈川県・愛知県など）なら、ページそのものを登録
                if re.search(r"<t[hd][^>]*>[^<]*施\s*設[^<]*</t[hd]>", t) and "指定管理者" in t and "<table" in t:
                    picks = [(u, pg.get("title") or "指定管理者制度導入施設一覧（ページ内の表）")]
                    for url, title in picks:
                        if url in have:
                            continue
                        sid = "auto-" + hashlib.sha1(url.encode()).hexdigest()[:10]
                        sources.append({**base, "id": sid, "title": f"{gov} {title}"[:120], "url": url, "page_url": url, "format": "html", "as_of": None})
                        have.add(url)
                        added += 1
                        log.append({"url": u, "result": "追加", "file": url})
                    continue
                log.append({"url": u, "result": "一覧の添付が見つからない"})
                continue
            best = [c for c in cands if c[2] in ("xlsx", "csv")] or cands
            # 同じ表の PDF 版と Excel 版が並ぶことが多いので、1ページから最大2件まで
            picks = [(c[0], c[1]) for c in best[:2]]
        for url, title in picks:
            if url in have:
                continue
            fmt = re.search(r"\.(pdf|xlsx|csv)", url, re.I).group(1).lower()
            sid = "auto-" + hashlib.sha1(url.encode()).hexdigest()[:10]
            sources.append({**base, "id": sid, "title": f"{gov} {title}"[:120], "url": url, "page_url": page_url, "format": fmt, "as_of": None})
            have.add(url)
            added += 1
            log.append({"url": u, "result": "追加", "file": url})
    write_json(os.path.join(HERE, "sources.json"), sources)
    write_json(os.path.join(WORK, "discover-log.json"), log)
    print("ページ", len(pages), "追加", added, "見つからず", sum(1 for x in log if x["result"] != "追加"))


if __name__ == "__main__":
    main()
