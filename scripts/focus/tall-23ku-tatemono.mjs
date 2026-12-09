/**
 * 建物記録（tatemonokiroku.com / tatemono-rec.com、Blogger）の全記事を取り、
 * 東京23区の高さ50m以上の未確認の建物（tall-23ku-gaps.json）について 建築主・設計者・施工者・管理 を拾って、名前と住所の座標で照合する
 *   node scripts/focus/tall-23ku-tatemono.mjs [キャッシュdir]
 * 出力: data/focus/pending/tall-23ku-tatemono.json（照合できたもの: pending 追加形式）と、照合できなかった記事一覧（標準出力）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const CACHE = process.argv[2] ?? join(process.env.TEMP ?? "/tmp", "tatemono-cache");
mkdirSync(CACHE, { recursive: true });
const SITES = ["www.tatemonokiroku.com", "www.tatemono-rec.com"];
const strip = (h) => h.replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "\n").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\n+/g, "\n");
async function all(site) {
  const f = join(CACHE, site + ".json");
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  const out = [];
  for (let i = 1; ; i += 150) {
    const pf = join(CACHE, `${site}-${i}.json`);
    if (existsSync(pf)) { const c = JSON.parse(readFileSync(pf, "utf8")); out.push(...c); if (c.length < 150) break; continue; }
    let r;
    try { r = await fetch(`http://${site}/feeds/posts/default?alt=json&max-results=150&start-index=${i}`, { headers: { "user-agent": "Mozilla/5.0" } }); } catch (e) { console.error(site, i, e.message); break; }
    if (!r.ok) { console.error(site, i, r.status); break; }
    const j = await r.json();
    const es = j.feed.entry ?? [];
    const page = es.map((e) => ({ title: e.title.$t, url: e.link.find((l) => l.rel === "alternate")?.href, text: strip(e.content?.$t ?? "").split("【入居テナント】")[0] }));
    writeFileSync(pf, JSON.stringify(page)); out.push(...page);
    if (0) for (const e of es) out.push({ title: e.title.$t, url: e.link.find((l) => l.rel === "alternate")?.href, text: strip(e.content?.$t ?? "").split("【入居テナント】")[0] });
    process.stderr.write(`${site} ${out.length}\r`);
    if (es.length < 150) break;
    await new Promise((s) => setTimeout(s, 500));
  }
  writeFileSync(f, JSON.stringify(out));
  return out;
}
const AREA = /(千代田|中央|港|新宿|文京|台東|墨田|江東|品川|目黒|大田|世田谷|渋谷|中野|杉並|豊島|北|荒川|板橋|練馬|足立|葛飾|江戸川)区/;
const lbl = (k) => [...k].map((c) => (/[぀-鿿]/.test(c) ? c + "[ 　]*" : c)).join("");
const field = (t, k) => t.match(new RegExp(`(?:^|\n)[ 　]*(?:${k.split("|").map(lbl).join("|")})[ 　]*[／/:：][ 　]*([^\n]+)`))?.[1]?.trim() ?? null;
const clean = (s0) => {
  s0 = s0.replace(/[)）]+$/, "");
  let s = s0.normalize("NFKC").replace(/^[)）]+|[)）]+$/g, "");
  const now = s.match(/[(（]現[:：]?\s*([^)）]+)[)）]?/)?.[1];
  if (now) s = now;
  s = s.replace(/[(（][^)）]*[)）]?/g, "").replace(/株式会社|有限会社|合同会社|一般社団法人|社団法人|財団法人|公益|\(株\)|一級建築士事務所|建設工事共同企業体|建設工事共同体|共同企業体|JV|東京本店|東京支店|東京建築支店|首都圏支店|東京支社|本店|[ 　]+.*$/g, "").trim();
  return ({ 鹿島: "鹿島建設", 竹中: "竹中工務店", 大林: "大林組", 清水: "清水建設", 大成: "大成建設", 戸田: "戸田建設", 安藤: "安藤ハザマ", 間: "安藤ハザマ", 東海興業: "東海興業" })[s] ?? s;
};
const norm = (s) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[\s・\-ー‐()（）「」]/g, "").replace(/ビルディング/g, "ビル").replace(/building|bldg\.?/g, "ビル");
const rows = JSON.parse(readFileSync(join(ROOT, process.env.GAPS ?? "data/focus/pending/tall-23ku-gaps.json"), "utf8")).buildings;
const byName = new Map(rows.filter((r) => r.name).map((r) => [norm(r.name), r]));
const recs = [];
for (const s of SITES) for (const p of await all(s)) {
  const addr = field(p.text, "所在地");
  if (!addr || !AREA.test(addr)) continue;
  recs.push({ text: p.text, name: field(p.text, "名称") ?? p.title, addr, url: p.url, done: field(p.text, "竣工|竣工年月"), owner: field(p.text, "建築主|事業主|発注者"), designer: field(p.text, "設計者|設計会社|設計"), gc: field(p.text, "施工者|施工会社|施工"), pm: field(p.text, "管理会社|管理"), oldnames: field(p.text, "旧名称|旧称") });
}
// 照合：①名前（別名・旧名を含む）が一致 ②国土地理院ジオコーダで住所を座標にし、60m以内で階数が合う建物（名前の部分一致があれば120m以内）
const GEO = join(CACHE, "gsi-geocode.json");
const geo = existsSync(GEO) ? JSON.parse(readFileSync(GEO, "utf8")) : {};
async function geocode(addr) {
  const q = addr.replace(/〒S+s*/, "").split(/[、（(]/)[0].trim();
  if (q in geo) return geo[q];
  const r = await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + encodeURIComponent(q)).then((x) => x.json()).catch(() => []);
  geo[q] = r[0]?.geometry?.coordinates ?? null;
  await new Promise((s) => setTimeout(s, 200));
  return geo[q];
}
const distM = (a, b) => Math.hypot((a[0] - b[0]) * 111000 * Math.cos((35.66 * Math.PI) / 180), (a[1] - b[1]) * 111000);
const out = {}, miss = [];
for (const r of recs) {
  const aliases = [r.name, ...r.name.split(/[（）()／]/), ...(r.oldnames ?? "").split(/[、,／]/)].map((x) => norm(x.replace(/^旧[称：:]*/, ""))).filter((x) => x.length >= 3);
  let row = aliases.map((n) => byName.get(n)).find(Boolean), how = "名前一致";
  if (!row) {
    const pt = await geocode(r.addr);
    const fl = Number(r.text?.match(/地上(\d+)階/)?.[1] ?? field(r.text ?? "", "階数")?.match(/地上(\d+)/)?.[1]);
    if (pt) {
      const near = rows.map((x) => ({ x, d: distM(pt, [x.lng, x.lat]), nm: x.name && aliases.some((n) => n.length >= 4 && (norm(x.name).includes(n) || (norm(x.name).length >= 4 && n.includes(norm(x.name))))) }));
      const byNm = near.filter((c) => c.nm && c.d < 120).sort((a, b) => a.d - b.d)[0];
      const byFl = fl ? near.filter((c) => c.d < 60 && c.x.levels && Math.abs(c.x.levels - fl) <= 1).sort((a, b) => a.d - b.d) : [];
      if (byNm) { row = byNm.x; how = `名前部分一致・住所から${Math.round(byNm.d)}m`; }
      else if (byFl.length === 1 || (byFl.length > 1 && byFl[0].x.levels === fl && byFl[1].x.levels !== fl)) { row = byFl[0].x; how = `住所から${Math.round(byFl[0].d)}m・地上${fl}階が一致（名前未照合・未確認）`; }
    }
  }
  if (!row) { miss.push(r); continue; }
  const rel = [];
  const note = `${r.name}（${r.addr.replace(/〒S+s*/, "")}${r.done ? `、竣工${r.done}` : ""}）建物記録。照合:${how}`;
  const split = (v) => v.split(/[、,]|(?<![ァ-ヶー])・|・(?![ァ-ヶー])|共同企業体|JV/).map(clean).filter((c) => c && c.length >= 2);
  if (r.gc) for (const c of split(r.gc)) rel.push({ role: "general_contractor", company: c, source_url: r.url, note: `施工者 ${r.gc}。${note}` });
  if (r.designer) for (const c of split(r.designer)) rel.push({ role: "designer", company: c.replace(/設計$/, (m) => (/清水建設設計$/.test(c) ? "" : m)), source_url: r.url, note: `設計者 ${r.designer}。${note}` });
  if (r.owner) for (const c of split(r.owner)) rel.push({ role: "developer", company: c, source_url: r.url, note: `建築主 ${r.owner}。${note}` });
  if (r.pm) rel.push({ role: "property_manager", company: clean(r.pm), source_url: r.url, note: `管理 ${r.pm}。${note}` });
  const y = Number(r.done?.match(/(19|20)\d\d/)?.[0]);
  const prev = out[row.cid];
  if (rel.length) out[row.cid] = { name: row.name, relations: [...(prev?.relations ?? []), ...rel.filter((x) => x.company)], unknown: [], ...(y && !prev ? { completed_year: y } : {}) };
}
writeFileSync(GEO, JSON.stringify(geo));
writeFileSync(join(ROOT, process.env.OUT ?? "data/focus/pending/tall-23ku-tatemono.json"), JSON.stringify(out, null, 1) + "\n");
writeFileSync(join(process.env.TEMP ?? "/tmp", "tall-23ku-tatemono-miss.json"), JSON.stringify(miss, null, 1));
console.log({ 地区内の記事: recs.length, 照合: Object.keys(out).length, 関係: Object.values(out).reduce((s, b) => s + b.relations.length, 0), 未照合: miss.length });
