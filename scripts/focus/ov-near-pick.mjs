// ov-near.ts の結果から、いちばん近い棟がほかの棟より10m以上近い点だけを残す → ov/hitn-0.ndjson（2027-01-03。docs/効率的な調べ方.md 2.89）
import { createReadStream, createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
const W = "../re-corp-map-work/" + (process.env.OVDIR ?? "ov") + "/", M = new Map();
for (const f of ["near-0", "near-1", "near-2", "near-3d-0", "near-3d-1"]) for await (const l of createInterface({ input: createReadStream(W + f + ".ndjson") })) { const [i, b] = JSON.parse(l), o = M.get(i); M.set(i, o ? [...o, ...b] : b); }
const o = createWriteStream(W + "hitn-0.ndjson"); let n = 0;
for (const [i, b] of M) { b.sort((x, y) => x[4] - y[4]); const d1 = b[0][4], d2 = b[1]?.[4] ?? 31; if (d2 - d1 < 10) continue; n++; o.write(JSON.stringify([i, ...b[0].slice(0, 4), null, d1, d2]) + "\n"); }
o.end(); console.log("近くに棟がある点", M.size, "使う点", n);
