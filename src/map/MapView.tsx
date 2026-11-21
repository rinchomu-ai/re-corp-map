/**
 * 3D地図（MapLibre GL JS）
 *
 * 方式: ベースマップ標準の建物は非表示にし、建物候補フットプリントを fill-extrusion で独自に押し出し描画。
 *       promoteId=fid で feature-state を使い、建物ごとに色・選択状態を切り替える。
 *       （= 地図SDK標準の3D建物IDに依存しないため、ID安定性・独自形状・着色の要件を満たす）
 */
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MLMap, GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre v6 はワーカーを別ファイルで読み込む。Viteにワーカーとしてバンドルさせ、そのURLを渡す
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

maplibregl.setWorkerUrl(workerUrl);
import { Protocol } from "pmtiles";
let pmtilesRegistered = false;
import type { CandidateCollection } from "../data/load";
import { INITIAL_VIEW, isInJapan } from "../domain/area";
import { LocateControl, PitchToggleControl } from "./viewControls";
import { HINT_MATCH_COLOR, INFO_COLOR, SELECTED_COLOR } from "../domain/logic";
import { isTappableCandidate, tappableExpression } from "../domain/candidateRules";
import { DEFAULT_RENDER_HEIGHT_M } from "../components/info";
import { in3dTiles, loadMeasuredHeightsIn, measuredHeightOf } from "../domain/plateau";
import { P3D_MIN_ZOOM, setupPlateau3D, type Plateau3D } from "./plateau3d";

const LOCAL_TAPPABLE = tappableExpression({ building: "building", name: "name", height: "height_m", levels: "levels" });
const NATIONAL_TAPPABLE = tappableExpression();
/**
 * 描画の高さ。実測（PLATEAU、feature-state "ph"）> 高さタグ > 階数×3.3m > 仮の9m。
 * 階数がない建物で ["*", null, 3.3] がエラーになると高さ0（平ら）で描かれるため、coalesce ではなく値の有無で分ける
 */
const NATIONAL_HEIGHT = [
  "case",
  [">", ["to-number", ["feature-state", "ph"], 0], 0],
  ["to-number", ["feature-state", "ph"]],
  [">", ["to-number", ["get", "height"], 0], 0],
  ["to-number", ["get", "height"]],
  [">", ["to-number", ["get", "levels"], 0], 0],
  ["*", ["to-number", ["get", "levels"]], 3.3],
  DEFAULT_RENDER_HEIGHT_M,
];
/** 実測の高さを使う建物は下端を地面に（OSM の min_height と実測の高さが食い違うと壁が逆転するため） */
const NATIONAL_BASE = ["case", [">", ["to-number", ["feature-state", "ph"], 0], 0], 0, ["coalesce", ["get", "min_height"], 0]];
const LOCAL_HEIGHT = ["case", [">", ["to-number", ["feature-state", "ph"], 0], 0], ["to-number", ["feature-state", "ph"]], ["get", "render_height"]];
const LOCAL_BASE = ["case", [">", ["to-number", ["feature-state", "ph"], 0], 0], 0, ["get", "render_min_height"]];

/**
 * 区の3Dモデル（PLATEAU LOD2）で描く建物（feature-state "p3d"）は、ズーム P3D_MIN_ZOOM 以上で箱を高さ0にして隠す
 * （地面に足跡だけ残る）。選択中の建物は箱を出して目立たせる
 */
function hideIn3d(h: unknown[]): unknown[] {
  return [
    "step",
    ["zoom"],
    h,
    P3D_MIN_ZOOM,
    ["case", ["all", ["boolean", ["feature-state", "p3d"], false], ["!", ["boolean", ["feature-state", "selected"], false]]], 0, h],
  ];
}

const NOT_TARGET_MSG = "建物候補の対象外の建物です（住宅・小規模な建物・学校など）。企業情報は調べていません。";

/** 独自GeoJSON：選択中 > 建物レコードの色 > 候補（対象）> 対象外 */
function localColor(defaultColor: string, nonTarget: string) {
  return [
    "case",
    ["boolean", ["feature-state", "selected"], false],
    SELECTED_COLOR,
    ["boolean", ["feature-state", "hint"], false],
    HINT_MATCH_COLOR,
    ["to-boolean", ["feature-state", "color"]],
    ["feature-state", "color"],
    ["to-boolean", ["feature-state", "company"]],
    ["feature-state", "company"],
    ["boolean", ["feature-state", "info"], false],
    INFO_COLOR,
    LOCAL_TAPPABLE,
    defaultColor,
    nonTarget,
  ];
}
/** 全国タイル：選択中 > フィルター該当 > 会社の色（参考情報）> 候補（対象）> 対象外 */
function nationalColor(defaultColor: string, nonTarget: string) {
  return [
    "case",
    ["boolean", ["feature-state", "selected"], false],
    SELECTED_COLOR,
    ["boolean", ["feature-state", "hint"], false],
    HINT_MATCH_COLOR,
    ["to-boolean", ["feature-state", "company"]],
    ["feature-state", "company"],
    ["boolean", ["feature-state", "info"], false],
    INFO_COLOR,
    NATIONAL_TAPPABLE,
    defaultColor,
    nonTarget,
  ];
}

export interface Pin {
  fid: number;
  lng: number;
  lat: number;
  label: string;
  color: string;
  kind: "brand" | "neutral" | "match";
}

export interface FlyRequest {
  lng: number;
  lat: number;
  zoom?: number;
  key: number;
}

interface Props {
  styleUrl: string;
  candidates: CandidateCollection;
  /** fid -> 色（建物レコードを持つもの） */
  colorByFid: Map<number, string>;
  defaultColor: string;
  /** 建物候補の対象外（住宅・小規模等）の色 */
  nonTargetColor: string;
  matchedFids: Set<number> | null;
  selectedFid: number | null;
  pins: Pin[];
  hidePoiLabels: boolean;
  fly: FlyRequest | null;
  extraAttribution: string;
  onSelect: (fid: number | null, nearby: number[]) => void;
  onReady?: () => void;
  /** 全国表示（個別識別なし）の建物がタップされた */
  onNationalClick?: (at: { lng: number; lat: number }) => void;
  /** 案内メッセージ（対象外の建物をタップした等） */
  onNotice?: (msg: string, at?: { lng: number; lat: number }, size?: { height: number | null; levels: number | null; cid?: string }) => void;
  /** 起動時に現在地を尋ね、許可されたら（日本国内なら）現在地周辺へ移動して青い丸を出す */
  autoLocate?: boolean;
  /** 全国の建物候補タイル（PMTiles）のURL。未設定ならベースマップの建物を表示のみ */
  nationalTilesUrl?: string;
  /** 全国タイルから除外するソースID（独自GeoJSON側で描画している建物） */
  excludeCids?: string[];
  selectedNationalCid?: string | null;
  onNationalSelect?: (b: NationalBuilding) => void;
  /** 未検証の参考情報でフィルターに該当した建物（cid "way/123"）。通常時 null */
  hintMatchedCids?: Set<string> | null;
  /** 建物全体を塗る会社の色（cid → 色）。フィルター中は空にする */
  companyColorByCid?: Map<string, string> | null;
  /** 企業情報（参考情報）がある建物（cid）。会社の色が付かない建物も「情報あり」の色で塗る。フィルター中は空にする */
  infoCids?: Set<string> | null;
  /** 参考情報の会社名ピン（GeoJSON Point、properties: cid, label, match） */
  hintPins?: { type: "FeatureCollection"; features: unknown[] };
  onHintPinClick?: (cid: string, lng: number, lat: number) => void;
  /** 地図の移動が止まったとき（中心の位置。建物一覧を近い順に並べるため） */
  onMoveEnd?: (center: { lng: number; lat: number }) => void;
}

/** 全国タイル上の建物（ソースのタグ値のみ） */
export interface NationalBuilding {
  cid: string; // "way/123"
  name: string | null;
  height: number | null;
  levels: number | null;
  building: string | null;
  lng: number;
  lat: number;
}

const SRC = "bldg";
const L_3D = "bldg-3d";
const L_OUTLINE = "bldg-outline";
const L_NATIONAL = "bldg-national";
const SRC_NATIONAL = "national";
const SRC_PINS = "hint-pins";
const L_PIN_DOT = "hint-pin-dot";
const L_PIN_LABEL = "hint-pin-label";
const EMPTY_FC = { type: "FeatureCollection", features: [] };

/** 点から多角形（GeoJSON）までの近さ（度。内側なら0）。3Dモデル上のタップ位置から建物を探すのに使う */
function distanceToFeature(at: { lng: number; lat: number }, g: { type: string; coordinates?: unknown }): number {
  const polys = (g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? (g.coordinates as unknown[]) : []) as number[][][][];
  let best = Infinity;
  for (const poly of polys) {
    const ring = poly[0];
    if (!ring) continue;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > at.lat !== yj > at.lat && at.lng < ((xj - xi) * (at.lat - yi)) / (yj - yi) + xi) inside = !inside;
      // 辺までの距離
      const dx = xj - xi;
      const dy = yj - yi;
      const t = Math.max(0, Math.min(1, ((at.lng - xi) * dx + (at.lat - yi) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(at.lng - (xi + t * dx), at.lat - (yi + t * dy)));
    }
    if (inside) return 0;
  }
  return best;
}

export function MapView(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const readyRef = useRef(false);
  /** 地図の準備完了（feature-state を使う効果を、準備完了後にもう一度走らせるため） */
  const [ready, setReady] = useState(false);
  const appliedColors = useRef(new Map<number, string>());
  const appliedSel = useRef<number | null>(null);
  const appliedMatch = useRef(new Set<number>());
  const markers = useRef<maplibregl.Marker[]>([]);
  const onSelectRef = useRef(p.onSelect);
  onSelectRef.current = p.onSelect;
  const latest = useRef(p);
  latest.current = p;
  const locateRef = useRef<LocateControl | null>(null);
  const plateau3d = useRef<Plateau3D | null>(null);

  // ---- 初期化 ----
  useEffect(() => {
    if (!ref.current) return;
    if (p.nationalTilesUrl && !pmtilesRegistered) {
      const protocol = new Protocol();
      maplibregl.addProtocol("pmtiles", protocol.tile);
      pmtilesRegistered = true;
    }
    const map = new maplibregl.Map({
      container: ref.current,
      style: p.styleUrl,
      center: INITIAL_VIEW.center,
      zoom: INITIAL_VIEW.zoom,
      pitch: INITIAL_VIEW.pitch,
      bearing: INITIAL_VIEW.bearing,
      maxPitch: 70,
      attributionControl: { compact: true, customAttribution: p.extraAttribution },
      // 標準ボタンの説明文を日本語に
      locale: {
        "NavigationControl.ZoomIn": "拡大",
        "NavigationControl.ZoomOut": "縮小",
        "NavigationControl.ResetBearing": "北を上に戻す（指でドラッグすると回転）",
        "AttributionControl.ToggleAttribution": "地図の出典を表示",
        "AttributionControl.MapFeedback": "地図の誤りを報告",
      },
    });
    mapRef.current = map;
    if (import.meta.env.DEV) (window as unknown as { __map: MLMap }).__map = map;
    // 右下：現在地（青い丸）・3D/2D 切り替え・ズーム・方位（北に戻す）。どれも何度でも押せる
    const locate = new LocateControl((msg) => latest.current.onNotice?.(msg));
    locateRef.current = locate;
    map.addControl(locate, "bottom-right");
    map.addControl(new PitchToggleControl(), "bottom-right");
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), "bottom-right");

    // 地図の見た目（スタイル）が読めた時点で独自レイヤーを足す。"load" は最初の画面の描画完了まで待つため、
    // そこまで待つと建物データの読み込み開始が遅れ、スマホで数十秒かかっていた
    map.once("style.load", () => {
      // ベースマップ側の建物（2D/3D）を隠し、独自レイヤーに一本化
      for (const layer of map.getStyle().layers ?? []) {
        const sl = (layer as { "source-layer"?: string })["source-layer"];
        if (sl === "building") map.setLayoutProperty(layer.id, "visibility", "none");
      }
      map.addSource(SRC, { type: "geojson", data: latest.current.candidates as never, promoteId: "fid" });
      const firstSymbol = map.getStyle().layers?.find((l) => l.type === "symbol")?.id;
      // 全国の建物形状（ベースマップタイル）。表示専用：同じ高さの建物が1地物に統合されているため1棟ずつは選べない。
      // 独自データ（初期エリア）と重なる箇所は、高さを僅かに下げ同色にして独自レイヤーの内側に隠す
      // （MapLibre の within は多角形地物に未対応のため、範囲で除外できない）。
      const nat = latest.current.nationalTilesUrl;
      if (nat) {
        // 自前生成の全国建物タイル：1棟＝1フィーチャー、cid で識別
        map.addSource(SRC_NATIONAL, {
          type: "vector",
          url: `pmtiles://${new URL(nat, location.href).href}`,
          promoteId: { building: "cid" },
          attribution: "建物形状: © OpenStreetMap contributors (ODbL)",
        });
        const exclude = latest.current.excludeCids ?? [];
        map.addLayer(
          {
            id: L_NATIONAL,
            type: "fill-extrusion",
            source: SRC_NATIONAL,
            "source-layer": "building",
            minzoom: 13,
            // 独自GeoJSONで描画している建物はIDで除外（match はハッシュ参照で高速）
            ...(exclude.length ? { filter: ["match", ["get", "cid"], exclude, false, true] as never } : {}),
            paint: {
              "fill-extrusion-color": nationalColor(latest.current.defaultColor, latest.current.nonTargetColor) as never,
              "fill-extrusion-height": hideIn3d(NATIONAL_HEIGHT) as never,
              "fill-extrusion-base": hideIn3d(NATIONAL_BASE) as never,
              "fill-extrusion-opacity": 0.92,
            },
          },
          firstSymbol,
        );
      } else if (map.getSource("openmaptiles")) {
        map.addLayer(
          {
            id: L_NATIONAL,
            type: "fill-extrusion",
            source: "openmaptiles",
            "source-layer": "building",
            minzoom: 13,
            filter: ["!=", ["get", "hide_3d"], true],
            paint: {
              "fill-extrusion-color": latest.current.defaultColor,
              "fill-extrusion-height": ["*", ["coalesce", ["get", "render_height"], 6], 0.96],
              "fill-extrusion-base": 0,
              "fill-extrusion-opacity": 0.92,
            },
          },
          firstSymbol,
        );
      }
      map.addLayer(
        {
          id: L_3D,
          type: "fill-extrusion",
          source: SRC,
          minzoom: 13,
          paint: {
            "fill-extrusion-color": localColor(latest.current.defaultColor, latest.current.nonTargetColor) as never,
            "fill-extrusion-height": hideIn3d(LOCAL_HEIGHT) as never,
            "fill-extrusion-base": hideIn3d(LOCAL_BASE) as never,
            "fill-extrusion-opacity": 0.92,
            "fill-extrusion-vertical-gradient": true,
          },
        },
        firstSymbol,
      );
      // 地面の輪郭線（フィルター該当・選択中は太線。色だけに頼らない識別）
      map.addLayer({
        id: L_OUTLINE,
        type: "line",
        source: SRC,
        minzoom: 14,
        paint: {
          "line-color": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            SELECTED_COLOR,
            "#7a0010",
          ],
          "line-width": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            3,
            ["boolean", ["feature-state", "match"], false],
            2,
            0,
          ],
        },
      });
      // 参考情報（未検証）の会社名ピン
      const textFont = (map.getStyle().layers?.find((l) => l.type === "symbol" && (l.layout as Record<string, unknown>)?.["text-font"])?.layout as Record<string, unknown> | undefined)?.["text-font"] ?? ["Noto Sans Regular"];
      map.addSource(SRC_PINS, { type: "geojson", data: (latest.current.hintPins ?? EMPTY_FC) as never });
      map.addLayer({
        id: L_PIN_DOT,
        type: "circle",
        source: SRC_PINS,
        minzoom: 10,
        // 丸印は使わない（建物全体を会社の色で塗る）。レイヤーは残し、表示だけ止める
        layout: { visibility: "none" },
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 3, 15, 7],
          "circle-color": ["case", ["boolean", ["get", "match"], false], HINT_MATCH_COLOR, "#ffffff"],
          "circle-stroke-color": HINT_MATCH_COLOR,
          "circle-stroke-width": 2.5,
        },
      });
      map.addLayer({
        id: L_PIN_LABEL,
        type: "symbol",
        source: SRC_PINS,
        minzoom: 15,
        layout: {
          "text-field": ["get", "label"],
          "text-font": textFont as never,
          "text-size": 11,
          "text-anchor": "center",
          "text-max-width": 9,
          "text-optional": true,
        },
        paint: { "text-color": "#2b2f36", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
      });
      map.on("click", L_PIN_DOT, (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const [lng, lat] = (f.geometry as unknown as { coordinates: [number, number] }).coordinates;
        latest.current.onHintPinClick?.(String(f.properties.cid), lng, lat);
      });
      map.on("mouseenter", L_PIN_DOT, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", L_PIN_DOT, () => (map.getCanvas().style.cursor = ""));
      // 実測の高さ（PLATEAU）を建物ごとの状態として入れる（タイルが後から読まれても反映される）。
      // 地域のファイルは、その地域が地図に映ったときに読む
      const fidByCid = new Map(latest.current.candidates.features.map((f) => [f.properties.candidate_id, f.properties.fid]));
      const loadHeights = () => {
        if (map.getZoom() < 13) return;
        const b = map.getBounds();
        for (const p of loadMeasuredHeightsIn([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]))
          p.then((hs) => {
            if (mapRef.current !== map) return;
            const nat = !!map.getSource(SRC_NATIONAL);
            for (const [cid, h] of hs) {
              if (nat) map.setFeatureState({ source: SRC_NATIONAL, sourceLayer: "building", id: cid }, { ph: h });
              const fid = fidByCid.get(cid);
              if (fid !== undefined) map.setFeatureState({ source: SRC, id: fid }, { ph: h });
            }
          });
      };
      map.on("moveend", loadHeights);
      loadHeights();
      // 区の3Dモデル（本物の形・外観写真）。区画の3Dモデルが届いたら、その区画で描かれる建物の箱を隠す
      // （届く前に消すと空き地に見えるため、区画ごとに切り替える。手放した区画は箱に戻す）
      plateau3d.current = setupPlateau3D(map, {
        beforeId: firstSymbol,
        onTile: (key, uri, shown) =>
          in3dTiles(key).then((tiles) => {
            if (mapRef.current !== map) return;
            const nat = !!map.getSource(SRC_NATIONAL);
            for (const cid of tiles[uri] ?? []) {
              if (nat) map.setFeatureState({ source: SRC_NATIONAL, sourceLayer: "building", id: cid }, { p3d: shown });
              const fid = fidByCid.get(cid);
              if (fid !== undefined) map.setFeatureState({ source: SRC, id: fid }, { p3d: shown });
            }
          }),
      });
      if (import.meta.env.DEV) (window as unknown as { __p3d: unknown }).__p3d = plateau3d.current;
      readyRef.current = true;
      setReady(true);
      if (latest.current.autoLocate) locate.locate({ silent: true, accept: isInJapan });
      // 「読み込み中」は地図が描ける時点で消す（idle まで待つと周辺タイルを全部読むまで消えず、スマホで数十秒かかる）
      latest.current.onReady?.();
      applyStates();
      applyPoi();
      applyPins();
    });

    type QF = { id?: string | number; properties: Record<string, unknown> };
    /** 独自データの建物を選ぶ（対象外なら案内）。near: 近くの建物（候補の一覧用） */
    const selectLocal = (topF: QF, at: { lng: number; lat: number }, near: QF[]) => {
      const ok = (f: QF) =>
        latest.current.colorByFid.has(Number(f.id)) ||
        isTappableCandidate({
          building: (f.properties.building as string) ?? null,
          name: (f.properties.name as string) ?? null,
          // 高さタグがなければ実測の高さ（PLATEAU）で判定する
          height: typeof f.properties.height_m === "number" ? f.properties.height_m : measuredHeightOf(String(f.properties.candidate_id)),
          levels: typeof f.properties.levels === "number" ? f.properties.levels : null,
        });
      const fids = [...new Set(near.filter(ok).map((f) => Number(f.id)))];
      if (!ok(topF)) {
        onSelectRef.current(null, []);
        latest.current.onNotice?.(NOT_TARGET_MSG, at, {
          height: typeof topF.properties.height_m === "number" ? topF.properties.height_m : null,
          levels: typeof topF.properties.levels === "number" ? topF.properties.levels : null,
          cid: String(topF.properties.candidate_id),
        });
        return;
      }
      const top = topF.id;
      onSelectRef.current(top !== undefined ? Number(top) : (fids[0] ?? null), fids.slice(0, 6));
    };
    /** 全国タイルの建物を選ぶ（対象外なら案内） */
    const selectNational = (f: QF, at: { lng: number; lat: number }) => {
      onSelectRef.current(null, []);
      const pr = f.properties;
      const tags = {
        building: (pr.building as string) ?? null,
        name: (pr.name as string) ?? null,
        height: typeof pr.height === "number" ? pr.height : null,
        levels: typeof pr.levels === "number" ? pr.levels : null,
      };
      if (!isTappableCandidate({ ...tags, height: tags.height ?? measuredHeightOf(String(pr.cid)) }))
        return latest.current.onNotice?.(NOT_TARGET_MSG, at, { height: tags.height, levels: tags.levels, cid: String(pr.cid) });
      latest.current.onNationalSelect?.({ cid: String(pr.cid), ...tags, lng: at.lng, lat: at.lat });
    };
    /** 3Dモデル上でタップした場所（経度・緯度）にある建物（地面の足跡）を探す */
    const buildingAt = (at: { lng: number; lat: number }) => {
      const q = map.project([at.lng, at.lat]);
      const layers = [L_3D, L_NATIONAL].filter((l) => map.getLayer(l));
      const fs = map.queryRenderedFeatures(
        [
          [q.x - 12, q.y - 12],
          [q.x + 12, q.y + 12],
        ],
        { layers },
      );
      let best: (typeof fs)[number] | null = null;
      let bestD = Infinity;
      for (const f of fs) {
        const d = distanceToFeature(at, f.geometry);
        if (d < bestD) {
          bestD = d;
          best = f;
        }
      }
      return best;
    };
    map.on("click", (e) => {
      if (map.getLayer(L_PIN_DOT) && map.queryRenderedFeatures(e.point, { layers: [L_PIN_DOT] }).length) return;
      // 区の3Dモデルの上をタップした
      const hit3d = plateau3d.current?.pick(e.point.x, e.point.y);
      if (hit3d) {
        const f = buildingAt(hit3d);
        if (!f) return onSelectRef.current(null, []);
        if (f.layer.id === L_3D) return selectLocal(f, hit3d, [f]);
        return selectNational(f, hit3d);
      }
      const pt = e.point;
      const at = { lng: e.lngLat.lng, lat: e.lngLat.lat };
      const hits = map.getLayer(L_3D) ? map.queryRenderedFeatures(pt, { layers: [L_3D] }) : [];
      if (hits.length) {
        const near = map.queryRenderedFeatures(
          [
            [pt.x - 8, pt.y - 8],
            [pt.x + 8, pt.y + 8],
          ],
          { layers: [L_3D] },
        );
        return selectLocal(hits[0], at, near);
      }
      onSelectRef.current(null, []);
      const natHits = map.getLayer(L_NATIONAL) ? map.queryRenderedFeatures(pt, { layers: [L_NATIONAL] }) : [];
      if (!natHits.length) return;
      if (!map.getSource(SRC_NATIONAL)) return latest.current.onNationalClick?.(at);
      selectNational(natHits[0], at);
    });
    map.on("moveend", () => {
      const c = map.getCenter();
      latest.current.onMoveEnd?.({ lng: c.lng, lat: c.lat });
    });
    map.on("mouseenter", L_3D, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseenter", L_NATIONAL, () => (map.getCanvas().style.cursor = "help"));
    map.on("mouseleave", L_NATIONAL, () => (map.getCanvas().style.cursor = ""));
    map.on("mouseleave", L_3D, () => (map.getCanvas().style.cursor = ""));

    return () => {
      readyRef.current = false;
      markers.current.forEach((m) => m.remove());
      map.remove();
      mapRef.current = null;
      appliedColors.current.clear();
      appliedMatch.current.clear();
      appliedSel.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.styleUrl]);

  function applyStates() {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const { colorByFid, matchedFids, selectedFid, defaultColor, nonTargetColor } = latest.current;
    // 色
    for (const [fid] of appliedColors.current) {
      if (!colorByFid.has(fid)) {
        map.setFeatureState({ source: SRC, id: fid }, { color: null });
        appliedColors.current.delete(fid);
      }
    }
    for (const [fid, color] of colorByFid) {
      if (appliedColors.current.get(fid) !== color) {
        map.setFeatureState({ source: SRC, id: fid }, { color });
        appliedColors.current.set(fid, color);
      }
    }
    for (const id of [L_3D]) map.setPaintProperty(id, "fill-extrusion-color", localColor(defaultColor, nonTargetColor) as never);
    for (const id of [L_NATIONAL])
      if (map.getLayer(id))
        map.setPaintProperty(
          id,
          "fill-extrusion-color",
          (map.getSource(SRC_NATIONAL) ? nationalColor(defaultColor, nonTargetColor) : defaultColor) as never,
        );
    // フィルター該当
    const nextMatch = matchedFids ?? new Set<number>();
    for (const fid of appliedMatch.current)
      if (!nextMatch.has(fid)) map.setFeatureState({ source: SRC, id: fid }, { match: false });
    for (const fid of nextMatch)
      if (!appliedMatch.current.has(fid)) map.setFeatureState({ source: SRC, id: fid }, { match: true });
    appliedMatch.current = new Set(nextMatch);
    // 選択
    if (appliedSel.current !== selectedFid) {
      if (appliedSel.current !== null) map.setFeatureState({ source: SRC, id: appliedSel.current }, { selected: false });
      if (selectedFid !== null) map.setFeatureState({ source: SRC, id: selectedFid }, { selected: true });
      appliedSel.current = selectedFid;
    }
  }

  function applyPoi() {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    for (const layer of map.getStyle().layers ?? []) {
      const sl = (layer as { "source-layer"?: string })["source-layer"];
      if (layer.type === "symbol" && sl === "poi")
        map.setLayoutProperty(layer.id, "visibility", latest.current.hidePoiLabels ? "none" : "visible");
    }
  }

  function applyPins() {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    markers.current.forEach((m) => m.remove());
    markers.current = latest.current.pins.map((pin) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `pin pin--${pin.kind}${latest.current.selectedFid === pin.fid ? " pin--selected" : ""}`;
      el.style.setProperty("--pin-color", pin.color);
      el.setAttribute("aria-label", pin.label);
      el.title = pin.label;
      el.innerHTML = `<span class="pin__head">${pin.kind === "match" ? CHECK_SVG : BUILDING_SVG}</span>`;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelectRef.current(pin.fid, []);
      });
      return new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([pin.lng, pin.lat]).addTo(map);
    });
  }

  useEffect(applyStates, [p.colorByFid, p.matchedFids, p.selectedFid, p.defaultColor, p.nonTargetColor]);
  useEffect(applyPoi, [p.hidePoiLabels]);

  // 参考情報によるフィルター該当（全国タイルは cid、独自GeoJSONは fid で feature-state）
  const appliedHint = useRef(new Set<string>());
  const localFidByCid = useRef<Map<string, number> | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    if (!localFidByCid.current)
      localFidByCid.current = new Map(p.candidates.features.map((f) => [f.properties.candidate_id.replace(/^osm:/, ""), f.properties.fid]));
    const next = p.hintMatchedCids ?? new Set<string>();
    const set = (cid: string, v: boolean) => {
      const fid = localFidByCid.current!.get(cid);
      if (fid !== undefined) map.setFeatureState({ source: SRC, id: fid }, { hint: v });
      else if (map.getSource(SRC_NATIONAL)) map.setFeatureState({ source: SRC_NATIONAL, sourceLayer: "building", id: cid }, { hint: v });
    };
    for (const cid of appliedHint.current) if (!next.has(cid)) set(cid, false);
    for (const cid of next) if (!appliedHint.current.has(cid)) set(cid, true);
    appliedHint.current = new Set(next);
  }, [p.hintMatchedCids, p.candidates, ready]);

  // 会社の色で建物全体を塗る（feature-state "company"）。差分だけ更新する
  const appliedCompany = useRef(new Map<string, string>());
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    if (!localFidByCid.current)
      localFidByCid.current = new Map(p.candidates.features.map((f) => [f.properties.candidate_id.replace(/^osm:/, ""), f.properties.fid]));
    const next = p.companyColorByCid ?? new Map<string, string>();
    const set = (cid: string, v: string | null) => {
      const fid = localFidByCid.current!.get(cid);
      if (fid !== undefined) map.setFeatureState({ source: SRC, id: fid }, { company: v });
      else if (map.getSource(SRC_NATIONAL)) map.setFeatureState({ source: SRC_NATIONAL, sourceLayer: "building", id: cid }, { company: v });
    };
    for (const cid of appliedCompany.current.keys()) if (!next.has(cid)) set(cid, null);
    for (const [cid, c] of next) if (appliedCompany.current.get(cid) !== c) set(cid, c);
    appliedCompany.current = new Map(next);
  }, [p.companyColorByCid, p.candidates, ready]);

  // 企業情報がある建物（feature-state "info"）。差分だけ更新する
  const appliedInfo = useRef(new Set<string>());
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    if (!localFidByCid.current)
      localFidByCid.current = new Map(p.candidates.features.map((f) => [f.properties.candidate_id.replace(/^osm:/, ""), f.properties.fid]));
    const next = p.infoCids ?? new Set<string>();
    const set = (cid: string, v: boolean) => {
      const fid = localFidByCid.current!.get(cid);
      if (fid !== undefined) map.setFeatureState({ source: SRC, id: fid }, { info: v });
      else if (map.getSource(SRC_NATIONAL)) map.setFeatureState({ source: SRC_NATIONAL, sourceLayer: "building", id: cid }, { info: v });
    };
    for (const cid of appliedInfo.current) if (!next.has(cid)) set(cid, false);
    for (const cid of next) if (!appliedInfo.current.has(cid)) set(cid, true);
    appliedInfo.current = new Set(next);
  }, [p.infoCids, p.candidates, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    (map.getSource(SRC_PINS) as GeoJSONSource | undefined)?.setData((p.hintPins ?? EMPTY_FC) as never);
  }, [p.hintPins, ready]);

  const appliedNatSel = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !map.getSource(SRC_NATIONAL)) return;
    const next = p.selectedNationalCid ?? null;
    if (appliedNatSel.current === next) return;
    if (appliedNatSel.current)
      map.setFeatureState({ source: SRC_NATIONAL, sourceLayer: "building", id: appliedNatSel.current }, { selected: false });
    if (next) map.setFeatureState({ source: SRC_NATIONAL, sourceLayer: "building", id: next }, { selected: true });
    appliedNatSel.current = next;
  }, [p.selectedNationalCid]);
  useEffect(applyPins, [p.pins, p.selectedFid]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData(p.candidates as never);
  }, [p.candidates]);

  useEffect(() => {
    if (!p.fly || !mapRef.current) return;
    mapRef.current.flyTo({ center: [p.fly.lng, p.fly.lat], zoom: p.fly.zoom ?? 17, essential: true }); // 傾き（3D/2D）は今のまま
  }, [p.fly]);

  return <div ref={ref} className="map" role="application" aria-label="3D建物マップ" />;
}

const BUILDING_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M5 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v5h3a1 1 0 0 1 1 1v11h-6v-4h-2v4H5Zm3-14v2h2V7H8Zm4 0v2h2V7h-2Zm-4 4v2h2v-2H8Zm4 0v2h2v-2h-2Zm4 1v2h2v-2h-2Zm0 4v2h2v-2h-2Z"/></svg>';
const CHECK_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
