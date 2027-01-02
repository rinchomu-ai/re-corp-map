// Overture の点のうち、建物の中にあって確かなもの（150㎡以上の棟・同じ座標に1件・確度）だけを、棟ごとの名前の表にする（2027-01-03。docs/効率的な調べ方.md 2.76）
//   node scripts/focus/ov-names.mjs → ../re-corp-map-work/ov/names/r/0.json と pos.json → OV=1 を付けて pub-name.mjs・name-unique.mjs
import { createReadStream, mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const NEAR = process.env.HITN, D3 = process.env.HIT3D, NMD = NEAR ? "namesn" : D3 ? "names3d" : "names", W = "../re-corp-map-work/" + (process.env.OVDIR ?? "ov") + "/", at = new Map(), xy = new Map(), rd = (f) => createInterface({ input: createReadStream(f) });
for (const i of NEAR ? [0] : D3 ? [0, 1] : [0, 1, 2]) for await (const l of rd(`${W}${NEAR ? "hitn" : D3 ? "hit3d" : "hit"}-${i}.ndjson`)) { const r = JSON.parse(l); if (r[4] >= 150 && !(r[6] > 8) && !/^(?:roof|carport|garage|shed|greenhouse|house|detached|semidetached_house|terrace|farm)$/.test(r[3])) at.set(r[0], r[1]); }
const Q = []; for await (const l of rd(W + "pts.ndjson")) { const q = JSON.parse(l), k = q.x + "," + q.y; xy.set(k, (xy.get(k) ?? 0) + 1); if (at.has(q.i) && q.c >= (q.s === "meta" ? 0.85 : 0.7)) Q.push([at.get(q.i), q.n.trim(), q.s, q.t ?? "", q.c, k]); }
const R = { AllThePlaces: 0, Uberall: 1, Microsoft: 2, Foursquare: 3, meta: 4 }; Q.sort((a, b) => R[a[2]] - R[b[2]] || b[4] - a[4]);
const out = {}, pos = {}; for (const [c, n, s, t, , k] of Q) { if (xy.get(k) > 1 && !/^(?:AllThePlaces|Uberall)$/.test(s)) continue; const o = (out[c] ??= []); if (o.length >= 12 || o.some((z) => z[0] === n)) continue; o.push([n, "shop=" + t]); pos[c] ??= k.split(",").map(Number); }
mkdirSync(W + NMD + "/r", { recursive: true }); mkdirSync(W + NMD + "/l", { recursive: true }); writeFileSync(W + NMD + "/r/0.json", JSON.stringify(out)); writeFileSync(W + NMD + "/pos.json", JSON.stringify(pos)); console.log("棟", Object.keys(out).length, "名前", Object.values(out).reduce((a, b) => a + b.length, 0));
