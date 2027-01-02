// 地図（OpenStreetMap）の店・施設の点を、ov-find.ts などが読む点の形（ov-osm/pts.ndjson）にする（2027-01-03。通信なし。docs/効率的な調べ方.md 2.90）
import { createReadStream, createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
const W = "../re-corp-map-work/", rd = (f) => createInterface({ input: createReadStream(W + f, "utf8"), crlfDelay: Infinity }), M = new Map();
const NG = /vending_machine|bicycle_rental|parcel_locker|parking|atm|charging_station|post_box|telephone|car_sharing|ticket|lottery|place_of_worship|toilets|shelter|bench|fountain|viewpoint|information|artwork|memorial|monument|picnic|camp_site|playground|bus_station|taxi|recycling|waste|drinking_water|historic|attraction|=park\b/;
const JP = (l) => { try { return JSON.parse(l); } catch { return null; } }; // 名前の中の特殊な改行で切れた行は飛ばす
const put = (x, y, n, t, b, o) => { if (NG.test(t)) return; const k = x + "," + y + "," + t, p = M.get(k); if (p) { p.b ||= b; p.o ||= o; p.n ||= n; } else M.set(k, { x, y, n, b, t, o }); };
for await (const l of rd("out/osm-brand-pois.jsonl")) { const q = JP(l); if (!q) continue; const [x, y, n, t, b, , o] = q; put(x, y, n || b, t, b || null, o || null); }
for await (const l of rd("out/osm-pois.jsonl")) { const q = JP(l); if (!q) continue; const [x, y, n, t] = q; put(x, y, n, t, null, null); }
const o = createWriteStream(W + "ov-osm/pts.ndjson"); let i = 0; const c = {}; for (const p of M.values()) { if (!p.n) continue; i++; c[p.t] = (c[p.t] ?? 0) + 1; o.write(JSON.stringify({ i, x: p.x, y: p.y, n: p.n, b: p.b, t: p.t, a: null, w: null, c: 1, s: "OpenStreetMap", o: p.o }) + "\n"); }
o.end(); console.log("点", i, Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 45).map((z) => z.join(" ")).join("、"));
