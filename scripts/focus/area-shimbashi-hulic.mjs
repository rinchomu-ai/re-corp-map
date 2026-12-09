/**
 * ヒューリックの賃貸物件ページ（office / commercial / hotel / bank / asset / senior）から新橋地区の住所の物件を拾い、
 * 国土地理院ジオコーダで座標にして新橋の建物一覧と照合する（名前一致120m以内、または60m以内・地上階数±1）→ 所有（owner）
 *   node scripts/focus/area-shimbashi-hulic.mjs [キャッシュdir]
 * 出力: data/focus/area-shimbashi-hulic.json（pending 追加形式）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const CACHE = process.argv[2] ?? join(process.env.TEMP ?? "/tmp", "hulic-cache");
mkdirSync(CACHE, { recursive: true });
const get = async (u) => {
  const f = join(CACHE, u.replace(/[^\w.]/g, "_").slice(-150));
  if (existsSync(f)) return readFileSync(f, "utf8");
  const t = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  writeFileSync(f, t);
  await new Promise((s) => setTimeout(s, 250));
  return t;
};
const AREA = /港区(東新橋|新橋|西新橋|虎ノ門1)|千代田区内幸町|中央区銀座[5678]|中央区築地5/;
const B = "https://www.hulic.co.jp/business/rent/";
const ids = new Set();
for (const cat of ["office", "commercial", "hotel", "bank", "asset", "senior"])
  for (let p = 1; p < 60; p++) {
    const h = await get(`${B}${cat}?page=${p}`);
    const before = ids.size;
    for (const m of h.matchAll(new RegExp(`rent/${cat}/(\\d+)`, "g"))) ids.add(`${cat}/${m[1]}`);
    if (ids.size === before) break;
  }
const rows = JSON.parse(readFileSync(join(ROOT, "data/focus/area-shimbashi-gaps.json"), "utf8"));
const norm = (s) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[\s・\-ー‐&()（）「」]/g, "").replace(/ビルディング/g, "ビル");
const dist = (a, b) => Math.hypot((a[0] - b[0]) * 90500, (a[1] - b[1]) * 111000);
const out = {}, miss = [];
let n = 0;
for (const id of ids) {
  const u = B + id;
  const h = await get(u);
  const t = h.replace(/<[^>]*>/g, "\n").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
  const addr = t.match(/\n\s*住所\s*\n\s*([^\n]+)/)?.[1]?.trim().normalize("NFKC").replace(/[－−‐]/g, "-");
  if (!addr || !AREA.test(addr)) continue;
  n++;
  const name = (h.match(/<title>([^<|｜：]+)/)?.[1] ?? "").trim();
  const fl = Number(t.match(/地上(\d+)階/)?.[1]);
  const done = t.match(/\n\s*竣工\s*\n\s*([^\n]+)/)?.[1]?.trim();
  const q = addr.split(/\s/)[0];
  const gf = join(CACHE, "gsi_" + q.replace(/[^\w぀-鿿-]/g, "_"));
  const pt = existsSync(gf) ? JSON.parse(readFileSync(gf, "utf8")) : await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + encodeURIComponent(q)).then((r) => r.json()).then((j) => j[0]?.geometry?.coordinates ?? null).catch(() => null);
  writeFileSync(gf, JSON.stringify(pt));
  if (!pt) { miss.push({ name, addr }); continue; }
  const cand = rows.map((x) => ({ x, d: dist(pt, [x.lng, x.lat]), nm: x.name && norm(name).length >= 4 && (norm(x.name).includes(norm(name)) || norm(name).includes(norm(x.name))) }));
  const byNm = cand.filter((c) => c.nm && c.d < 120).sort((a, b) => a.d - b.d)[0];
  const byFl = fl ? cand.filter((c) => c.d < 60 && c.x.levels && Math.abs(c.x.levels - fl) <= 1).sort((a, b) => a.d - b.d) : [];
  const exact = byFl.filter((c) => c.x.levels === fl);
  const hit = byNm ?? (byFl.length === 1 ? byFl[0] : exact.length === 1 ? exact[0] : null);
  if (!hit) { miss.push({ name, addr, fl, cand: byFl.length }); continue; }
  const how = byNm ? `名前一致・${Math.round(hit.d)}m` : `住所から${Math.round(hit.d)}m・地上${fl}階一致（名前未照合・未確認）`;
  (out[hit.x.cid] ??= { name: hit.x.name ?? name, relations: [] }).relations.push({ role: "owner", company: "ヒューリック", source_url: u, note: `ヒューリック賃貸物件「${name}」（${addr}${done ? `、竣工${done}` : ""}）。照合:${how}` });
  const y = Number(done?.match(/(19|20)\d\d/)?.[0]);
  if (y) out[hit.x.cid].completed_year ??= y;
}
writeFileSync(join(ROOT, "data/focus/area-shimbashi-hulic.json"), JSON.stringify(out, null, 1) + "\n");
console.log({ 物件: ids.size, 地区内: n, 照合: Object.keys(out).length, 未照合: miss.length });
for (const [k, v] of Object.entries(out)) console.log(k, v.name, "<=", v.relations[0].note);
console.log("未照合:", miss.map((m) => `${m.name} ${m.addr} ${m.fl ?? ""}階 候補${m.cand ?? "-"}`).join("\n"));
