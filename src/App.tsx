import { useCallback, useEffect, useMemo, useState } from "react";
import { loadBundle, loadCandidates, centroidOfFeature, type CandidateCollection, type DataMode } from "./data/load";
import {
  DIMMED_COLOR,
  FILTER_HIGHLIGHT_COLOR,
  HINT_MATCH_COLOR,
  NEUTRAL_VERIFIED_COLOR,
  NON_TARGET_COLOR,
  INFO_COLOR,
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
import { HINTS_INDEX_URL, useHintIndex } from "./components/Hints";
import { hintCompaniesAsCompanies, hintCounts, hintMatches, isHintCompanyId, pinLabel } from "./domain/hints";
import { generalContractorBuildings } from "./domain/logic";
import { buildingCompanyColor, buildingGcColor, MAJOR_COMPANIES, MAJOR_GCS, OTHER_COMPANY_COLOR } from "./domain/companyColors";
import { isGeneralContractorCompany } from "./domain/roleGroups";
import { SearchBox } from "./components/SearchBox";
import { FilterBar, type FilterTab } from "./components/FilterBar";
import { BuildingCard } from "./components/BuildingCard";
import { AccountPage } from "./pages/Account";
import { useAuth } from "./auth/auth";
import { AboutPage, BuildingDetailPage, CandidateDetailPage, CompanyDetailPage } from "./pages/Pages";
import { href, useRoute } from "./router";
import { useViewModel } from "./viewModel";
import { AddressText } from "./components/Address";
import { heightText } from "./components/info";
import { MatchList } from "./components/MatchList";
import { isListMode, matchRows, sortRows, type MatchRow } from "./domain/matchList";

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
  // 会社の種類のタブ（ゼネコンタブでは、建物を施工会社の色で塗る）
  const [filterTab, setFilterTab] = useState<FilterTab>("estate");
  const colorByGc = filterTab === "gc";
  const [mapReady, setMapReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** 案内を出した地点（対象外の建物をタップしたとき）。住所の目安を表示する */
  const [noticeAt, setNoticeAt] = useState<{ lng: number; lat: number } | null>(null);
  /** 案内を出した建物の高さ・階数（対象外の建物をタップしたとき） */
  const [noticeSize, setNoticeSize] = useState<{ height: number | null; levels: number | null } | null>(null);
  const [national, setNational] = useState<NationalBuilding | null>(null);
  /** 地図の中心（建物一覧を近い順に並べるため。移動が止まったときだけ更新） */
  const [mapCenter, setMapCenter] = useState<{ lng: number; lat: number }>({ lng: INITIAL_VIEW.center[0], lat: INITIAL_VIEW.center[1] });
  // 未検証の参考情報（Wikidata）も地図・フィルターに使うか。既定はオン（ユーザー決定 2026-11-04）
  const [showHints, setShowHints] = useState(() => {
    try {
      return localStorage.getItem("showHints") !== "false";
    } catch {
      return true;
    }
  });
  const hintIndex = useHintIndex();
  const auth = useAuth();
  const route = useRoute();
  const today = useMemo(() => todayISO(), []);

  // データモード決定（auto: 実データの公開関係が0件ならデモ）
  useEffect(() => {
    const m = initialMode();
    if (m !== "auto") return setDataMode(m);
    // 実データの確認済み関係、または参考情報（未検証）があれば実データ。どちらもなければデモ
    Promise.all([
      loadBundle("real").catch(() => null),
      fetch(HINTS_INDEX_URL)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]).then(([b, h]) => {
      const hasHints = !!h && Object.keys((h as { buildings?: object }).buildings ?? {}).length > 0;
      setDataMode((b?.relationships.length ?? 0) > 0 || hasHints ? "real" : "demo");
    });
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
  // デモ（架空データ）には実在企業の参考情報を混ぜない
  const hintsActive = showHints && !isDemo && hintIndex.byCid.size > 0;

  const hintStuff = useMemo(() => {
    if (!hintsActive) return null;
    return { hc: hintCompaniesAsCompanies(hintIndex), counts: hintCounts(hintIndex) };
  }, [hintsActive, hintIndex]);

  const chipCompanies = useMemo(() => (vm ? [...vm.bundle.companies, ...(hintStuff?.hc ?? [])] : []), [vm, hintStuff]);
  const chipCounts = useMemo(() => new Map([...(vm?.companyCounts ?? []), ...(hintStuff?.counts.all ?? [])]), [vm, hintStuff]);
  const gcCompanies = useMemo(
    () => (vm ? [...vm.gcCompanies, ...(hintStuff ? hintStuff.hc.filter((c) => hintStuff.counts.gc.has(c.company_id)) : [])] : []),
    [vm, hintStuff],
  );
  const gcCounts = useMemo(() => {
    const m = new Map(hintStuff?.counts.gc ?? []);
    for (const c of vm?.gcCompanies ?? []) m.set(c.company_id, generalContractorBuildings(c.company_id, vm!.bundle.relationships).size);
    return m;
  }, [vm, hintStuff]);
  const companyRoles = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const add = (id: string, role: string) => {
      let r = m.get(id);
      if (!r) m.set(id, (r = new Set()));
      r.add(role);
    };
    for (const r of vm?.bundle.relationships ?? []) add(r.company_id, r.role);
    if (hintsActive) for (const c of hintIndex.companies.values()) for (const role of c.byRole.keys()) add(c.id, role);
    return m;
  }, [vm, hintsActive, hintIndex]);
  // 不動産会社とゼネコンの振り分け（施工の建物数がそれ以外以上ならゼネコン）
  const gcCompanyIds = useMemo(() => {
    const other = new Map<string, Set<string>>();
    const add = (id: string, key: string) => {
      let s = other.get(id);
      if (!s) other.set(id, (s = new Set()));
      s.add(key);
    };
    for (const r of vm?.bundle.relationships ?? []) if (r.role !== "general_contractor") add(r.company_id, r.building_id);
    if (hintsActive)
      for (const c of hintIndex.companies.values())
        for (const [role, cids] of c.byRole) if (role !== "general_contractor") cids.forEach((cid) => add(c.id, cid));
    const ids = new Set<string>();
    for (const [id, n] of gcCounts) if (isGeneralContractorCompany(n, other.get(id)?.size ?? 0)) ids.add(id);
    return ids;
  }, [vm, hintsActive, hintIndex, gcCounts]);
  const hintMatched = useMemo(() => (hintsActive ? hintMatches(hintIndex, mapMode, today) : null), [hintsActive, hintIndex, mapMode, today]);
  // 建物全体を会社の色で塗る（通常表示のときだけ。フィルター中は該当の強調を優先）
  const companyColorByCid = useMemo(() => {
    const m = new Map<string, string>();
    if (!hintsActive || mapMode.kind !== "normal") return m;
    for (const [cid, b] of hintIndex.byCid) {
      const c = colorByGc ? buildingGcColor(b) : buildingCompanyColor(b);
      if (c) m.set(cid, c.color);
    }
    return m;
  }, [hintsActive, hintIndex, mapMode.kind, colorByGc]);
  // 企業情報（参考情報）がある建物。通常表示のときだけ「情報あり」の色で塗る
  const infoCids = useMemo(() => (hintsActive && mapMode.kind === "normal" ? new Set(hintIndex.byCid.keys()) : null), [hintsActive, hintIndex, mapMode.kind]);
  const hintPins = useMemo(() => {
    const features: unknown[] = [];
    if (hintsActive)
      for (const [cid, b] of hintIndex.byCid) {
        if (b.lng === null || b.lat === null) continue;
        if (hintMatched && !hintMatched.has(cid)) continue;
        const l = pinLabel(b);
        if (!l) continue;
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [b.lng, b.lat] },
          properties: { cid, label: l.company, match: !!hintMatched },
        });
      }
    return { type: "FeatureCollection" as const, features };
  }, [hintsActive, hintIndex, hintMatched]);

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
  const searchCandidates: CandidateLite[] = useMemo(() => {
    if (!hintsActive) return candidateLites;
    const local = new Set(candidateLites.map((c) => c.candidate_id.replace(/^osm:/, "")));
    const extra: CandidateLite[] = [];
    for (const [cid, b] of hintIndex.byCid)
      if (!local.has(cid) && b.lng !== null && b.lat !== null)
        extra.push({ candidate_id: `hint:${cid}`, name: b.building_label, building_id: null, lng: b.lng, lat: b.lat });
    return [...candidateLites, ...extra];
  }, [candidateLites, hintsActive, hintIndex]);

  const openHintBuilding = useCallback(
    (cid: string, lng: number, lat: number) => {
      const fid = vm?.candidates.features.find((f) => f.properties.candidate_id === `osm:${cid}`)?.properties.fid;
      setFly({ lng, lat, zoom: 17, key: Date.now() });
      setNotice(null);
      if (fid !== undefined) {
        setNational(null);
        setSelected({ fid, nearby: [] });
      } else {
        setSelected(null);
        setNational({ cid, name: hintIndex.byCid.get(cid)?.building_label ?? null, height: null, levels: null, building: null, lng, lat });
      }
    },
    [vm, hintIndex],
  );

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

  // 特定の1社・1つの REIT を選んだときの建物一覧（地図の強調と同じ判定）。並び替えは中心が動いたときだけ
  const listRowsBase = useMemo(() => {
    if (!vm || !isListMode(mapMode)) return null;
    return matchRows({
      mode: mapMode,
      buildingById: vm.buildingById,
      relationships: vm.bundle.relationships,
      fidsByBuilding: vm.fidsByBuilding,
      positionOfFid: (fid) => {
        const f = vm.featureByFid.get(fid);
        return f ? centroidOfFeature(f) : null;
      },
      hints: hintsActive ? hintIndex : null,
      today,
    });
  }, [vm, mapMode, hintsActive, hintIndex, today]);
  const listRows = useMemo(() => (listRowsBase ? sortRows(listRowsBase, mapCenter) : null), [listRowsBase, mapCenter]);
  const selectedListKey = useMemo(() => {
    if (!listRows || !vm) return null;
    const selCid = selected ? vm.featureByFid.get(selected.fid)?.properties.candidate_id.replace(/^osm:/, "") : national?.cid;
    return (
      listRows.find((r) => (r.fid !== undefined && r.fid === selected?.fid) || (r.cid !== undefined && r.cid === selCid))?.key ?? null
    );
  }, [listRows, vm, selected, national]);
  const pickListRow = useCallback(
    (r: MatchRow) => {
      setNotice(null);
      if (r.fid !== undefined) flyToFid(r.fid);
      else if (r.cid !== undefined && r.lng !== null && r.lat !== null) openHintBuilding(r.cid, r.lng, r.lat);
    },
    [flyToFid, openHintBuilding],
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
    route.page === "account" ? (
      <AccountPage />
    ) : vm && route.page !== "map" ? (
      route.page === "building" ? (
        <BuildingDetailPage vm={vm} id={route.id} today={today} isDemo={isDemo} />
      ) : route.page === "candidate" ? (
        <CandidateDetailPage vm={vm} fid={route.fid} today={today} isDemo={isDemo} />
      ) : route.page === "national" ? (
        <NationalDetailPage cid={route.cid} building={national?.cid === route.cid ? national : null} isDemo={isDemo} hintsOn={hintsActive} />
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
          onNotice={(msg, at, size) => {
            setSelected(null);
            setNational(null);
            setNotice(msg);
            setNoticeAt(at ?? null);
            setNoticeSize(size ?? null);
          }}
          matchedFids={vm.matchedFids}
          selectedFid={selected?.fid ?? null}
          pins={vm.pins}
          hidePoiLabels={isDemo}
          autoLocate
          fly={fly}
          extraAttribution="建物形状: © OpenStreetMap contributors (ODbL)"
          onSelect={selectFid}
          onReady={() => setMapReady(true)}
          nationalTilesUrl={NATIONAL_TILES_URL}
          excludeCids={excludeCids}
          selectedNationalCid={national?.cid ?? null}
          hintMatchedCids={hintMatched}
          companyColorByCid={companyColorByCid}
          infoCids={infoCids}
          hintPins={hintPins}
          onHintPinClick={openHintBuilding}
          onMoveEnd={setMapCenter}
          onNationalSelect={(b) => {
            setSelected(null);
            setNotice(null);
            setNational(b);
          }}
          onNationalClick={(at) => {
            setNoticeAt(at);
            setNoticeSize(null);
            setNotice("この地域の建物は形状の表示のみです（地図タイル由来で1棟ずつ識別できません）。建物ごとの情報は、建物候補データの整備後に表示します。");
          }}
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
              companies={chipCompanies}
              candidates={searchCandidates}
              companyCounts={chipCounts}
              gsiEnabled={GSI_ENABLED}
              onBuilding={(b) => {
                const fid = vm.fidsByBuilding.get(b.building_id)?.[0];
                if (fid !== undefined) flyToFid(fid);
              }}
              onCandidate={(c) => {
                if (c.candidate_id.startsWith("hint:")) return openHintBuilding(c.candidate_id.slice(5), c.lng, c.lat);
                const fid = vm.candidates.features.find((f) => f.properties.candidate_id === c.candidate_id)?.properties.fid;
                if (fid !== undefined) flyToFid(fid);
              }}
              onCompanyFilter={(c) =>
                setMapMode(
                  gcCompanyIds.has(c.company_id) ? { kind: "gc", companyId: c.company_id } : { kind: "company", companyId: c.company_id, roles: null },
                )
              }
              onCompanyDetail={(c) =>
                isHintCompanyId(c.company_id)
                  ? setMapMode(
                      gcCompanyIds.has(c.company_id) ? { kind: "gc", companyId: c.company_id } : { kind: "company", companyId: c.company_id, roles: null },
                    )
                  : (location.hash = href.company(c.company_id))
              }
              onPlace={(p) => setFly({ lng: p.lng, lat: p.lat, zoom: p.zoom, key: Date.now() })}
            />
          )}
          <button
            className="iconbtn"
            aria-label="東京駅周辺に戻る"
            title="東京駅周辺に戻る"
            onClick={() => setFly({ lng: INITIAL_VIEW.center[0], lat: INITIAL_VIEW.center[1], zoom: INITIAL_VIEW.zoom, key: Date.now() })}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path fill="currentColor" d="M21 3 3 10.5l7.2 2.3L12.5 20z" />
            </svg>
          </button>
          <a
            className={`iconbtn ${auth.email ? "iconbtn--on" : ""}`}
            href={href.account()}
            aria-label={auth.email ? `マイページ（${auth.email}）` : "ログイン・会員登録"}
            title={auth.email ? "マイページ" : "ログイン・会員登録"}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path fill="currentColor" d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5Z" />
            </svg>
          </a>
        </div>
        {vm && (
          <FilterBar
            companies={chipCompanies}
            companyCounts={chipCounts}
            gcCompanies={gcCompanies}
            gcCounts={gcCounts}
            mode={mapMode}
            matchedCount={vm.matchedBuildingIds ? vm.matchedBuildingIds.size + (hintMatched?.size ?? 0) : null}
            matchedUnverified={hintMatched?.size ?? 0}
            companyRoles={companyRoles}
            gcCompanyIds={gcCompanyIds}
            onChange={changeMapMode}
            onTabChange={setFilterTab}
          />
        )}
        {listRows && isListMode(mapMode) && (
          <MatchList
            rows={listRows}
            resetKey={`${mapMode.kind}|${mapMode.companyId}|${mapMode.kind === "company" ? (mapMode.roles?.join(",") ?? "") : ""}|${hintsActive}`}
            byDistance
            selectedKey={selectedListKey}
            onPick={pickListRow}
            onExpand={(narrow) => {
              // スマホ幅では概要カードが一覧に重なるので、一覧を開いたらカードを閉じる
              if (!narrow) return;
              setSelected(null);
              setNational(null);
            }}
          />
        )}
        <div className={`modebar ${isDemo ? "modebar--demo" : ""}`} role="status">
          {isDemo ? (
            <span>
              <strong>デモモード</strong>：企業・建物名・関係はすべて架空です（形状のみOSMから借用）
            </span>
          ) : (
            <span>
              <strong>実データ</strong>：確認済みの企業関係 {vm?.bundle.stats.published_relationship_count ?? 0}件
              {hintIndex.byCid.size > 0 && (
                <label className="hinttoggle">
                  <input
                    type="checkbox"
                    checked={showHints}
                    onChange={(e) => {
                      setShowHints(e.target.checked);
                      try {
                        localStorage.setItem("showHints", String(e.target.checked));
                      } catch {
                        /* 保存できなくても動作は継続 */
                      }
                    }}
                  />
                  参考情報（未検証）も表示 {hintIndex.byCid.size.toLocaleString()}棟
                </label>
              )}
            </span>
          )}
          <button className="linkbtn" onClick={() => setDataMode(isDemo ? "real" : "demo")}>
            {isDemo ? "実データに切替" : "デモを見る"}
          </button>
        </div>
      </div>

      {hintsActive && mapMode.kind === "normal" && (
        <aside className="colorkey" aria-label={colorByGc ? "施工会社の色" : "不動産会社の色"}>
          <div className="colorkey__title">{colorByGc ? "施工会社の色" : "不動産会社の色"}</div>
          <ul>
            {(colorByGc ? MAJOR_GCS : MAJOR_COMPANIES).map((m) => (
              <li key={m.key}>
                <span className="swatch" style={{ background: m.color }} /> {m.name.replace("コーポレーション", "")}
              </li>
            ))}
            <li>
              <span className="swatch" style={{ background: OTHER_COMPANY_COLOR }} /> その他
            </li>
          </ul>
        </aside>
      )}
      <div className={`legend ${legendOpen ? "legend--open" : ""}`}>
        <button className="legend__toggle" aria-expanded={legendOpen} onClick={() => setLegendOpen((v) => !v)}>
          {legendOpen ? "凡例を閉じる ×" : "凡例"}
        </button>
        {legendOpen && (
          <ul className="legend__list">
            {mapMode.kind === "normal" ? (
              <>
                {hintsActive && (
                  <>
                    {(colorByGc ? MAJOR_GCS : MAJOR_COMPANIES).map((m) => (
                      <li key={m.key}>
                        <span className="swatch" style={{ background: m.color }} /> {m.name}
                        {colorByGc ? "" : "（グループ含む）"}
                      </li>
                    ))}
                    <li>
                      <span className="swatch" style={{ background: OTHER_COMPANY_COLOR }} /> {colorByGc ? "その他の施工会社" : "その他の会社"}
                    </li>
                    <li className="legend__note">
                      {colorByGc
                        ? "施工会社で判定。共同企業体は先に載っている大手の色（未検証の参考情報。色は各社のロゴの色を参考にした識別色）"
                        : "所有→開発→運営の順で判定（未検証の参考情報。色は各社のロゴの色を参考にした識別色。JRグループは除く）"}
                    </li>
                  </>
                )}
                <li>
                  <span className="swatch swatch--brand" /> 主たる運営会社の識別色
                </li>
                <li>
                  <span className="swatch" style={{ background: NEUTRAL_VERIFIED_COLOR }} /> 確認済み・主たる運営会社不明
                </li>
                {hintsActive && (
                  <li>
                    <span className="swatch" style={{ background: INFO_COLOR }} /> 企業情報あり（未検証の参考情報。会社の色が決まらないもの）
                  </li>
                )}
                <li>
                  <span className="swatch" style={{ background: UNVERIFIED_COLOR }} /> 企業情報なし（建物候補）
                </li>
                <li>
                  <span className="swatch" style={{ background: NON_TARGET_COLOR }} /> 候補対象外（住宅・小規模等、表示のみ）
                </li>
              </>
            ) : (
              <>
                <li>
                  <span className="swatch" style={{ background: FILTER_HIGHLIGHT_COLOR }} /> {mapMode.kind === "gc" ? "施工会社として確認" : mapMode.kind === "reit" ? "REITが所有" : "選択企業が関係"}（✓ピン）
                </li>
                <li>
                  <span className="swatch" style={{ background: UNVERIFIED_COLOR }} /> 対象外・未確認
                </li>
              </>
            )}
            {hintsActive && (
              <li>
                <span className="swatch" style={{ background: HINT_MATCH_COLOR }} /> 未検証の参考情報で該当（企業で絞り込み中）
              </li>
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
        <NationalCard b={national} onClose={() => setNational(null)} hintsOn={hintsActive} />
      )}
      {notice && !selected && route.page === "map" && (
        <div className="notice" role="status">
          <span>
            {notice}
            {noticeAt && (
              <span className="notice__addr">
                所在地：<AddressText lng={noticeAt.lng} lat={noticeAt.lat} />
              </span>
            )}
            {noticeSize && (
              <span className="notice__addr">
                高さ：{heightText(noticeSize.height, noticeSize.levels)}
                {noticeSize.levels !== null && noticeSize.height !== null && <>（{noticeSize.levels}階）</>}
              </span>
            )}
          </span>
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
          hintsOn={hintsActive}
        />
      )}
      {page}
    </div>
  );
}
