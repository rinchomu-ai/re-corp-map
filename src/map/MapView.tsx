/**
 * 3D地図（MapLibre GL JS）
 *
 * 方式: ベースマップ標準の建物は非表示にし、建物候補フットプリントを fill-extrusion で独自に押し出し描画。
 *       promoteId=fid で feature-state を使い、建物ごとに色・選択状態を切り替える。
 *       （= 地図SDK標準の3D建物IDに依存しないため、ID安定性・独自形状・着色の要件を満たす）
 */
import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MLMap, GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre v6 はワーカーを別ファイルで読み込む。Viteにワーカーとしてバンドルさせ、そのURLを渡す
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

maplibregl.setWorkerUrl(workerUrl);
import type { CandidateCollection } from "../data/load";
import { INITIAL_VIEW } from "../domain/area";
import { SELECTED_COLOR } from "../domain/logic";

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
  matchedFids: Set<number> | null;
  selectedFid: number | null;
  pins: Pin[];
  hidePoiLabels: boolean;
  fly: FlyRequest | null;
  extraAttribution: string;
  onSelect: (fid: number | null, nearby: number[]) => void;
  onReady?: () => void;
}

const SRC = "bldg";
const L_3D = "bldg-3d";
const L_OUTLINE = "bldg-outline";

export function MapView(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const readyRef = useRef(false);
  const appliedColors = useRef(new Map<number, string>());
  const appliedSel = useRef<number | null>(null);
  const appliedMatch = useRef(new Set<number>());
  const markers = useRef<maplibregl.Marker[]>([]);
  const onSelectRef = useRef(p.onSelect);
  onSelectRef.current = p.onSelect;
  const latest = useRef(p);
  latest.current = p;

  // ---- 初期化 ----
  useEffect(() => {
    if (!ref.current) return;
    const map = new maplibregl.Map({
      container: ref.current,
      style: p.styleUrl,
      center: INITIAL_VIEW.center,
      zoom: INITIAL_VIEW.zoom,
      pitch: INITIAL_VIEW.pitch,
      bearing: INITIAL_VIEW.bearing,
      maxPitch: 70,
      attributionControl: { compact: true, customAttribution: p.extraAttribution },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
    map.addControl(
      new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }),
      "bottom-right",
    );

    map.on("load", () => {
      // ベースマップ側の建物（2D/3D）を隠し、独自レイヤーに一本化
      for (const layer of map.getStyle().layers ?? []) {
        const sl = (layer as { "source-layer"?: string })["source-layer"];
        if (sl === "building") map.setLayoutProperty(layer.id, "visibility", "none");
      }
      map.addSource(SRC, { type: "geojson", data: latest.current.candidates as never, promoteId: "fid" });
      const firstSymbol = map.getStyle().layers?.find((l) => l.type === "symbol")?.id;
      map.addLayer(
        {
          id: L_3D,
          type: "fill-extrusion",
          source: SRC,
          minzoom: 13,
          paint: {
            "fill-extrusion-color": [
              "case",
              ["boolean", ["feature-state", "selected"], false],
              SELECTED_COLOR,
              ["coalesce", ["feature-state", "color"], latest.current.defaultColor],
            ],
            "fill-extrusion-height": ["get", "render_height"],
            "fill-extrusion-base": ["get", "render_min_height"],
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
      readyRef.current = true;
      map.once("idle", () => latest.current.onReady?.());
      applyStates();
      applyPoi();
      applyPins();
    });

    map.on("click", L_3D, (e) => {
      const pt = e.point;
      const near = map.queryRenderedFeatures(
        [
          [pt.x - 8, pt.y - 8],
          [pt.x + 8, pt.y + 8],
        ],
        { layers: [L_3D] },
      );
      const fids = [...new Set(near.map((f) => Number(f.id)))];
      const top = e.features?.[0]?.id;
      // モバイルでは下部の概要カードに隠れないよう、選択地点を画面上側へ寄せる
      if (map.getContainer().clientWidth < 900)
        map.easeTo({ center: e.lngLat, offset: [0, -map.getContainer().clientHeight * 0.22], duration: 400 });
      onSelectRef.current(top !== undefined ? Number(top) : fids[0] ?? null, fids.slice(0, 6));
    });
    map.on("click", (e) => {
      const hits = map.getLayer(L_3D) ? map.queryRenderedFeatures(e.point, { layers: [L_3D] }) : [];
      if (!hits.length) onSelectRef.current(null, []);
    });
    map.on("mouseenter", L_3D, () => (map.getCanvas().style.cursor = "pointer"));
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
    const { colorByFid, matchedFids, selectedFid, defaultColor } = latest.current;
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
    map.setPaintProperty(L_3D, "fill-extrusion-color", [
      "case",
      ["boolean", ["feature-state", "selected"], false],
      SELECTED_COLOR,
      ["coalesce", ["feature-state", "color"], defaultColor],
    ]);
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

  useEffect(applyStates, [p.colorByFid, p.matchedFids, p.selectedFid, p.defaultColor]);
  useEffect(applyPoi, [p.hidePoiLabels]);
  useEffect(applyPins, [p.pins, p.selectedFid]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    (map.getSource(SRC) as GeoJSONSource | undefined)?.setData(p.candidates as never);
  }, [p.candidates]);

  useEffect(() => {
    if (!p.fly || !mapRef.current) return;
    mapRef.current.flyTo({ center: [p.fly.lng, p.fly.lat], zoom: p.fly.zoom ?? 17, pitch: 55, essential: true });
  }, [p.fly]);

  return <div ref={ref} className="map" role="application" aria-label="3D建物マップ" />;
}

const BUILDING_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M5 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v5h3a1 1 0 0 1 1 1v11h-6v-4h-2v4H5Zm3-14v2h2V7H8Zm4 0v2h2V7h-2Zm-4 4v2h2v-2H8Zm4 0v2h2v-2h-2Zm4 1v2h2v-2h-2Zm0 4v2h2v-2h-2Z"/></svg>';
const CHECK_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
