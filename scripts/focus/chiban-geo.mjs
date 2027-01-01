// 住居表示のない地域（地番）の住所に、街区レベル位置参照情報（国土交通省）の代表点を付ける（2027-01-02）
//   node scripts/focus/chiban-geo.mjs all（または 27,13）  入力 ../re-corp-map-work/cb/dl/<県番号>/x/**.csv、ot/addr.json・mn/addr.json → cb/pos-ot.json・pos-mn.json {i:[lng,lat]}
// zip は https://nlftp.mlit.go.jp/isj/dls/data/24.0a/<県番号>000-24.0a.zip。展開した x/ は消してあるので、やり直すときは unzip -d <県番号>/x で戻す。
// 大字・字・番地（本番）まで一致したときだけ。国土地理院の住所検索で位置が出たもの（opendata/ot-g*・mn-g*）は除く。
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const W = "../re-corp-map-work/", J = (f) => JSON.parse(readFileSync(f, "utf8"));
const KN = { 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const num = (s) => { let t = 0, c = 0; for (const ch of s) { if (ch === "百") { t += (c || 1) * 100; c = 0; } else if (ch === "十") { t += (c || 1) * 10; c = 0; } else c = c * 10 + KN[ch]; } return String(t + c); };
const N = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, "").replace(/[〇一二三四五六七八九十百]+/g, num).replace(/大字|字/g, "").replace(/[ヶケがガ]/g, "ケ").replace(/[之ノ]/g, "の").replace(/[‐－―ー−]/g, "-");
const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : e.name.endsWith(".csv") ? [`${d}/${e.name}`] : []));
let P = new Map(); // 県 -> 市区町村 -> 大字字 -> 番地 -> [lng,lat,代表]。県ごとに読み直して捨てる（全県を一度に持つとメモリが足りない）
const load = (code) => { P = new Map(); for (const f of files(`${W}cb/dl/${code}/x`)) {
  for (const line of new TextDecoder("shift_jis").decode(readFileSync(f)).split(/\r?\n/).slice(1)) {
    const c = line.split(",").map((s) => s.replace(/^"|"$/g, "")); if (c.length < 12 || c[10] !== "0" || !/^\d+$/.test(c[4])) continue;
    const [pref, city, oaza, koaza, ban] = c, C = P.get(pref) ?? P.set(pref, new Map()).get(pref), names = [N(city)]; const g = N(city).match(/^.+?郡(.+)$/); if (g) names.push(g[1]);
    const key = N(oaza) + N(koaza), keys = [key]; if (/丁目$/.test(key)) keys.push(key.replace(/丁目$/, "-"));
    const v = [Number(c[9]), Number(c[8]), c[11] === "1" ? 1 : 0];
    for (const cn of names) { const T = C.get(cn) ?? C.set(cn, new Map()).get(cn); for (const k of keys) { if (!k) continue; const B = T.get(k) ?? T.set(k, new Map()).get(k), o = B.get(ban); if (!o || v[2] > o[2]) B.set(ban, v); } }
  }
} };
const locate = (addr) => {
  const a = N(String(addr).split(/[、,]/)[0].replace(/[（(].*?[)）]/g, ""));
  for (const [pref, C] of P) {
    if (!a.startsWith(pref)) continue; const r = a.slice(pref.length);
    let city = null; for (const k of C.keys()) if (r.startsWith(k) && (!city || k.length > city.length)) city = k; if (!city) return null;
    const rest = r.slice(city.length), T = C.get(city);
    for (let n = rest.length - 1; n > 0; n--) { const B = T.get(rest.slice(0, n)); if (!B) continue; const m = rest.slice(n).match(/^(\d+)(?=番|-|の|$)/); if (!m || (/\d$/.test(rest.slice(0, n)))) continue; const v = B.get(m[1]); return v ? [v[0], v[1]] : null; }
    return null;
  }
  return null;
};
const key = (a) => a.normalize("NFKC").replace(/\s+/g, "").replace(/[（(].*?[)）]/g, "").split(/[、,]/)[0].slice(0, 60);
const codes = process.argv[2] === "all" ? readdirSync(`${W}cb/dl`).sort() : process.argv[2].split(",");
const S2 = ["ot", "mn"].map((S) => ({ S, geo: Object.assign({}, ...[1, 2, 3].map((i) => J(`${W}opendata/${S}-g${i}.json`))), A: J(`${W}${S}/addr.json`), out: {}, t: 0 }));
for (const code of codes) { load(code); for (const x of S2) for (const a of x.A) { if (!P.has(a.pref) || x.geo[key(a.addr)]?.[0]) continue; x.t++; const p = locate(a.addr); if (p) x.out[a.i] = p; } }
for (const x of S2) { writeFileSync(`${W}cb/pos-${x.S}.json`, JSON.stringify(x.out)); console.log(x.S, "位置なし", x.t, "付いた", Object.keys(x.out).length); }
