/**
 * 自治体オープンデータの「公共施設一覧」「市営住宅一覧」を地図の建物に当てた結果から、設置者として使えるものを選ぶ
 *   node scripts/public-facilities/open-lists-pick.mjs <match結果.json...> → data/ingest/public-facilities/open-lists.json
 * 位置だけの一致は、まわりで一番大きい150㎡以上の、名前のない建物に点が入ったものだけ（名前で正解が分かる約1,400棟で91〜100%正しい）
 */
import { readFileSync, writeFileSync } from "node:fs";
const NG = /^(house|detached|terrace|roof|bridge|industrial|retail|commercial|office|hospital|garages?|farm_auxiliary|warehouse|train_station|transportation|service|greenhouse|shrine|temple|church|hotel|supermarket)$/;
const src = new Map(["extra", "extra2", "extra3"].flatMap((f) => JSON.parse(readFileSync(`../re-corp-map-work/opendata/${f}.json`, "utf8"))).map((x) => [x.name + x.lat, x]));
/** 住居番号の点（玄関前の道路側）から：8m以内・200㎡以上・一番大きい・2番目と4m以上の差（保育園で92%正しかった条件） */
const front = (x) => x.how === "外" && x.glv === "号" && !x.dup && x.nd <= 8 && x.nm2 >= 200 && x.nd2 - x.nd >= 4 && x.nm2 >= 0.95 * x.nbig && ((x.m2 = x.nm2), (x.big = x.nbig), (x.building = x.nb), true);
/** 延床面積が分かる一覧：建物の大きさ×階数との比（正しいと分かる88棟の8割がこの範囲、でたらめな組み合わせは3割。2027-01-01） */
const ratio = (x) => (x.m2 * (x.floors || 1)) / x.area;
const areaOk = (x) => !x.area || (x.floors ? ratio(x) >= 0.4 && ratio(x) <= 2 : x.area >= 0.9 * x.m2 && x.area <= 15 * x.m2);
const by = new Map(), cnt = {}; const inc = (k) => (cnt[k] = (cnt[k] ?? 0) + 1);
for (const f of process.argv.slice(2)) {
  const m = JSON.parse(readFileSync(f, "utf8"));
  for (const [x, named] of [...m.A.map((x) => [x, true]), ...m.B.filter((x) => x.how === "番地" || front(x)).map((x) => [x, false])]) {
    const s = src.get(x.name + x.lat); if (!s || s.org.length < 2) continue;
    if (x.t === "公営住宅" && !/営住宅/.test(s.title) && !/[市町村区都県府道][営立]/.test(x.name)) { inc("住宅：設置者が決められない"); continue; }
    if (named && x.d > 60 && !x.hits.includes(x.in)) { inc("名前は合うが遠い"); continue; }
    if (!named && (x.m2 < 150 || x.m2 < 0.95 * x.big || NG.test(x.building ?? ""))) { inc("位置だけ：小さい・脇・用途違い"); continue; }
    if (!named && x.org === "新宿区" && !/[小中]学校|こ?子ども園|保育園$|博物館|生涯学習館|特別出張所|スポーツセンター|図書館|四谷ひろば/.test(x.name)) { inc("新宿区：ほかの団体の建物かもしれない"); continue; }
    if (!named && !areaOk(x)) { inc("位置だけ：延床面積と合わない"); continue; }
    if (/処分場|清掃工場|排水機場|浄化|水源|配水|連絡通路/.test(x.name)) { inc("対象外の施設"); continue; }
    if (x.t === "公営住宅" && !named && x.m2 < 200) { inc("住宅：小さい"); continue; }
    (by.get(x.cid) ?? by.set(x.cid, []).get(x.cid)).push({ x, s, named });
  }
}
const out = [];
for (const [cid, L] of by) {
  const N = L.filter((l) => l.named), U = N.length ? N : L;
  if (new Set(U.map((l) => l.x.org)).size > 1) { inc("同じ建物に別の自治体"); continue; }
  // 1つの建物に複数の施設が当たったら、延床面積が一番合うもの
  U.sort((a, b) => (a.x.area && b.x.area ? Math.abs(Math.log(ratio(a.x))) - Math.abs(Math.log(ratio(b.x))) : 0));
  const { x, s, named } = U[0]; inc(`採用：${x.t}・${named ? "名前" : "位置"}`);
  out.push({ cid, name: named ? x.bname : x.name, body: x.org, note: `${s.title}（自治体のオープンデータ）の「${x.name}」${named ? "と、名前と位置が合う建物" : "の位置の建物（未確認）"}。設置者は一覧の自治体と名前から`, url: x.url, lng: +x.p[0].toFixed(6), lat: +x.p[1].toFixed(6), by: named ? "自治体一覧 名前一致" : "自治体一覧 位置" });
}
// ここdeサーチ（保育園・幼稚園）で、設置者が市区町村のもの（scripts/focus/public-lists/koko-*.mjs）
const have = new Set(out.map((x) => x.cid));
// と、県有建物（big-name.mjs）
for (const f of ["koko-pub", "big-pub"]) for (const x of JSON.parse(readFileSync(`../re-corp-map-work/opendata/${f}.json`, "utf8"))) if (!have.has(x.cid)) { have.add(x.cid); out.push(x); }
out.sort((a, b) => (a.cid < b.cid ? -1 : 1));
writeFileSync("data/ingest/public-facilities/open-lists.json", `{"license":"各自治体のオープンデータ（CC BY など、出典を書けば使えるもの）","buildings":[\n${out.map((x) => JSON.stringify(x)).join(",\n")}\n]}\n`);
console.table(cnt); console.log("棟", out.length);
