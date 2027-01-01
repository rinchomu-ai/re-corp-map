/**
 * 住所 → 座標 → 地図の建物（全国タイル）を特定する共通処理
 *
 * - 住所検索：国土地理院 AddressSearch（無料・キー不要）。1秒に1回まで、結果はファイルにキャッシュ
 * - 建物特定：全国建物タイル（PMTiles）の z14 タイルを読み、座標を含む建物を探す
 * - 名前照合：物件名と OSM の建物名が近いかで確度を付ける（自動で確定はしない）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { PMTiles, type Source } from "pmtiles";
import { VectorTile, type VectorTileLayer } from "@mapbox/vector-tile";
import Pbf from "pbf";

const UA = process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1";

// ---------- 住所検索 ----------
export class Geocoder {
  private cache: Record<string, [number, number] | null>;
  private last = 0;
  constructor(private cacheFile: string) {
    this.cache = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};
  }
  async locate(address: string): Promise<[number, number] | null> {
    const key = normalizeAddress(address);
    if (!key) return null;
    if (key in this.cache) return this.cache[key];
    const wait = this.last + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.last = Date.now();
    try {
      const res = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(key)}`, { headers: { "User-Agent": UA } });
      const j = res.ok ? ((await res.json()) as { geometry: { coordinates: [number, number] }; properties: { title: string } }[]) : [];
      // 番地まで一致した候補だけ採用（町名止まりの結果は建物を特定できない）
      const hit = j.find((h) => /\d/.test(h.properties.title.normalize("NFKC").replace(/^.*?[都道府県]/, "").replace(/[一二三四五六七八九十]+丁目/, "")));
      this.cache[key] = hit ? hit.geometry.coordinates : null;
    } catch {
      return null; // 通信エラーはキャッシュしない
    }
    return this.cache[key];
  }
  save() {
    writeFileSync(this.cacheFile, JSON.stringify(this.cache) + "\n");
  }
}

export function normalizeAddress(a: string): string {
  return a
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/[（(].*?[)）]/g, "") // 括弧書き（地番表示等）
    .replace(/(住居表示|地番)[:：]?/g, "")
    .split(/[、,]/)[0]
    .slice(0, 60);
}

// ---------- 全国タイルの建物特定 ----------
export interface TileBuilding {
  cid: string;
  name: string | null;
  wikidata: string | null;
  building?: string | null;
  levels?: number | null;
  height?: number | null;
}

export class TileLocator {
  private pm!: PMTiles;
  private fh!: FileHandle;
  private cache = new Map<string, VectorTileLayer | null>();
  private constructor() {}
  static async open(file: string) {
    const t = new TileLocator();
    t.fh = await open(file, "r");
    const source: Source = {
      getKey: () => file,
      getBytes: async (offset, length) => {
        const buf = Buffer.alloc(length);
        await t.fh.read(buf, 0, length, offset);
        return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) };
      },
    };
    t.pm = new PMTiles(source);
    return t;
  }
  private async layer(x: number, y: number) {
    const k = `${x}/${y}`;
    if (!this.cache.has(k)) {
      if (this.cache.size > 3000) this.cache.clear();
      const r = await this.pm.getZxy(14, x, y);
      this.cache.set(k, r ? (new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building ?? null) : null);
    }
    return this.cache.get(k)!;
  }
  /** 座標を含む建物。なければ半径 r（タイル座標単位, 4096=1タイル）以内で最も近い建物 */
  async at(lng: number, lat: number, nearPx = 40): Promise<(TileBuilding & { exact: boolean }) | null> {
    const n = 2 ** 14;
    const fx = ((lng + 180) / 360) * n;
    const rad = (lat * Math.PI) / 180;
    const fy = ((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n;
    const tx = Math.floor(fx);
    const ty = Math.floor(fy);
    const L = await this.layer(tx, ty);
    if (!L) return null;
    const px = (fx - tx) * L.extent;
    const py = (fy - ty) * L.extent;
    let best: { d: number; i: number } | null = null;
    for (let i = 0; i < L.length; i++) {
      const f = L.feature(i);
      const rings = f.loadGeometry();
      if (inRings(px, py, rings)) return { ...props(f.properties), exact: true };
      for (const ring of rings)
        for (const p of ring) {
          const d = Math.hypot(p.x - px, p.y - py);
          if (d < nearPx && (!best || d < best.d)) best = { d, i };
        }
    }
    return best ? { ...props(L.feature(best.i).properties), exact: false } : null;
  }
  /** 座標の近く（半径 r タイル座標単位。z14 で 1 ≒ 0.6m）の建物を、近い順に全部（隣のタイルも見る） */
  async near(lng: number, lat: number, r = 150): Promise<(TileBuilding & { d: number; area: number })[]> {
    const n = 2 ** 14;
    const fx = ((lng + 180) / 360) * n;
    const rad = (lat * Math.PI) / 180;
    const fy = ((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n;
    const out = new Map<string, TileBuilding & { d: number; area: number }>();
    const mpu = (40075016.7 * Math.cos(rad)) / n / 4096; // タイルの1目盛りの長さ（m、約0.5m）。d は目盛り、area は㎡
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const tx = Math.floor(fx) + dx, ty = Math.floor(fy) + dy;
        const L = await this.layer(tx, ty);
        if (!L) continue;
        const px = (fx - tx) * L.extent, py = (fy - ty) * L.extent;
        for (let i = 0; i < L.length; i++) {
          const f = L.feature(i);
          const rings = f.loadGeometry();
          let d = inRings(px, py, rings) ? 0 : Infinity;
          if (d) for (const ring of rings) for (const p of ring) d = Math.min(d, Math.hypot(p.x - px, p.y - py));
          if (d > r) continue;
          const b = props(f.properties);
          const area = Math.abs(rings.reduce((t, r0) => t + r0.reduce((a, p, k) => { const q = r0[(k + 1) % r0.length]; return a + p.x * q.y - q.x * p.y; }, 0) / 2, 0)) * mpu * mpu;
          const cur = out.get(b.cid); // タイルの境で切れた建物は、広いほうの面積を使う
          if (!cur || d < cur.d) out.set(b.cid, { ...b, d, area: Math.max(area, cur?.area ?? 0) });
          else cur.area = Math.max(cur.area, area);
        }
      }
    return [...out.values()].sort((a, b) => a.d - b.d);
  }
  async close() {
    await this.fh.close();
  }
}

function props(p: Record<string, unknown>): TileBuilding {
  return {
    cid: String(p.cid),
    name: (p.name as string) ?? null,
    wikidata: (p.wikidata as string) ?? null,
    building: typeof p.building === "string" ? p.building : null,
    levels: typeof p.levels === "number" ? p.levels : null,
    height: typeof p.height === "number" ? p.height : null,
  };
}

function inRings(px: number, py: number, rings: { x: number; y: number }[][]) {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  return inside;
}

// ---------- 名前の近さ ----------
export function normName(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s・･\-‐－ー—()（）「」『』"'、。.]/g, "")
    .replace(/ビルディング/g, "ビル")
    .replace(/building|bldg/g, "ビル");
}

/** 0〜1。共通部分文字列の長さ／短い方の長さ（短い名前の取り違えを避けるため2文字未満は0） */
export function nameSimilarity(a: string | null, b: string | null): number {
  if (!a || !b) return 0;
  const x = normName(a);
  const y = normName(b);
  if (x.length < 2 || y.length < 2) return 0;
  if (x.includes(y) || y.includes(x)) return 1;
  let best = 0;
  for (let i = 0; i < x.length; i++)
    for (let j = 0; j < y.length; j++) {
      let k = 0;
      while (x[i + k] && x[i + k] === y[j + k]) k++;
      best = Math.max(best, k);
    }
  return best / Math.min(x.length, y.length);
}
