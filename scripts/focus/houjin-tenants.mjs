/**
 * 全国：国税庁 法人番号公表データの本店所在地に書かれた「ビル名」を、地図の同じ名前の建物に結び付け、
 * 「入居（本店）」の関係（未確認）にする。
 *   node scripts/focus/houjin-tenants.mjs <全国版CSV> [--count]   （--count は住所の位置を調べずに件数だけ）
 *   → data/focus/tenants/houjin-tenants.json（publish.ts が「入居」として読む。research.json には入れない）
 * 2026-12-06 ユーザー指示「いれていいよテナントも、本店でも支店でも大事だろ」。
 *
 * - 対象：閉鎖していない最新の行の会社（株式・有限・合名・合資・合同・その他の法人）
 * - 住所の「番地・号」より後ろの部分からビル名を取り出す（階・号室・〇〇内 などは外す）
 * - 地図の建物名の索引（osm-name-index.json）で同じ名前の建物を探し、
 *   住所の番地までの部分を国土地理院の住所検索で座標にして、そこから 300m 以内の同名の建物にだけ付ける
 * - 役割は operator（運営）に「入居（本店）」の印。アプリでは運営から外して「入居」として詳細ページに出す
 * 出典: 国税庁法人番号公表サイト（https://www.houjin-bangou.nta.go.jp/）のデータを加工して作成
 */
import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";

const args = process.argv.slice(2);
const csv = args.find((a) => !a.startsWith("--"));
const COUNT = args.includes("--count");
const ROOT = join(import.meta.dirname, "..", "..");
const WORK = join(ROOT, "../re-corp-map-work/houjin-tenants");
const GEO = join(WORK, "geocode.json");
const MAX_M = 300;

const norm = (s) => (s ?? "").normalize("NFKC").replace(/[\s・･,、.．]/g, "").toLowerCase();
// ビルとビルディングの違いは同じとみなす
const key = (s) => norm(s).replace(/ビルディング$/, "ビル").replace(/bldg$|building$/, "ビル");

// 1. 地図の建物名
const index = JSON.parse(readFileSync(join(ROOT, "../re-corp-map-work/out/osm-name-index.json"), "utf8"));
const byKey = new Map();
for (const [name, list] of Object.entries(index)) {
  const k = key(name);
  if (k.length < 4 || /^\d+$/.test(k)) continue;
  for (const e of list) (byKey.get(k) ?? byKey.set(k, []).get(k)).push({ ...e, name });
}
console.log("地図の建物名", byKey.size);

// 2. 法人の本店所在地からビル名
const parse = (l) => {
  const o = [];
  let cur = "", q = false;
  for (const ch of l) {
    if (q) ch === '"' ? (q = false) : (cur += ch);
    else if (ch === '"') q = true;
    else if (ch === ",") o.push(cur), (cur = "");
    else cur += ch;
  }
  o.push(cur);
  return o;
};
// 番地までの部分と、その後ろ
const SPLIT = /^(.*?\d+(?:(?:丁目|番地?|号|の|[-ー−‐－])\d+)*(?:番地?|号)?)(\D.*)$/;
const ROOM = /(?:[\s(（].*|第?地?下?\d+(?:階|f|F)|[bB]\d+(?:F|階)?|\d+(?:号室?|号館|室)|[-ー−‐－]?\d+[a-zA-Z]?|[a-zA-Z]-?\d+|内|階|号室|号|室|\d+)$/;
function bldgName(street) {
  const s = street.normalize("NFKC");
  const m = SPLIT.exec(s);
  if (!m) return null;
  let t = m[2].replace(/^[\s、,]+/, "");
  // 「〇〇株式会社内」「〇〇方」は建物名ではない
  if (/(株式会社|有限会社|合同会社|方|気付|内)$/.test(t.replace(/[\s(（].*$/, ""))) return null;
  for (let i = 0; i < 6; i++) {
    const n = t.replace(ROOM, "").trim();
    if (n === t) break;
    t = n;
  }
  return t.length >= 3 ? { head: m[1], name: t } : null;
}
const hits = [];
let live = 0, withName = 0;
const rl = createInterface({ input: createReadStream(csv, "utf8"), crlfDelay: Infinity });
for await (const l of rl) {
  const c = parse(l);
  if (c[18] || c[23] !== "1" || !/^(301|302|303|304|305|399)$/.test(c[8])) continue;
  live++;
  const b = bldgName(c[11]);
  if (!b) continue;
  withName++;
  const cands = byKey.get(key(b.name));
  if (!cands) continue;
  hits.push({ no: c[1], company: c[6].normalize("NFKC"), pref: c[9], city: c[10], street: c[11], head: b.head, bname: b.name, cands });
}
const heads = new Set(hits.map((h) => h.pref + h.city + h.head));
console.log("法人", live, "住所にビル名", withName, "地図の建物名と一致", hits.length, "調べる住所", heads.size);
if (COUNT) process.exit(0);

// 3. 住所（番地まで）→ 座標（国土地理院・キャッシュ）
const { mkdirSync } = await import("node:fs");
mkdirSync(WORK, { recursive: true });
const geo = existsSync(GEO) ? JSON.parse(readFileSync(GEO, "utf8")) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const todo = [...heads].filter((a) => !(a in geo));
console.log("住所検索", todo.length);
async function one(a) {
  for (let t = 0; t < 4; t++) {
    try {
      const r = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(a)}`, { signal: AbortSignal.timeout(20_000) });
      const j = await r.json();
      geo[a] = j?.[0]?.geometry?.coordinates ?? null;
      return;
    } catch {
      await sleep(5000 * (t + 1));
    }
  }
}
for (let i = 0; i < todo.length; i += 3) {
  await Promise.all(todo.slice(i, i + 3).map(one));
  await sleep(250);
  if (++n % 2000 === 0) {
    writeFileSync(GEO, JSON.stringify(geo));
    console.log(" 住所", Math.min(i + 3, todo.length), "/", todo.length);
  }
}
writeFileSync(GEO, JSON.stringify(geo));

// 4. 300m 以内の同名の建物に付ける
const R = 6371000, rad = Math.PI / 180;
const dist = (a, b) => {
  const x = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad), y = (b[1] - a[1]) * rad;
  return Math.sqrt(x * x + y * y) * R;
};
const out = {};
let rel = 0;
const SRC = (no) => `https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=${no}`;
for (const h of hits) {
  const p = geo[h.pref + h.city + h.head];
  if (!p) continue;
  let best = null, bd = Infinity;
  for (const e of h.cands) {
    const d = dist(p, [e.lng, e.lat]);
    if (d < bd) (bd = d), (best = e);
  }
  if (!best || bd > MAX_M) continue;
  const e = (out[best.cid] ??= { name: best.name, lng: best.lng, lat: best.lat, relations: [] });
  if (e.relations.some((r) => r.company === h.company)) continue;
  e.relations.push({
    role: "operator",
    company: h.company,
    source_url: SRC(h.no),
    // 説明は短く（地域ファイルが Pages の上限 25MB を超えたため）。法人番号は出典URLにある
    note: `入居（本店）：本店所在地「${h.city}${h.street}」・住所のビル名と位置で対応・未確認`,
  });
  rel++;
}
// 1棟に本店が多すぎるビル（バーチャルオフィス・登記用の住所など）は50社まで（公開データが大きくなりすぎるため。2026-12-07）
const CAP = 50;
let capped = 0;
for (const b of Object.values(out)) if (b.relations.length > CAP) (capped++, (b.relations = b.relations.slice(0, CAP)));
console.log("50社までに絞った建物", capped);
writeFileSync(join(ROOT, "data/focus/tenants/houjin-tenants.json"), "{\n" + Object.entries(out).map(([k, x]) => JSON.stringify(k) + ":" + JSON.stringify(x)).join(",\n") + "\n}\n"); // 1棟1行（大きいので詰める）
console.log("建物", Object.keys(out).length, "関係", rel, "会社", new Set(Object.values(out).flatMap((b) => b.relations.map((r) => r.company))).size);
