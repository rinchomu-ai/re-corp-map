// 店・施設の点（ov か ov-osm）の当たりを、name-rules.ts・point-names.mjs が読む形にする（2027-01-03。docs/効率的な調べ方.md 2.90）
//   OVDIR=ov-osm node scripts/focus/pt-from-ov.mjs <hit3d|hitn|hit> <出力.json>
import { createReadStream, existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const D = process.env.OVDIR ?? "ov", W = `../re-corp-map-work/${D}/`, [, , H, out] = process.argv, at = new Map(), rd = (f) => createInterface({ input: createReadStream(f) }), o = {}, xy = new Map();
for (const i of [0, 1, 2]) if (existsSync(`${W}${H}-${i}.ndjson`)) for await (const l of rd(`${W}${H}-${i}.ndjson`)) { const r = JSON.parse(l); if (r[4] >= 60 && !(r[6] > 12) && !/^(?:roof|carport|garage|shed|greenhouse)$/.test(r[3])) at.set(r[0], r); }
const Q = []; for await (const l of rd(W + "pts.ndjson")) { const q = JSON.parse(l), k = q.x + "," + q.y; xy.set(k, (xy.get(k) ?? 0) + 1); if (at.has(q.i) && q.c >= (q.s === "meta" ? 0.9 : 0.7)) Q.push([q, k]); }
for (const [q, k] of Q) { if (xy.get(k) > 1 && q.s !== "OpenStreetMap") continue; const r = at.get(q.i), t = String(q.t ?? "").split("=").pop(); o[`${D === "ov" ? "v" : "s"}${q.i}`] = [q.n.trim(), ({ community_center: "community_centre", public_library: "library", elementary_school: "school", middle_school: "school", high_school: "school", preschool: "kindergarten", fire_department: "fire_station", police_department: "police", police_station: "police", government_office: "government", day_care_preschool: "childcare", child_care_and_day_care: "childcare", town_hall: "townhall", city_hall: "townhall" })[t] ?? t, q.x, q.y, r[4], null, null, r[1], r[2], D === "ov" ? "" : q.o ?? "", q.b ?? "", q.s, q.c]; }
writeFileSync(out, JSON.stringify(o)); console.log("点", Object.keys(o).length);
