/**
 * 材料は houjin-names.ts（PICKED=…）→ houjin-candidates.ts → houjin-heights.ts の順に作る。
 * 法人の本店住所のビル名を、まわりの建物のどれに付けるか見分ける（houjin-names.ts の「近い建物が2つ」を減らす）
 *   npx tsx scripts/ingest/houjin-match.ts            … 答え合わせの表だけ
 *   npx tsx scripts/ingest/houjin-match.ts --write=0.7 … 合っている見込み0.7以上を data/ingest/osm/houjin-names2.json に書く
 * 手がかり：距離・建物の広さ・階数（地図／PLATEAU／高さ÷3.3）・住所に書かれた階・会社の数・隣の住所の点のほうが近いか・別の名前がもう付いているか
 * 重みは「まわり30mに、住所と同じ名前の建物がある住所」から学ぶ。学びに使った半分と、答え合わせの半分は分ける
 * 答え合わせ：名前の分かる建物を1棟ずつ名前を隠して選ばせ、選ばれたときに住所のビル名と合うかを見る（学びと別の半分だけで数える）
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "../.."), HN = join(ROOT, "../re-corp-map-work/houjin-names");
const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const norm = (s: string) => (s ?? "").normalize("NFKC").replace(/[\s・･,、.．]/g, "").toLowerCase();
const NUM: Record<string, string> = { 壱: "1", 弐: "2", 参: "3", 一: "1", 二: "2", 三: "3" };
const key = (s: string) => norm(s).replace(/ビルヂング|ビルディング|bldg|building/g, "ビル").replace(/髙/g, "高").replace(/﨑/g, "崎").replace(/[壱弐参]|(?<=第)[一二三]|[一二三](?=番館|号館)/g, (c) => NUM[c]).replace(/iii$/, "3").replace(/ii$/, "2").replace(/ヶ/g, "ケ").replace(/ヴ/g, "ブ").replace(/[-ー−‐－’'&＆()（）「」]/g, "");
// 地図の名前のうち、建物の名前と言えるもの（店や施設の名前では答え合わせにならない）
const BLDG = /ビル|マンション|ハイツ|コーポ|タワー|パーク|レジデンス|メゾン|ハイム|プラザ|コート|シャトー|アパート|センター|スクエア|ライオンズ|グラン|パレス|館$|荘$|ハウス|テラス|ヒルズ|ガーデン/;
const same = (a: string, b: string) => a.length > 1 && b.length > 1 && (a.includes(b) || b.includes(a));
type P = { addr: string; name: string; k: string; n: number; floor: number };
const picked = J(join(HN, "picked.json")) as P[];
for (const p of picked) p.k = key(p.name);
const plat = new Map<string, [number, number]>();
for (const f of readdirSync(HN).filter((f) => /^plat-\d+\.json$/.test(f))) for (const [c, v] of Object.entries(J(join(HN, f)) as Record<string, [number, number]>)) plat.set(c, v);
// 地図以外の資料の名前（法人番号から付けたものは除く）
const other = new Map<string, string>(), src = new Map<string, string>();
const nd = join(ROOT, "public/data/names/r");
for (const f of readdirSync(nd)) for (const [c, a] of Object.entries(J(join(nd, f)) as Record<string, [string, string][]>)) {
  const e = a.find(([, k]) => /^name:(マンションナビ|PLATEAU|地理院地図|Web調査|東京都の建築物|J-REIT|大規模小売)/.test(k));
  if (e) other.set(c, key(e[0])), src.set(c, e[1].slice(5));
}
// 会社の情報がある建物の名前（調査・資料）
for (const [c, b] of Object.entries(J(join(ROOT, "public/data/hints/index.json")).buildings as Record<string, [string, ...unknown[]]>)) if (typeof b[0] === "string" && b[0].trim() && !other.has(c)) other.set(c, key(b[0])), src.set(c, "会社の情報");
type C = { cid: string; nm: string; osm: boolean; fl: number; tap: number; d: number; area: number; lng: number; lat: number; near: boolean; shop: boolean };
type A = { p: P; cs: C[]; fold: number };
const as: A[] = [];
const owner = new Map<string, number>(); // 建物ごとに一番近い住所の点までの距離
for (const f of readdirSync(HN).filter((f) => /^cand-\d+\.json$/.test(f)))
  for (const [i, cs] of J(join(HN, f)) as [number, [string, string | 0, number, number, number, number, number, number, number][]][]) {
    const p = picked[i];
    let h = 0;
    for (const ch of p.addr.replace(/[\d-]+号?$/, "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0; // 同じ町丁の住所は同じ組へ
    const L = cs.filter((c) => c[6] >= 15).map(([cid, name, lv, ht, tap, d, area, lng, lat]) => {
      const pl = plat.get(cid);
      if (d < (owner.get(cid) ?? 99)) owner.set(cid, d);
      // 店や施設の名前だけの建物（ローソンなど）は、ビル名の答えになりうるので候補に残し、選ばれても名前は付けない（shop）
      const nm = name ? key(name) : other.get(cid) ?? "", bl = BLDG.test(nm) || same(nm, p.k);
      return { cid, shop: !!nm && !bl, nm: bl ? nm : "", osm: !!name, fl: Math.max(0, Number(lv) || pl?.[1] || (ht || pl?.[0] || 0) / 3.3) || 0, tap, d, area, lng, lat, near: false };
    });
    if (L.length) as.push({ p, cs: L, fold: h % 2 });
  }
for (const a of as) for (const c of a.cs) c.near = c.d <= owner.get(c.cid)! + 0.3;
const lg = Math.log;
const feat = (p: P, c: C, md: number) => {
  const big = lg(c.area / 100), fl = c.fl ? lg(c.fl / 3) : 0;
  return [-c.d / 5, c.d < 1 ? 1 : 0, c.d <= md + 0.5 ? 1 : 0, big, big * big / 4, fl, c.fl ? 0 : 1, c.tap, p.floor && c.fl && c.fl + 0.7 < p.floor ? -1 : 0, c.near ? 1 : 0, lg(p.n) * big / 3, lg(p.n) * fl / 3, -Math.max(0, c.d - 10) / 5];
};
// hide の建物は名前を隠す。ほかの名前が付いた建物は候補から外す
function pick(w: number[], a: A, hide: string | null): { c: C; pr: number } | null {
  const cs = a.cs.filter((c) => c.cid === hide || !c.nm);
  if (!cs.length) return null;
  const md = Math.min(...cs.map((c) => c.d));
  const s = cs.map((c) => feat(a.p, c, md).reduce((t, x, i) => t + x * w[i], 0));
  const m = Math.max(...s), z = s.reduce((t, x) => t + Math.exp(x - m), 0);
  const i = s.indexOf(m);
  return { c: cs[i], pr: 1 / z };
}
function learn(fold: number) {
  const S: { x: number[][]; t: number }[] = [];
  for (const a of as) {
    if (a.fold !== fold) continue;
    const t = a.cs.filter((c) => c.nm && same(c.nm, a.p.k));
    if (t.length !== 1) continue;
    const cs = a.cs.filter((c) => c === t[0] || !c.nm);
    if (cs.length < 2) continue;
    const md = Math.min(...cs.map((c) => c.d));
    S.push({ x: cs.map((c) => feat(a.p, c, md)), t: cs.indexOf(t[0]) });
  }
  const K = S[0].x[0].length, w = Array(K).fill(0);
  for (let ep = 0; ep < 200; ep++) {
    const g = Array(K).fill(0);
    for (const { x, t } of S) {
      const s = x.map((r) => r.reduce((q, v, i) => q + v * w[i], 0)), m = Math.max(...s), e = s.map((v) => Math.exp(v - m)), z = e.reduce((q, v) => q + v, 0);
      for (let i = 0; i < K; i++) g[i] += x[t][i] - x.reduce((q, r, j) => q + (r[i] * e[j]) / z, 0);
    }
    for (let i = 0; i < K; i++) w[i] += 0.5 * (g[i] / S.length - 0.0005 * w[i]);
  }
  console.log("学びに使った住所", S.length, w.map((v) => v.toFixed(2)).join(" "));
  return w;
}
const W = [learn(1), learn(0)]; // W[f] は組 f の住所に使う（もう一方の組で学んだ重み）
// 建物から見て一番確かな住所を1つ選ぶ。別の名前の住所も同じ建物を指すときは、その確からしさ（riv）も覚える
type R = { a: A; c: C; pr: number; ok: boolean; riv: number; sup: number; q: number };
const run = (hideMode: boolean) => {
  const by = new Map<string, R[]>();
  for (const a of as) {
    const done = a.cs.some((c) => c.nm && same(c.nm, a.p.k));
    for (const h of hideMode ? a.cs.filter((c) => c.nm).map((c) => c.cid) : done ? [] : [null]) {
      if (h && a.cs.some((c) => c.cid !== h && c.nm && same(c.nm, a.p.k))) continue; // 本番では使わない住所
      const r = pick(W[a.fold], a, h);
      if (!r || (h && r.c.cid !== h)) continue;
      (by.get(r.c.cid) ?? by.set(r.c.cid, []).get(r.c.cid)!).push({ a, c: r.c, pr: r.pr, ok: same(r.c.nm, a.p.k), riv: 0, sup: 0, q: 0 });
    }
  }
  const out: R[] = [];
  for (const l of by.values()) {
    l.sort((x, y) => y.pr * Math.log(2 + y.a.p.n) - x.pr * Math.log(2 + x.a.p.n));
    const b = l[0];
    if (!b.c.tap || b.c.shop) continue;
    for (const o of l.slice(1)) same(o.a.p.k, b.a.p.k) ? (b.sup += 1) : (b.riv = Math.max(b.riv, o.pr));
    out.push(b);
  }
  return out;
};
const test = run(true).filter((x) => !x.c.osm || BLDG.test(x.c.nm)), real = run(false);
// 2段目：選んだ答えが合っている見込みを、もう一方の組の答え合わせから学ぶ
const f2 = (x: R) => {
  const p = Math.min(0.9999, x.pr), { c, a } = x, un = a.cs.filter((o) => o.cid !== c.cid), d2 = Math.min(30, ...un.map((o) => o.d));
  const man = /マンション|ハイツ|コーポ|ハイム|メゾン|荘$|レジデンス|ライオンズ/.test(a.p.k) ? 1 : 0;
  return [1, lg(p / (1 - p)) / 3, c.d / 5, c.d < 1 ? 1 : 0, (d2 - c.d) / 10, lg(c.area / 100), c.fl ? lg(c.fl / 3) : 0, c.fl ? 0 : 1, lg(a.p.n), x.riv, Math.min(2, x.sup), a.p.floor && c.fl ? (c.fl + 0.7 < a.p.floor ? 1 : 0) : 0, a.p.floor && c.fl ? Math.min(1, a.p.floor / c.fl) : 0, un.length / 10, c.near ? 1 : 0, man, man * (c.fl ? lg(c.fl / 3) : 0), a.p.k.length > 5 ? 1 : 0];
};
const sig = (v: number) => 1 / (1 + Math.exp(-v));
const dot = (w: number[], x: number[]) => x.reduce((t, v, i) => t + v * w[i], 0);
const V = [1, 0].map((fold) => {
  const S = test.filter((x) => x.a.fold === fold).map((x) => ({ x: f2(x), y: x.ok ? 1 : 0 })), K = S[0].x.length, w = Array(K).fill(0), m = Array(K).fill(0), v = Array(K).fill(0);
  for (let e = 1; e <= 400; e++) {
    const g = Array(K).fill(0);
    for (const s of S) { const q = s.y - sig(dot(w, s.x)); for (let i = 0; i < K; i++) g[i] += q * s.x[i]; }
    for (let i = 0; i < K; i++) { const G = g[i] / S.length - 0.0005 * w[i]; m[i] = 0.9 * m[i] + 0.1 * G; v[i] = 0.99 * v[i] + 0.01 * G * G; w[i] += (0.05 * m[i]) / (1 - 0.9 ** e) / (Math.sqrt(v[i] / (1 - 0.99 ** e)) + 1e-8); }
  }
  return w;
});
console.log("2段目の重み", V[0].map((v) => v.toFixed(2)).join(" "));
for (const l of [test, real]) for (const x of l) x.q = sig(dot(V[x.a.fold], f2(x)));
const old = new Set<string>();
for (const f of ["", "-other1", "-other2", "-other3"]) { const p = join(ROOT, `data/ingest/osm/houjin-names${f}.json`); if (existsSync(p)) for (const c of Object.keys(J(p).buildings)) old.add(c); }
const row = (label: string, T: R[], Q: R[]) => {
  const pc = (l: R[]) => (l.length ? `${Math.round((100 * l.filter((x) => x.ok).length) / l.length)}%/${l.length}` : "-");
  console.log(label, "| 地図の名前", pc(T.filter((x) => x.c.osm)), "| 資料の名前", pc(T.filter((x) => !x.c.osm)), "| 付く建物", Q.length, "新しい", Q.filter((x) => !old.has(x.c.cid)).length, "9階以上", Q.filter((x) => x.c.fl >= 9).length, "見込みの平均", (Q.reduce((t, x) => t + x.q, 0) / Q.length).toFixed(2));
};
// これまでの方法（6m以内・2番目と6m以上の差）を同じ物差しで
const was = (x: R) => { const o = x.a.cs; return x.c.cid === o[0].cid && x.c.d <= 6 && (!o[1] || o[1].d - x.c.d >= 6); };
row("これまでの条件", test.filter(was), real.filter(was));
const keep = (x: R, t: number) => x.q >= t || (was(x) && x.q >= 0.6);
for (const t of [0.4, 0.5, 0.55, 0.6, 0.62, 0.64, 0.66, 0.68, 0.7, 0.75]) row(`見込み≧${t}（これまでの条件なら≧0.6）`, test.filter((x) => keep(x, t)), real.filter((x) => keep(x, t)));
for (const k of new Set(src.values())) { const l = test.filter((x) => !x.c.osm && keep(x, 0.6) && src.get(x.c.cid) === k); if (l.length > 20) console.log(k, l.length, `${Math.round((100 * l.filter((x) => x.ok).length) / l.length)}%`, l.filter((x) => !x.ok).filter((_, i) => i % 12 === 0).slice(0, 14).map((x) => `${x.c.nm}←${x.a.p.name}`).join(" / ")); }
const cut = Number(process.argv.find((a) => a.startsWith("--cut="))?.split("=")[1] ?? 0.6);
const bad = test.filter((x) => x.q >= cut && !x.ok);
if (process.argv.includes("--check")) for (let i = 0; i < 40; i++) { const x = bad[Math.floor((i * bad.length) / 40)]; console.log(x.c.osm ? "地図" : "資料", x.c.nm, "←", x.a.p.name, x.a.p.addr, `${x.c.d}m ${Math.round(x.c.area)}㎡ ${x.c.fl.toFixed(0)}階 ${x.a.p.n}社`); }

// 書き出し：名前の前後の記号を取り、階・部屋・管理事務所が残った名前は使わない
const WRITE = Number(process.argv.find((a) => a.startsWith("--write="))?.split("=")[1] ?? 0);
if (WRITE) {
  const out: Record<string, unknown> = {};
  let dirty = 0;
  for (const x of real) {
    if (!keep(x, WRITE)) continue;
    const name = x.a.p.name.replace(/^[\s・、,．.‐-]+|[\s・、,．.‐-]+$/g, "");
    if (name.length < 3 || /\d階|地階|号室|管理事務所|管理室|事務所内|[邸宅]$|方$/.test(name)) { dirty++; continue; }
    out[x.c.cid] = { lng: x.c.lng, lat: x.c.lat, names: [[name, "name:法人の本店所在地"]], n: x.a.p.n, addr: x.a.p.addr, q: +x.q.toFixed(2) };
  }
  writeFileSync(join(ROOT, "data/ingest/osm/houjin-names2.json"), JSON.stringify({ generated_at: new Date().toISOString(), source: "国税庁法人番号公表サイト（https://www.houjin-bangou.nta.go.jp/）のデータを加工して作成", buildings: out }) + "\n");
  const now = Object.keys(out);
  console.log({ 書いた建物: now.length, 名前が使えない: dirty, 前からの建物: now.filter((c) => old.has(c)).length, 新しい建物: now.filter((c) => !old.has(c)).length, 外した建物: old.size - now.filter((c) => old.has(c)).length });
}
