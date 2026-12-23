/**
 * 建物ID（"way/123"）→ 名前と位置。建物リンク（#/sel/…）を開いたとき、その地域の会社データが届くのを待たずに地図を動かすため（2026-12-22）
 * data/places/<番号>.json は、公開のときに scripts/hints/build-places.ts が作る。開発サーバーには無いので、そのときは null（会社データが届いてから動く）
 */
import { useEffect, useState } from "react";
import { versioned } from "./dataVersion";
import { hintBucket } from "../domain/hintBucket";

export const PLACE_BUCKETS = 256;
export const placeBucket = (cid: string) => hintBucket(cid) % PLACE_BUCKETS;
/** [名前, 経度, 緯度, 高さ, 階数, 種別]。高さから後ろは地図の形（OSM）に付いているタグで、無いことがある（2026-12-23） */
export type PlaceRow = [string | null, number, number, (number | null)?, (number | null)?, (string | null)?];
export interface BuildingPlace {
  name: string | null;
  lng: number;
  lat: number;
  height: number | null;
  levels: number | null;
  building: string | null;
}

const cache = new Map<number, Promise<Record<string, PlaceRow>>>();
export async function loadBuildingPlace(cid: string): Promise<BuildingPlace | null> {
  const key = cid.replace(/^osm:/, "");
  const n = placeBucket(key);
  let p = cache.get(n);
  if (!p) {
    p = fetch(versioned(`${import.meta.env.BASE_URL}data/places/${n}.json`)).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json() as Promise<Record<string, PlaceRow>>;
    });
    p.catch(() => cache.delete(n)); // 失敗は覚えない（次に開いたときにもう一度読む）
    cache.set(n, p);
  }
  const row = await p.then((m) => m[key], () => undefined);
  return row ? { name: row[0], lng: row[1], lat: row[2], height: row[3] ?? null, levels: row[4] ?? null, building: row[5] ?? null } : null;
}

/** 読み込み中は undefined、データに無ければ null */
export function useBuildingPlace(cid: string | null | undefined): BuildingPlace | null | undefined {
  const [state, setState] = useState<{ cid: string; place: BuildingPlace | null } | null>(null);
  useEffect(() => {
    if (!cid) return;
    let alive = true;
    void loadBuildingPlace(cid).then((place) => alive && setState({ cid, place }));
    return () => {
      alive = false;
    };
  }, [cid]);
  return cid && state?.cid === cid ? state.place : undefined;
}
