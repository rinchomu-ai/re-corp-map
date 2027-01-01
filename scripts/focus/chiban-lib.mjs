// chiban-explore / chiban-judge の共通部分（2027-01-02）
import { readFileSync } from "node:fs";
export const W = "../re-corp-map-work/", J = (f) => JSON.parse(readFileSync(f, "utf8"));
export const H = J("public/data/hints/index.json").buildings;
export const N = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/ビルディング|ビルヂング|ビルデング|building|bldg\.?/g, "ビル").replace(/[\s・･.,\-‐－―ー'’&「」()~]/g, "").replace(/[ヶケがガ]/g, "ケ").replace(/ヴァ/g, "バ").replace(/ヴィ/g, "ビ").replace(/ヴェ/g, "ベ").replace(/ヴォ/g, "ボ").replace(/ヴ/g, "ブ").replace(/ヂ/g, "ジ").replace(/ッ/g, "ツ");
export const same = (v, k) => v && v.length >= 3 && (v === k || (v.length >= 5 && k.includes(v)) || (k.length >= 5 && v.includes(k)));
const BAD = /^(?:.{0,3}丁目?|.{0,8}番地|線|号|条)\d*|丁\d|番地|番\d+号|^[\d\-]+|^[ァ-ヶ]$|様方|ワークスペース|シェア|レンタル|私書/, GEN = /^(?:第?[\d一二三]+)?(?:マンション|ハイツ|コーポ|アパート|ハウス|レジデンス|コート|ビル|メゾン|団地|住宅|市営住宅|県営住宅|都営住宅|グリーンハイツ|[東西南北本新]館)$/;
const ok = (a) => !BAD.test(a.name) && a.name.length >= 3 && !GEN.test(a.name);
let perPoint;
const names = () => { if (perPoint) return perPoint; perPoint = new Map(); for (const S of ["ot", "mn"]) { const pos = J(`${W}cb/pos-${S}.json`); for (const a of J(`${W}${S}/addr.json`)) { const p = pos[a.i]; if (!p || !ok(a)) continue; const k = p.join(); const s = perPoint.get(k) ?? perPoint.set(k, new Set()).get(k); const n = N(a.name); if (![...s].some((z) => z === n || same(z, n))) s.add(n); } } return perPoint; };
export function cases(S) {
  const P = names(), pos = J(`${W}cb/pos-${S}.json`), Q = J(`${W}cb/nr-${S}.json`), out = [];
  for (const a of J(`${W}${S}/addr.json`)) {
    const q = Q[a.i]; if (!q?.near?.length || !ok(a)) continue;
    const lv = (b) => Math.max(b[2] ?? 0, b[4] ?? 0), f = a.f, nm = (b) => b[1] ?? H[b[0]]?.[0] ?? "";
    const okh = (b) => ((b[3] ?? 0) >= Math.max(5.5, f * 2.7) || lv(b) >= Math.max(2, f)) && !(f >= 4 && (b[3] ?? 0) > f * 3 + 60);
    const k = N(a.name);
    out.push({ a, q, k, lv, nm, t: q.near.filter((b) => b[5] >= 40 && okh(b)), T: q.near.filter((z) => same(N(nm(z)), k)), names: P.get(pos[a.i].join())?.size ?? 1 });
  }
  return out;
}
