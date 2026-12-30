"""長崎県の点群（オープンナガサキ、CC BY 4.0、LAS の zip）から建物の高さを計算する（2026-12-30）
  python -I scripts/tiles/las-heights.py <01KE5742.zip> … → ../re-corp-map-work/dsm/naga/h-<区画>.json（計算できた zip を --rm で消す）
建物の中の点の上から10%の高さ − まわり（地面の点、なければ低い点）の高さ。先に las-footprints.ts で建物の形を書き出しておく
"""
import json, os, re, sys, tempfile, zipfile
import laspy, numpy as np
W = "../re-corp-map-work/dsm/naga"
def inside(px, py, ring):
    r = np.asarray(ring); a, b = r, np.roll(r, 1, 0); k = np.zeros(len(px), bool)
    for (x1, y1), (x2, y2) in zip(a, b):
        if y1 == y2: continue
        c = (y1 > py) != (y2 > py); k ^= c & (px < (x2 - x1) * (py - y1) / (y2 - y1) + x1)
    return k
for zp in [a for a in sys.argv[1:] if not a.startswith("--")]:
    code = re.search(r"01[A-Z]{2}\d{4}", os.path.basename(zp)).group(0); fp = json.load(open(f"{W}/fp-{code}.json"))
    xs, ys, zs, cs = [], [], [], []
    with tempfile.TemporaryDirectory(dir=W) as td, zipfile.ZipFile(zp) as z:
        names = [n for n in z.namelist() if n.lower().endswith((".las", ".laz"))]
        for n in names:
            p = os.path.join(td, "a" + os.path.splitext(n)[1]); 
            with z.open(n) as s, open(p, "wb") as d:
                while (b := s.read(1 << 24)): d.write(b)
            with laspy.open(p) as f:
                for q in f.chunk_iterator(5_000_000):
                    xs.append(np.asarray(q.x, np.float64)); ys.append(np.asarray(q.y, np.float64)); zs.append(np.asarray(q.z, np.float32)); cs.append(np.asarray(q.classification, np.uint8))
    x, y, zz, c = map(np.concatenate, (xs, ys, zs, cs)); u, m = np.unique(c, return_counts=True)
    print(code, names, "点", len(x), "範囲", *(round(float(v)) for v in (x.min(), y.min(), x.max(), y.max())), "分類", dict(zip(u.tolist(), m.tolist())), flush=True)
    G = 10; x0, y0 = x.min(), y.min(); nx = int((x.max() - x0) // G) + 1; ny = int((y.max() - y0) // G) + 1
    key = ((y - y0) // G).astype(np.int64) * nx + ((x - x0) // G).astype(np.int64); o = np.argsort(key, kind="stable"); x, y, zz, c, key = x[o], y[o], zz[o], c[o], key[o]
    st = np.searchsorted(key, np.arange(nx * ny + 1)); hasg = 2 in u; res = {}
    def win(a, b, d, e):
        i0, i1 = max(0, int((a - x0) // G)), min(nx - 1, int((d - x0) // G)); r = []
        for j in range(max(0, int((b - y0) // G)), min(ny - 1, int((e - y0) // G)) + 1):
            if i1 >= i0: r.append(np.arange(st[j * nx + i0], st[j * nx + i1 + 1]))
        return np.concatenate(r) if r else np.zeros(0, int)
    for cid, lv, ms, lo, la, ring, tag in fp:
        r = np.asarray(ring); a, b = r.min(0); d, e = r.max(0); t = win(a - 8, b - 8, d + 8, e + 8)
        if len(t) < 30: continue
        px, py, pz, pc = x[t], y[t], zz[t], c[t]; bb = (px >= a) & (px <= d) & (py >= b) & (py <= e); k = np.zeros(len(t), bool); k[bb] = inside(px[bb], py[bb], ring)
        area = abs(np.dot(r[:, 0], np.roll(r[:, 1], 1)) - np.dot(r[:, 1], np.roll(r[:, 0], 1))) / 2; s = pz[k & (pc != 7)]
        near = (px >= a - 5) & (px <= d + 5) & (py >= b - 5) & (py <= e + 5)
        g = pz[near & (pc == 2)] if hasg else pz[near & ~k]
        if len(s) < 12 or len(g) < 6: continue
        base = float(np.median(g)) if hasg else float(np.percentile(g, 10)); q = np.percentile(s, [50, 75, 90, 99])
        res[cid] = [*(round(float(v) - base, 1) for v in q), lv, round(float(area)), lo, la, ms, tag]
    json.dump(res, open(f"{W}/h-{code}.json", "w")); print(code, "計算できた", len(res), "/", len(fp), flush=True)
    T = [(v[8], v) for v in res.values() if v[8]]
    for L, H in ((0, 1e3), (0, 10), (10, 20), (20, 1e3)):
        l = [t for t in T if L <= t[0] < H]
        if l: print(f"  実測{L}〜{H:g}m {len(l)}棟", *(f"{nm}:ずれの中央{np.median(dv):.1f}m 3m以内{np.mean(dv <= 3) * 100:.0f}%" for nm, dv in ((nm, np.array([abs(t[1][i] - t[0]) for t in l])) for i, nm in enumerate(("中央", "75%", "90%", "99%")))))
    if "--rm" in sys.argv and res: os.remove(zp)
