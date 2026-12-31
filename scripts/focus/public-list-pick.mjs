/**
 * public-list-match.ts の結果から、採用できるものだけを merge-research.mjs の形にする
 *   node scripts/focus/public-list-pick.mjs <出力.json> <match結果.json...>
 *
 * 採用の線引き（2027-01-01 に、名前で正解が分かる約2,300棟で測った）
 *  - 名前と番地の両方が合う建物
 *  - 番地だけ：点が「まわりで一番大きい・400㎡以上」の名前のない建物の中に入ったもの（94〜98%正しい）。それ以外は7〜88%なので使わない
 *  - 同じ建物に違う法人が当たったもの・すでに別の運営者が付いている建物は使わない
 */
import { readFileSync, writeFileSync } from "node:fs";
const [outp, ...files] = process.argv.slice(2);
const J = (p) => JSON.parse(readFileSync(p, "utf8"));
const R = J("data/focus/research.json").buildings;
const I = J(process.env.HINT_INDEX ?? "public/data/hints/index.json");
const opRole = new Set(I.roles.map((r, i) => (r[0] === "operator" ? i : -1)).filter((i) => i >= 0));
const n = (s) => s.normalize("NFKC").toLowerCase().replace(/[\s・･\-‐－ー—()（）]/g, "").replace(/株式会社|有限会社|合同会社|社会福祉法人|医療法人|社団|財団/g, "");
const NG_TAG = /^(house|detached|terrace|school|kindergarten|college|office|government|shrine|temple|church|train_station|transportation|greenhouse|parking|garages?|roof|industrial|warehouse|retail|supermarket|service|farm_auxiliary|barn|shed)$/;
const NG_NAME = /保育|宿舎|パーキング|駐車|社宅|寮$|薬局|看護学校|倉庫|車庫|機械室/;
const LABEL = { "保育園・幼稚園": "子ども・子育て支援情報公表システム（ここdeサーチ）の設置法人", 有床診療所: "厚生局の医療機関一覧の開設者", 障害者支援施設: "WAM NET「障害福祉サービス等情報公表システム」の法人名", 病院: "厚生局の医療機関一覧の開設者", 旅館: "自治体の旅館業許可一覧の営業者", 特建: "福岡市の特定建築物一覧の届出者（所有者か、管理の権限を持つ者）" };
const cnt = {}; const inc = (k) => (cnt[k] = (cnt[k] ?? 0) + 1);
const by = new Map();
for (const f of files) {
  const m = J(f);
  for (const x of m.A) if (NG_NAME.test(x.bname) && !NG_NAME.test(x.name)) inc("附属の建物"); else if (x.d > 60 && !x.hits.includes(x.in)) inc("名前は合うが遠い"); else (by.get(x.cid) ?? by.set(x.cid, []).get(x.cid)).push({ ...x, how: "名前" });
  for (const x of m.B) {
    // 点が建物のすぐ外（5m以内）で、隣がまわりで一番大きい400㎡以上の建物：57棟中55棟が正しかった。6m以上は8割台なので使わない
    if (x.how === "外" && !/旅館|特建/.test(x.t) && x.nd <= 5 && x.nm2 >= 400) Object.assign(x, { how: "番地", m2: x.nm2, big: x.nbig, building: x.nb });
    // 住居番号の点は玄関前の道路側に落ちる。旅館・特定建築物は「5m以内・一番大きい200㎡以上・2番目と4m以上の差」なら20棟中19棟が正しかった
    if (x.how === "外" && /旅館|特建/.test(x.t) && x.nd <= 5 && x.nm2 >= 200 && x.nd2 - x.nd >= 4 && x.nm2 >= 0.95 * x.nbig && !NG_TAG.test(x.nb ?? "") && !(x.bld && !/^\d/.test(x.bld) && n(x.bld) !== n(x.name))) x.how = "正面";
    if (x.how === "正面") { (by.get(x.cid) ?? by.set(x.cid, []).get(x.cid)).push(x); continue; }
    if (x.how !== "番地") continue;
    if (x.m2 < 400 || x.m2 < 0.95 * x.big) { inc("番地だけ：小さい・脇の建物"); continue; }
    if (x.t === "グループホーム" && x.m2 > 1200) { inc("番地だけ：グループホームに大きすぎ"); continue; }
    if (NG_TAG.test(x.building ?? "")) { inc("番地だけ：用途が違う"); continue; }
    if (x.t === "旅館" || x.t === "特建") if (x.bld && !/^\d/.test(x.bld) && n(x.bld) !== n(x.name)) { inc("別名のビルの中"); continue; }
    (by.get(x.cid) ?? by.set(x.cid, []).get(x.cid)).push(x);
  }
}
const PRI = ["病院", "特建", "特養", "老健", "旅館", "介護医療院", "有床診療所", "障害者支援施設", "保育園・幼稚園", "有料", "サ高住", "軽費", "地域特養", "地域有料", "地域サ高住", "地域軽費", "グループホーム"];
const add = {}, places = {};
const tidy = (s) => s.normalize("NFKC").replace(/\(株\)/g, "株式会社").replace(/\(有\)/g, "有限会社").replace(/\(同\)/g, "合同会社").replace(/\((財団|社団)\)$/, "").replace(/\s+/g, " ").replace(/((?:独立行政|地方独立行政|国立大学|公立大学|学校|社会福祉|公益財団|一般財団|公益社団|一般社団|宗教|社会医療|特定医療|医療)法人(?:社団|財団)?|株式会社|有限会社|合同会社) /g, "$1").replace(/ (株式会社|有限会社|合同会社)/g, "$1").trim();
for (const [cid, L] of by) {
  const named = L.filter((x) => x.how === "名前"); const use = named.length ? named : L;
  if (new Set(use.map((x) => n(tidy(x.org)))).size > 1) { inc("同じ建物に別の法人"); continue; }
  const x = use.sort((a, b) => PRI.indexOf(a.t) - PRI.indexOf(b.t))[0];
  const org = tidy(x.org);
  if (!/法人|会社|機構|連合会|赤十字|組合|連合$|企業団|公社|大学|協会|(?:市|町|村|区|県|都|府|道)$|^国$|協議会$|事業団$/.test(org) || /代表|理事|\d{4,}|[?？�]/.test(org) || org.length < 2 || org.length > 45) { inc("法人名がおかしい"); continue; }
  const cur = [...(R[cid]?.relations ?? []).filter((r) => r.role === "operator").map((r) => r.company), ...(I.buildings[cid]?.[4] ?? []).filter((r) => opRole.has(r[1])).map((r) => I.companies[r[0]]?.[0] ?? I.companies[r[0]] ?? "")].map(String);
  if (cur.length) { inc(cur.some((c) => n(c) === n(org)) ? "すでに同じ運営者" : "すでに別の運営者"); continue; }
  const label = x.label ?? LABEL[x.t] ?? "厚生労働省「介護サービス情報の公表」の法人名";
  const how = x.how === "名前" ? "施設名と所在地で地図の建物に対応" : "所在地だけで地図の建物に対応（未確認）";
  const name = x.name.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (R[cid]?.name && x.how !== "名前" && n(R[cid].name) !== n(name)) { inc("調査済みの名前と違う"); continue; }
  add[cid] = { name: x.bname ?? name, relations: [{ role: "operator", company: org, source_url: x.url, note: `${label}。${how}` }] };
  places[cid] = x.p; inc("採用：" + x.t + (x.how === "名前" ? "・名前" : "・番地"));
}
writeFileSync(outp, JSON.stringify(add)); writeFileSync(outp.replace(".json", ".pos.json"), JSON.stringify(places));
console.table(cnt); console.log("棟", Object.keys(add).length, "うち地図で名前なし", Object.values(add).length - Object.keys(add).filter((c) => I.buildings[c]?.[0]).length, "新しい建物", Object.keys(add).filter((c) => !I.buildings[c]).length);
