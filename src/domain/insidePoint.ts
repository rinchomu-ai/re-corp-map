/**
 * 建物の形の「中」の代表点（2026-12-22）
 * 地図は斜めから見ているので、押した点の地面の位置は、高い建物ほど奥の別の建物へずれる（高さ100m・傾き55度で100m以上）。
 * Googleマップのリンクや所在地には、押した点ではなく、この点を使う。
 * 重心が形の外に出る建物（L字・コの字）は、形の中でいちばん幅のある所の真ん中にする
 */
export type XY = [number, number];
type Geom = { type: string; coordinates?: unknown };

const polygonsOf = (g: Geom): XY[][][] => (g.type === "Polygon" ? [g.coordinates as XY[][]] : g.type === "MultiPolygon" ? (g.coordinates as XY[][][]) : []);

/** 輪の符号なし面積と重心（桁落ちを避けるため、最初の点からの差で計算する） */
function areaCenter(r: XY[]): { area: number; c: XY } {
  const [ox, oy] = r[0];
  let a = 0;
  let x = 0;
  let y = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const x0 = r[j][0] - ox;
    const y0 = r[j][1] - oy;
    const x1 = r[i][0] - ox;
    const y1 = r[i][1] - oy;
    const k = x0 * y1 - x1 * y0;
    a += k;
    x += (x0 + x1) * k;
    y += (y0 + y1) * k;
  }
  return { area: Math.abs(a / 2), c: a ? [ox + x / (3 * a), oy + y / (3 * a)] : [ox, oy] };
}
/** 緯度 y の線が、形の中を通る区間（穴は除く） */
function spans(rings: XY[][], y: number): XY[] {
  const xs: number[] = [];
  for (const r of rings)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i];
      const [xj, yj] = r[j];
      if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
    }
  xs.sort((a, b) => a - b);
  const out: XY[] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
  return out;
}

/** 形（タイルの境目で切れた切れ端の集まりでもよい）のうち、いちばん大きい部分の中の点 */
export function insidePoint(geoms: Geom[]): XY | null {
  let best: { area: number; c: XY; rings: XY[][] } | null = null;
  for (const g of geoms)
    for (const rings of polygonsOf(g)) {
      if (!rings[0] || rings[0].length < 3) continue;
      const m = areaCenter(rings[0]);
      if (!best || m.area > best.area) best = { ...m, rings };
    }
  if (!best) return null;
  const { c, rings } = best;
  if (spans(rings, c[1]).some(([a, b]) => c[0] > a && c[0] < b)) return c;
  const ys = rings[0].map((p) => p[1]);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  let wide = 0;
  let at: XY = c;
  for (let i = 1; i < 16; i++) {
    const y = lo + ((hi - lo) * i) / 16;
    for (const [a, b] of spans(rings, y)) if (b - a > wide) (wide = b - a), (at = [(a + b) / 2, y]);
  }
  return at;
}
