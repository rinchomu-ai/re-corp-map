/**
 * bb-building.net（東京のビル紹介。座標・建築主・設計・施工つき）の区ごとの一覧を取り、東京23区の高さ50m以上の未確認の建物（data/focus/pending/tall-23ku-gaps.json）と照合する
 *   node scripts/focus/tall-23ku-bb.mjs [キャッシュdir]
 * 区：港・中央・千代田・新宿・渋谷・品川・文京・墨田（ほかの区は一覧がない）。area-shimbashi-bb.mjs と同じ照合：
 *   名前一致なら80m以内、名前がなければ25m以内で階数が±1のもの（＝未確認扱い）
 * 出力: data/focus/pending/tall-23ku-bb.json（pending 追加形式）、未照合は %TEMP%/tall-23ku-bb-miss.json
 * 同じホストには2秒以上あける（キャッシュ済みは待たない）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const CACHE = process.argv[2] ?? join(process.env.TEMP ?? "/tmp", "bb-cache");
mkdirSync(CACHE, { recursive: true });
const get = async (u) => {
  const f = join(CACHE, u.replace(/[^\w.]/g, "_"));
  if (existsSync(f)) return readFileSync(f, "utf8");
  await new Promise((s) => setTimeout(s, 2100));
  const t = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  writeFileSync(f, t);
  return t;
};
const rows = JSON.parse(readFileSync(join(ROOT, process.env.GAPS ?? "data/focus/pending/tall-23ku-gaps.json"), "utf8")).buildings;
const KU = ["minato", "chuo", "chiyoda", "shinjuku", "shibuya", "shinagawa", "bunkyo", "sumida"];
const ids = new Set();
for (const ku of KU) for (const m of (await get(`https://bb-building.net/tokyo/${ku}.html`)).matchAll(/deta\/(\d+)\.html/g)) ids.add(m[1]);
const norm = (s) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[\s・\-ー‐()（）「」〈〉]/g, "").replace(/ビルディング/g, "ビル").replace(/building|bldg\.?/g, "ビル");
const clean = (s) => s.normalize("NFKC").replace(/[(（][^)）]*[)）]?/g, "").replace(/株式会社|有限会社|合同会社|一般社団法人|社団法人|財団法人|\(株\)|\(有\)/g, "").replace(/\s+/g, "").trim();
const split = (v) => v.split(/[、,/／]|(?<![ァ-ヶー])・|・(?![ァ-ヶー])/).map(clean).filter((c) => c.length >= 2 && c !== "-" && !/^不明|^[-－]$/.test(c));
const dist = (a, b) => Math.hypot((a[0] - b[0]) * 111000 * Math.cos((35.68 * Math.PI) / 180), (a[1] - b[1]) * 111000);
const grid = new Map();
for (const x of rows) { const k = `${Math.floor(x.lng * 200)}_${Math.floor(x.lat * 200)}`; (grid.get(k) ?? grid.set(k, []).get(k)).push(x); }
const nearRows = (pt) => { const out = []; const gx = Math.floor(pt[0] * 200), gy = Math.floor(pt[1] * 200); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) out.push(...(grid.get(`${gx + a}_${gy + b}`) ?? [])); return out; };
const out = {}, miss = [];
let n = 0, pages = 0;
for (const id of ids) {
  const url = `https://bb-building.net/tokyo/deta/${id}.html`;
  const h = await get(url);
  pages++;
  const ll = h.match(/query=([\d.]+),\s*([\d.]+)/);
  if (!ll) continue;
  const pt = [Number(ll[2]), Number(ll[1])];
  const cand0 = nearRows(pt).map((x) => ({ x, d: dist(pt, [x.lng, x.lat]) })).filter((c) => c.d < 80);
  if (!cand0.length) continue;
  n++;
  const t = h.replace(/<[^>]*>/g, "\n").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
  const f = (k) => { const v = t.match(new RegExp(`\n\s*${k}\s*\n\s*([^\n]+)`))?.[1]?.trim() ?? null; return v && !/^(所在地|施工|設計|建築主|竣工年|階数|周辺)/.test(v) ? v : null; };
  const title = (h.match(/<title>([^<]+)/)?.[1] ?? "").replace(/の紹介.*$/, "").trim();
  const names = [title, ...title.split(/[（）()\-－]/)].map(norm).filter((x) => x.length >= 3);
  const cand = cand0.map((c) => ({ ...c, nm: c.x.name && names.some((nn) => norm(c.x.name) === nn || (nn.length >= 4 && norm(c.x.name).includes(nn)) || (norm(c.x.name).length >= 4 && nn.includes(norm(c.x.name)))) }));
  const byNm = cand.filter((c) => c.nm).sort((a, b) => a.d - b.d)[0];
  const fl = Number((f("階数\/高さ") ?? "").match(/(\d+)階/)?.[1]);
  const near = cand.filter((c) => c.d < 25 && (fl && c.x.levels ? Math.abs(c.x.levels - fl) <= 1 : !c.x.name)).sort((a, b) => a.d - b.d)[0];
  const hit = byNm ?? near;
  const rec = { title, url, gc: f("施工"), designer: f("設計"), owner: f("建築主"), year: f("竣工年"), floors: f("階数\/高さ") };
  if (!hit) { miss.push(rec); continue; }
  const how = byNm ? `名前一致・${Math.round(byNm.d)}m` : `座標から${Math.round(near.d)}m（名前未照合・未確認）`;
  const note = `${title}（${rec.year ?? ""}${rec.floors ? `・${rec.floors}` : ""}）bb-building。照合:${how}`;
  const rel = [];
  if (rec.gc) for (const c of split(rec.gc)) rel.push({ role: "general_contractor", company: c, source_url: url, note: `施工 ${rec.gc}。${note}` });
  if (rec.designer) for (const c of split(rec.designer)) rel.push({ role: "designer", company: c, source_url: url, note: `設計 ${rec.designer}。${note}` });
  if (rec.owner) for (const c of split(rec.owner)) rel.push({ role: "developer", company: c, source_url: url, note: `建築主 ${rec.owner}。${note}` });
  if (!rel.length) continue;
  const y = Number(rec.year?.match(/(19|20)\d\d/)?.[0]);
  const prev = out[hit.x.cid];
  out[hit.x.cid] = { name: hit.x.name ?? title, relations: [...(prev?.relations ?? []), ...rel], unknown: [], ...(y && !prev ? { completed_year: y } : {}) };
}
writeFileSync(join(ROOT, process.env.OUT ?? "data/focus/pending/tall-23ku-bb.json"), JSON.stringify(out, null, 1) + "\n");
writeFileSync(join(process.env.TEMP ?? "/tmp", "tall-23ku-bb-miss.json"), JSON.stringify(miss, null, 1));
console.log({ 一覧: ids.size, 取得ページ: pages, 範囲内: n, 照合: Object.keys(out).length, 関係: Object.values(out).reduce((s, b) => s + b.relations.length, 0), 未照合: miss.length });
