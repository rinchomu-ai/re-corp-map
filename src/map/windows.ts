/**
 * 建物の壁の窓と階の模様（fill-extrusion-pattern）
 *
 * 方式:
 *  - 色の層（会社の色など）はそのまま描き、その上に「透明な下地に窓だけを描いた模様」の層を同じ形で重ねる
 *    （模様は feature-state を使えず色と両立しないため、模様の層は色を持たない）
 *  - 模様は画面の画素単位で並び、整数ズームごとに世界の大きさに固定される。そこでズームの段階ごとに
 *    「1階 ≒ 3.3m・1スパン ≒ 3.6m」になる大きさの画像を作り分け、step 式で切り替える
 *  - 屋根にも模様が付くため、屋根の上に色の層と同じ色の薄い蓋（キャップ）を重ねて隠す
 */
import type { Map as MLMap } from "maplibre-gl";

export const FLOOR_M = 3.3;
const BAY_M = 3.6;
/** 模様を出し始めるズーム（これより引くと1階が数画素になり、模様がちらつくだけになる） */
export const WINDOW_MIN_ZOOM = 16;
const ZOOMS = [16, 17, 18, 19, 20];
/** 屋根の蓋の厚さ（m）。パラペットのように見える */
export const CAP_M = 0.6;

/** 1画素あたりのメートル（MapLibre のタイルは512画素。日本の中ほど北緯36度で計算） */
function metersPerPixel(z: number) {
  return (40075016.686 * Math.cos((36 * Math.PI) / 180)) / (512 * 2 ** z);
}

const name = (z: number) => `win-z${z}`;

/**
 * ズームごとの窓の画像を地図に登録する（スタイル読み込み後に1回）
 * 壁の模様の座標は、横は壁に沿った長さ、縦は高さ（m）で、どちらも整数ズームで画面の画素に換算される（2026-11-21 試験用の模様で確認）
 */
export function addWindowImages(map: MLMap) {
  for (const z of ZOOMS) {
    if (map.hasImage(name(z))) continue;
    const mpp = metersPerPixel(z);
    // 模様では画像の pixelRatio が効かず、画像の画素がそのまま画面の画素になる（2026-11-21 確認）。表示と同じ画素数で作る。
    // 画素の四捨五入で階の高さがずれないよう、1枚に複数の階・スパンをまとめて描く（1枚を32画素以上にする）
    const floorPx = FLOOR_M / mpp;
    const bayPx = BAY_M / mpp;
    const floors = Math.max(1, Math.ceil(32 / floorPx));
    const bays = Math.max(1, Math.ceil(32 / bayPx));
    const w = Math.round(bayPx * bays);
    const h = Math.round(floorPx * floors);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, w, h);
    const fh = h / floors;
    const bw = w / bays;
    for (let i = 0; i < floors; i++) {
      const y0 = i * fh;
      for (let j = 0; j < bays; j++) {
        const x0 = j * bw;
        // ガラス（青みのある濃い色を半透明で。下の色が透けて会社の色が残る）
        g.fillStyle = "rgba(38, 58, 84, 0.42)";
        g.fillRect(x0 + bw * 0.16, y0 + fh * 0.22, bw * 0.68, fh * 0.56);
        // ガラスの上の方を少し明るく（空の映り込み）
        g.fillStyle = "rgba(255, 255, 255, 0.12)";
        g.fillRect(x0 + bw * 0.16, y0 + fh * 0.22, bw * 0.68, fh * 0.2);
      }
      // 階の境目（床スラブ）の細い線
      g.fillStyle = "rgba(0, 0, 0, 0.10)";
      g.fillRect(0, y0 + fh * 0.94, w, Math.max(1, fh * 0.06));
    }
    map.addImage(name(z), g.getImageData(0, 0, w, h));
  }
}

/** 模様の式（ズームの段階で画像を切り替える） */
export function windowPattern(): unknown[] {
  const e: unknown[] = ["step", ["zoom"], name(ZOOMS[0])];
  for (const z of ZOOMS.slice(1)) e.push(z, name(z));
  return e;
}
