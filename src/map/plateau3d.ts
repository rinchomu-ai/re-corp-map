/**
 * PLATEAU の建物の3Dモデル（本物の形・外壁の写真付き、LOD2 の 3D Tiles）を地図に重ねる
 *
 * - 描画は deck.gl（Tile3DLayer）を MapLibre の中に重ねる（interleaved：MapLibre の建物の箱と前後関係が正しくなる）
 * - deck.gl は大きいので、3Dモデルのある地域が映り、ズームが P3D_MIN_ZOOM 以上になったときに初めて読み込む
 * - 3Dモデルで描く建物の OSM の箱は、地図側（MapView）で高さ0にして隠す（feature-state "p3d"）
 * - タップは、3Dモデル上の点（経度・緯度）から、その場所の OSM の建物を探して選ぶ（MapView 側）
 *
 * 出典: 3D都市モデル（Project PLATEAU）品川区（2025年度）国土交通省、CC BY 4.0
 */
import type { Map as MLMap } from "maplibre-gl";

/** これより引くと画面に入る区画が多すぎて重いので、3Dモデルを出さない（地図の箱に戻る） */
export const P3D_MIN_ZOOM = 16;
/** 3D Tiles の高さ（楕円体高）と地図（標高0）の差。東京付近のジオイド高 */
const GEOID_M = 36.7;

export const PLATEAU_3D_AREAS: { key: string; bbox: [number, number, number, number]; url: string }[] = [
  {
    key: "shinagawa",
    bbox: [139.692, 35.582, 139.785, 35.641],
    // 国の配信（品川区 2025年度 LOD2、計519MB・1区画最大10MB）を scripts/tiles/plateau-optimize.py で軽くして R2 に置いたもの
    url: "https://pub-af73fea4f1b74bcc9ffbff490c58cd09.r2.dev/plateau/shinagawa-2025-lod2/tileset.json",
  },
];
export const PLATEAU_3D_ATTRIBUTION = "3Dモデル: PLATEAU（国交省, CC BY 4.0）";

export interface Plateau3D {
  /** 画面の点に3Dモデルがあれば、その点の経度・緯度 */
  pick(x: number, y: number): { lng: number; lat: number } | null;
  /** いま3Dモデルを描いているか */
  active(): boolean;
}

/** 区画の URL を tileset.json からの相対（例 data/data72.b3dm）にする */
function relUri(tilesetUrl: string, contentUrl = ""): string {
  const base = tilesetUrl.slice(0, tilesetUrl.lastIndexOf("/") + 1);
  return (contentUrl.startsWith(base) ? contentUrl.slice(base.length) : contentUrl).split("?")[0];
}

function areasInView(map: MLMap) {
  if (map.getZoom() < P3D_MIN_ZOOM) return [];
  const b = map.getBounds();
  return PLATEAU_3D_AREAS.filter(({ bbox: [w, s, e, n] }) => !(b.getEast() < w || b.getWest() > e || b.getNorth() < s || b.getSouth() > n));
}

/**
 * 3Dモデルの層を準備する。地域が映ったら deck.gl を読み込んで描き始める。
 * 区画（URI。例 data/data72.b3dm）の3Dモデルが届いたら onTile(地域, URI, true)、手放したら onTile(地域, URI, false) を呼ぶ
 * beforeId: この層より下に描く（地名などの文字を3Dモデルの上に残す）
 */
export function setupPlateau3D(map: MLMap, o: { beforeId?: string; onTile: (key: string, uri: string, shown: boolean) => void }): Plateau3D {
  let overlay: { pickObject(o: { x: number; y: number; radius?: number }): { coordinate?: number[] } | null; setProps(p: unknown): void } | null = null;
  let loading = false;
  const shown = new Set<string>();
  let make: ((keys: string[]) => unknown[]) | null = null;

  const update = async () => {
    const want = areasInView(map).map((a) => a.key);
    for (const k of want) shown.add(k); // 一度描いた地域は描き続ける（行き来のたびに読み直さない）
    if (!shown.size) return;
    if (!overlay && !loading) {
      loading = true;
      try {
        const [{ MapboxOverlay }, { Tile3DLayer }, { Tiles3DLoader }, { AmbientLight, DirectionalLight, LightingEffect }] = await Promise.all([
          import("@deck.gl/mapbox"),
          import("@deck.gl/geo-layers"),
          import("@loaders.gl/3d-tiles"),
          import("@deck.gl/core"),
        ]);
        // 光：環境光で外観写真をほぼそのままの明るさで見せ、南東からの日差しで面ごとに陰影を付ける（写真のない建物も形が分かる）
        const lighting = new LightingEffect({
          ambient: new AmbientLight({ color: [255, 255, 255], intensity: 1.6 }),
          sun: new DirectionalLight({ color: [255, 250, 240], intensity: 1.4, direction: [-1, 1.5, -2.5] }),
          fill: new DirectionalLight({ color: [235, 240, 255], intensity: 0.5, direction: [1, -1, -1] }),
        });
        make = (keys) =>
          PLATEAU_3D_AREAS.filter((a) => keys.includes(a.key)).map(
            (a) =>
              new Tile3DLayer({
                id: `plateau3d-${a.key}`,
                data: a.url,
                loader: Tiles3DLoader,
                // スマホで重くならないよう、手元に残す量（MB）を抑え、遠くの区画は粗いもので済ませる
                loadOptions: { tileset: { maximumMemoryUsage: 256, maximumScreenSpaceError: 24, maxRequests: 12 } },
                beforeId: o.beforeId,
                pickable: true,
                // ズームを引いたら描かない（地図の箱に戻る）
                visible: map.getZoom() >= P3D_MIN_ZOOM,
                onTileUnload: (tile: { contentUrl?: string }) => o.onTile(a.key, relUri(a.url, tile.contentUrl), false),
                onTileLoad: (tile: { contentUrl?: string; content?: Record<string, unknown> & { cartographicOrigin?: number[]; gltf?: { meshes?: { primitives?: { attributes?: Record<string, unknown> }[] }[] } } }) => {
                  // 描く前に知らせると箱が一瞬消えるだけなので、次の描画で知らせる
                  requestAnimationFrame(() => o.onTile(a.key, relUri(a.url, tile.contentUrl), true));
                  const c = tile.content;
                  if (!c) return;
                  // 楕円体高 → 標高
                  if (c.cartographicOrigin) c.cartographicOrigin[2] -= GEOID_M;
                  // 1列の建物ID（_BATCHID 等）は deck.gl の描画で扱えず落ちるため、描画に使う列だけ残す
                  for (const m of c.gltf?.meshes ?? [])
                    for (const pr of m.primitives ?? [])
                    {
                      for (const k of Object.keys(pr.attributes ?? {})) if (!/^(POSITION|NORMAL|TEXCOORD_0|COLOR_0)$/.test(k)) delete pr.attributes![k];
                      // 素材が glTF の既定（金属）のままだと、映り込む景色がないため黒く見える。金属ではない・つや消しにする
                      const pbr = (pr as { material?: { pbrMetallicRoughness?: Record<string, unknown> } }).material?.pbrMetallicRoughness;
                      if (pbr) {
                        pbr.metallicFactor = 0;
                        pbr.roughnessFactor = 1;
                      }
                    }
                },
              }),
          );
        // deck.gl は MapLibre の内部の map.transform（画面の高さ・中心の標高）を読むが、MapLibre v6 では外から見えない。
        // 公開されている関数で同じ値を返す代わりを置く（描画範囲の手前・奥は MapLibre が描画時に渡す値が使われる）
        if (!(map as unknown as { transform?: unknown }).transform)
          Object.defineProperty(map, "transform", {
            configurable: true,
            get: () => ({
              get height() {
                return map.getCanvas().clientHeight;
              },
              get elevation() {
                return map.getCenterElevation?.() ?? 0;
              },
            }),
          });
        const ov = new MapboxOverlay({ interleaved: true, effects: [lighting], layers: make([...shown]) as never });
        map.addControl(ov as never);
        overlay = ov as never;
      } catch (e) {
        console.warn("3Dモデルを表示できません", e);
      } finally {
        loading = false;
      }
      return;
    }
    overlay?.setProps({ layers: make?.([...shown]) });
  };
  map.on("moveend", update);
  map.on("zoomend", update);
  update();

  return {
    active: () => !!overlay && map.getZoom() >= P3D_MIN_ZOOM,
    pick(x, y) {
      if (!overlay || map.getZoom() < P3D_MIN_ZOOM) return null;
      const info = overlay.pickObject({ x, y, radius: 2 });
      const c = info?.coordinate;
      return c ? { lng: c[0], lat: c[1] } : null;
    },
  };
}
