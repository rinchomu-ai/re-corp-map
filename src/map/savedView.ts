// 地図の描画プログラム（大きい）に頼らない部分だけを分けたファイル。最初に読むプログラムに地図の描画プログラムが混ざらないようにするため（2026-12-22）
/**
 * いま見ている地図の位置（中心・拡大・傾き・向き）。ページを更新しても同じ場所を出すため、このタブの中だけ覚える（2026-12-06 ユーザー指示「せっかく開いていたのに更新すると現在地に戻る」）。
 * 新しいタブで開いたときは覚えていないので、既定の場所（東京駅周辺）を出す。現在地は現在地ボタンを押したときだけ聞く（2026-12-17）
 */
export interface SavedView {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}
const VIEW_KEY = "rcm-last-view";
const VIEW_LOCAL_KEY = "rcm-last-view-local";
const BOOT_KEY = "rcm-booting";
const RECOVER_MS = 10 * 60 * 1000; // iPhone の Safari が落ちて開き直されると sessionStorage が空になることがあるため、直近10分の位置は localStorage からも戻す
const okView = (v: SavedView | null): v is SavedView => !!v && Array.isArray(v.center) && v.center.length === 2 && [...v.center, v.zoom, v.pitch, v.bearing].every((n) => typeof n === "number" && Number.isFinite(n));
export function readSavedView(): SavedView | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? "null") as SavedView | null;
    if (okView(v)) return v;
  } catch {
    /* 次へ */
  }
  try {
    const l = JSON.parse(localStorage.getItem(VIEW_LOCAL_KEY) ?? "null") as { v: SavedView; t: number } | null;
    if (l && okView(l.v) && Date.now() - l.t < RECOVER_MS) return l.v;
  } catch {
    /* 使えなくても動く */
  }
  return null;
}
export function storeSavedView(v: SavedView) {
  const o = { center: [+v.center[0].toFixed(6), +v.center[1].toFixed(6)], zoom: +v.zoom.toFixed(2), pitch: +v.pitch.toFixed(1), bearing: +v.bearing.toFixed(1) };
  try {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify(o));
  } catch {
    /* 使えなくても動く */
  }
  try {
    localStorage.setItem(VIEW_LOCAL_KEY, JSON.stringify({ v: o, t: Date.now() }));
  } catch {
    /* 使えなくても動く */
  }
}
/** 起動の印。地図が描けるまでに落ちた（印が残っている）直後の起動かを返す。そのときは位置は戻すが、拡大と傾きを抑えて、落ち続けるのを防ぐ */
export function markBooting(): boolean {
  let crashed = false;
  try {
    const t = Number(localStorage.getItem(BOOT_KEY) ?? 0);
    crashed = t > 0 && Date.now() - t < 2 * 60 * 1000;
    localStorage.setItem(BOOT_KEY, String(Date.now()));
  } catch {
    /* 使えなくても動く */
  }
  return crashed;
}
/** 描けてから15秒たっても落ちなければ、印を消す（描けた直後に落ちる場合も、次の起動を控えめにするため） */
export function markBooted() {
  setTimeout(() => {
    try {
      localStorage.removeItem(BOOT_KEY);
    } catch {
      /* 使えなくても動く */
    }
  }, 15000);
}
