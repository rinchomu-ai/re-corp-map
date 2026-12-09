/**
 * ル・グラシエルビルディング株式会社の自社ビル一覧（le-gratte-ciel.com/company_own_building/）を取り、
 * 所在地を国土地理院ジオコーダで座標にして、新橋の建物一覧（60m以内・階数±1）と照合する → 所有（owner）
 *   node scripts/focus/area-shimbashi-lgc.mjs [キャッシュdir]
 * 出力: data/focus/area-shimbashi-lgc.json（pending 追加形式）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const CACHE = process.argv[2] ?? join(process.env.TEMP ?? "/tmp", "lgc-cache");
mkdirSync(CACHE, { recursive: true });
const get = async (u) => {
  const f = join(CACHE, u.replace(/[^\w.]/g, "_").slice(-120));
  if (existsSync(f)) return readFileSync(f, "utf8");
  const t = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  writeFileSync(f, t);
  await new Promise((s) => setTimeout(s, 300));
  return t;
};
const BASE = "https://le-gratte-ciel.com/company_own_building/";
const links = new Set();
for (let p = 1; p < 20; p++) {
  const h = await get(p === 1 ? BASE : `${BASE}page/${p}/`);
  const before = links.size;
  for (const m of h.matchAll(/href="(https:\/\/le-gratte-ciel\.com\/company_own_building\/[^"#?]+\/)"/g)) if (!/\/page\/\d+\/$/.test(m[1]) && m[1] !== BASE) links.add(m[1]);
  if (links.size === before) break;
}
const rows = JSON.parse(readFileSync(join(ROOT, "data/focus/area-shimbashi-gaps.json"), "utf8"));
const dist = (a, b) => Math.hypot((a[0] - b[0]) * 90500, (a[1] - b[1]) * 111000);
const out = {}, miss = [];
for (const u of links) {
  const t = (await get(u)).replace(/<[^>]*>/g, "\n").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
  const addr = t.match(/\n\s*所在地\s*\n\s*([^\n]+)/)?.[1]?.trim();
  const fl = Number(t.match(/\n\s*階建\s*\n\s*(\d+)階/)?.[1]);
  const name = decodeURIComponent(u.replace(BASE, "").replace(/\/$/, "")).replace(/^bldg-/, "ル・グラシエルBLDG.");
  if (!addr) continue;
  const q = addr.replace(/丁目|番地?/g, "-").replace(/号$/, "").replace(/-$/, "");
  const gf = join(CACHE, "gsi_" + q.replace(/[^\w぀-鿿-]/g, "_"));
  const pt = existsSync(gf) ? JSON.parse(readFileSync(gf, "utf8")) : await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + encodeURIComponent(q)).then((r) => r.json()).then((j) => j[0]?.geometry?.coordinates ?? null).catch(() => null);
  writeFileSync(gf, JSON.stringify(pt));
  if (!pt) { miss.push({ u, addr }); continue; }
  const c = rows.map((x) => ({ x, d: dist(pt, [x.lng, x.lat]) })).filter((c) => c.d < 60 && fl && c.x.levels && Math.abs(c.x.levels - fl) <= 1).sort((a, b) => a.d - b.d);
  const ok = c.length === 1 || (c.length > 1 && c[0].x.levels === fl && c.filter((z) => z.x.levels === fl).length === 1) ? c.find((z) => c.length === 1 || z.x.levels === fl) : null;
  if (!ok) { miss.push({ u, addr, fl, cand: c.length }); continue; }
  (out[ok.x.cid] ??= { name: ok.x.name ?? name, relations: [] }).relations.push({ role: "owner", company: "ル・グラシエルビルディング", source_url: u, note: `自社ビル一覧「${name}」（${addr}、${fl}階建て）。住所から${Math.round(ok.d)}m・階数一致で照合（未確認）` });
}
writeFileSync(join(ROOT, "data/focus/area-shimbashi-lgc.json"), JSON.stringify(out, null, 1) + "\n");
console.log({ 自社ビル: links.size, 照合: Object.keys(out).length, 未照合: miss.length });
console.log(miss.slice(0, 50).map((m) => `${m.addr} ${m.fl ?? ""}階 候補${m.cand ?? "-"}`).join("\n"));
