"""OSM 全国データから「名前のある施設」を一度だけ抜き出し、施設名の照合キーで引ける索引（SQLite）を作る。
  python -E -P scripts/public-facilities/osm_index.py
出力: %TEMP%/public-facilities/osm-names.sqlite（表 names: key, name, osm_id, lon, lat）
- 道路・線路・川・行政界・地名などは除き、施設・建物・公園などの名前だけを入れる
- way・relation の位置は、構成する点のうち先頭と中ほどの点の中間（メモリ節約のため全点は読まない）
- 読み込みは C++ 側の絞り込み（名前のある要素だけ）を使い、Python で見る件数を減らしている
geocode.py はこの索引があれば OSM を読み直さずに照合する。OSM は ODbL 1.0（© OpenStreetMap contributors）。"""
import glob, os, sqlite3, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import WORK, REPO
from geocode import key

sys.stdout.reconfigure(encoding="utf-8")
DB = os.path.join(WORK, "osm-names.sqlite")
SKIP_KEYS = ("highway", "railway", "waterway", "boundary", "route", "place", "power", "public_transport", "natural", "admin_level")
NAME_TAGS = ("name", "official_name", "alt_name", "name:ja")


def names_of(tags):
    out = set()
    for t in NAME_TAGS:
        v = tags.get(t)
        if v:
            for part in v.split(";"):
                k = key(part)
                if k:
                    out.add((k, part.strip()))
    return out


def facility_like(tags):
    if any(k in tags for k in SKIP_KEYS) and not any(k in tags for k in ("amenity", "leisure", "tourism", "building", "office")):
        return False
    return True


def main():
    import osmium
    pbf = sorted(glob.glob(os.path.join(REPO, "..", "re-corp-map-work", "osm", "*.osm.pbf")))[-1]
    t0 = time.time()
    # 1. relation（名前あり）と外周の way
    rels, member = [], {}
    fp = osmium.FileProcessor(pbf, osmium.osm.RELATION).with_filter(osmium.filter.KeyFilter("name"))
    for r in fp:
        if not facility_like(r.tags):
            continue
        ns = names_of(r.tags)
        if not ns:
            continue
        ws = [m.ref for m in r.members if m.type == "w"][:20]
        rels.append((f"r{r.id}", ns, ws))
        for w in ws:
            member.setdefault(w, []).append(len(rels) - 1)
    print("relation", len(rels), int(time.time() - t0), "s", flush=True)
    # 2. way（名前あり、または relation の構成）。先頭と中ほどの点だけ控える
    ways, need = {}, set()
    named = []

    def pick_of(w):
        refs = w.nodes
        n = len(refs)
        return (refs[0].ref, refs[n // 2].ref) if n else None

    for w in osmium.FileProcessor(pbf, osmium.osm.WAY).with_filter(osmium.filter.KeyFilter("name")):
        if not facility_like(w.tags):
            continue
        ns = names_of(w.tags)
        pick = pick_of(w)
        if ns and pick:
            named.append((f"w{w.id}", ns, pick))
            need.update(pick)
    if member:
        for w in osmium.FileProcessor(pbf, osmium.osm.WAY).with_filter(osmium.filter.IdFilter(list(member))):
            pick = pick_of(w)
            if pick:
                ways[w.id] = pick
                need.update(pick)
    print("way", len(named), "member", len(ways), int(time.time() - t0), "s", flush=True)
    # 3. node（名前あり、または必要な点）
    loc, nodes_named = {}, []
    for nd in osmium.FileProcessor(pbf, osmium.osm.NODE).with_filter(osmium.filter.KeyFilter("name")):
        if facility_like(nd.tags):
            ns = names_of(nd.tags)
            if ns:
                nodes_named.append((f"n{nd.id}", ns, nd.location.lon, nd.location.lat))
        if nd.id in need:
            loc[nd.id] = (nd.location.lon, nd.location.lat)
    for nd in osmium.FileProcessor(pbf, osmium.osm.NODE).with_filter(osmium.filter.IdFilter(list(need))):
        loc[nd.id] = (nd.location.lon, nd.location.lat)
    print("node", len(nodes_named), int(time.time() - t0), "s", flush=True)

    if os.path.exists(DB):
        os.remove(DB)
    db = sqlite3.connect(DB)
    db.execute("create table names (key text, name text, osm_id text, lon real, lat real)")
    rows = []
    for oid, ns, lon, lat in nodes_named:
        rows += [(k, nm, oid, lon, lat) for k, nm in ns]

    def mid(pick):
        ps = [loc[p] for p in pick if p in loc]
        return (sum(p[0] for p in ps) / len(ps), sum(p[1] for p in ps) / len(ps)) if ps else None

    for oid, ns, pick in named:
        c = mid(pick)
        if c:
            rows += [(k, nm, oid, c[0], c[1]) for k, nm in ns]
    for oid, ns, ws in rels:
        cs = [mid(ways[w]) for w in ws if w in ways]
        cs = [c for c in cs if c]
        if cs:
            c = (sum(x[0] for x in cs) / len(cs), sum(x[1] for x in cs) / len(cs))
            rows += [(k, nm, oid, c[0], c[1]) for k, nm in ns]
    db.executemany("insert into names values (?,?,?,?,?)", rows)
    db.execute("create index i_key on names(key)")
    db.commit()
    print("索引", len(rows), "件", int(time.time() - t0), "s")


if __name__ == "__main__":
    main()
