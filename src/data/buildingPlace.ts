/**
 * 建物ID（"way/123"）→ 名前と位置。建物リンク（#/sel/…）を開いたとき、その地域の会社データが届くのを待たずに地図を動かすため（2026-12-22）
 * data/places/<番号>.json は、公開のときに scripts/hints/build-places.ts が作る。開発サーバーには無いので、そのときは null（会社データが届いてから動く）
 */
import { useCallback, useEffect, useState } from "react";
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
const failedOnce = new Set<number>();

/** データに無ければ null。読めなかったとき（通信の失敗など）は例外にする。「無い」と混ぜない（2027-01-02） */
export async function fetchBuildingPlace(cid: string): Promise<BuildingPlace | null> {
  const key = cid.replace(/^osm:/, "");
  const n = placeBucket(key);
  let p = cache.get(n);
  if (!p) {
    // 読み直しでは、ブラウザが覚えている失敗の応答（404 も1時間覚える）を使わない
    p = fetch(versioned(`${import.meta.env.BASE_URL}data/places/${n}.json`), failedOnce.has(n) ? { cache: "reload" } : undefined).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json() as Promise<Record<string, PlaceRow>>;
    });
    cache.set(n, p);
    // 失敗は覚えない（次はもう一度読む）
    p.then(
      () => failedOnce.delete(n),
      () => {
        failedOnce.add(n);
        cache.delete(n);
      },
    );
  }
  const row = (await p)[key];
  return row ? { name: row[0], lng: row[1], lat: row[2], height: row[3] ?? null, levels: row[4] ?? null, building: row[5] ?? null } : null;
}

/** 位置があれば使う、という所向け。データに無いときも、読めなかったときも null */
export const loadBuildingPlace = (cid: string): Promise<BuildingPlace | null> => fetchBuildingPlace(cid).catch(() => null);

/** loading＝読み込み中（自動の読み直し中も）、failed＝読めなかった、none＝データに無い、found＝あった */
export type PlaceStatus = "loading" | "failed" | "none" | "found";
/** 読めなかったとき、この間隔（ミリ秒）で自動で読み直す。全部だめなら failed にする */
const RETRY_MS = [1000, 3000];

export function useBuildingPlaceState(cid: string | null | undefined): { status: PlaceStatus; place: BuildingPlace | null; retry: () => void } {
  const [state, setState] = useState<{ cid: string; status: PlaceStatus; place: BuildingPlace | null } | null>(null);
  const [round, setRound] = useState(0);
  const retry = useCallback(() => {
    setState(null);
    setRound((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!cid) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = (attempt: number): void =>
      void fetchBuildingPlace(cid).then(
        (place) => alive && setState({ cid, status: place ? "found" : "none", place }),
        () => {
          if (!alive) return;
          if (attempt < RETRY_MS.length) timer = setTimeout(() => go(attempt + 1), RETRY_MS[attempt]);
          else setState({ cid, status: "failed", place: null });
        },
      );
    go(0);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [cid, round]);
  const now = cid && state?.cid === cid ? state : null;
  const failed = now?.status === "failed";
  // 読めなかったあと、通信が戻った・画面に戻ってきたら、自動でもう一度読む
  useEffect(() => {
    if (!failed) return;
    const onVisible = () => document.visibilityState === "visible" && retry();
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [failed, retry]);
  return { status: now?.status ?? "loading", place: now?.place ?? null, retry };
}

/** 読み込み中と読めなかったときは undefined、データに無ければ null */
export function useBuildingPlace(cid: string | null | undefined): BuildingPlace | null | undefined {
  const { status, place } = useBuildingPlaceState(cid);
  return status === "found" || status === "none" ? place : undefined;
}
