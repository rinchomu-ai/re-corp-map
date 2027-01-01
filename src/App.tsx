import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadBundle, loadCandidates, centroidOfFeature, type CandidateCollection, type DataMode } from "./data/load";
import {
  DIMMED_COLOR,
  NON_TARGET_COLOR,
  todayISO,
  type MapMode,
} from "./domain/logic";
import type { CandidateLite } from "./domain/search";
import { isTappableCandidate } from "./domain/candidateRules";
import { isLastingRole, type PublicBundle } from "./domain/types";
import { INITIAL_VIEW } from "./domain/area";
import { covers, growBox, inBox, limitView, type Box } from "./map/nearBox";
import { readSavedView } from "./map/savedView";
import { whenMapIdle } from "./map/calm";
import type { FlyRequest, NationalBuilding } from "./map/MapView";
import { NationalCard, NationalDetailPage } from "./components/National";
import { loadOrHeal, MapBoundary } from "./components/MapBoundary";
import { HINTS_INDEX_URL, useHintIndex } from "./components/Hints";
import { hintCompaniesAsCompanies, hintCounts, hintMatches, isHintCompanyId, pinLabel } from "./domain/hints";
import { generalContractorBuildings, FILTER_HIGHLIGHT_COLOR } from "./domain/logic";
import { useTenureMap } from "./data/tenure";
import { buildingCompanyColor, buildingGcColor, buildingReitColor, companyMajorColor } from "./domain/companyColors";
import { useCompanyNoteIndex } from "./components/CompanyNotes";
import { normalizeCompany } from "./domain/companyNotes";
import { isGeneralContractorCompany } from "./domain/roleGroups";
import { SearchBox } from "./components/SearchBox";
import { FilterBar, type FilterTab } from "./components/FilterBar";
import { BuildingCard } from "./components/BuildingCard";
import { TriviaListPage } from "./components/Trivia";
import { AccountPage } from "./pages/Account";
import { PaidWelcome } from "./components/PaidWelcome";
import { MovedNotice } from "./components/MovedNotice";
import { useAuth } from "./auth/auth";
import { FilterLimitNote, QuotaBadge } from "./plan/QuotaUI";
import { useQuota } from "./plan/quota";
import { AdminPage } from "./pages/Admin";
import { ReitListPage } from "./pages/ReitList";
import { BrandListPage } from "./pages/BrandList";
import { PlannedListPage } from "./pages/PlannedList";
import { NotTargetInfo } from "./components/NotTargetInfo";
import { LegalPage } from "./pages/Legal";
import { AboutPage, BuildingDetailPage, CandidateDetailPage, CompanyDetailPage } from "./pages/Pages";
import { href, isBuildingCid, useRoute } from "./router";
import { useBuildingPlaceState } from "./data/buildingPlace";
import { useViewModel } from "./viewModel";
import { AddressText } from "./components/Address";
import { ColorKey } from "./components/ColorKey";
import { buildingRankColor } from "./domain/developerRanks";
import { heightText } from "./components/info";
import { heightSurveyOf, measuredHeightOf, PLATEAU_ATTRIBUTION } from "./domain/plateau";
import { MatchList } from "./components/MatchList";
import { useHere } from "./data/geoAllowed";
import { isHintsLoading } from "./data/hintShards";
import { isListMode, matchRows, sortRows, type MatchRow } from "./domain/matchList";

const STYLE_URL = import.meta.env.VITE_BASEMAP_STYLE_URL || "https://tiles.openfreemap.org/styles/positron";
const DEFAULT_MODE = (import.meta.env.VITE_DEFAULT_MODE || "auto") as "auto" | DataMode;
const GSI_ENABLED = import.meta.env.VITE_ENABLE_GSI_GEOCODER === "true";
const NATIONAL_TILES_URL: string | undefined = import.meta.env.VITE_NATIONAL_TILES_URL || undefined;
const MapView = lazy(() => loadOrHeal(() => import("./map/MapView")).then(({ MapView }) => ({ default: MapView })));

/** 建物リンクで開いた建物の位置が、データに無いとき／読めなかったときの案内 */
const NO_PLACE_MSG = "この建物は場所のデータがまだないため、地図で示せません。";
const PLACE_FAILED_MSG = "この建物の場所のデータを読み込めませんでした。通信の状態を確かめて、もう一度読み込んでください。";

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
  /** 上の「現在地」ボタン（押した時刻）。断られていれば許可を聞き、いいえなら東京駅周辺（2026-12-03 ユーザー指示） */
  const [locateReq, setLocateReq] = useState(0);
  // 会社の種類のタブ（ゼネコンタブでは、建物を施工会社の色で塗る）
  const [filterTab, setFilterTab] = useState<FilterTab>("estate");
  const colorByGc = filterTab === "gc";
  // 会社ごとの色／売上ランク6色の切り替え（2026-12-31 ユーザー指示）。選んだほうを端末に覚える。ゼネコンタブでは使わない
  const [rankColors, setRankColors] = useState(() => {
    try {
      return localStorage.getItem("map-color-by") === "rank";
    } catch {
      return false;
    }
  });
  const chooseRankColors = useCallback((v: boolean) => {
    setRankColors(v);
    try {
      localStorage.setItem("map-color-by", v ? "rank" : "company");
    } catch {
      /* 保存できない環境では今回だけ */
    }
  }, []);
  const colorByRank = rankColors && !colorByGc;
  const [mapReady, setMapReady] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** 案内を出した地点（対象外の建物をタップしたとき）。住所の目安を表示する */
  const [noticeAt, setNoticeAt] = useState<{ lng: number; lat: number } | null>(null);
  /** 案内を出した建物の高さ・階数（対象外の建物をタップしたとき） */
  const [noticeSize, setNoticeSize] = useState<{ height: number | null; levels: number | null; cid?: string } | null>(null);
  const [national, setNational] = useState<NationalBuilding | null>(null);
  /** 地図の中心 */
  const centerRef = useRef<{ lng: number; lat: number }>({ lng: INITIAL_VIEW.center[0], lat: INITIAL_VIEW.center[1] });
  /** リンクや「← 地図」で開いた建物を指す目印（その建物を選んでいる間だけ出す。2026-12-22） */
  const [spot, setSpot] = useState<{ cid: string; lng: number; lat: number } | null>(null);
  /** 会社の色・会社名を地図に付ける範囲（見えている所の周り）。全国の約21万棟に付けると、タイルが届くたびに全部を調べ直して動きがカクつくため（2026-12-22） */
  const [nearBox, setNearBox] = useState<Box>(() => {
    const [lng, lat] = readSavedView()?.center ?? INITIAL_VIEW.center;
    return growBox([lng - 0.03, lat - 0.03, lng + 0.03, lat + 0.03]);
  });
  const onMoveEnd = useCallback((c: { lng: number; lat: number }, view: Box) => {
    centerRef.current = c;
    const v = limitView(view, c);
    setNearBox((b) => (covers(b, v) ? b : growBox(v)));
  }, []);
  // 未検証の参考情報も地図・フィルターに常に使う（切替の帯は 2026-11-20 に廃止。ユーザー決定）
  const showHints = true;
  const hintIndex = useHintIndex();
  const auth = useAuth();
  const quota = useQuota();
  const [filterNoteClosed, setFilterNoteClosed] = useState<string | null>(null);
  const route = useRoute();
  const today = useMemo(() => todayISO(), []);

  // データモード決定（auto: 実データの公開関係が0件ならデモ）
  useEffect(() => {
    const m = initialMode();
    if (m !== "auto") return setDataMode(m);
    // 実データの確認済み関係、または参考情報（未検証）があれば実データ。どちらもなければデモ
    Promise.all([
      loadBundle("real").catch(() => null),
      // 参考情報の索引は大きい（約12MB）ので、ここではあるかどうかだけ確かめる（2026-12-06：丸ごと読み終わるまで地図が出なかった）
      fetch(HINTS_INDEX_URL, { method: "HEAD" })
        .then((r) => r.ok && /json/.test(r.headers.get("content-type") ?? "")) // ないときは index.html（text/html）が返る
        .catch(() => false),
    ]).then(([b, hasHints]) => {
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
  // 会社ごと・役割ごとの建物（役割ボタンの件数用）。確認済みの関係と、参考情報（表示中のとき）を合わせる
  const companyRoleBuildings = useMemo(() => {
    const m = new Map<string, Map<string, Set<string>>>();
    const add = (id: string, role: string, b: string) => {
      let r = m.get(id);
      if (!r) m.set(id, (r = new Map()));
      let s = r.get(role);
      if (!s) r.set(role, (s = new Set()));
      s.add(b);
    };
    for (const r of vm?.bundle.relationships ?? []) add(r.company_id, r.role, r.building_id);
    if (hintsActive) for (const c of hintIndex.companies.values()) for (const [role, cids] of c.byRole) for (const cid of cids) add(c.id, role, cid);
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
    for (const r of vm?.bundle.relationships ?? []) if (!isLastingRole(r.role)) add(r.company_id, r.building_id);
    if (hintsActive)
      for (const c of hintIndex.companies.values())
        for (const [role, cids] of c.byRole) if (!isLastingRole(role)) cids.forEach((cid) => add(c.id, cid));
    const ids = new Set<string>();
    for (const [id, n] of gcCounts) if (isGeneralContractorCompany(n, other.get(id)?.size ?? 0)) ids.add(id);
    return ids;
  }, [vm, hintsActive, hintIndex, gcCounts]);
  // 区分の表（約3MB）は、最初の地図が出そろってから読む（区分で絞り込んだときはすぐ。2026-12-22）
  const [settled, setSettled] = useState(false);
  useEffect(() => void whenMapIdle().then(() => setSettled(true)), []);
  const tenureMap = useTenureMap(hintsActive && (settled || mapMode.kind === "tenure"));
  const hintMatched = useMemo(() => (hintsActive ? hintMatches(hintIndex, mapMode, today, tenureMap) : null), [hintsActive, hintIndex, mapMode, today, tenureMap]);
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
  // 無料プランでは、会社の絞り込みで地図に出す建物を、設定した件数（管理ページの「無料の制限」。空なら制限なし）までにする（今月もう開いた建物を優先）
  // 今月開いた建物の一覧が変わったときだけ作り直す（件数の状態のほかの変化では作り直さない）
  const seenSet = useMemo(() => new Set(quota.seenKeys), [quota.seenKeys]);
  const seenCid = useCallback((cid: string) => seenSet.has(`osm:${cid}`) || seenSet.has(cid), [seenSet]);
  // 選ぶ建物は、絞り込んだときに見ていた場所から近い順（地図を動かしても入れ替わらないよう、その時点の中心で固定）
  const filterCenter = useMemo(() => centerRef.current, [mapMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const hintMatchedShown = useMemo(() => {
    if (!hintMatched || hintMatched.size <= quota.filterLimit) return hintMatched;
    const near = listRowsBase ? sortRows(listRowsBase, filterCenter).map((r) => r.cid).filter((c): c is string => !!c && hintMatched.has(c)) : [];
    const nearSet = new Set(near);
    const ordered = [...near, ...[...hintMatched].filter((c) => !nearSet.has(c))];
    // 今月もう開いた建物を先に（並べ替えは安定なので、それ以外は近い順のまま）
    ordered.sort((a, b) => Number(seenCid(b)) - Number(seenCid(a)));
    return new Set(ordered.slice(0, quota.filterLimit));
  }, [hintMatched, quota.filterLimit, seenCid, listRowsBase, filterCenter]);
  // 建物全体を会社の色で塗る（通常表示のときだけ。フィルター中は該当の強調を優先）
  // REIT の「何系か」（会社名の補足）。REIT の建物をスポンサーの会社の色で塗るのに使う（2026-12-02 ユーザー指示）
  const noteIdx = useCompanyNoteIndex();
  const reitGroup = useCallback((name: string) => noteIdx?.get(normalizeCompany(name))?.group, [noteIdx]);
  const companyColorByCid = useMemo(() => {
    const m = new Map<string, string>();
    if (!hintsActive) return m;
    // REIT タブでは、該当する REIT の建物を、スポンサー（何系か）の不動産会社と同じ色で塗る
    if (mapMode.kind === "tenure") {
      for (const cid of hintMatchedShown ?? []) m.set(cid, FILTER_HIGHLIGHT_COLOR);
      return m;
    }
    if (mapMode.kind === "reit") {
      for (const [cid, b] of hintIndex.byCid) {
        if (hintMatchedShown && !hintMatchedShown.has(cid)) continue;
        const c = buildingReitColor(b, reitGroup);
        if (c) m.set(cid, c.color);
      }
      return m;
    }
    // 会社を1つ選んだとき（企業フィルター・ゼネコン）も、その会社の色（REIT はスポンサーの色）で塗る。
    // 色を決めた会社でなければ、これまでどおり強調色（2026-12-03 ユーザー指摘「野村不動産系が紫でなくオレンジ」）
    if (mapMode.kind === "company" || mapMode.kind === "gc") {
      const id = mapMode.companyId;
      const name = chipCompanies.find((c) => c.company_id === id)?.name ?? gcCompanies.find((c) => c.company_id === id)?.name;
      const color = name ? companyMajorColor(name, reitGroup, mapMode.kind === "gc") : null;
      if (color && hintMatchedShown) for (const cid of hintMatchedShown) m.set(cid, color);
      return m;
    }
    if (mapMode.kind !== "normal") return m;
    for (const [cid, b] of hintIndex.byCid) {
      if (!inBox(nearBox, b)) continue;
      const c = colorByGc ? buildingGcColor(b) : colorByRank ? buildingRankColor(b, reitGroup) : buildingCompanyColor(b, reitGroup);
      if (c) m.set(cid, c.color);
    }
    return m;
  }, [hintsActive, hintIndex, mapMode, colorByGc, colorByRank, reitGroup, hintMatchedShown, chipCompanies, gcCompanies, nearBox]);
  // 企業情報（参考情報）がある建物。通常表示のときだけ「情報あり」の色で塗る
  const infoCids = useMemo(() => {
    if (!hintsActive || mapMode.kind !== "normal") return null;
    const s = new Set<string>();
    for (const [cid, b] of hintIndex.byCid) if (inBox(nearBox, b)) s.add(cid);
    return s;
  }, [hintsActive, hintIndex, mapMode.kind, nearBox]);
  const hintPins = useMemo(() => {
    const features: unknown[] = [];
    if (hintsActive)
      for (const [cid, b] of hintIndex.byCid) {
        if (b.lng === null || b.lat === null || !inBox(nearBox, b)) continue;
        if (hintMatchedShown && !hintMatchedShown.has(cid)) continue;
        const l = pinLabel(b);
        if (!l) continue;
        // 会社名（label）と建物名（name）の両方を持たせ、どちらを出すかは地図の表示ルールで決める（pinCompanyCids）。
        // 件数の状態が変わるたびに9.7万棟ぶん作り直して地図へ送り直すと重いため
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [b.lng, b.lat] },
          properties: { cid, label: l.company, name: b.building_label ?? "", match: !!hintMatched },
        });
      }
    return { type: "FeatureCollection" as const, features };
  }, [hintsActive, hintIndex, hintMatched, hintMatchedShown, nearBox]);
  // 地図上で会社名を出す建物（有料は全部 = null。無料は今月もう開いた建物だけ。ほかは建物名）
  const pinCompanyCids = useMemo(
    () => (quota.unlimited ? null : quota.seenKeys.map((k) => k.replace(/^osm:/, ""))),
    [quota.unlimited, quota.seenKeys],
  );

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
    (cid: string, lng: number, lat: number, link?: { name: string | null }) => {
      const fid = vm?.candidates.features.find((f) => f.properties.candidate_id === `osm:${cid}`)?.properties.fid;
      setFly({ lng, lat, zoom: link ? 16 : 17, key: Date.now(), link: !!link });
      if (link) setSpot({ cid, lng, lat });
      setNotice(null);
      if (fid !== undefined) {
        setNational(null);
        setSelected({ fid, nearby: [] });
      } else {
        setSelected(null);
        setNational({ cid, name: hintIndex.byCid.get(cid)?.building_label ?? link?.name ?? null, height: null, levels: null, building: null, lng, lat });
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

  // 特定の1社・1つの REIT を選んだときの建物一覧（地図の強調と同じ判定）
  // 近い順は、いつも現在地から（地図の中心ではない）。現在地が分からない間は高さ順で出す（2026-12-29 ユーザー指示）
  const geo = useHere(isListMode(mapMode));
  const listRows = useMemo(() => (listRowsBase ? sortRows(listRowsBase, geo.here) : null), [listRowsBase, geo.here]);
  // 無料プランでは、一覧も地図に出している建物だけにする
  const listRowsShown = useMemo(() => {
    if (!listRows || quota.filterLimit === Infinity) return listRows;
    const keep = listRows.filter((r) => (r.cid !== undefined && hintMatchedShown ? hintMatchedShown.has(r.cid) : true));
    return keep.slice(0, quota.filterLimit);
  }, [listRows, quota.filterLimit, hintMatchedShown]);
  const selectedListKey = useMemo(() => {
    if (!listRows || !vm) return null;
    const selCid = selected ? vm.featureByFid.get(selected.fid)?.properties.candidate_id.replace(/^osm:/, "") : national?.cid;
    return (
      listRows.find((r) => (r.fid !== undefined && r.fid === selected?.fid) || (r.cid !== undefined && r.cid === selCid))?.key ?? null
    );
  }, [listRows, vm, selected, national]);
  // 地図で建物を選んだら、アドレスバーを #/sel/<建物ID> にする（#/osm/ は詳細ページ用なので別にする。開き直したら地図でその建物を選ぶ）（そのまま共有できる）。画面は切り替えず、履歴も増やさない
  const selectedCidForUrl = selected ? vm?.featureByFid.get(selected.fid)?.properties.candidate_id.replace(/^osm:/, "") ?? null : national?.cid ?? (notice !== null ? noticeSize?.cid?.replace(/^osm:/, "") ?? null : null);
  // URL に付ける位置。会社の情報がない建物（名前だけの建物・対象外の建物）は位置のデータに入っていないので、付けないと読み込み直したときに「地図で示せません」になる（2027-01-02）
  const selectedAtForUrl = selected ? null : national ?? (notice !== null ? noticeAt : null);
  const wantHash = selectedCidForUrl && isBuildingCid(selectedCidForUrl) ? href.sel(selectedCidForUrl, selectedAtForUrl?.lng, selectedAtForUrl?.lat) : null;
  const initialSel = route.page === "map" ? (route.sel ?? null) : null;
  const initialAt = route.page === "map" ? route.at : undefined;
  const selDone = useRef<string | null>(null);
  const selTried = useRef(false);
  const { status: selStatus, place: selPlace, retry: retryPlace } = useBuildingPlaceState(initialSel);
  /** リンクを開いた時点で選んであったもの。これと違うものが選ばれたら、利用者がほかの建物を選んだと分かる */
  const selBefore = useRef<{ sel: string; selected: typeof selected; national: typeof national; notice: typeof notice } | null>(null);
  /** もう出した案内（同じ案内を、閉じたあとにまた出さない） */
  const selTold = useRef<string | null>(null);
  useEffect(() => {
    if (route.page !== "map") return;
    if (wantHash) {
      if (location.hash !== wantHash) history.replaceState(null, "", wantHash);
    } else if (location.hash.startsWith("#/sel/") && !(initialSel && selDone.current !== initialSel)) {
      history.replaceState(null, "", location.pathname + location.search);
    }
  }, [route.page, wantHash, initialSel]);
  // #/sel/<建物ID> を開いたとき（共有リンク・読み込み直し）、地図でその建物を選んだ状態にする。位置が分からない建物は選べない
  useEffect(() => {
    if (!initialSel) {
      selDone.current = null; // 詳細ページなどから同じ建物に戻ったときも、もう一度場所を示す
      selBefore.current = null;
      selTold.current = null;
      return;
    }
    if (selBefore.current?.sel !== initialSel) {
      selBefore.current = { sel: initialSel, selected, national, notice };
      selTold.current = null;
    }
    if (selDone.current === initialSel || !vm) return;
    // もう選んである建物（地図 → 詳細 → 「← 地図」）は、目印を立てる。見えていれば地図は動かさない
    const now = selected ? vm.featureByFid.get(selected.fid) : undefined;
    const nowAt: [number, number] | null =
      now?.properties.candidate_id === `osm:${initialSel}` ? centroidOfFeature(now) : national?.cid === initialSel ? [national.lng, national.lat] : null;
    if (nowAt) {
      selDone.current = initialSel;
      const [lng, lat] = nowAt;
      setSpot({ cid: initialSel, lng, lat });
      setFly({ lng, lat, zoom: 16, key: Date.now(), link: true });
      return;
    }
    // 位置を待つ間（または位置が無いと伝えたあと）に別の建物を押したら、リンクの建物はあきらめる。
    // 前はここで止めなかったので、何を押しても選択が消えて「地図で示せません」に戻っていた（開き直すと直った。2027-01-02）
    const before = selBefore.current;
    const other =
      (selected && selected !== before.selected) ||
      (national && national !== before.national) ||
      (notice && notice !== before.notice && notice !== NO_PLACE_MSG && notice !== PLACE_FAILED_MSG);
    if (other) {
      selDone.current = initialSel;
      return;
    }
    const f = vm.candidates.features.find((x) => x.properties.candidate_id === `osm:${initialSel}`);
    const h = hintIndex.byCid.get(initialSel);
    let at: [number, number] | null = null;
    if (f) at = centroidOfFeature(f);
    else if (h && h.lng !== null && h.lat !== null) at = [h.lng, h.lat];
    else if (initialAt) at = initialAt;
    else if (selPlace) at = [selPlace.lng, selPlace.lat];
    if (!at) {
      if (selStatus === "loading") {
        if (notice === PLACE_FAILED_MSG) setNotice(null); // 読み直している間は、前の失敗の案内を消す
        selTold.current = null;
        return;
      }
      // 位置がどこにも無い建物と、位置を読めなかった建物は別の案内にする。黙って別の場所を出さず、示せないと伝える（あとで会社データに出てきたら、そのとき示す）
      const msg = selStatus === "failed" ? PLACE_FAILED_MSG : NO_PLACE_MSG;
      if (selTold.current !== msg) {
        selTold.current = msg;
        setSelected(null);
        setNational(null);
        setNoticeAt(null);
        setNoticeSize(null);
        setNotice(msg);
      }
      return;
    }
    selDone.current = initialSel;
    // 前回これを開いてページが落ちた（Safari の「問題が繰り返し起きました」）なら、同じ建物をまた選ばない。落ちて開き直すたびに繰り返さないため
    try {
      const k = "rcm-sel-try";
      const first = !selTried.current; // 開き直した直後の1回だけ確かめる（同じページの中で「← 地図」から戻ったときは止めない）
      selTried.current = true;
      if (first && sessionStorage.getItem(k) === initialSel) {
        sessionStorage.removeItem(k);
        history.replaceState(null, "", location.pathname + location.search);
        return;
      }
      sessionStorage.setItem(k, initialSel);
      window.setTimeout(() => sessionStorage.removeItem(k), 20000);
      window.addEventListener("pagehide", () => sessionStorage.removeItem(k), { once: true }); // 普通の再読み込みなら印を消す（落ちたときは、この合図が来ないので残る）
    } catch {
      /* 使えないブラウザは気にしない */
    }
    openHintBuilding(initialSel, at[0], at[1], { name: selPlace?.name ?? null });
  }, [initialSel, initialAt, selPlace, selStatus, vm, hintIndex, openHintBuilding, selected, national, notice]);
  // 名前があとから分かったら、開いているカードに入れる（会社データが届く前は「名称未登録」と出ていた）
  useEffect(() => {
    const name = selPlace?.name;
    if (name) setNational((n) => (n && n.cid === initialSel && !n.name ? { ...n, name } : n));
  }, [selPlace, initialSel, national]);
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
    route.page === "legal" ? (
      <LegalPage doc={route.doc} />
    ) : route.page === "admin" ? (
      <AdminPage />
    ) : route.page === "reits" ? (
      <ReitListPage />
    ) : route.page === "planned" ? (
      <PlannedListPage />
    ) : route.page === "brands" ? (
      <BrandListPage kind={route.kind} />
    ) : route.page === "account" ? (
      <AccountPage />
    ) : vm && route.page !== "map" ? (
      route.page === "building" ? (
        <BuildingDetailPage vm={vm} id={route.id} today={today} isDemo={isDemo} />
      ) : route.page === "candidate" ? (
        <CandidateDetailPage vm={vm} fid={route.fid} today={today} isDemo={isDemo} />
      ) : route.page === "national" ? (
        <NationalDetailPage cid={route.cid} building={national?.cid === route.cid ? national : null} at={route.at} isDemo={isDemo} hintsOn={hintsActive} />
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
      ) : route.page === "trivia" ? (
        <TriviaListPage />
      ) : (
        <AboutPage vm={vm} isDemo={isDemo} />
      )
    ) : null;

  return (
    <div className={`app ${isDemo ? "app--demo" : ""}`}>
      {candidates && vm && (
        <MapBoundary>
        <Suspense fallback={null}>
        <MapView
          styleUrl={STYLE_URL}
          candidates={candidates}
          colorByFid={vm.colorByFid}
          defaultColor={vm.defaultColor}
          nonTargetColor={vm.matchedFids ? DIMMED_COLOR : NON_TARGET_COLOR}
          onNotice={(msg, at, size) => {
            setSelected(null);
            // 国の3D都市モデルだけの建物でも、会社の情報があれば普通のカードを出す（色が付いているのに「企業情報はまだありません」と出ていた。2027-01-01）
            const known = at && size?.cid && size.cid.startsWith("plateau/") ? hintIndex.byCid.get(size.cid) : undefined;
            if (known && at && size?.cid) {
              setNotice(null);
              setNational({ cid: size.cid, name: known.building_label ?? null, height: size.height, levels: size.levels, building: null, lng: at.lng, lat: at.lat });
              return;
            }
            setNational(null);
            setNotice(msg);
            setNoticeAt(at ?? null);
            setNoticeSize(size ?? null);
          }}
          matchedFids={vm.matchedFids}
          selectedFid={selected?.fid ?? null}
          pins={vm.pins}
          hidePoiLabels={isDemo}
          fly={fly}
          spot={spot && spot.cid === selectedCidForUrl ? spot : null}
          locateReq={locateReq}
          extraAttribution={`建物形状: © OpenStreetMap contributors (ODbL) | ${PLATEAU_ATTRIBUTION}`}
          onSelect={selectFid}
          onReady={() => setMapReady(true)}
          nationalTilesUrl={NATIONAL_TILES_URL}
          excludeCids={excludeCids}
          selectedNationalCid={national?.cid ?? null}
          hintMatchedCids={hintMatchedShown}
          companyColorByCid={companyColorByCid}
          infoCids={infoCids}
          hintPins={hintPins}
          pinCompanyCids={pinCompanyCids}
          onHintPinClick={openHintBuilding}
          onMoveEnd={onMoveEnd}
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
        </Suspense>
        </MapBoundary>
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
            aria-label="現在地へ移動"
            title="現在地へ（使えないときは東京駅周辺）"
            onClick={() => setLocateReq(Date.now())}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path fill="currentColor" d="M21 3 3 10.5l7.2 2.3L12.5 20z" />
            </svg>
          </button>
          <QuotaBadge />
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
            companyRoleBuildings={companyRoleBuildings}
            gcCompanyIds={gcCompanyIds}
            onChange={changeMapMode}
            onTabChange={setFilterTab}
          />
        )}
        {listRows && isListMode(mapMode) && (
          <MatchList
            rows={listRowsShown ?? listRows}
            resetKey={`${mapMode.kind}|${mapMode.companyId}|${mapMode.kind === "company" ? (mapMode.roles?.join(",") ?? "") : ""}|${hintsActive}`}
            byDistance={!!geo.here}
            onAskHere={geo.ask}
            loading={hintsActive && isHintsLoading()}
            cidOf={(r) => r.cid ?? (r.fid !== undefined ? vm?.featureByFid.get(r.fid)?.properties.candidate_id.replace(/^osm:/, "") : undefined)}
            selectedKey={selectedListKey}
            onPick={pickListRow}
            footer={
              hintMatched && hintMatchedShown && hintMatchedShown.size < hintMatched.size ? (
                <FilterLimitNote inline shown={hintMatchedShown.size} total={hintMatched.size} />
              ) : null
            }
            onExpand={(narrow) => {
              // スマホ幅では概要カードが一覧に重なるので、一覧を開いたらカードを閉じる
              if (!narrow) return;
              setSelected(null);
              setNational(null);
            }}
          />
        )}
        {isDemo && (
          // 実データが読めなかったときだけ。架空のデータであることは必ず示す
          <div className="modebar modebar--demo" role="status">
            <span>
              <strong>デモモード</strong>：企業・建物名・関係はすべて架空です（形状のみOSMから借用）
            </span>
          </div>
        )}
      </div>

      <ColorKey mode={mapMode.kind} colorByGc={colorByGc} colorByRank={colorByRank} onRank={chooseRankColors} hintsActive={hintsActive} />

      {national && !selected && !notice && route.page === "map" && (
        <NationalCard b={national} onClose={() => setNational(null)} hintsOn={hintsActive} />
      )}
      {hintMatched && hintMatchedShown && hintMatchedShown.size < hintMatched.size && !(listRows && isListMode(mapMode)) && !notice && !selected && route.page === "map" && filterNoteClosed !== JSON.stringify(mapMode) && (
        <FilterLimitNote shown={hintMatchedShown.size} total={hintMatched.size} onClose={() => setFilterNoteClosed(JSON.stringify(mapMode))} />
      )}
      {notice && !selected && route.page === "map" && (
        <div className="notice" role="status">
          <span>
            {notice}
            {notice === PLACE_FAILED_MSG && (
              <>
                {" "}
                <button className="btn btn--small" onClick={retryPlace}>
                  もう一度読み込む
                </button>
              </>
            )}
            {noticeAt && (
              <span className="notice__addr">
                所在地：<AddressText lng={noticeAt.lng} lat={noticeAt.lat} />
              </span>
            )}
            {noticeSize && (
              <span className="notice__addr">
                高さ：{heightText(noticeSize.height, noticeSize.levels, measuredHeightOf(noticeSize.cid), null, heightSurveyOf(noticeSize.cid))}
                {noticeSize.levels !== null && (noticeSize.height !== null || measuredHeightOf(noticeSize.cid) !== null) && <>（{noticeSize.levels}階）</>}
              </span>
            )}
            {/* 対象外の建物でも、利用者の情報（反映済み）を出し、建物名や会社を送れるようにする */}
            {noticeSize?.cid && <NotTargetInfo key={noticeSize.cid} cid={noticeSize.cid.replace(/^osm:/, "")} />}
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
      <PaidWelcome />
      <MovedNotice />
    </div>
  );
}
