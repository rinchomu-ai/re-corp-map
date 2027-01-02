/**
 * 3D地図（MapLibre GL JS）
 *
 * 方式: ベースマップ標準の建物は非表示にし、建物候補フットプリントを fill-extrusion で独自に押し出し描画。
 *       promoteId=fid で feature-state を使い、建物ごとに色・選択状態を切り替える。
 *       （= 地図SDK標準の3D建物IDに依存しないため、ID安定性・独自形状・着色の要件を満たす）
 */
import { versioned } from "../data/dataVersion";
import { loadConstruction } from "../data/construction";
import { siteNotice } from "../domain/construction";
import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MLMap, GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre v6 はワーカーを別ファイルで読み込む。Viteにワーカーとしてバンドルさせ、そのURLを渡す
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

maplibregl.setWorkerUrl(workerUrl);
import { FAST_SCHEME, fastTileLoader } from "./fastTiles";
import { setMapIdle, setMapMoving } from "./calm";
import { insidePoint } from "../domain/insidePoint";
import { speedUpTileState } from "./tileStateSpeedup";
let pmtilesRegistered = false;
import type { CandidateCollection } from "../data/load";
import { INITIAL_VIEW } from "../domain/area";
import { LocateControl, markBooted, markBooting, PitchToggleControl, RotateTiltControl, readSavedView, storeSavedView } from "./viewControls";
import { HINT_MATCH_COLOR, INFO_COLOR, NAMED_COLOR, SELECTED_COLOR } from "../domain/logic";
import { loadPoiRegion } from "../components/PoiName";
import { facilityBaseName, useAddFacility, useFacility, useFacilityKeys } from "../data/facilities";
import { useOverrideHeights, useOverrideKeySets, useRemovedNames } from "../data/overrides";
import { centroidOf, groundAt, groundsFrom, inGround } from "./grounds";
import { isTappableCandidate, tappableExpression } from "../domain/candidateRules";
import { DEFAULT_RENDER_HEIGHT_M } from "../components/info";
import { pickFrontmost } from "./frontmost";
import { replayFS, setFS } from "./featureStateMemo";
import { loadExtraBuildingsIn, loadMeasuredHeightsIn, measuredHeightOf } from "../domain/plateau";
import { loadTextHeights } from "../domain/textHeights";

const LOCAL_TAPPABLE = tappableExpression({ building: "building", name: "name", height: "height_m", levels: "levels" });
const NATIONAL_TAPPABLE = tappableExpression();
/**
 * 描画の高さ。実測（PLATEAU、feature-state "ph"）> 高さタグ > 資料の高さ（th）> 階数×3.3m > 資料の階数×3.3m（tl）> 仮の9m。
 * 階数がない建物で ["*", null, 3.3] がエラーになると高さ0（平ら）で描かれるため、coalesce ではなく値の有無で分ける
 */
const NATIONAL_HEIGHT = [
  "case",
  // 指摘で直した高さ・階数（feature-state "oh"）がいちばん優先（2026-12-02：カードの高さどおりに立てる）
  [">", ["to-number", ["feature-state", "oh"], 0], 0],
  ["to-number", ["feature-state", "oh"]],
  [">", ["to-number", ["feature-state", "ph"], 0], 0],
  ["to-number", ["feature-state", "ph"]],
  [">", ["to-number", ["get", "height"], 0], 0],
  ["to-number", ["get", "height"]],
  // 指摘で直した階数（×3.3m。元の階数の代わり）
  [">", ["to-number", ["feature-state", "ol"], 0], 0],
  ["to-number", ["feature-state", "ol"]],
  // 調査データの文章の「高さ◯m」（2026-12-03。src/domain/textHeights.ts）
  [">", ["to-number", ["feature-state", "th"], 0], 0],
  ["to-number", ["feature-state", "th"]],
  [">", ["to-number", ["get", "levels"], 0], 0],
  ["*", ["to-number", ["get", "levels"]], 3.3],
  // 調査データの文章の「地上◯階」×3.3m（OSM の階数がないときだけ）
  [">", ["to-number", ["feature-state", "tl"], 0], 0],
  ["to-number", ["feature-state", "tl"]],
  DEFAULT_RENDER_HEIGHT_M,
];
/** 実測の高さを使う建物は下端を地面に（OSM の min_height と実測の高さが食い違うと壁が逆転するため） */
const MEASURED_OR_FIXED = ["any", [">", ["to-number", ["feature-state", "oh"], 0], 0], [">", ["to-number", ["feature-state", "ph"], 0], 0]];
const NATIONAL_BASE = ["case", MEASURED_OR_FIXED, 0, ["coalesce", ["get", "min_height"], 0]];
const LOCAL_HEIGHT = [
  "case",
  [">", ["to-number", ["feature-state", "oh"], 0], 0],
  ["to-number", ["feature-state", "oh"]],
  [">", ["to-number", ["feature-state", "ph"], 0], 0],
  ["to-number", ["feature-state", "ph"]],
  // 高さタグの建物はタグの高さ、それ以外は直した階数×3.3m（カードと同じ順。2026-12-06）
  ["==", ["get", "render_height_basis"], "source_height"],
  ["get", "render_height"],
  [">", ["to-number", ["feature-state", "ol"], 0], 0],
  ["to-number", ["feature-state", "ol"]],
  ["get", "render_height"],
];
const LOCAL_BASE = ["case", MEASURED_OR_FIXED, 0, ["get", "render_min_height"]];

const NOT_TARGET_MSG = "建物候補の対象外の建物です（住宅・小規模な建物・学校など）。企業情報は調べていません。建物名や会社を知っていれば、下の「この建物の情報を送る」から教えてください。";

/** 独自GeoJSON：選択中 > 建物レコードの色 > 候補（対象）> 対象外 */
function localColor(defaultColor: string, nonTarget: string) {
  return [
    "case",
    ["boolean", ["feature-state", "selected"], false],
    SELECTED_COLOR,
    // 会社の色（ふだんの地図と、REITタブのスポンサーの色）を、絞り込みの強調色より先に見る（2026-12-02）
    ["to-boolean", ["feature-state", "company"]],
    ["feature-state", "company"],
    ["boolean", ["feature-state", "hint"], false],
    HINT_MATCH_COLOR,
    ["to-boolean", ["feature-state", "color"]],
    ["feature-state", "color"],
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
    // 会社の色（ふだんの地図と、REITタブのスポンサーの色）を、絞り込みの強調色より先に見る（2026-12-02）
    ["to-boolean", ["feature-state", "company"]],
    ["feature-state", "company"],
    ["boolean", ["feature-state", "hint"], false],
    HINT_MATCH_COLOR,
    ["boolean", ["feature-state", "info"], false],
    INFO_COLOR,
    // 指摘や修正で会社を入れた建物（参考情報の表示を切り替えても消えないよう、別の印で持つ）
    ["boolean", ["feature-state", "ovinfo"], false],
    INFO_COLOR,
    ["boolean", ["feature-state", "named"], false],
    NAMED_COLOR,
    // 地図データに建物名がある建物も「建物名だけ判明」の色（押して情報を送れる）
    [">", ["length", ["to-string", ["coalesce", ["get", "name"], ""]]], 0],
    NAMED_COLOR,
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
  /** リンクや「← 地図」で開いたとき：途中を見せずにすぐその場所を出す。もう見えていれば動かさない */
  link?: boolean;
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
  /** リンクや「← 地図」で開いた建物を指す目印 */
  spot?: { lng: number; lat: number } | null;
  /** 画面上の「現在地」ボタンが押された（押した時刻）。地図の現在地ボタンと同じ動き（断られていれば許可を聞き、いいえなら東京駅） */
  locateReq?: number;
  extraAttribution: string;
  onSelect: (fid: number | null, nearby: number[]) => void;
  onReady?: () => void;
  /** 全国表示（個別識別なし）の建物がタップされた */
  onNationalClick?: (at: { lng: number; lat: number }) => void;
  /** 案内メッセージ（対象外の建物をタップした等） */
  onNotice?: (msg: string, at?: { lng: number; lat: number }, size?: { height: number | null; levels: number | null; cid?: string }) => void;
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
  /** 会社名を出す建物の cid（null なら全部。ほかの建物は建物名を出す） */
  pinCompanyCids?: string[] | null;
  onHintPinClick?: (cid: string, lng: number, lat: number) => void;
  /** 地図の移動が止まったとき（中心の位置。建物一覧を近い順に並べるため） */
  onMoveEnd?: (center: { lng: number; lat: number }, bounds: [number, number, number, number]) => void;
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
/** 建物は不透明にする。少しでも半透明だと、描画プログラムが全部の建物を2回ずつ描くため重い（以前は0.92。2026-12-22） */
const BUILDING_OPACITY = 1;
const L_OUTLINE = "bldg-outline";
const L_NATIONAL = "bldg-national";
/** 駐車場・工場のマーク（全国の建物タイルの上に出す記号） */
const L_BUILDING_MARK = "building-mark";
const BUILDING_MARKS: [string, string][] = [
  ["mark-parking", "🅿️"],
  ["mark-factory", "🏭"],
];
const NAME_OF = ["to-string", ["coalesce", ["get", "name"], ""]];
/** 駐車場の建物：建物の種類が parking か、名前に「駐車場」「パーキング」がある（名前があってもマークだけ出す） */
const PARKING_EXPR = ["any", ["==", ["get", "building"], "parking"], ["in", "駐車場", NAME_OF], ["in", "パーキング", NAME_OF]];
const MARK_SIZE = ["interpolate", ["linear"], ["zoom"], 16, 0.8, 18, 1.1];
const SRC_FACTORY_MARKS = "factory-marks";
const L_FACTORY_MARK = "factory-mark";
/** 絵文字をマークの画像にする（地図の文字の書体には絵文字がないため、画面の書体で描いて画像にする） */
function emojiImage(emoji: string): ImageData | null {
  try {
    const size = 48;
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    // 白い丸の上に記号を描く（建物の色の上でも見えるように）
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `${Math.round(size * 0.62)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(emoji, size / 2, size / 2 + 2);
    return ctx.getImageData(0, 0, size, size);
  } catch {
    return null;
  }
}
const SRC_NATIONAL = "national";
const SRC_PINS = "hint-pins";
/** 建物名のラベル（会社の情報がある建物・資料の物件名。public/data/names/l/<地域>.json） */
const SRC_NAMES = "building-names";
const L_NAME_LABEL = "building-name-label";
/** 地図（OSM）にない、PLATEAU（国の測量）の建物 */
const SRC_EXTRA = "plateau-extra";
const L_EXTRA = "plateau-extra-3d";
const EXTRA_MSG = "今の地図（OpenStreetMap）にない建物です。国の3D都市モデル（PLATEAU）の測量データから足しています。企業情報はまだありません（下から建物名や会社を送れます）。";
/** PLATEAU の建物の色：指摘で会社や名前が付いた建物は全国の建物と同じ色（2026-12-31 利用者の指摘「色ないんだけど」）。ほかは高さ15m以上なら建物候補と同じ色、低ければ対象外の色 */
export function extraColor(defaultColor: string, nonTarget: string) {
  return [
    "case",
    ["boolean", ["feature-state", "selected"], false],
    SELECTED_COLOR,
    ["to-boolean", ["feature-state", "company"]],
    ["feature-state", "company"],
    ["boolean", ["feature-state", "hint"], false],
    HINT_MATCH_COLOR,
    ["any", ["boolean", ["feature-state", "info"], false], ["boolean", ["feature-state", "ovinfo"], false]],
    INFO_COLOR,
    ["boolean", ["feature-state", "named"], false],
    NAMED_COLOR,
    [">=", ["get", "h"], 15],
    defaultColor,
    nonTarget,
  ];
}
/** 独自データにない建物の色を付ける先。"plateau/…" は PLATEAU だけの建物の層、ほかは全国の建物のタイル */
export const stateTarget = (cid: string) =>
  cid.startsWith("plateau/") ? { source: SRC_EXTRA, id: cid.slice("plateau/".length) } : { source: SRC_NATIONAL, sourceLayer: "building", id: cid };
const L_PIN_DOT = "hint-pin-dot";
const L_PIN_LABEL = "hint-pin-label";
/** 計画中・工事中の建物（通常の建物と同じ見た目。public/data/planned.json。会社の色は companyColorByCid の "planned/<id>"） */
const SRC_PLANNED = "planned-buildings";
const L_PLANNED = "planned-buildings-3d";
const plannedCid = (id: unknown) => `planned/${String(id)}`;
/** 計画中の建物のデータを地図に入れる（会社の色があれば "color" に入れる） */
function applyPlanned(map: MLMap, fc: { features?: { properties: Record<string, unknown> }[] } | null, colors?: Map<string, string> | null) {
  if (!fc?.features) return;
  const features = fc.features.map((f) => ({ ...f, properties: { ...f.properties, color: colors?.get(plannedCid(f.properties.id)) ?? null } }));
  (map.getSource(SRC_PLANNED) as GeoJSONSource | undefined)?.setData({ ...fc, features } as never);
}
/** 建設中・建設予定の場所（斜めしまの印。public/data/construction.json。2027-01-03 ユーザー指示） */
const SRC_CON = "construction-sites";
const L_CON_FILL = "construction-fill";
const L_CON_LINE = "construction-line";
const L_CON_LABEL = "construction-label";
const CON_MIN_ZOOM = 13;
/** 黄色と黒の斜めしまの模様（工事の柵の色） */
function stripeImage(): { width: number; height: number; data: Uint8ClampedArray } {
  const n = 16;
  const data = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) data.set((x + y) % n < n / 2 ? [255, 204, 0, 255] : [58, 58, 58, 255], (y * n + x) * 4);
  return { width: n, height: n, data };
}
const EMPTY_FC = { type: "FeatureCollection", features: [] };

/** 独自データの建物候補に、読み込み済みの PLATEAU の実測の高さ（feature-state "ph"）を入れる */
function applyCandidateHeights(map: MLMap, fc: Props["candidates"]) {
  if (!map.getSource(SRC)) return;
  for (const f of fc.features) {
    const h = measuredHeightOf(String(f.properties.candidate_id).replace(/^osm:/, ""));
    if (h) setFS(map, { source: SRC, id: f.properties.fid }, { ph: h });
  }
}

export function MapView(p: Props) {
  // 指摘や修正で会社・名前を入れた建物、施設にまとめた棟にも色を付けて押せるようにする
  const overrideKeys = useOverrideKeySets();
  const overrideHeights = useOverrideHeights();
  // 管理ページで「違う」とした推定の名前は、地図のラベルにも出さない（2026-12-06）
  const removedNames = useRemovedNames();
  const removedNamesRef = useRef(removedNames);
  removedNamesRef.current = removedNames;
  const facilityKeys = useFacilityKeys();
  const facilityKeysRef = useRef(facilityKeys);
  facilityKeysRef.current = facilityKeys;
  // 広い敷地（皇居・公園・病院や学校の敷地など）の中の建物を、その場で1つの施設にまとめる
  const addFacility = useAddFacility();
  const addFacilityRef = useRef(addFacility);
  addFacilityRef.current = addFacility;
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const plannedFc = useRef<{ features?: { properties: Record<string, unknown> }[] } | null>(null);
  const readyRef = useRef(false);
  /** 地図の準備完了（feature-state を使う効果を、準備完了後にもう一度走らせるため） */
  const [ready, setReady] = useState(false);
  const replayCleanup = useRef<(() => void) | null>(null);
  const appliedColors = useRef(new Map<number, string>());
  const appliedSel = useRef<number | null>(null);
  const appliedMatch = useRef(new Set<number>());
  const markers = useRef<maplibregl.Marker[]>([]);
  const onSelectRef = useRef(p.onSelect);
  onSelectRef.current = p.onSelect;
  const latest = useRef(p);
  /** 建物名だけ判明している全国の建物（中の施設の名前がある cid）。色付けと「押せるか」に使う */
  const namedCids = useRef(new Set<string>());
  latest.current = p;
  const locateRef = useRef<LocateControl | null>(null);

  // ---- 初期化 ----
  useEffect(() => {
    if (!ref.current) return;
    if (p.nationalTilesUrl && !pmtilesRegistered) {
      maplibregl.addProtocol(FAST_SCHEME, fastTileLoader(new URL(p.nationalTilesUrl, location.href).href));
      pmtilesRegistered = true;
    }
    // 更新したときは、さっきまで見ていた場所をそのまま出す（このタブの中だけ覚える。2026-12-06）
    const crashedBefore = markBooting();
    const saved0 = readSavedView();
    // 前回、地図が描ける前に落ちていたら、同じ場所へ戻すが拡大と傾きは抑える（重い場所で落ち続けるのを防ぐ。復元は1回だけ）
    const saved = saved0 && crashedBefore ? { ...saved0, zoom: Math.min(saved0.zoom, 14), pitch: 0 } : saved0;
    const start = saved ?? INITIAL_VIEW;
    const map = new maplibregl.Map({
      container: ref.current,
      style: p.styleUrl,
      center: start.center,
      zoom: start.zoom,
      pitch: start.pitch,
      bearing: start.bearing,
      maxPitch: 70,
      // 画面の細かさが3倍のスマホでは描く点が多すぎて動きが重くなるので、2倍までにする（見た目はほぼ同じ。2026-12-22）
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      attributionControl: { compact: true, customAttribution: p.extraAttribution },
      // 標準ボタンの説明文を日本語に
      locale: {
        "NavigationControl.ZoomIn": "拡大",
        "NavigationControl.ZoomOut": "縮小",
        "NavigationControl.ResetBearing": "北を上に戻す（回転・傾き：パソコンは右クリックを押したままドラッグ、またはCtrl＋ドラッグ／スマホは2本指）",
        "AttributionControl.ToggleAttribution": "地図の出典を表示",
        "AttributionControl.MapFeedback": "地図の誤りを報告",
      },
    });
    mapRef.current = map;
    // 指やマウスを離したあと、すっと滑ってゆっくり止まるように（標準は2500で、すぐ止まる。2026-12-22）
    map.dragPan.enable({ linearity: 0.3, easing: (t: number) => 1 - (1 - t) ** 3, deceleration: 1700, maxSpeed: 1900 });
    // 動いている最中は、裏の重い処理（会社データの反映）を待たせる
    map.on("movestart", () => setMapMoving(true));
    map.on("moveend", () => setMapMoving(false));
    map.once("idle", setMapIdle);
    // 位置は、地図が描ける前から（動かすたびに間引いて）覚える。落ちて開き直されても元の場所に戻る
    let lastStore = 0;
    const keepView = () => {
      const now = Date.now();
      if (now - lastStore < 1500) return;
      lastStore = now;
      storeSavedView({ center: map.getCenter().toArray() as [number, number], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() });
    };
    map.on("move", keepView);
    map.on("moveend", () => {
      lastStore = 0;
      keepView();
    });
    // 狭い画面では地図の出典（帯）が最初から開いて下側を大きく覆うので、最初は閉じて「i」ボタンだけにする
    map.once("idle", () => {
      map.getContainer().querySelector(".maplibregl-ctrl-attrib.maplibregl-compact-show")?.classList.remove("maplibregl-compact-show");
    });
    if (import.meta.env.DEV) (window as unknown as { __map: MLMap }).__map = map;
    // 右下：現在地（青い丸）・3D/2D 切り替え・ズーム・方位（北に戻す）。どれも何度でも押せる
    const locate = new LocateControl((msg) => latest.current.onNotice?.(msg), { lng: INITIAL_VIEW.center[0], lat: INITIAL_VIEW.center[1], zoom: INITIAL_VIEW.zoom });
    locateRef.current = locate;
    map.addControl(locate, "bottom-right");
    map.addControl(new PitchToggleControl(), "bottom-right");
    map.addControl(new RotateTiltControl(), "bottom-right");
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
          tiles: [`${FAST_SCHEME}://b/{z}/{x}/{y}`],
          minzoom: 13,
          maxzoom: 14,
          promoteId: { building: "cid" },
          attribution: "建物形状: © OpenStreetMap contributors (ODbL)",
        });
        speedUpTileState(map, SRC_NATIONAL);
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
              "fill-extrusion-height": NATIONAL_HEIGHT as never,
              "fill-extrusion-base": NATIONAL_BASE as never,
              "fill-extrusion-opacity": BUILDING_OPACITY,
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
              "fill-extrusion-opacity": BUILDING_OPACITY,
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
            "fill-extrusion-height": LOCAL_HEIGHT as never,
            "fill-extrusion-base": LOCAL_BASE as never,
            "fill-extrusion-opacity": BUILDING_OPACITY,
            "fill-extrusion-vertical-gradient": true,
          },
        },
        firstSymbol,
      );
      // 地図（OSM）にない、PLATEAU の建物（その地域が映ったときに読み込む）
      map.addSource(SRC_EXTRA, { type: "geojson", data: EMPTY_FC as never, promoteId: "id" });
      map.addLayer(
        {
          id: L_EXTRA,
          type: "fill-extrusion",
          source: SRC_EXTRA,
          minzoom: 13,
          paint: {
            "fill-extrusion-color": extraColor(latest.current.defaultColor, latest.current.nonTargetColor) as never,
            "fill-extrusion-height": ["get", "h"],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": BUILDING_OPACITY,
          },
        },
        firstSymbol,
      );
      // 建設中・建設予定の場所：地面に斜めしま。建物の立体より先（下）に描く。近づいたときに初めてデータを読む
      if (!map.hasImage("construction-stripe")) map.addImage("construction-stripe", stripeImage(), { pixelRatio: 2 });
      map.addSource(SRC_CON, { type: "geojson", data: EMPTY_FC as never, attribution: "建設中の場所: © OpenStreetMap contributors (ODbL)" });
      const underBuildings = map.getLayer(L_NATIONAL) ? L_NATIONAL : L_3D;
      map.addLayer({ id: L_CON_FILL, type: "fill", source: SRC_CON, minzoom: CON_MIN_ZOOM, paint: { "fill-pattern": "construction-stripe", "fill-opacity": 0.55 } }, underBuildings);
      map.addLayer({ id: L_CON_LINE, type: "line", source: SRC_CON, minzoom: CON_MIN_ZOOM, paint: { "line-color": "#3a3a3a", "line-width": 1.2, "line-dasharray": [3, 2] } }, underBuildings);
      const loadCon = () => {
        if (map.getZoom() < CON_MIN_ZOOM) return;
        map.off("moveend", loadCon);
        void loadConstruction().then((d) => {
          if (d && mapRef.current === map) (map.getSource(SRC_CON) as GeoJSONSource | undefined)?.setData(d as never);
          else if (!d && mapRef.current === map) map.on("moveend", loadCon);
        });
      };
      map.on("moveend", loadCon);
      loadCon();
      // 計画中・工事中の建物（形を手で入れたもの）。既存の建物と見分けがつくよう半透明＋点線
      map.addSource(SRC_PLANNED, { type: "geojson", data: EMPTY_FC as never });
      map.addLayer({ id: L_PLANNED, type: "fill-extrusion", source: SRC_PLANNED, paint: { "fill-extrusion-color": ["coalesce", ["get", "color"], latest.current.defaultColor] as never, "fill-extrusion-height": ["get", "h"], "fill-extrusion-base": 0, "fill-extrusion-opacity": BUILDING_OPACITY } }, firstSymbol);
      fetch(versioned(`${import.meta.env.BASE_URL}data/planned.json`))
        .then((r) => (r.ok ? r.json() : EMPTY_FC))
        .then((fc) => { if (mapRef.current !== map) return; plannedFc.current = fc; applyPlanned(map, fc, latest.current.companyColorByCid); })
        .catch(() => {});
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
          "text-field": pinTextField(latest.current.pinCompanyCids) as never,
          "text-font": textFont as never,
          "text-size": 11,
          "text-anchor": "center",
          "text-max-width": 9,
          "text-optional": true,
        },
        paint: { "text-color": "#2b2f36", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
      });
      // 建物名のラベル。地図の元データの名前は濃い文字、資料から推定した名前（位置だけで結び付けたものを含む）は灰色の文字
      map.addSource(SRC_NAMES, { type: "geojson", data: EMPTY_FC as never, attribution: '建物名の一部：<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院（地理院タイルの注記を加工して作成）</a>' });
      map.addLayer(
        {
          id: L_NAME_LABEL,
          type: "symbol",
          source: SRC_NAMES,
          minzoom: 15,
          layout: {
            "text-field": ["get", "n"],
            "text-font": textFont as never,
            "text-size": 11,
            "text-anchor": "bottom",
            "text-offset": [0, -0.4],
            "text-max-width": 10,
            "text-optional": true,
          },
          // 駐車場は名前を出さずマークだけ（押すと名前が分かる。2026-12-02 ユーザー指示）
          filter: ["!", ["any", ["in", "駐車場", ["to-string", ["get", "n"]]], ["in", "パーキング", ["to-string", ["get", "n"]]]]] as never,
          paint: {
            "text-color": ["case", ["==", ["get", "k"], 0], "#2b2f36", "#6b7280"],
            "text-halo-color": "#ffffff",
            "text-halo-width": 1.4,
          },
        },
        L_PIN_DOT,
      );
      // 建設中・建設予定の場所の文字
      map.addLayer(
        {
          id: L_CON_LABEL,
          type: "symbol",
          source: SRC_CON,
          minzoom: 16,
          layout: { "text-field": ["case", ["==", ["get", "name"], ""], "🚧", ["concat", "🚧 ", ["get", "name"]]] as never, "text-font": textFont as never, "text-size": 11, "text-max-width": 10, "text-optional": true },
          paint: { "text-color": "#8a4b00", "text-halo-color": "#ffffff", "text-halo-width": 1.4 },
        },
        L_PIN_DOT,
      );
      // 駐車場（🅿️）と、名前のない工場（🏭）のマーク（2026-12-02 ユーザー指示「紛らわしいのでマークだけ」）。
      // 街区が見えるくらい近づいたとき（ズーム16以上）だけ出す。マークは押しても建物の押下と同じ（建物のカードが開く）
      if (map.getSource(SRC_NATIONAL)) {
        for (const [id, emoji] of BUILDING_MARKS) if (!map.hasImage(id)) { const img = emojiImage(emoji); if (img) map.addImage(id, img, { pixelRatio: 2 }); }
        map.addLayer({
          id: L_BUILDING_MARK,
          type: "symbol",
          source: SRC_NATIONAL,
          "source-layer": "building",
          minzoom: 16,
          filter: PARKING_EXPR as never,
          layout: {
            "icon-image": "mark-parking",
            "icon-size": MARK_SIZE as never,
            "icon-allow-overlap": false,
            "icon-padding": 2,
          },
        });
      }
      // 🏭は、敷地の名前も中の施設名もない工場だけ（scripts/ingest/factory-names.ts が出す位置。地域ごとに読む）
      map.addSource(SRC_FACTORY_MARKS, { type: "geojson", data: EMPTY_FC as never });
      map.addLayer({
        id: L_FACTORY_MARK,
        type: "symbol",
        source: SRC_FACTORY_MARKS,
        minzoom: 16,
        layout: { "icon-image": "mark-factory", "icon-size": MARK_SIZE as never, "icon-allow-overlap": false, "icon-padding": 2 },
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
      const loadHeights = () => {
        if (map.getZoom() < 13) return;
        const b = map.getBounds();
        for (const p of loadMeasuredHeightsIn([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]))
          p.then((hs) => {
            if (mapRef.current !== map) return;
            const nat = !!map.getSource(SRC_NATIONAL);
            for (const [cid, h] of hs) if (nat) setFS(map, stateTarget(cid), { ph: h });
            // 独自データの建物候補にも入れる（候補の cid は "osm:way/…"、高さの表は "way/…"。2026-12-06：そろえずに引いていて、候補には実測の高さが1棟も入っていなかった）
            if (hs.size) applyCandidateHeights(map, latest.current.candidates); // 新しい高さが届いたときだけ（毎回やると全候補に付け直して重い）
          });
        for (const p of loadExtraBuildingsIn([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]))
          p.then((fc) => {
            if (mapRef.current !== map || !fc) return;
            (map.getSource(SRC_EXTRA) as GeoJSONSource | undefined)?.setData(fc as never);
          });
      };
      // 調査データの文章から取った階数・高さ（全国で1つのファイル。近づいたときに1回だけ読む。2026-12-03）
      let textAsked = false;
      const loadText = () => {
        if (textAsked || map.getZoom() < 13 || !map.getSource(SRC_NATIONAL)) return;
        textAsked = true;
        void loadTextHeights().then((hs) => {
          if (mapRef.current !== map) return;
          for (const [cid, t] of hs)
            setFS(map, stateTarget(cid), { th: t.height ?? 0, tl: t.levels ? Math.round(t.levels * 3.3 * 10) / 10 : (t.guess ?? 0) });
        });
      };
      map.on("moveend", loadHeights);
      map.on("moveend", loadText);
      loadHeights();
      loadText();
      // 建物名のラベルは、近づいた（ズーム15以上）ときに、映っている地域（0.25度格子）の分だけ読む
      const nameRegions = new Set<string>();
      const nameFeatures: unknown[] = [];
      const factoryFeatures: unknown[] = [];
      const loadNames = () => {
        if (map.getZoom() < 15) return;
        const b = map.getBounds();
        const jobs: Promise<void>[] = [];
        for (let y = Math.floor(b.getSouth() * 4); y <= Math.floor(b.getNorth() * 4); y++)
          for (let x = Math.floor(b.getWest() * 4); x <= Math.floor(b.getEast() * 4); x++) {
            const key = `${y}_${x}`;
            if (nameRegions.has(key)) continue;
            nameRegions.add(key);
            // 建物ごとの名前（中の施設の名前）がある建物に「建物名だけ判明」の色を付け、押せるようにする
            void loadPoiRegion(key).then((m) => {
              if (mapRef.current !== map || !map.getSource(SRC_NATIONAL)) return;
              for (const cid of Object.keys(m)) {
                if (namedCids.current.has(cid)) continue;
                namedCids.current.add(cid);
                setFS(map, stateTarget(cid), { named: true });
              }
            });
            // 名前の分からない工場の🏭の位置
            void fetch(`${import.meta.env.BASE_URL}data/marks/f/${key}.json`)
              .then((r) => (r.ok ? (r.json() as Promise<[number, number][]>) : []))
              .then((a) => {
                if (!a.length || mapRef.current !== map) return;
                for (const [lng, lat] of a) factoryFeatures.push({ type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties: {} });
                (map.getSource(SRC_FACTORY_MARKS) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: factoryFeatures } as never);
              })
              .catch(() => undefined);
            jobs.push(
              fetch(`${import.meta.env.BASE_URL}data/names/l/${key}.json`)
                .then((r) => (r.ok ? (r.json() as Promise<[number, number, string, number][]>) : []))
                .then((a) => {
                  for (const [lng, lat, n, k] of a) if (!removedNamesRef.current.has(n)) nameFeatures.push({ type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties: { n, k } });
                })
                .catch(() => undefined),
            );
          }
        if (jobs.length)
          Promise.all(jobs).then(() => {
            if (mapRef.current !== map) return;
            (map.getSource(SRC_NAMES) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: nameFeatures } as never);
          });
      };
      map.on("moveend", loadNames);
      loadNames();
      // 描画が作り直されたとき（WebGL の作り直し）・別のアプリから戻ったとき・ページが戻ってきたときに、
      // 覚えている建物の状態（会社の色・直した高さ・実測の高さなど）を丸ごと付け直す（2026-12-06 ユーザー指示「一度変えたら常にその表示に」）
      const replay = () => {
        if (mapRef.current === map) replayFS(map);
      };
      const onVisible = () => {
        if (document.visibilityState === "visible") setTimeout(replay, 300);
      };
      map.on("webglcontextrestored", replay);
      map.once("idle", replay);
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("pageshow", replay);
      replayCleanup.current = () => {
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("pageshow", replay);
      };
      readyRef.current = true;
      setReady(true);
      // 起動時には位置情報を聞かない（2026-12-17 ユーザー指示「いきなり位置情報を聞かれると不安になるので、現在地ボタンを押したときに聞く」）。
      // 許可済みの人でも自動では動かさず、現在地ボタンを押したときだけ現在地へ移動する。
      // 例外：現在地ボタン →「許可しますか」で OK → 読み込み直した直後だけは、ボタンの続きとして取り直す（断られたら手順を出す）
      locate.afterReload();
      map.on("moveend", () => {
        storeSavedView({ center: map.getCenter().toArray() as [number, number], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() });
        // 会社の索引を、見ている場所の周りから先に読むため（src/data/hintShards.ts）
        const c = map.getCenter();
        window.dispatchEvent(new CustomEvent("rcm:view", { detail: { lng: c.lng, lat: c.lat } }));
      });
      // 「読み込み中」は地図が描ける時点で消す（idle まで待つと周辺タイルを全部読むまで消えず、スマホで数十秒かかる）
      latest.current.onReady?.();
      // 会社の情報（数MB）は地図が描けてから読む（components/Hints.tsx）
      (window as { __rcmMapReady?: boolean }).__rcmMapReady = true;
      window.dispatchEvent(new Event("rcm:map-ready"));
      markBooted();
      applyStates();
      applyPoi();
      applyPins();
    });

    /** タップした PLATEAU の建物を選択の色にする（別の場所をタップしたら戻す） */
    let extraSel: string | null = null;
    const setExtraSelected = (id: string | null) => {
      if (extraSel !== null) setFS(map, { source: SRC_EXTRA, id: extraSel }, { selected: false });
      extraSel = id;
      if (id !== null) setFS(map, { source: SRC_EXTRA, id }, { selected: true });
    };
    type QF = { id?: string | number; properties: Record<string, unknown> };
    /** 押した建物の中の点。タイルの境目で切れた建物は、読み込み済みの切れ端のうちいちばん大きいものの中 */
    const pointInBuilding = (kind: string, f: { properties: Record<string, unknown>; geometry: { type: string; coordinates?: unknown } }, tapped: { lng: number; lat: number }) => {
      const pieces = kind === "national" && f.properties.cid ? map.querySourceFeatures(SRC_NATIONAL, { sourceLayer: "building", filter: ["==", ["get", "cid"], String(f.properties.cid)] as never }).map((x) => x.geometry as { type: string }) : [];
      const c = insidePoint([f.geometry, ...pieces]);
      return c ? { lng: c[0], lat: c[1] } : tapped;
    };
    /** 独自データの建物を選ぶ（対象外なら案内）。near: 近くの建物（候補の一覧用） */
    const selectLocal = (topF: QF, at: { lng: number; lat: number }, near: QF[]) => {
      const ok = (f: QF) =>
        latest.current.colorByFid.has(Number(f.id)) ||
        // 会社の色が付いている建物（関係のデータがある）は、低い・名前がなくても選べる
        !!latest.current.companyColorByCid?.has(String(f.properties.candidate_id ?? "").replace(/^osm:/, "")) ||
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
    /**
     * 押した建物が広い敷地（皇居・公園・病院や学校の敷地・墓地・自衛隊など）の中なら、敷地の中の建物を1つの施設にまとめる。
     * 施設名は敷地の名前、なければ中の建物の名前（〜病院・〜大学など）。まとめたら施設名を返す
     */
    const groupInGround = (cid: string, at: { lng: number; lat: number }): string | null => {
      if (!map.getSource("openmaptiles") || !map.getSource(SRC_NATIONAL)) return null;
      // 表で大学・病院などの施設になっている棟は、その施設のまま使う（2027-01-03）
      if (facilityKeysRef.current.has(cid.replace(/^osm:/, ""))) return null;
      const pick = (layer: "park" | "landuse") => map.querySourceFeatures("openmaptiles", { sourceLayer: layer }).map((f) => ({ layer, f: f as never }));
      const ground = groundAt([at.lng, at.lat], groundsFrom([...pick("park"), ...pick("landuse")]));
      if (!ground) return null;
      const members = new Map<string, string | null>();
      for (const f of map.querySourceFeatures(SRC_NATIONAL, { sourceLayer: "building" })) {
        const id = String(f.properties?.cid ?? f.id ?? "");
        if (!id || members.has(id)) continue;
        const c = centroidOf(f.geometry as never);
        if (c && inGround(c, ground)) members.set(id, (f.properties?.name as string) ?? null);
      }
      // 敷地の棟がもう施設の表に入っているのに押した棟だけ入っていない＝附属病院・銀行など別の施設。まとめない
      if ([...members.keys()].filter((c) => facilityKeysRef.current.has(c)).length * 2 > members.size) return null;
      members.set(cid, members.get(cid) ?? null);
      if (members.size < 3) return null;
      const name = ground.name ?? [...members.values()].map(facilityBaseName).find(Boolean) ?? null;
      if (!name) return null;
      addFacilityRef.current({ id: `g:${ground.id}`, name, kind: "敷地", members: [...members.keys()].sort(), separate: [] });
      return name;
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
      // 広い敷地の中の建物は、小さくても施設として選ぶ（皇居のように1棟ずつ押さなくてよいように）
      const groundName = groupInGround(String(pr.cid), at);
      if (groundName) return latest.current.onNationalSelect?.({ cid: String(pr.cid), ...tags, name: tags.name ?? groundName, lng: at.lng, lat: at.lat });
      if (!latest.current.companyColorByCid?.has(String(pr.cid)) && !namedCids.current.has(String(pr.cid)) && !facilityKeysRef.current.has(String(pr.cid)) && !tags.name && !isTappableCandidate({ ...tags, height: tags.height ?? measuredHeightOf(String(pr.cid)) }))
        return latest.current.onNotice?.(NOT_TARGET_MSG, at, { height: tags.height, levels: tags.levels, cid: String(pr.cid) });
      latest.current.onNationalSelect?.({ cid: String(pr.cid), ...tags, lng: at.lng, lat: at.lat });
    };
    map.on("click", (e) => {
      if (map.getLayer(L_PIN_DOT) && map.queryRenderedFeatures(e.point, { layers: [L_PIN_DOT] }).length) return;
      // 計画中・工事中の建物：通常の建物と同じカード（名前は「（予定）」付き）
      if (map.getLayer(L_PLANNED)) {
        const ph = map.queryRenderedFeatures(e.point, { layers: [L_PLANNED] })[0];
        if (ph) {
          const pr = ph.properties as Record<string, unknown>;
          const lv = Number(pr.levels);
          return latest.current.onNationalSelect?.({ cid: plannedCid(pr.id), name: String(pr.name), height: Number(pr.h) || null, levels: lv > 0 ? lv : null, building: "yes", ...pointInBuilding("planned", ph as never, { lng: e.lngLat.lng, lat: e.lngLat.lat }) });
        }
      }
      setExtraSelected(null);
      const pt = e.point;
      const tapped = { lng: e.lngLat.lng, lat: e.lngLat.lat };
      const q = (layer: string) => (map.getLayer(layer) ? map.queryRenderedFeatures(pt, { layers: [layer] }).slice(0, 3) : []);
      const hits = q(L_3D);
      const extraHits = q(L_EXTRA);
      const natHits = q(L_NATIONAL);
      // 押した点でいちばん手前に見える建物を選ぶ（2026-12-06：裏や足元に隠れた PLATEAU だけの低い建物が選ばれ、見た目と違う高さが出ていた）
      const front = pickFrontmost(map, [pt.x, pt.y], [
        ...hits.map((f) => ({ kind: "local" as const, f })),
        ...extraHits.map((f) => ({ kind: "extra" as const, f })),
        ...natHits.map((f) => ({ kind: "national" as const, f })),
      ]);
      // 所在地・Googleマップのリンクには、押した点の地面の位置ではなく、選んだ建物の中の点を使う（斜めから見ているので、高い建物ほど奥の別の建物にずれる。2026-12-22）
      const at = front ? pointInBuilding(front.kind, front.f, tapped) : tapped;
      if (front?.kind === "local") {
        const near = map.queryRenderedFeatures(
          [
            [pt.x - 8, pt.y - 8],
            [pt.x + 8, pt.y + 8],
          ],
          { layers: [L_3D] },
        );
        return selectLocal(front.f, at, near);
      }
      onSelectRef.current(null, []);
      const conAt = (q: maplibregl.PointLike) => (map.getLayer(L_CON_FILL) ? map.queryRenderedFeatures(q, { layers: [L_CON_FILL] })[0] : undefined);
      // 地図（OSM）にない、PLATEAU の建物：住所と実測の高さを案内に出す
      if (front?.kind === "extra") {
        const f = front.f;
        setExtraSelected(String(f.properties.id));
        // 建物番号を渡して、この建物にも指摘（建物名・会社など）を送れるようにする（PLATEAU の建物ID に plateau/ を付ける。2026-12-07）
        const con = conAt(map.project([at.lng, at.lat]));
        return latest.current.onNotice?.(con ? `${siteNotice(con.properties as never, true)}\n${EXTRA_MSG}` : EXTRA_MSG, at, { height: Number(f.properties.h) || null, levels: null, cid: `plateau/${String(f.properties.id)}` });
      }
      if (!front) {
        // 建物のない所で、建設中・建設予定の場所を押した
        const con = conAt(pt);
        if (con) latest.current.onNotice?.(siteNotice(con.properties as never, false), tapped);
        return;
      }
      if (!map.getSource(SRC_NATIONAL)) return latest.current.onNationalClick?.(at);
      selectNational(front.f, at);
    });
    map.on("moveend", () => {
      const c = map.getCenter();
      const b = map.getBounds();
      latest.current.onMoveEnd?.({ lng: c.lng, lat: c.lat }, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    });
    // カーソルの形。前は建物の層ごとに、マウスが1画素動くたびに下の建物を調べていて重かった。
    // 動かしている最中は調べず、止まっているときも0.1秒に1回だけにする（2026-12-22）
    let hoverAt: maplibregl.Point | null = null;
    let hoverTimer = 0;
    map.on("mousemove", (e) => {
      hoverAt = e.point;
      if (hoverTimer) return;
      hoverTimer = window.setTimeout(() => {
        hoverTimer = 0;
        if (mapRef.current !== map || !hoverAt || map.isMoving()) return;
        const layers = [L_3D, L_NATIONAL].filter((l) => map.getLayer(l));
        const top = layers.length ? map.queryRenderedFeatures(hoverAt, { layers }) : [];
        map.getCanvas().style.cursor = !top.length ? "" : top.some((f) => f.layer.id === L_3D) ? "pointer" : "help";
      }, 100);
    });

    return () => {
      readyRef.current = false;
      replayCleanup.current?.();
      replayCleanup.current = null;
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
        setFS(map, { source: SRC, id: fid }, { color: null });
        appliedColors.current.delete(fid);
      }
    }
    for (const [fid, color] of colorByFid) {
      if (appliedColors.current.get(fid) !== color) {
        setFS(map, { source: SRC, id: fid }, { color });
        appliedColors.current.set(fid, color);
      }
    }
    for (const id of [L_3D]) map.setPaintProperty(id, "fill-extrusion-color", localColor(defaultColor, nonTargetColor) as never);
    if (map.getLayer(L_EXTRA)) map.setPaintProperty(L_EXTRA, "fill-extrusion-color", extraColor(defaultColor, nonTargetColor) as never);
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
      if (!nextMatch.has(fid)) setFS(map, { source: SRC, id: fid }, { match: false });
    for (const fid of nextMatch)
      if (!appliedMatch.current.has(fid)) setFS(map, { source: SRC, id: fid }, { match: true });
    appliedMatch.current = new Set(nextMatch);
    // 選択
    if (appliedSel.current !== selectedFid) {
      if (appliedSel.current !== null) setFS(map, { source: SRC, id: appliedSel.current }, { selected: false });
      if (selectedFid !== null) setFS(map, { source: SRC, id: selectedFid }, { selected: true });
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
  const fidSource = useRef<Props["candidates"] | null>(null);
  /**
   * 候補が差し替わったら cid → fid の対応を作り直し、付け済みの印も忘れて全部付け直させる
   * （最初の空の候補で作った対応のまま残り、独自データの建物に色が付かないことがあった。2026-12-06）
   */
  const syncFidByCid = (c: Props["candidates"]) => {
    if (localFidByCid.current && fidSource.current === c) return;
    localFidByCid.current = new Map(c.features.map((f) => [f.properties.candidate_id.replace(/^osm:/, ""), f.properties.fid]));
    fidSource.current = c;
    appliedHint.current = new Set();
    appliedCompany.current = new Map();
    appliedInfo.current = new Set();
  };
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    syncFidByCid(p.candidates);
    const next = p.hintMatchedCids ?? new Set<string>();
    const set = (cid: string, v: boolean) => {
      const fid = localFidByCid.current!.get(cid);
      if (fid !== undefined) setFS(map, { source: SRC, id: fid }, { hint: v });
      else if (map.getSource(SRC_NATIONAL)) setFS(map, stateTarget(cid), { hint: v });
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
    syncFidByCid(p.candidates);
    const next = p.companyColorByCid ?? new Map<string, string>();
    const set = (cid: string, v: string | null) => {
      const fid = localFidByCid.current!.get(cid);
      if (fid !== undefined) setFS(map, { source: SRC, id: fid }, { company: v });
      else if (map.getSource(SRC_NATIONAL)) setFS(map, stateTarget(cid), { company: v });
    };
    for (const cid of appliedCompany.current.keys()) if (!next.has(cid)) set(cid, null);
    for (const [cid, c] of next) if (appliedCompany.current.get(cid) !== c) set(cid, c);
    appliedCompany.current = new Map(next);
    applyPlanned(map, plannedFc.current, p.companyColorByCid);
  }, [p.companyColorByCid, p.candidates, ready]);

  // 企業情報がある建物（feature-state "info"）。差分だけ更新する
  const appliedInfo = useRef(new Set<string>());
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    syncFidByCid(p.candidates);
    const next = p.infoCids ?? new Set<string>();
    const set = (cid: string, v: boolean) => {
      const fid = localFidByCid.current!.get(cid);
      if (fid !== undefined) setFS(map, { source: SRC, id: fid }, { info: v });
      else if (map.getSource(SRC_NATIONAL)) setFS(map, stateTarget(cid), { info: v });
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

  // 会社名を出す建物が変わったら、文字の表示ルールだけを差し替える
  const pinKey = p.pinCompanyCids === undefined || p.pinCompanyCids === null ? "*" : p.pinCompanyCids.join("|");
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !map.getLayer(L_PIN_LABEL)) return;
    map.setLayoutProperty(L_PIN_LABEL, "text-field", pinTextField(p.pinCompanyCids) as never);
  }, [pinKey, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // 修正で会社を入れた建物は「その他（参考情報あり）」の色、名前などだけの建物と施設の棟は「建物名だけ判明」の色
  const appliedMarks = useRef(new Map<string, "info" | "named">());
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !map.getSource(SRC_NATIONAL)) return;
    const want = new Map<string, "info" | "named">();
    // 会社の色が付いている棟は印がいらない。会社の色を読み込んでから、残りの棟だけに付ける（2027-01-03 施設の棟が約13万になったため）
    const colored = p.companyColorByCid;
    if (colored?.size) for (const k of facilityKeys) if (!colored.has(k)) want.set(k, "named");
    for (const k of overrideKeys.other) want.set(k, "named");
    for (const k of overrideKeys.company) want.set(k, "info");
    for (const [k, v] of want) {
      if (appliedMarks.current.get(k) === v) continue;
      if (/^(?:way|relation|plateau)\//.test(k)) {
        setFS(map, stateTarget(k), v === "info" ? { ovinfo: true } : { named: true });
        namedCids.current.add(k);
      }
      appliedMarks.current.set(k, v);
    }
  }, [overrideKeys, facilityKeys, p.companyColorByCid, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // 指摘で直した高さ・階数を、地図の立体の高さにも使う（カードに書いた高さと立体の高さをそろえる。2026-12-02）
  const appliedHeights = useRef(new Map<string, string>());
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const nat = !!map.getSource(SRC_NATIONAL);
    const fidByCid = new Map(p.candidates.features.map((f) => [String(f.properties.candidate_id).replace(/^osm:/, ""), f.properties.fid]));
    for (const [k, r] of overrideHeights) {
      const sig = `${r.height}|${r.levelsHeight}`;
      if (appliedHeights.current.get(k) === sig) continue;
      // oh＝直した高さ（いちばん優先）、ol＝直した階数×3.3m（元の階数の代わり）
      const state = { oh: r.height ?? 0, ol: r.levelsHeight ?? 0 };
      if (nat && /^(?:way|relation)\//.test(k)) setFS(map, { source: SRC_NATIONAL, sourceLayer: "building", id: k }, state);
      const fid = fidByCid.get(k);
      if (fid !== undefined) setFS(map, { source: SRC, id: fid }, state);
      appliedHeights.current.set(k, sig);
    }
  }, [overrideHeights, p.candidates, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // 選んだ建物（病院・学校・団地などの施設の棟なら、役割の違う棟を除いた施設全体）を選んだ色にする
  const selFac = useFacility(p.selectedNationalCid ?? null);
  const appliedNatSel = useRef<string[]>([]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !map.getSource(SRC_NATIONAL)) return;
    const sel = p.selectedNationalCid ?? null;
    const next = sel ? (selFac && !selFac.isSeparate ? [...new Set([sel, ...selFac.core.map((c) => (sel.startsWith("osm:") ? `osm:${c}` : c))])] : [sel]) : [];
    if (appliedNatSel.current.join() === next.join()) return;
    // 国の3D都市モデルだけの建物（plateau/…）は層が違うので、番号から決める（2027-01-01）
    for (const id of appliedNatSel.current) setFS(map, stateTarget(id), { selected: false });
    for (const id of next) setFS(map, stateTarget(id), { selected: true });
    appliedNatSel.current = next;
  }, [p.selectedNationalCid, selFac, ready]);
  useEffect(applyPins, [p.pins, p.selectedFid]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData(p.candidates as never);
    // 差し替えた候補にも、読み込み済みの実測の高さを入れ直す
    applyCandidateHeights(map, p.candidates);
  }, [p.candidates]);

  useEffect(() => {
    if (!p.fly || !mapRef.current) return;
    const to = { center: [p.fly.lng, p.fly.lat] as [number, number], zoom: p.fly.zoom ?? 17 }; // 傾き（3D/2D）は今のまま
    const map = mapRef.current;
    if (!p.fly.link) return void map.flyTo({ ...to, essential: true });
    // スマホでは下のカード（画面の58%まで）と上のボタンの間に目印が来るように、少し上に出す
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const narrow = w < 900;
    const at = map.project(to.center);
    const seen = map.getZoom() >= 15 && at.x > (narrow ? 30 : 480) && at.x < w - 40 && at.y > h * (narrow ? 0.3 : 0.1) && at.y < h * (narrow ? 0.41 : 0.9);
    if (!seen) map.easeTo({ ...to, offset: narrow ? [0, -0.13 * h] : [0, 0], duration: 0 });
  }, [p.fly]);
  const spotLng = p.spot?.lng;
  const spotLat = p.spot?.lat;
  useEffect(() => {
    if (!mapRef.current || spotLng === undefined || spotLat === undefined) return;
    const el = document.createElement("div");
    el.className = "spot";
    el.innerHTML = SPOT_SVG;
    const m = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([spotLng, spotLat]).addTo(mapRef.current);
    return () => void m.remove();
  }, [spotLng, spotLat]);
  useEffect(() => {
    if (p.locateReq) locateRef.current?.locate();
  }, [p.locateReq]);

  return <div ref={ref} className="map" role="application" aria-label="3D建物マップ" />;
}

const BUILDING_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M5 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v5h3a1 1 0 0 1 1 1v11h-6v-4h-2v4H5Zm3-14v2h2V7H8Zm4 0v2h2V7h-2Zm-4 4v2h2v-2H8Zm4 0v2h2v-2h-2Zm4 1v2h2v-2h-2Zm0 4v2h2v-2h-2Z"/></svg>';
const SPOT_SVG =
  '<svg viewBox="0 0 36 48" width="40" height="53" role="img" aria-label="選んだ建物の場所"><path fill="#e11d48" stroke="#fff" stroke-width="2.5" d="M18 2a15 15 0 0 0-15 15c0 11 15 28.5 15 28.5S33 28 33 17A15 15 0 0 0 18 2Z"/><circle cx="18" cy="17" r="6" fill="#fff"/></svg>';
const CHECK_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

/** 地図上の会社名の文字：null なら全部会社名。一覧があれば、その建物だけ会社名でほかは建物名 */
function pinTextField(companyCids: string[] | null | undefined): unknown {
  if (companyCids === undefined || companyCids === null) return ["get", "label"];
  return ["case", ["in", ["get", "cid"], ["literal", companyCids]], ["get", "label"], ["coalesce", ["get", "name"], ""]];
}
