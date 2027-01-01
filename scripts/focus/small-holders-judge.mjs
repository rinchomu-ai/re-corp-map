// 小さな棟に付いた情報を、階数と測った高さで正しい棟へ移すか決める（2027-01-01）。入力は small-holders-fit.ts の fit-0〜3.json
//   node scripts/focus/small-holders-judge.mjs        答え合わせだけ
//   node scripts/focus/small-holders-judge.mjs --out  移動の表も書く（data/curated/building-moves-height.json）
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const O = "../re-corp-map-work/opendata/", A = [0, 1, 2, 3].flatMap((i) => JSON.parse(readFileSync(`${O}fit-${i}.json`, "utf8")));
const nk = (s) => (s ?? "").normalize("NFKC").replace(/&amp;/g, "&").replace(/&#0?39;/g, "'").replace(/[\s・･\-‐－—–.,'’()（）]/g, "").toLowerCase();
const pick = (r, o, without) => {
  const fit = (h, lv) => (h != null ? h >= r.F * o.lo && h <= r.F * o.hi + 2 : lv != null ? +lv === r.F : null);
  const all = r.near.filter((c) => c[0] !== without && c[2] <= o.R);
  // 名前が違うと分かっている棟（地図の名前・すでに付いた情報）は選ばないが、「ほかにも合う棟がある」には数えない
  const other = (c) => (c[5] && nk(c[5]) !== nk(r.name)) || (c[6] && nk(c[6]) !== nk(r.name));
  const ok = all.filter((c) => c[1] >= o.ar && fit(c[3], c[4]) === true && !other(c));
  // 高さの分からない大きな棟がそばにあるときは、そちらが正解かもしれないので決めない
  if (o.strict && all.some((c) => c[1] >= o.ar && c[3] == null && c[4] == null && !other(c))) return null;
  // 階数より高い棟がそばにあるときも決めない（オフィスは1階あたりが高く、そちらが正解のことが多い）
  if (o.tall && all.some((c) => c[1] >= o.ar && c[3] != null && c[3] > r.F * o.hi + 2 && !other(c))) return null;
  return ok.length === 1 ? ok[0] : null;
};
const T = A.filter((r) => r.t === 1), S = A.filter((r) => !r.t);
// 答え合わせでは、正解の棟の名前を隠す（本番では地図に名前がないため）
const hide = (r) => ({ ...r, near: r.near.map((c) => (c[0] === r.cid ? [...c.slice(0, 5), null, null, 0, c[8], c[9]] : c)) });
const row = (o) => { let hit = 0, miss = 0, fp = 0, n = 0; for (const r0 of T) { if (r0.F < o.F) continue; n++; const r = hide(r0), p = pick(r, o); if (p) p[0] === r.cid ? hit++ : miss++; if (pick(r, o, r.cid)) fp++; } return { n, 当たり: hit, 外れ: miss, 率: +(100 * hit / (hit + miss)).toFixed(1), 正解がないのに選ぶ率: +(100 * fp / n).toFixed(1), 移せる: S.filter((r) => r.F >= o.F && !(r.h != null && r.h >= r.F * o.lo) && pick(r, o)).length }; };
if (!process.argv.includes("--out")) for (const F of [4, 5, 7, 9]) for (const R of [20, 35]) for (const strict of [false, true]) console.log(`${F}階〜 ${R}m ${strict ? "厳" : "緩"}`, JSON.stringify(row({ F, R, strict, lo: 2.7, hi: 3.5, ar: 80 })));
console.log("調べる", S.length, "小さな棟そのものの高さが合う", S.filter((r) => r.h != null && r.h >= r.F * 2.7).length, "高さが分かる", S.filter((r) => r.h != null).length);
if (process.argv.includes("--sweep")) for (const R of [3, 8, 12, 20]) for (const lo of [2.7, 2.8]) for (const ar of [120, 150]) console.log(`${R}m ${lo}- ${ar}㎡ 高い棟があれば決めない`, JSON.stringify(row({ F: 5, R, tall: true, lo, hi: 3.5, ar })));
if (process.argv.includes("--out")) {
  const o = { F: 4, R: 12, tall: true, lo: 2.8, hi: 3.5, ar: 150 }, F = "data/curated/building-moves-height.json", old = existsSync(F) ? JSON.parse(readFileSync(F, "utf8")).moves : [];
  const nu = (x) => nk((x ?? "").replace(/（UR）$/, ""));
  // ①地図の名前が同じ棟（2つ以上あれば大きいほう。住所の点のまわりなので、同じ名前なら同じ物件） ②12m以内 ③45m以内（高さの分からない棟がそばにあれば決めない）
  const named = (r) => r.near.filter((c) => c[5] && nu(c[5]) === nu(r.name)).sort((a, b) => b[1] - a[1])[0];
  const choose = (r) => { const n = named(r); if (n) return [n, 1]; if (!(r.F >= 4) || (r.h != null && r.h >= r.F * 2.7)) return [null]; const p = pick(r, o); if (p) return [p, 2]; const q = r.F >= 5 ? pick(r, { ...o, R: 45, strict: true }) : null; return [q, 3]; };
  const got = S.map((r) => [r, ...choose(r)]).filter(([, p]) => p), to = new Map();
  for (const [r, p] of got) (to.get(p[0]) ?? to.set(p[0], new Set()).get(p[0])).add(nu(r.name));
  const add = got.filter(([, p]) => to.get(p[0]).size === 1).map(([r, p, how]) => ({ from: r.cid, to: p[0], name: r.name, lng: p[8], lat: p[9], flag: how === 1 ? `住所の点は隣の小さな建物（${r.ar}㎡）だったが、地図で同じ名前の建物に結び直した` : `住所の点は隣の小さな建物（${r.ar}㎡）だったが、階数（${r.F}階）と${p[3] != null ? `測った高さ（${p[3]}m）` : "地図の階数"}が合う${how === 3 ? `${Math.round(p[2])}m先` : "隣"}の建物に結び直した・未確認` }));
  // 前に決めた分は残す（publish のあとに作り直すと、移し終わった棟は候補に出てこないため）
  const keep = old.filter((m) => !add.some((a) => a.from === m.from));
  writeFileSync(F, JSON.stringify({ note: "小屋の大きさの棟に付いていた情報を、階数と測った高さが合う隣の棟へ移す表。答え合わせの当たりは12m以内で約98%（2,149件中2,101件）、45m以内で約98%（1,892件中1,861件）。地図の名前が同じ棟はそのまま移す。作るのは scripts/focus/small-holders-judge.mjs --out", moves: [...keep, ...add] }, null, 1) + "\n");
  console.log("名前・12m・45m", [1, 2, 3].map((h) => got.filter((g) => g[2] === h).length).join("・"), "移す", add.length, "前からの分", keep.length, "同じ棟に2物件で外した", got.length - add.length); add.filter((_, i) => i % 9 === 0).forEach((m) => console.log(m.name, m.from, "→", m.to, m.flag));
}
