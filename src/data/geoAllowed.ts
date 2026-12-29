/**
 * 建物の一覧の「近い順」に使う現在地（2026-12-29 ユーザー指示「地図の中心ではなく、現在地からでないと意味がない」
 * 「現在地を許可していないときは高さ順」）
 * - 許可済みなら、一覧を出したときに静かに現在地を読む。まだ許可していなければ、「近い順」を押したときだけ許可を聞く
 * - 地図は動かさない。現在地はこの画面の中だけで使い、どこにも送らない・保存しない
 */
import { useCallback, useEffect, useState } from "react";

export type Here = { lng: number; lat: number };
let here: Here | null = null;
const listeners = new Set<() => void>();

/** 現在地が取れた（地図の現在地ボタンからも呼ばれる）。最初の1回だけ知らせる（動くたびに一覧を作り直さない） */
export function reportHere(lng: number, lat: number) {
  const first = !here;
  here = { lng, lat };
  if (first) listeners.forEach((l) => l());
}

/** 現在地を読む（まだ許可していなければブラウザが聞く）。取れたら true */
function ask(): Promise<boolean> {
  if (here) return Promise.resolve(true);
  return new Promise((done) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return done(false);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        reportHere(p.coords.longitude, p.coords.latitude);
        done(true);
      },
      () => done(false),
      { maximumAge: 300000, timeout: 15000 },
    );
  });
}

async function granted(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: "geolocation" })).state === "granted";
  } catch {
    return false; // 調べられないブラウザでは、許可していないとみなす（勝手に聞かない）
  }
}

/** active（一覧を出している間）は、許可済みなら現在地を読む。here は取れるまで null */
export function useHere(active: boolean): { here: Here | null; ask: () => Promise<boolean> } {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    void granted().then((g) => {
      if (alive && g) void ask();
    });
    return () => {
      alive = false;
      listeners.delete(l);
    };
  }, [active]);
  return { here, ask: useCallback(ask, []) };
}
