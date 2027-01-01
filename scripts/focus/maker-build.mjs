// 作り手の決まった賃貸アパート（シャーメゾン・ベレオ＝積水ハウス、レオパレス・レオネクスト＝レオパレス21）の施工（元請）（2027-01-02・通信なし）
//   npx tsx scripts/focus/maker-height.ts → node scripts/focus/maker-build.mjs --write → data/focus/tenants/maker-build.json
// 根拠：積水ハウスの有価証券報告書（賃貸住宅の設計・施工請負）、国交省に出されたレオパレス21の調査報告（請負契約を結び、工事は外部の工務店に委託）
// 5階以上・高さ14m以上、Flat・ステージ・マンションなどは、他社が建てた分譲・投資法人の物件が混ざるので外す
import { readFileSync, writeFileSync } from "node:fs";
const J = (f) => JSON.parse(readFileSync(f, "utf8")), H = J(process.env.BASE ?? "public/data/hints/index.json").buildings, P = J("../re-corp-map-work/pp/hprop.json"), GP = new Set(JSON.stringify(J("data/curated/building-groups.json").groups).match(/(?:way|relation)\/\d+/g));
const M = [[/シャーメゾン|sha ?maison|^ベレオ(?![ァ-ヶー])/i, "積水ハウス", "https://president.jp/articles/-/22339", "積水ハウスの賃貸住宅の商品名"], [/^レオパレス|^レオネクスト|^クレイノ/, "レオパレス21", "https://www.mlit.go.jp/common/001292173.pdf", "レオパレス21が請け負って建てる賃貸住宅の商品名"],
  [/^D-?room/i, "大和ハウス工業", "https://kyodonewsprwire.jp/release/201504069172", "大和ハウス工業が建てる賃貸住宅の名前"], [/^リブリ/, "MDI", "https://houjin.jp/c/3010001120644", "MDI（今の帝国不動産）が請け負って建てる賃貸住宅の名前"]] /* フジパレスは請負と一棟売りの両方があるので付けない。セジュールはありふれた言葉なので付けない */, out = {}, st = {};
for (const c in P) { const h = H[c]; if (!h || GP.has(c) || h[4].some((z) => z[1] === 1 && !z[4])) continue; const n = h[0].normalize("NFKC"), p = P[c]; if (p.levels >= 5 || p.height >= 14 || /Flat|フラット|ステージ|マンション|支店|本社|センター|営業所|店舗|工場|リーシング|展示|ギャラリー/i.test(n)) { st.外した = (st.外した ?? 0) + 1; continue; }
  const m = M.find(([r]) => r.test(n)); if (!m) continue; st[m[1]] = (st[m[1]] ?? 0) + 1; out[c] = { name: h[0], lng: h[2], lat: h[3], checked_at: "2027-01-02", relations: [{ role: "general_contractor", company: m[1], source_url: m[2], note: `施工（元請）：建物名「${h[0]}」（${m[3]}）からの推定・未確認。実際の工事は協力会社のことがある` }] }; }
console.log(st, Object.keys(out).length); if (process.argv.includes("--write")) writeFileSync("data/focus/tenants/maker-build.json", "{\n" + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n");
