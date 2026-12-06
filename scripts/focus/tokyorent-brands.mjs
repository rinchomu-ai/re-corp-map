// TOKYO RENT「ブランドマンションの特集」（https://tokyorent.jp/selection/brand/）のブランドごとの建物を、名前と位置つきで取る。
// 2026-12-06 ユーザー指示「このなかのブランドひとつずつ調べて今何％入っているのか調べて。同時に増やして」。
//   node scripts/focus/tokyorent-brands.mjs  → data/focus/pending/tokyorent-brands.json
// 建物ページ（/search/vacancy/<id>/）の地図の埋め込み（q=緯度,経度）と「住所」を読む。4本ずつ・途中から続けられる
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const BASE = "https://tokyorent.jp";
const OUT = "data/focus/pending/tokyorent-brands.json";
const SLUGS = ["moriliving", "latour", "parkaxis", "parkhabio", "comforia", "residia", "castalia", "homat", "daiichimansions", "sumitomo", "mitsui", "parkhouse", "branz", "proud", "brillia", "morimoto"];
const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { rows: [] };
const geo = new Map(prev.rows.filter((r) => r.lat).map((r) => [r.id, r]));

async function get(u) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(BASE + u, { headers: { "User-Agent": "Mozilla/5.0 (research)" } });
      if (!r.ok) throw new Error(String(r.status));
      return await r.text();
    } catch (e) {
      if (i >= 4) throw e;
      await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
    }
  }
}
const clean = (s) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

const rows = [];
for (const s of SLUGS) {
  const seen = new Set();
  for (let p = 1; p <= 40; p++) {
    const t = await get(`/selection/brand/${s}/` + (p > 1 ? `?page=${p}` : ""));
    let add = 0;
    for (const m of t.matchAll(/<a[^>]+href="\/search\/vacancy\/(\d+)\/"[^>]*>([\s\S]*?)<\/a>/g)) {
      const name = clean(m[2]);
      if (!name || name === "建物・空室一覧" || seen.has(m[1])) continue;
      seen.add(m[1]);
      rows.push({ brand: s, id: m[1], name });
      add++;
    }
    if (!add) break;
  }
  console.log(s, seen.size);
}
let i = 0;
const ids = [...new Set(rows.map((r) => r.id))];
async function worker() {
  while (i < ids.length) {
    const id = ids[i++];
    if (geo.has(id)) continue;
    try {
      const t = await get(`/search/vacancy/${id}/`);
      const m = /q=(3\d\.\d+),(1[234]\d\.\d+)/.exec(t);
      const a = /住所\s*(?:<[^>]+>\s*)*([^<]{4,80})/.exec(t);
      geo.set(id, { lat: m ? +m[1] : null, lng: m ? +m[2] : null, addr: a ? a[1].replace(/\s+/g, "") : null });
    } catch {
      geo.set(id, { lat: null, lng: null, addr: null });
    }
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
const out = rows.map((r) => ({ ...r, ...(geo.get(r.id) ?? {}), id: r.id, brand: r.brand, name: r.name }));
writeFileSync(OUT, JSON.stringify({ source: BASE + "/selection/brand/", at: new Date().toISOString(), rows: out }, null, 1) + "\n");
console.log("建物", out.length, "位置あり", out.filter((r) => r.lat).length);
