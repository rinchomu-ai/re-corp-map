"""sources.json の資料を取得して %TEMP%/public-facilities/raw/ に保存する。
  python -I scripts/public-facilities/collect.py [--only=id,id] [--force]
CKAN の資料（ckan_api + ckan_id）は package_show で最新のリソースURLを解決してから取る。
取得ログは raw/_log.json（取得日時・URL・HTTP ステータス・サイズ）。"""
import json, os, sys, datetime
import sys as _s, os as _o; _s.path.insert(0, _o.path.dirname(_o.path.abspath(__file__)))
from common import RAW, load_sources, fetch, write_json

def resolve_ckan(s):
    st, b, _ = fetch(f"{s['ckan_api']}/api/3/action/package_show?id={s['ckan_id']}")
    if st != 200:
        return None, f"ckan {st}"
    res = json.loads(b)["result"]["resources"]
    want = s.get("format", "csv").lower()
    for r in res:
        if (r.get("format") or "").lower() == want or r["url"].lower().endswith("." + want):
            return r["url"], None
    return (res[0]["url"], None) if res else (None, "no resource")

def main():
    args = sys.argv[1:]
    only = next((a.split("=", 1)[1].split(",") for a in args if a.startswith("--only=")), None)
    force = "--force" in args
    os.makedirs(RAW, exist_ok=True)
    logp = os.path.join(RAW, "_log.json")
    log = json.load(open(logp, encoding="utf-8")) if os.path.exists(logp) else {}
    for s in load_sources():
        if s.get("kind") == "reference" or (only and s["id"] not in only):
            continue
        path = os.path.join(RAW, f"{s['id']}.{s['format']}")
        if os.path.exists(path) and not force:
            continue
        if not force and log.get(s["id"], {}).get("status") in (403, 404, 410, "robots"):
            continue  # 前回取れなかった資料は --force のときだけ取り直す
        url, err = (resolve_ckan(s) if s.get("ckan_id") else (s["url"], None))
        st, body, ctype = ("skip", b"", "") if err else fetch(url)
        ent = {"url": url, "status": err or st, "bytes": len(body), "content_type": ctype,
               "fetched_at": datetime.datetime.now().isoformat(timespec="seconds")}
        if st == 200 and body:
            open(path, "wb").write(body)
        log[s["id"]] = ent
        print(s["id"], ent["status"], ent["bytes"])
    write_json(logp, log)

if __name__ == "__main__":
    main()
