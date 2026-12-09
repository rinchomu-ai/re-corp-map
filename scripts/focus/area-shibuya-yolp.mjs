/**
 * 渋谷の「名前なし／〇〇が入る建物」の高い建物について、YOLP ローカルサーチで座標の近く（40m以内）の
 * 建物名（〜ビル・タワー・マンション等）と住所を引き、候補名を一覧にする（調査の手がかり用。pending には書かない）
 *   node scripts/focus/area-shibuya-yolp.mjs <unnamed.json> <出力.json>
 * アプリケーションID は ../re-corp-map-work/office-gc/yahoo-appid.txt。アクセスは1.1秒以上空ける
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const APPID = readFileSync(join(ROOT, "..", "re-corp-map-work", "office-gc", "yahoo-appid.txt"), "utf8").trim();
const [inp, outp] = process.argv.slice(2);
const rows = JSON.parse(readFileSync(inp, "utf8"));
const out = existsSync(outp) ? JSON.parse(readFileSync(outp, "utf8")) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BLD = /ビル|ビルヂング|ビルディング|タワー|マンション|ハイツ|レジデンス|コート|会館|ハウス|プラザ|スクエア|ヒルズ|テラス|building|bldg/i;
const dist = (a, b, c, d) => Math.hypot((a - c) * 111000, (b - d) * 91000);
for (const r of rows) {
  if (out[r.cid]) continue;
  const u = `https://map.yahooapis.jp/search/local/V1/localSearch?appid=${APPID}&lat=${r.lat}&lon=${r.lng}&dist=0.04&sort=dist&results=30&output=json&detail=standard`;
  let js;
  try { js = await (await fetch(u)).json(); } catch (e) { console.error(r.cid, e.message); await sleep(3000); continue; }
  const feats = js.Feature ?? [];
  const names = new Map();
  for (const f of feats) {
    const [lon, lat] = f.Geometry.Coordinates.split(",").map(Number);
    const d = Math.round(dist(lat, lon, r.lat, r.lng));
    const addr = f.Property?.Address ?? "";
    const bld = f.Property?.Building?.[0]?.Name ?? f.Property?.Detail?.BuildingName ?? null; // テナントの入るビル名
    // 住所の番地の後ろに付くビル名（例「渋谷1-24-4 川昌渋谷ビル1F」）
    const tail = addr.normalize("NFKC").replace(/^.*?\d+(?:[-‐−ー]\d+)+\s*/, "").replace(/\s*(?:B?\d+[FＦ階].*|地下.*)$/i, "").trim();
    for (const n of [bld, tail || null, f.Name]) if (n && BLD.test(n) && n.length < 30) { const c = names.get(n); if (c) c.n++; else names.set(n, { d, addr, n: 1 }); }
  }
  out[r.cid] = { levels: r.levels, height: r.height, osm: r.name, cands: [...names].map(([n, v]) => ({ name: n, ...v })).sort((a, b) => a.d - b.d).slice(0, 6), addrs: [...new Set(feats.map((f) => f.Property?.Address).filter(Boolean))].slice(0, 4) };
  writeFileSync(outp, JSON.stringify(out, null, 1));
  await sleep(1150);
}
console.log("件数", Object.keys(out).length);
