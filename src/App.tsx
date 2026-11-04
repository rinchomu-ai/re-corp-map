import { useCallback, useEffect, useMemo, useState } from "react";
import { loadBundle, loadCandidates, centroidOfFeature, type CandidateCollection, type DataMode } from "./data/load";
import {
  DIMMED_COLOR,
  FILTER_HIGHLIGHT_COLOR,
  NEUTRAL_VERIFIED_COLOR,
  NON_TARGET_COLOR,
  SELECTED_COLOR,
  todayISO,
  UNVERIFIED_COLOR,
  type MapMode,
} from "./domain/logic";
import type { CandidateLite } from "./domain/search";
import { isTappableCandidate } from "./domain/candidateRules";
import type { PublicBundle } from "./domain/types";
import { INITIAL_VIEW } from "./domain/area";
import { MapView, type FlyRequest, type NationalBuilding } from "./map/MapView";
import { NationalCard, NationalDetailPage } from "./components/National";
import { SearchBox } from "./components/SearchBox";
import { FilterBar } from "./components/FilterBar";
import { BuildingCard } from "./components/BuildingCard";
import { AboutPage, BuildingDetailPage, CandidateDetailPage, CompanyDetailPage } from "./pages/Pages";
import { href, useRoute } from "./router";
import { useViewModel } from "./viewModel";

const STYLE_URL = import.meta.env.VITE_BASEMAP_STYLE_URL || "https://tiles.openfreemap.org/styles/positron";
const DEFAULT_MODE = (import.meta.env.VITE_DEFAULT_MODE || "auto") as "auto" | DataMode;
const GSI_ENABLED = import.meta.env.VITE_ENABLE_GSI_GEOCODER === "true";
const NATIONAL_TILES_URL: string | undefined = import.meta.env.VITE_NATIONAL_TILES_URL || undefined;

function initialMode(): DataMode | "auto" {
  const q = new URLSearchParams(location.search).get("mode");
  if (q === "demo" || q === "real") return q;
  return DEFAULT_MODE;
}

export default function App() {
  const [dataMode, setDataMode] = useState<DataMode | null>(null);
  const [bundle, setBundle] = useState<PublicBundle | null>(null);
  const [candidates, setCandidates] = useState<CandidateCollection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mapMode, setMapMode] = useState<MapMode>({ kind: "normal" });
  const [selected, setSelected] = useState<{ fid: number; nearby: number[] } | null>(null);
  const [fly, setFly] = useState<FlyRequest | null>(null);
  const [legendOpen, setLegendOpen] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [national, setNational] = useState<NationalBuilding | null>(null);
  const route = useRoute();
  const today = useMemo(() => todayISO(), []);

  // データモード決定（auto: 実データの公開関係が0件ならデモ）
  useEffect(() => {
    const m = initialMode();
    if (m !== "auto") return setDataMode(m);
    loadBundle("real")
      .then((b) => setDataMode(b.relationships.length > 0 ? "real" : "demo"))
      .catch(() => setDataMode("demo"));
  }, []);

  useEffect(() => {
    loadCandidates().then(setCandidates).catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    if (!dataMode) return;
    setBundle(null);
    setMapReady(false);
    setMapMode({ kind: "normal" });
    setSelected(null);
    loadBundle(dataMode).then(setBundle).catch((e) => setError(String(e)));
  }, [dataMode]);

  const vm = useViewModel(bundle, candidates, mapMode, today);
  const excludeCids = useMemo(
    () => (candidates ? candidates.features.map((f) => f.properties.candidate_id.replace(/^osm:/, "")) : []),
    [candidates],
  );
  const isDemo = dataMode === "demo";

  const candidateLites: CandidateLite[] = useMemo(() => {
    if (!vm) return [];
    return vm.candidates.features
      .filter(
        (f) =>
          f.properties.name &&
          (vm.buildingByFid.has(f.properties.fid) ||
            isTappableCandidate({
              building: f.properties.building ?? null,
              name: f.properties.name,
              height: f.properties.height_m,
              levels: f.properties.levels,
            })),
      )
      .map((f) => {
        const [lng, lat] = centroidOfFeature(f);
        const b = vm.buildingByFid.get(f.properties.fid);
        // デモ時、形状を借用した建物の実名称は検索に出さない
        return { candidate_id: f.properties.candidate_id, name: b ? null : f.properties.name, building_id: b?.building_id ?? null, lng, lat };
      })
      .filter((c) => c.name);
  }, [vm]);

  const selectFid = useCallback(
    (fid: number | null, nearby: number[] = []) => {
      setNotice(null);
      setNational(null);
      setSelected(fid === null ? null : { fid, nearby });
    },
    [],
  );

  const flyToFid = useCallback(
    (fid: number) => {
      const f = vm?.featureByFid.get(fid);
      if (!f) return;
      const [lng, lat] = centroidOfFeature(f);
      setFly({ lng, lat, zoom: 17.2, key: Date.now() });
      setNational(null);
      setSelected({ fid, nearby: [] });
    },
    [vm],
  );

  const changeMapMode = useCallback((m: MapMode) => {
    setMapMode(m);
  }, []);

  if (error)
    return (
      <div className="fatal">
        <h1>データを読み込めませんでした</h1>
        <p>{error}</p>
        <p>
          <code>npm run data:all</code> で公開データを生成してください（README参照）。
        </p>
      </div>
    );

  const page =
    vm && route.page !== "map" ? (
      route.page === "building" ? (
        <BuildingDetailPage vm={vm} id={route.id} today={today} isDemo={isDemo} />
      ) : route.page === "candidate" ? (
        <CandidateDetailPage vm={vm} fid={route.fid} today={today} isDemo={isDemo} />
      ) : route.page === "national" ? (
        <NationalDetailPage cid={route.cid} building={national?.cid === route.cid ? national : null} isDemo={isDemo} />
      ) : route.page === "company" ? (
        <CompanyDetailPage
          vm={vm}
          id={route.id}
          today={today}
          isDemo={isDemo}
          onFilter={() => {
            setMapMode({ kind: "company", companyId: route.id, roles: null });
            location.hash = href.map();
          }}
          onGc={() => {
            setMapMode({ kind: "gc", companyId: route.id });
            location.hash = href.map();
          }}
        />
      ) : (
        <AboutPage vm={vm} isDemo={isDemo} />
      )
    ) : null;

  return (
    <div className={`app ${isDemo ? "app--demo" : ""}`}>
      {candidates && vm && (
        <MapView
          styleUrl={STYLE_URL}
          candidates={candidates}
          colorByFid={vm.colorByFid}
          defaultColor={vm.defaultColor}
          nonTargetColor={vm.matchedFids ? DIMMED_COLOR : NON_TARGET_COLOR}
          onNotice={(msg) => {
            setSelected(null);
            setNational(null);
            setNotice(msg);
          }}
          matchedFids={vm.matchedFids}
          selectedFid={selected?.fid ?? null}
          pins={vm.pins}
          hidePoiLabels={isDemo}
          fly={fly}
          extraAttribution="建物形状: © OpenStreetMap contributors (ODbL)"
          onSelect={selectFid}
          onReady={() => setMapReady(true)}
          nationalTilesUrl={NATIONAL_TILES_URL}
          excludeCids={excludeCids}
          selectedNationalCid={national?.cid ?? null}
          onNationalSelect={(b) => {
            setSelected(null);
            setNotice(null);
            setNational(b);
          }}
          onNationalClick={() =>
            setNotice("この地域の建物は形状の表示のみです（地図タイル由来で1棟ずつ識別できません）。建物ごとの情報は、建物候補データの整備後に表示します。")
          }
        />
      )}
      {!mapReady && (
        <div className="loading" role="status">
          建物データを読み込み中…
        </div>
      )}

      <div className="top">
        <div className="top__row">
          {vm && (
            <SearchBox
              buildings={vm.bundle.buildings}
              companies={vm.bundle.companies}
              candidates={candidateLites}
              companyCounts={vm.companyCounts}
              gsiEnabled={GSI_ENABLED}
              onBuilding={(b) => {
                const fid = vm.fidsByBuilding.get(b.building_id)?.[0];
                if (fid !== undefined) flyToFid(fid);
              }}
              onCandidate={(c) => {
                const fid = vm.candidates.features.find((f) => f.properties.candidate_id === c.candidate_id)?.properties.fid;
                if (fid !== undefined) flyToFid(fid);
              }}
              onCompanyFilter={(c) => setMapMode({ kind: "company", companyId: c.company_id, roles: null })}
              onCompanyDetail={(c) => (location.hash = href.company(c.company_id))}
              onPlace={(p) => setFly({ lng: p.lng, lat: p.lat, zoom: p.zoom, key: Date.now() })}
            />
          )}
          <button
            className="iconbtn"
            aria-label="初期エリアに戻る"
            title="初期エリアに戻る"
            onClick={() => setFly({ lng: INITIAL_VIEW.center[0], lat: INITIAL_VIEW.center[1], zoom: INITIAL_VIEW.zoom, key: Date.now() })}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path fill="currentColor" d="M21 3 3 10.5l7.2 2.3L12.5 20z" />
            </svg>
          </button>
        </div>
        {vm && (
          <FilterBar
            companies={vm.bundle.companies}
            companyCounts={vm.companyCounts}
            gcCompanies={vm.gcCompanies}
            relationships={vm.bundle.relationships}
            mode={mapMode}
            matchedCount={vm.matchedBuildingIds?.size ?? null}
            onChange={changeMapMode}
          />
        )}
        <div className={`modebar ${isDemo ? "modebar--demo" : ""}`} role="status">
          {isDemo ? (
            <span>
              <strong>デモモード</strong>：企業・建物名・関係はすべて架空です（形状のみOSMから借用）
            </span>
          ) : (
            <span>
              <strong>実データ</strong>：公開中の企業関係 {vm?.bundle.stats.published_relationship_count ?? 0}件（出典確認済みのみ）
            </span>
          )}
          <button className="linkbtn" onClick={() => setDataMode(isDemo ? "real" : "demo")}>
            {isDemo ? "実データに切替" : "デモを見る"}
          </button>
        </div>
      </div>

      <div className={`legend ${legendOpen ? "legend--open" : ""}`}>
        <button className="legend__toggle" aria-expanded={legendOpen} onClick={() => setLegendOpen((v) => !v)}>
          凡例
        </button>
        {legendOpen && (
          <ul className="legend__list">
            {mapMode.kind === "normal" ? (
              <>
                <li>
                  <span className="swatch swatch--brand" /> 主たる運営会社の識別色
                </li>
                <li>
                  <span className="swatch" style={{ background: NEUTRAL_VERIFIED_COLOR }} /> 確認済み・主たる運営会社不明
                </li>
                <li>
                  <span className="swatch" style={{ background: UNVERIFIED_COLOR }} /> 企業関係未確認（建物候補）
                </li>
                <li>
                  <span className="swatch" style={{ background: NON_TARGET_COLOR }} /> 候補対象外（住宅・小規模等、表示のみ）
                </li>
              </>
            ) : (
              <>
                <li>
                  <span className="swatch" style={{ background: FILTER_HIGHLIGHT_COLOR }} /> {mapMode.kind === "gc" ? "施工会社として確認" : "選択企業が関係"}（✓ピン）
                </li>
                <li>
                  <span className="swatch" style={{ background: UNVERIFIED_COLOR }} /> 対象外・未確認
                </li>
              </>
            )}
            <li>
              <span className="swatch" style={{ background: SELECTED_COLOR }} /> 選択中
            </li>
            <li>
              <a href={href.about()}>データ・出典について</a>
            </li>
          </ul>
        )}
      </div>

      {national && !selected && !notice && route.page === "map" && (
        <NationalCard b={national} onClose={() => setNational(null)} />
      )}
      {notice && !selected && route.page === "map" && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button className="card__close notice__close" aria-label="閉じる" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}
      {vm && selected && route.page === "map" && (
        <BuildingCard
          vm={vm}
          fid={selected.fid}
          nearby={selected.nearby}
          today={today}
          isDemo={isDemo}
          onClose={() => setSelected(null)}
          onPick={flyToFid}
        />
      )}
      {page}
    </div>
  );
}
