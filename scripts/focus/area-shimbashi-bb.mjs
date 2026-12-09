/**
 * bb-building.net（東京のビル紹介、座標・建築主・設計・施工つき）から新橋地区の建物を取り、新橋の建物一覧と照合する
 *   node scripts/focus/area-shimbashi-bb.mjs [キャッシュdir]
 * 港区・中央区・千代田区の一覧 → 各建物ページ（座標で範囲内のものだけ使う）
 * 照合: ページの座標から最も近い建物（名前一致なら80m以内、名前不一致なら25m以内で一番近いもの＝未確認扱い）
 * 出力: data/focus/area-shimbashi-bb.json（pending 追加形式）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const CACHE = process.argv[2] ?? join(process.env.TEMP ?? "/tmp", "bb-cache");
mkdirSync(CACHE, { recursive: true });
const [cx, cy] = [139.7583, 35.6663], R = 0.85, MIN_LAT = 35.6600;
const get = async (u) => {
  const f = join(CACHE, u.replace(/[^\w.]/g, "_"));
  if (existsSync(f)) return readFileSync(f, "utf8");
  const t = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  writeFileSync(f, t);
  await new Promise((s) => setTimeout(s, 300));
  return t;
};
const ids = new Set();
for (const ku of ["minato", "chuo", "chiyoda"]) for (const m of (await get(`https://bb-building.net/tokyo/${ku}.html`)).matchAll(/deta\/(\d+)\.html/g)) ids.add(m[1]);
const norm = (s) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[\s・\-ー‐()（）「」〈〉]/g, "").replace(/ビルディング/g, "ビル").replace(/building|bldg\.?/g, "ビル");
const clean = (s) => s.normalize("NFKC").replace(/[(（][^)）]*[)）]?/g, "").replace(/株式会社|有限会社|合同会社|一般社団法人|社団法人|財団法人|\(株\)|一級建築士事務所|建設工事共同企業体|共同企業体|JV|東京本店|東京支店|東京建築支店|本店/g, "").trim();
const split = (v) => v.split(/[、,/／]|(?<![ァ-ヶー])・|・(?![ァ-ヶー])/).map(clean).filter((c) => c.length >= 2 && c !== "-" && !/^不明|^[-－]$/.test(c));
const rows = JSON.parse(readFileSync(join(ROOT, "data/focus/area-shimbashi-gaps.json"), "utf8"));
const dist = (a, b) => Math.hypot((a[0] - b[0]) * 111000 * Math.cos((cy * Math.PI) / 180), (a[1] - b[1]) * 111000);
const out = {}, miss = [];
let n = 0;
for (const id of ids) {
  const url = `https://bb-building.net/tokyo/deta/${id}.html`;
  const h = await get(url);
  const ll = h.match(/query=([\d.]+),\s*([\d.]+)/);
  if (!ll) continue;
  const pt = [Number(ll[2]), Number(ll[1])];
  if (dist(pt, [cx, cy]) > R * 1000 || pt[1] < MIN_LAT) continue;
  n++;
  const t = h.replace(/<[^>]*>/g, "\n").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
  const f = (k) => { const v = t.match(new RegExp(`\n\s*${k}\s*\n\s*([^\n]+)`))?.[1]?.trim() ?? null; return v && !/^(所在地|施工|設計|建築主|竣工年|階数|周辺)/.test(v) ? v : null; };
  const title = (h.match(/<title>([^<]+)/)?.[1] ?? "").replace(/の紹介.*$/, "").trim();
  const names = [title, ...title.split(/[（）()\-－]/)].map(norm).filter((x) => x.length >= 3);
  const cand = rows.map((x) => ({ x, d: dist(pt, [x.lng, x.lat]), nm: x.name && names.some((nn) => norm(x.name) === nn || (nn.length >= 4 && norm(x.name).includes(nn)) || (norm(x.name).length >= 4 && nn.includes(norm(x.name)))) }));
  const byNm = cand.filter((c) => c.nm && c.d < 80).sort((a, b) => a.d - b.d)[0];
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
  out[hit.x.cid] = { name: hit.x.name ?? title, relations: [...(prev?.relations ?? []), ...rel], ...(y && !prev ? { completed_year: y } : {}) };
}
writeFileSync(join(ROOT, "data/focus/area-shimbashi-bb.json"), JSON.stringify(out, null, 1) + "\n");
writeFileSync(join(ROOT, "data/focus/area-shimbashi-bb-miss.json"), JSON.stringify(miss, null, 1) + "\n");
console.log({ 一覧: ids.size, 範囲内: n, 照合: Object.keys(out).length, 関係: Object.values(out).reduce((s, b) => s + b.relations.length, 0), 未照合: miss.length });
