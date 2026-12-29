/**
 * 現在地の利用が許可されているか（建物の一覧の最初の並べ方を決めるため。2026-12-29 ユーザー指示
 * 「現在地を許可していないときに、東京駅からの近い順になるのはおかしい。許可していないときは高さ順」）
 * - ここから許可を聞くことはない。許可済みのときだけ、静かに現在地を読む（地図は動かさない）
 * - 現在地はこの画面の中だけで使い、どこにも送らない・保存しない
 */
import { useEffect, useState } from "react";

export type Here = { lng: number; lat: number };
let here: Here | null = null;
const listeners = new Set<() => void>();

/** 現在地が取れた（現在地ボタンからも呼ばれる）。最初の1回だけ知らせる（動くたびに一覧を作り直さない） */
export function reportHere(lng: number, lat: number) {
  const first = !here;
  here = { lng, lat };
  if (first) listeners.forEach((l) => l());
}

async function granted(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: "geolocation" })).state === "granted";
  } catch {
    return false; // 調べられないブラウザでは、現在地ボタンで取れるまで「許可していない」とみなす
  }
}

/** active（一覧を出している間）に調べる。allowed は、許可済みか現在地が取れていれば true */
export function useHere(active: boolean): { allowed: boolean; here: Here | null } {
  const [, bump] = useState(0);
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    void granted().then((g) => {
      if (!alive) return;
      setOk(g);
      if (g && !here) navigator.geolocation?.getCurrentPosition((p) => reportHere(p.coords.longitude, p.coords.latitude), () => undefined, { maximumAge: 300000, timeout: 15000 });
    });
    return () => {
      alive = false;
      listeners.delete(l);
    };
  }, [active]);
  return { allowed: ok || !!here, here };
}
