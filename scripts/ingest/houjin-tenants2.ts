/**
 * 「入居（本店）」の追加：地図に名前がなかった建物にも、住所とビル名の両方が合う会社を付ける（2026-12-30。通信なし・約1分）
 *   npx tsx scripts/ingest/houjin-tenants2.ts <全国版CSV> [--write]
 * 材料：houjin-names.ts（PICKED）・houjin-candidates.ts・houjin-match.ts の出力
 *   A 資料の名前：住所の点から30m以内に、住所と同じビル名の建物が1棟だけあるもの（名前と位置の両方で確認）
 *   B 推定の名前：houjin-names2.json（本店の住所から位置で推定した名前。答え合わせで約8割）
 * もう入居（本店）が付いている建物（houjin-tenants.json）は触らない。1棟50社まで。どれも「未確認」
 * 出典: 国税庁法人番号公表サイト（https://www.houjin-bangou.nta.go.jp/）のデータを加工して作成
 */
import { createReadStream, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "../.."), HN = join(ROOT, "../re-corp-map-work/houjin-names");
const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const norm = (s: string) => (s ?? "").normalize("NFKC").replace(/[\s・･,、.．]/g, "").toLowerCase();
const key = (s: string) => norm(s).replace(/ビルディング$/, "ビル").replace(/bldg$|building$/, "ビル");
const k2 = (s: string) => key(s).replace(/ビルヂング|ビルディング/g, "ビル").replace(/髙/g, "高").replace(/﨑/g, "崎").replace(/ヶ/g, "ケ").replace(/[-‐−ー－]/g, "");
type T = { cid: string; name: string; lng: number; lat: number; sure: boolean };
const done = new Set(Object.keys(J(join(ROOT, "data/focus/tenants/houjin-tenants.json"))));
const picked = J(join(HN, "picked.json")) as { addr: string; name: string; k: string }[];
// 地図以外の資料の名前（本店の住所から推定した名前は除く）
const other = new Map<string, string>();
const nd = join(ROOT, "public/data/names/r");
for (const f of readdirSync(nd)) for (const [c, a] of Object.entries(J(join(nd, f)) as Record<string, [string, string][]>)) {
  const e = a.find(([, k]) => k.startsWith("name:") && !k.includes("法人"));
  if (e) other.set(c, e[0]);
}
for (const [c, b] of Object.entries(J(join(ROOT, "public/data/hints/index.json")).buildings as Record<string, [string]>)) if (b[0]?.trim?.() && !other.has(c)) other.set(c, b[0]);
const target = new Map<string, T>(); // 住所|ビル名 → 建物
for (const f of readdirSync(HN).filter((f) => /^cand-\d+\.json$/.test(f)))
  for (const [i, cs] of J(join(HN, f)) as [number, [string, string | 0, number, number, number, number, number, number, number][]][]) {
    const p = picked[i], a = k2(p.name);
    if (a.length < 4) continue;
    const hit = cs.filter((c) => c[5] <= 30 && k2(String(c[1] || other.get(c[0]) || "")) === a);
    if (hit.length !== 1 || done.has(hit[0][0])) continue;
    target.set(`${p.addr}|${p.k}`, { cid: hit[0][0], name: String(hit[0][1] || other.get(hit[0][0])), lng: hit[0][7], lat: hit[0][8], sure: true });
  }
const nA = target.size;
for (const [cid, b] of Object.entries(J(join(ROOT, "data/ingest/osm/houjin-names2.json")).buildings as Record<string, { lng: number; lat: number; names: [string, string][]; addr: string }>)) {
  if (done.has(cid) || other.has(cid)) continue;
  for (const p of [b.names[0][0]]) {
    const id = `${b.addr}|${key(p)}`;
    if (!target.has(id)) target.set(id, { cid, name: p, lng: b.lng, lat: b.lat, sure: false });
  }
}
console.log({ 名前と位置で確認できた住所: nA, 推定の名前の住所: target.size - nA });
const parse = (l: string) => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).map((s) => s.replace(/,$/, "").replace(/^"|"$/g, ""));
const SPLIT = /^(.*?\d+(?:(?:丁目|番地?|号|の|[-ー−‐－])\d+)*(?:番地?|号)?)(\D.*)$/;
const ROOM = /(?:[\s(（].*|第?地?下?\d+(?:階|f|F)|[bB]\d+(?:F|階)?|\d+(?:号室?|号館|室)|[-ー−‐－]?\d+[a-zA-Z]?|[a-zA-Z]-?\d+|内|階|号室|号|室|\d+)$/;
const out: Record<string, { name: string; lng: number; lat: number; checked_at: string; relations: object[] }> = {}, seen = new Set<string>();
const cnt = { A棟: 0, B棟: 0, A件: 0, B件: 0, 上限で省いた: 0 };
for await (const l of createInterface({ input: createReadStream(process.argv[2], { encoding: "utf8", highWaterMark: 1 << 20 }), crlfDelay: Infinity })) {
  const c = parse(l);
  if (c[18] || c[23] !== "1" || !/^(301|302|303|304|305|399)$/.test(c[8])) continue;
  const m = SPLIT.exec(c[11].normalize("NFKC"));
  if (!m) continue;
  let t = m[2].replace(/^[\s、,]+/, "");
  if (/(株式会社|有限会社|合同会社|方|気付|内)$/.test(t.replace(/[\s(（].*$/, ""))) continue;
  for (let i = 0; i < 6; i++) { const n = t.replace(ROOM, "").trim(); if (n === t) break; t = n; }
  const g = target.get(`${(c[9] + c[10] + m[1]).normalize("NFKC")}|${key(t)}`);
  if (!g) continue;
  const company = c[6].normalize("NFKC");
  if (seen.has(g.cid + company)) continue;
  seen.add(g.cid + company);
  if (!out[g.cid]) (out[g.cid] = { name: g.sure ? g.name : "" /* 推定の名前は、確かな名前として広がらないよう空にする（表示の名前は names 側から出る） */, lng: g.lng, lat: g.lat, checked_at: "2026-12-30", relations: [] }), cnt[g.sure ? "A棟" : "B棟"]++;
  if (out[g.cid].relations.length >= 50) { cnt.上限で省いた++; continue; }
  out[g.cid].relations.push({ role: "operator", company, source_url: `https://www.houjin-bangou.nta.go.jp/henkorireki-johoto.html?selHouzinNo=${c[1]}`, note: `入居（本店）：本店所在地「${c[10]}${c[11]}」・${g.sure ? "住所のビル名と位置で対応" : "建物は住所の位置からの推定"}・未確認` });
  cnt[g.sure ? "A件" : "B件"]++;
}
console.log(cnt, "建物", Object.keys(out).length);
for (const s of [true, false]) console.log(Object.entries(out).filter(([, b]) => /推定/.test((b.relations[0] as { note: string }).note) !== s).filter((_, i) => i % 700 === 5).slice(0, 8).map(([c, b]) => `${c} ${b.name} ${b.relations.length}社 ${JSON.stringify(b.relations[0]).slice(0, 260)}`).join("\n"));
if (process.argv.includes("--write")) writeFileSync(join(ROOT, "data/focus/tenants/houjin-tenants2.json"), "{\n" + Object.entries(out).map(([k, x]) => JSON.stringify(k) + ":" + JSON.stringify(x)).join(",\n") + "\n}\n");
