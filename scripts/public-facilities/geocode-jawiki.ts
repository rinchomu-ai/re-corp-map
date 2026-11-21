/**
 * ウィキペディア施設記事のうち座標の無いものについて、情報欄の「所在地」を国土地理院 AddressSearch で座標にし、地図の建物に結び付ける
 *   npx tsx scripts/public-facilities/geocode-jawiki.ts
 * data/public-facilities/jawiki-facilities.json を上書き更新する
 * - 記事本文は 50件ずつ取り直す（1.5秒間隔）。所在地の座標化は 1.1秒間隔、結果は %TEMP%/public-facilities/jawiki-geocode-cache.json
 * - 住所からの座標は大まかなので、採用は「同じ名前の OSM 施設が600m以内」「建物名が施設名と近い」「学校で点を含む建物」のどれか
 * 結果はすべて未確認。
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { infoboxFields } from "../lib/infobox";
import { nameSimilarity, TileLocator } from "../lib/locate";

const ROOT = join(import.meta.dirname, "../..");
const WORK = join(process.env.TEMP ?? "/tmp", "public-facilities");
const TILES = process.env.NATIONAL_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
const F = join(ROOT, "data/public-facilities/jawiki-facilities.json");
const CACHE = join(WORK, "jawiki-geocode-cache.json");
const UA = `${process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1"} (low-volume)`;
const TEMPLATE_RE = /\{\{\s*(博物館|Infobox 図書館|図書館|体育館|動物園|水族館|公園|ホール概要|野球場情報ボックス|日本の学校|Infobox 日本の学校|病院|Infobox 病院)\s*[|\n]/;
const SCHOOL = /(小学校|中学校|高等学校|高校|義務教育学校|中等教育学校|特別支援学校|大学|高等専門学校)/;
const PREFIX = /^(東京都|北海道|秋田県|長崎県|長崎市|品川区|世田谷区)?(立)?|^(都|道|府|県|市|区|町|村)立/;
function key(s: string): string {
  let k = s.normalize("NFKC").replace(/[（(【\[].*?[）)】\]]/g, "").replace(/[\s・･\-‐ー－―〜~「」『』]/g, "");
  k = k.replace(PREFIX, "").replace(PREFIX, "");
  return k.length >= 4 ? k : "";
}
const dist = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * 91000, (a[1] - b[1]) * 111000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string): Promise<unknown> {
  for (let a = 1; a <= 6; a++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA } });
      if (res.ok) return await res.json();
      await sleep((Number(res.headers.get("retry-after")) || a * 20) * 1000);
    } catch {
      await sleep(a * 10000);
    }
  }
  return null;
}

function cleanAddr(v: string): string {
  return v
    .replace(/<ref[\s\S]*?<\/ref>|<ref[^>]*\/>/g, "")
    .replace(/<br\s*\/?>[\s\S]*$/i, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\{\{[^}]*\}\}|<[^>]+>|〒?\d{3}-?\d{4}/g, "")
    .replace(/\s+/g, "")
    .trim();
}

type B = { title: string; lng: number | null; lat: number | null; osm_cid: string | null; osm_name?: string | null; review_flags: string[] };
const d = JSON.parse(readFileSync(F, "utf8")) as { buildings: B[] };
const targets = d.buildings.filter((b) => b.review_flags.some((f) => f.includes("位置を特定できず")));
console.error("対象", targets.length);
const cache = (existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {}) as Record<string, [number, number] | null>;
const db = new DatabaseSync(join(WORK, "osm-names.sqlite"), { readOnly: true });
const byKey = db.prepare("select lon, lat, name from names where key = ?");
const tiles = await TileLocator.open(TILES);
const st = { target: targets.length, address: 0, geocoded: 0, osm_name: 0, near_name: 0, school: 0, still: 0 };
for (let i = 0; i < targets.length; i += 50) {
  const batch = targets.slice(i, i + 50);
  const j = (await get(
    `https://ja.wikipedia.org/w/api.php?format=json&formatversion=2&action=query&prop=revisions&rvprop=content&rvslots=main&redirects=1&titles=${encodeURIComponent(batch.map((b) => b.title).join("|"))}`,
  )) as { query?: { pages: { title: string; revisions?: { slots: { main: { content: string } } }[] }[]; redirects?: { from: string; to: string }[] } } | null;
  await sleep(1500);
  const text = new Map<string, string>();
  for (const p of j?.query?.pages ?? []) if (p.revisions) text.set(p.title, p.revisions[0].slots.main.content);
  for (const r of j?.query?.redirects ?? []) if (text.has(r.to)) text.set(r.from, text.get(r.to)!);
  for (const b of batch) {
    const t = text.get(b.title);
    const f = t ? infoboxFields(t, TEMPLATE_RE) : new Map<string, string>();
    const raw = f.get("所在地") ?? f.get("住所") ?? f.get("所在");
    const addr = raw ? cleanAddr(raw) : "";
    if (!addr || !/[都道府県市区町村]/.test(addr)) {
      st.still++;
      continue;
    }
    st.address++;
    if (!(addr in cache)) {
      const g = (await get(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(addr)}`)) as { geometry: { coordinates: [number, number] } }[] | null;
      cache[addr] = g?.[0]?.geometry.coordinates ?? null;
      await sleep(1100);
    }
    const pt = cache[addr];
    if (!pt) {
      st.still++;
      continue;
    }
    st.geocoded++;
    const title = b.title.replace(/\s*\(.*\)$/, "");
    let hit: { cid: string; name: string | null; why: string } | null = null;
    const k = key(title);
    if (k) {
      const cands = (byKey.all(k) as { lon: number; lat: number }[]).map((r) => ({ ...r, d: dist([r.lon, r.lat], pt) })).filter((r) => r.d <= 600).sort((x, y) => x.d - y.d);
      for (const c of cands.slice(0, 3)) {
        const tb = await tiles.at(c.lon, c.lat);
        if (tb && (tb.exact || (tb.name && nameSimilarity(title, tb.name) >= 0.5))) {
          hit = { cid: tb.cid, name: tb.name, why: `所在地の住所から約${Math.round(c.d)}mの同じ名前の OSM 施設` };
          st.osm_name++;
          break;
        }
      }
    }
    if (!hit) {
      const tb = await tiles.at(pt[0], pt[1]);
      if (tb?.name && nameSimilarity(title, tb.name) >= 0.5) {
        hit = { cid: tb.cid, name: tb.name, why: "所在地の住所の位置の建物の名前が一致" };
        st.near_name++;
      } else if (tb?.exact && SCHOOL.test(title) && !tb.name) {
        hit = { cid: tb.cid, name: null, why: "所在地の住所の位置の建物（学校）" };
        st.school++;
      }
    }
    b.lng = pt[0];
    b.lat = pt[1];
    if (!hit) {
      st.still++;
      b.review_flags = [...b.review_flags.filter((x) => !x.includes("位置を特定できず")), "所在地の住所から位置を付けたが、地図の建物を特定できず"];
      continue;
    }
    b.osm_cid = hit.cid;
    b.osm_name = hit.name;
    b.review_flags = [...b.review_flags.filter((x) => !x.includes("位置を特定できず")), `位置を見直して対応付け（${hit.why}）`];
  }
  if ((i / 50) % 10 === 0) {
    console.error(i + 50, st);
    writeFileSync(CACHE, JSON.stringify(cache));
  }
}
await tiles.close();
writeFileSync(CACHE, JSON.stringify(cache));
writeFileSync(F, JSON.stringify(d, null, 1));
console.log(st);
