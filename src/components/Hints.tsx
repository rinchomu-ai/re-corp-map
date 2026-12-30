/**
 * 未検証の参考情報（Wikidata 由来の企業関係候補）
 *
 * - 出典確認・レビュー済みの「関係企業」とは別枠で、明確に「未検証」と注記して表示する（仕様§2.4）
 * - 「参考情報（未検証）も表示」がオンのときだけ、企業フィルター・ゼネコン絞り込み・会社名ピン・カードの欄に使う
 *   （確認済みの赤とは別のオレンジで表示。運営会社の色分けには使わない）
 */
import { versioned } from "../data/dataVersion";
import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { applyOverrides, mergeOverridesIntoHints, useBuildingOverride, useOverrideMap } from "../data/overrides";
import { canonicalCompany, companyKey } from "../domain/companyName";
import { isSuspectName } from "../domain/companyClean";
import { formatPeriod, isEnded } from "../domain/period";
import { facilityItems, isSiblingItem, siblingIndexSteps, siblingItems, type SiblingSource } from "../domain/siblings";
import { facilityDisplayName, useFacility } from "../data/facilities";
import { expandHintsIndex, hintIndexSteps, isEstimatedItem, type HintBuilding, type HintItem, type HintIndex, type HintsFile, type HintsIndexFile } from "../domain/hints";
import { supabase } from "../auth/auth";

import { loadBuildingPlace } from "../data/buildingPlace";
import { loadHintShards } from "../data/hintShards";
import { parseHash } from "../router";
import { setParentCompanies } from "../domain/companyColors";
import { readSavedView } from "../map/savedView";
import { useCompanyLabel } from "./CompanyNotes";
import { ReitProfileSection } from "./ReitProfile";
import { findSponsor, isPublishableSponsor, leadShareholders, reitNames, sortedShareholders, totalPct, type ReitSponsor, type ReitSponsorsFile } from "../domain/reitSponsors";

export type { HintItem, HintsFile } from "../domain/hints";
const Ctx = createContext<HintsFile | null>(null);
/** 建物ごとの詳細（出典URL・注意書き）。サーバー（/api/detail）が無料の件数を確かめてから返したものだけ入る。上限を超えた建物は null */
const DetailCtx = createContext<{ details: Map<string, HintBuilding | null>; load: (cid: string) => void }>({ details: new Map(), load: () => {} });

/** 参考情報の索引（起動時に読む軽いファイル）の URL */
export const HINTS_INDEX_URL = versioned(`${import.meta.env.BASE_URL}data/hints/index.json`);
const IndexCtx = createContext<HintIndex>({ byCid: new Map(), companies: new Map() });
/** 同じ名前の別の棟から会社を分け合うための索引と、参考情報のない建物の名前・位置（カードを開いたときに登録） */
interface SiblingState {
  index: Map<string, SiblingSource[]>;
  named: Map<string, { name: string; lng: number; lat: number }>;
  register: (cid: string, name: string, lng: number, lat: number) => void;
}
const SiblingCtx = createContext<SiblingState>({ index: new Map(), named: new Map(), register: () => {} });

export function useHintIndex() {
  return useContext(IndexCtx);
}

const EMPTY_INDEX: HintIndex = { byCid: new Map(), companies: new Map() };
const EMPTY_SIBLINGS = new Map<string, SiblingSource[]>();
/** 重い計算を約8ミリ秒ずつに分けて行い、できたら差し替える（それまでは前の結果を出す）。テストでは一度に計算する */
function useSliced<T>(start: () => Generator<void, T>, deps: unknown[], initial: T): T {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    const g = start();
    let live = true;
    const run = () => {
      const t = performance.now();
      while (live) {
        const r = g.next();
        if (r.done) return startTransition(() => setValue(() => r.value));
        if (import.meta.env.MODE !== "test" && performance.now() - t > 8) return void setTimeout(run, 0);
      }
    };
    run();
    return () => {
      live = false;
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return value;
}

export function HintsProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<HintsFile | null>(null);
  const [details, setDetails] = useState<Map<string, HintBuilding | null>>(new Map());
  const requested = useRef(new Set<string>());
  useEffect(() => {
    // 子会社 → 親会社（大手）の表（小さい）。色の判定に使うので、会社データを反映する前に読んでおく
    const parentsReady = fetch(`${import.meta.env.BASE_URL}data/parent-companies.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((t) => setParentCompanies(t))
      .catch(() => undefined);
    // 数MBあるので、地図の表示に要るもの（アプリ本体・建物候補・地図の描画プログラム・地図タイル）の帯域を奪わないよう、
    // 地図が描けてから読む（MapView が "rcm:map-ready" を出す）。地図が出ないときも8秒で読み始める
    let started = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      if (started) return;
      started = true;
      // 1回失敗するとその後ずっと会社の色が付かなかったので、少し待って4回まで読み直す（2026-12-06）
      const get = (attempt: number): void => {
        fetch(HINTS_INDEX_URL, { priority: "low" })
          .then((r) => (r.ok ? (r.json() as Promise<HintsIndexFile>) : Promise.reject(new Error(String(r.status)))))
          .then((ix) => parentsReady.then(() => setData(expandHintsIndex(ix))))
          .catch(() => {
            if (attempt < 3) setTimeout(() => get(attempt + 1), 3000 * (attempt + 1));
          });
      };
      get(0);
    };
    // 地域ごとに分けた索引（軽い。見ている場所の周りから先に届く）は、地図の準備を待たずにすぐ読み始める。
    // 色が付くまでの時間は「地図が描ける」「索引が届く」の遅いほうで決まるため（2026-12-08）。なければ（古い配信）従来の1ファイルを地図の後で読む
    const [lng, lat] = readSavedView()?.center ?? [139.7671, 35.6812]; // 初期表示は東京駅
    let at: [number, number] = [lng, lat];
    // 建物のリンク・詳細ページで開いたときは、前に見ていた場所ではなく、その建物の周りから読む（2026-12-23）
    const route = parseHash(location.hash);
    const cid = route.page === "map" ? route.sel : route.page === "national" ? route.cid : undefined;
    if (route.page === "map" && route.at) at = route.at;
    else if (cid)
      void loadBuildingPlace(cid).then((p) => {
        if (!p) return;
        at = [p.lng, p.lat];
        window.dispatchEvent(new CustomEvent("rcm:view", { detail: { lng: p.lng, lat: p.lat } }));
      });
    let sharded = true;
    loadHintShards(import.meta.env.BASE_URL, () => at, (ix) => void parentsReady.then(() => setData(expandHintsIndex(ix))))
      .then((ok) => {
        if (!ok) sharded = false;
      })
      .catch(() => (sharded = false))
      .finally(() => {
        if (!sharded) arm();
      });
    const arm = () => {
      // テスト（地図なし）ではすぐ読む
    if ((window as { __rcmMapReady?: boolean }).__rcmMapReady || import.meta.env.MODE === "test") start();
    window.addEventListener("rcm:map-ready", start, { once: true });
    timer = setTimeout(start, 8000);
    };
    return () => {
      window.removeEventListener("rcm:map-ready", start);
      clearTimeout(timer);
    };
  }, []);
  // 詳細は建物ごとにサーバーに聞く（ファイルを直接は開けない。サーバーが無料の件数を確かめる。2026-12-17）
  const load = useCallback((cid: string) => {
    if (requested.current.has(cid)) return;
    requested.current.add(cid);
    void (async () => {
      const token = (await supabase()?.auth.getSession())?.data.session?.access_token;
      const r = await fetch(`/api/detail?cid=${encodeURIComponent(cid)}`, token ? { headers: { authorization: `Bearer ${token}` } } : undefined);
      if (!r.ok) return;
      const j = (await r.json()) as { b?: HintBuilding | null };
      setDetails((m) => new Map(m).set(cid, j.b ?? null));
    })().catch(() => requested.current.delete(cid));
  }, []);
  // 会社の一覧・絞り込み・検索には、反映した修正の会社も重ねる（指摘で入れた新しい会社も会社数に入る。2026-12-03）
  const overrideMap = useOverrideMap();
  const merged = useMemo(() => mergeOverridesIntoHints(data, overrideMap), [data, overrideMap]);
  const index = useSliced(() => hintIndexSteps(merged), [merged], EMPTY_INDEX);
  const detailValue = useMemo(() => ({ details, load }), [details, load]);
  const sibIndex = useSliced(() => siblingIndexSteps(data?.buildings ?? {}), [data], EMPTY_SIBLINGS);
  const [named, setNamed] = useState<SiblingState["named"]>(new Map());
  const register = useCallback(
    (cid: string, name: string, lng: number, lat: number) =>
      setNamed((m) => {
        const key = cid.replace(/^osm:/, "");
        return m.get(key)?.name === name ? m : new Map(m).set(key, { name, lng, lat });
      }),
    [],
  );
  const sibValue = useMemo(() => ({ index: sibIndex, named, register }), [sibIndex, named, register]);
  return (
    <Ctx.Provider value={data}>
      <DetailCtx.Provider value={detailValue}>
        <SiblingCtx.Provider value={sibValue}>
          <IndexCtx.Provider value={index}>{children}</IndexCtx.Provider>
        </SiblingCtx.Provider>
      </DetailCtx.Provider>
    </Ctx.Provider>
  );
}

/**
 * cid: "way/123" または "osm:way/123"
 * まず索引の情報（会社・役割）を返し、その地域の詳細が届いたら出典URL・注意書き付きに差し替える
 */
export function useHints(cid: string | null | undefined, withDetail = false) {
  const data = useContext(Ctx);
  const { details, load } = useContext(DetailCtx);
  const key = cid?.replace(/^osm:/, "") ?? "";
  const light = data?.buildings[key] ?? null;
  // 詳細（出典URL・注意書き）は、それを出す部品（会社の欄・詳細ページ・指摘）だけが頼む。一覧の件数だけなら索引で足りる
  const want = withDetail && !!light && light.items.length > 0;
  useEffect(() => {
    if (want) load(key);
  }, [want, key, load]);
  // 管理者が反映した修正（建物名・会社の変更・追加・削除）を重ねる
  const ov = useBuildingOverride(key);
  const base = light ? details.get(key) || light : null;
  const { index: sibIndex, named } = useContext(SiblingCtx);
  const reg = named.get(key);
  // 同じ施設（病院・学校・団地など）の棟。役割の違う棟は名前だけそろえ、会社は分けない
  const fac = useFacility(key);
  return useMemo(() => {
    // 参考情報のない建物も、カードで名前が分かっていれば、同じ名前の別の棟の会社を使えるようにする
    const facLight = fac && !fac.isSeparate ? fac.core.map((c) => data?.buildings[c.replace(/^osm:/, "")]).find(Boolean) : null;
    const b0: HintBuilding | null =
      base ??
      (reg ? ({ building_label: reg.name, wikidata_item: "", lng: reg.lng, lat: reg.lat, items: [] } as HintBuilding) : null) ??
      (facLight ? ({ ...facLight, building_label: fac!.name, items: [] } as HintBuilding) : null);
    if (!b0) return null;
    let b = tenantsApart(b0);
    if (fac) b = { ...b, building_label: facilityDisplayName(fac, b.building_label) };
    if (ov) b = applyOverrides(b, ov);
    // 同じ施設の棟から、その棟にない役割の会社
    if (fac && !fac.isSeparate && data) {
      const srcs = fac.core.map((c) => c.replace(/^osm:/, "")).filter((c) => c !== key && data.buildings[c]).map((c) => ({ cid: c, b: tenantsApart(data.buildings[c]) }));
      const add = facilityItems({ cid: key, items: b.items }, srcs);
      if (add.length) b = { ...b, items: [...b.items, ...add] };
    }
    // その棟にない役割だけ、同じ名前の近くの棟から（あてはめた印付き）
    const add = key ? siblingItems({ cid: key, name: b0.building_label || reg?.name, lng: b0.lng, lat: b0.lat, items: b.items }, sibIndex) : [];
    if (add.length) b = { ...b, items: [...b.items, ...add] };
    return base || b.items.length ? b : null;
  }, [base, ov, reg, sibIndex, key, fac, data]);
}

/** 参考情報のない建物のカードで、名前と位置を登録する（同じ名前の別の棟の会社を出すため） */
export function useRegisterBuildingName(cid: string | null | undefined, name: string | null | undefined, lng: number | null | undefined, lat: number | null | undefined) {
  const { register } = useContext(SiblingCtx);
  useEffect(() => {
    if (cid && name && name !== "名称未登録の建物" && lng != null && lat != null) register(cid, name, lng, lat);
  }, [cid, name, lng, lat, register]);
}

/**
 * 東京都の地球温暖化対策計画書で「特定テナント等事業者（事業所＝テナント区画）」とされた会社は、ビルの運営ではなく入居しているテナント。
 * 「運営」から外して「入居（テナント）」に分け、建物カードでは「テナント」の行に出す（全建物にあてはめる。2026-11-29・2026-12-30）
 */
export function tenantsApart(b: HintBuilding): HintBuilding {
  if (!b.items.some((i) => isTenantItem(i))) return b;
  return { ...b, items: b.items.map((i) => (isTenantItem(i) ? { ...i, role: "tenant", role_label: isHqItem(i) ? "入居（本店）" : "入居（テナント）" } : i)) };
}
/** 法人番号の本店所在地から付けた「入居（本店）」（scripts/focus/houjin-tenants.mjs。2026-12-06） */
const isHqItem = (i: HintItem) => (i.flags ?? []).some((f) => f.includes("入居（本店）"));
export const isTenantItem = (i: HintItem) => i.role === "operator" && (i.flags ?? []).some((f) => f.includes("特定テナント等事業者") || f.includes("入居（本店）"));

export function HintsSection({ cid, compact = false }: { cid: string | null | undefined; compact?: boolean }) {
  const h = useHints(cid, true);
  const label = useCompanyLabel();
  if (!h) return null;
  const items = compact ? h.items.slice(0, 4) : h.items;
  return (
    <section className="hints" aria-label="公開資料から集めた情報">
      <div className="hints__head">公開資料から集めた情報（自動取得）</div>
      <ul className="hints__list">
        {items.map((i) => (
          <li key={i.key}>
            <span className="hints__role">{i.role_label}</span> {label(i.company)}
            {(i.estimated || isEstimatedItem(i)) && <span className="tag-unverified" title="位置や名前から推した情報です。間違いは指摘できます">推定</span>}
            <span className="muted"> ・{i.source === "official_site" ? "公式サイト" : i.source === "jawiki" ? "ウィキペディア" : i.source === "osm" ? "OSM" : i.source === "brand" ? "建物名から推定" : i.source === "research" ? "個別調査" : i.source === "houjin" ? "同名法人から推定" : "Wikidata"}</span>
            {i.flags.some((f) => f === "Wikidataと一致" || f === "公式サイトの物件一覧にも掲載" || f === "ウィキペディアにも記載" || f === "OSMのタグにも記載" || f === "建物名のブランドとも一致" || f === "公式サイトにも掲載" || f === "個別調査でも確認") ? <span className="badge badge--ok">2つの情報源で一致</span> : null}
            {(i.valid_from || i.valid_to) && <span className="muted">（{formatPeriod(i.valid_from, i.valid_to)}）</span>}
            {i.ownership && (
              <div className="hints__ownership">
                {i.ownership.building_share_pct !== null && (
                  <span>
                    建物の持分 <strong>{i.ownership.building_share_pct}%</strong>
                  </span>
                )}
                {i.ownership.building && <span>建物：{i.ownership.building}</span>}
                {i.ownership.land && <span>土地：{i.ownership.land}</span>}
                <span className="muted">（出典の記載のまま。建物の所有割合で、出資比率ではありません）</span>
              </div>
            )}
            {!compact && (
              <span className="hints__links">
                {" "}
                {h.wikidata_item && (
                  <a href={`https://www.wikidata.org/wiki/${h.wikidata_item}`} target="_blank" rel="noreferrer noopener">
                    Wikidata
                  </a>
                )}
                {i.reference_urls.map((u, n) => (
                  <a key={u} href={u} target="_blank" rel="noreferrer noopener">
                    {" "}
                    出典{n + 1}
                  </a>
                ))}
              </span>
            )}
          </li>
        ))}
        {compact && h.items.length > items.length && <li className="muted">ほか{h.items.length - items.length}件</li>}
      </ul>
      {!compact && <ReitSponsors reits={reitNames(h.items.map((i) => i.company))} />}
      {!compact && <ReitProfileSection reits={reitNames(h.items.map((i) => i.company))} />}
      <p className="hints__note">
        Wikidata・ウィキペディア（誰でも編集できる百科事典・データベース）や各社公式サイトの物件一覧から自動取得した情報です。建物との対応付けを含め人の確認を行っていないため、事実と異なる場合があります。
      </p>
    </section>
  );
}

let sponsorsPromise: Promise<ReitSponsorsFile | null> | null = null;
/** テスト用：読み込み済みの株主データを捨てる */
export function resetSponsorsCacheForTest() {
  sponsorsPromise = null;
}
function loadSponsors() {
  sponsorsPromise ??= fetch(`${import.meta.env.BASE_URL}data/reit-sponsors.json`)
    .then((r) => (r.ok ? (r.json() as Promise<ReitSponsorsFile>) : null))
    .catch(() => null);
  return sponsorsPromise;
}

/**
 * 所有者のREITについて、資産運用会社の株主と比率を会社ごとに表示する。
 * compact は概要カード用（タップしてすぐ比率が分かるように。注記は短く）
 */
export function ReitSponsors({ reits, compact = false }: { reits: string[]; compact?: boolean }) {
  const [file, setFile] = useState<ReitSponsorsFile | null>(null);
  const label = useCompanyLabel();
  useEffect(() => {
    let alive = true;
    if (reits.length) loadSponsors().then((f) => alive && setFile(f));
    return () => {
      alive = false;
    };
  }, [reits.length]);
  const list = reits.map((r) => [r, findSponsor(file, r)] as const).filter((x): x is readonly [string, ReitSponsor] => isPublishableSponsor(x[1]));
  if (!list.length) return null;
  return (
    <div className={`sponsors ${compact ? "sponsors--compact" : ""}`}>
      {list.map(([reit, s]) => {
        const total = totalPct(s);
        return (
          <section key={reit} className="sponsors__item" aria-label={`${reit} の資産運用会社の株主`}>
            <h3 className="sponsors__title">
              {compact ? `${label(reit)}の運用会社の株主` : `${label(reit)}の資産運用会社の株主`}
              <span className="muted">（{s.asset_manager}）</span>
            </h3>
            {leadShareholders(s).length > 0 && (
              <p className="sponsors__lead">
                スポンサー：
                {leadShareholders(s).map((h, n) => (
                  <span key={h.name}>
                    {n > 0 && "・"}
                    <strong>{label(h.name)}</strong>
                  </span>
                ))}
                <span className="muted">
                  （運用会社の{s.shareholders.length === 1 ? "株主" : "筆頭株主"}・{leadShareholders(s)[0].pct === null ? "比率の記載なし" : `${leadShareholders(s)[0].pct}%`}）
                </span>
              </p>
            )}
            <ul className="sponsors__list">
              {sortedShareholders(s).map((h) => (
                <li key={h.name}>
                  <span className="sponsors__name">{label(h.name)}</span>
                  <span className="sponsors__bar" aria-hidden="true">
                    <span style={{ width: `${h.pct ?? 0}%` }} />
                  </span>
                  <strong className="sponsors__pct">{h.pct === null ? "比率の記載なし" : `${h.pct}%`}</strong>
                </li>
              ))}
            </ul>
            <p className="hints__note">
              {compact
                ? "運用会社への出資比率（建物・REIT本体への出資ではありません）。"
                : "資産運用会社（このREITの運用を任されている会社）への出資比率です。建物やREITそのものへの出資比率ではありません。"}
              {total !== null && Math.abs(total - 100) > 0.01 && ` 出典の比率の合計は${total}%で、補完はしていません。`}
              {s.note && ` ${s.note}`}
              出典：
              <a href={s.source_url} target="_blank" rel="noreferrer noopener">
                {s.asset_manager} 会社概要
              </a>
              （{s.checked_at}確認）
            </p>
          </section>
        );
      })}
    </div>
  );
}

const FIELD_ROLES: { role: string; label: string }[] = [
  { role: "operator", label: "運営会社" },
  { role: "general_contractor", label: "施工会社" },
  { role: "designer", label: "設計" },
  { role: "owner", label: "所有者" },
  { role: "developer", label: "開発・分譲・建築主" },
  { role: "tenant", label: "テナント" }, // 入居している会社・店舗。分かっている建物だけに行が出る（2026-12-30）
];

/**
 * 概要カード用：参考情報の会社を役割の欄に表示する。位置や名前から推したものだけ「推定」の印を付ける。
 * skipRoles には確認済みの関係で既に表示している役割を渡す（確認済みを優先し、重ねて出さない）。
 */
export function HintFields({ cid, skipRoles = [], reitsAlso = [] }: { cid: string | null | undefined; skipRoles?: string[]; reitsAlso?: string[] }) {
  const h = useHints(cid, true);
  const label = useCompanyLabel();
  const [openRoles, setOpenRoles] = useState<Set<string>>(new Set());
  if (!h) return reitsAlso.length ? (
      <>
        <ReitSponsors reits={reitNames(reitsAlso)} compact />
        <ReitProfileSection reits={reitNames(reitsAlso)} compact />
      </>
    ) : null;
  const rows = FIELD_ROLES.filter((r) => !skipRoles.includes(r.role))
    .map((r) => {
      const its = h.items.filter((i) => i.role === r.role);
      const entries = rankCompanyEntries(its);
      // 今の会社と、期間が終わった以前の会社に分ける（全部終わっていれば、そのまま出す）
      const now = entries.filter((e) => !e.ended);
      const past = now.length ? entries.filter((e) => e.ended) : [];
      const current = now.length ? now : entries;
      // 同じ会社が推定と資料の両方にあれば、資料のほう（印なし）を優先
      const est = new Set(entries.map((e) => e.name).filter((n) => its.filter((i) => canonicalCompany(i.company) === n).every((i) => i.estimated || isEstimatedItem(i))));
      // 同じ名前の別の棟からあてはめた会社
      const sib = new Set(entries.map((e) => e.name).filter((n) => its.filter((i) => canonicalCompany(i.company) === n).every((i) => isSiblingItem(i))));
      return { ...r, current, past, est, sib };
    })
    .filter((r) => r.current.length);
  // REIT（投資法人）が所有・運営などで関わっていれば、役割を問わず運用会社の株主（スポンサー）を出す。確認済みの欄に出ている REIT も含める
  const reits = reitNames([...reitsAlso, ...h.items.map((i) => i.company)]);
  if (!rows.length)
    return reits.length ? (
      <>
        <ReitSponsors reits={reits} compact />
      <ReitProfileSection reits={reits} compact />
        <ReitProfileSection reits={reits} compact />
      </>
    ) : null;
  // REIT が所有者のとき：建物の持分と、運用会社の株主・比率をカードの中で見せる（詳細を開かなくても分かるように）
  const owners = skipRoles.includes("owner") ? [] : h.items.filter((i) => i.role === "owner");
  const shares = owners
    .filter((i) => i.ownership?.building_share_pct != null)
    .map((i) => ({ company: i.company, pct: i.ownership!.building_share_pct as number }))
    .filter((x, n, a) => a.findIndex((y) => y.company === x.company) === n);
  return (
    <div className="hintfields">
      <dl className="kv">
        {rows.map((r) => (
          <div key={r.role} style={{ display: "contents" }}>
            <dt>{r.label}</dt>
            <dd>
              {(openRoles.has(r.role) ? r.current : r.current.slice(0, 1)).map((e, k) => (
                <span key={e.name}>
                  {k > 0 && "、"}
                  {label(e.name)}
                  {e.period && <span className="muted">（{e.period}）</span>}
                  {r.est.has(e.name) && <span className="tag-unverified" title="位置や名前から推した情報です。間違いは指摘できます">推定</span>}
                  {r.sib.has(e.name) && <span className="tag-unverified" title="同じ名前の別の棟の情報をあてはめています。違えば指摘できます">別の棟から</span>}
                </span>
              ))}
              {r.current.length > 1 && (
                <button
                  type="button"
                  className="linkbtn hintfields__more"
                  aria-expanded={openRoles.has(r.role)}
                  onClick={() =>
                    setOpenRoles((s) => {
                      const n = new Set(s);
                      if (n.has(r.role)) n.delete(r.role);
                      else n.add(r.role);
                      return n;
                    })
                  }
                >
                  {openRoles.has(r.role) ? "閉じる" : `ほか${r.current.length - 1}社`}
                </button>
              )}
              {r.past.length > 0 && (
                <span className="hintfields__past">
                  以前：
                  {r.past.map((e, k) => (
                    <span key={e.name}>
                      {k > 0 && "、"}
                      {label(e.name)}
                      {e.period && `（${e.period}）`}
                    </span>
                  ))}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {shares.length > 0 && (
        <p className="hintfields__share">
          {shares.map((x) => (
            <span key={x.company}>
              {x.company}の建物の持分 <strong>{x.pct}%</strong>
            </span>
          ))}
          <span className="muted">（出典の記載のまま。建物の所有割合）</span>
        </p>
      )}
      <ReitSponsors reits={reits} compact />
      {rows.some((r) => r.est.size) && <p className="hints__note">「推定」は、位置や名前から推した情報です。間違いは建物ごとに指摘できます。</p>}
      {rows.some((r) => r.sib.size) && <p className="hints__note">「別の棟から」は、同じ名前の近くの棟（同じ建物の別の棟）の情報をあてはめたものです。違えば建物ごとに指摘できます。</p>}
    </div>
  );
}

/** 情報源の確かさ（小さいほど確か）。利用者の指摘で直したものを最優先 */
const SOURCE_RANK: Record<string, number> = { official_site: 1, wikidata: 2, jawiki: 3, research: 4, houjin: 5, osm: 6, brand: 7 };
/** 会社名の書き方違いをそろえる（同じ会社を1社にまとめるため） */
export { companyKey } from "../domain/companyName";
export interface CompanyEntry {
  name: string;
  /** 関わっていた期間の表示（例：2019年から・2019年まで・1989年〜2019年）。なければ空 */
  period: string;
  /** 期間が終わった（以前の）会社 */
  ended: boolean;
}

/**
 * 役割の中の会社を確かな順に並べ、書き方違いの同じ会社をまとめる（先に出た書き方を使う）。
 * 期間が終わった会社は、今の会社のあとに回す
 */
export function rankCompanyEntries(items: HintItem[], now = new Date()): CompanyEntry[] {
  const score = (i: HintItem) => (i.flags?.includes("利用者の指摘で修正") ? 0 : 10) + (i.estimated || isEstimatedItem(i) ? 20 : 0) + (SOURCE_RANK[i.source ?? ""] ?? 8);
  const sorted = items.map((i, n) => ({ i, n, s: score(i) })).sort((a, b) => a.s - b.s || a.n - b.n);
  const byKey = new Map<string, CompanyEntry>();
  for (const { i } of sorted) {
    const k = companyKey(i.company);
    const period = formatPeriod(i.valid_from, i.valid_to);
    const e = byKey.get(k);
    if (!e) byKey.set(k, { name: canonicalCompany(i.company), period, ended: isEnded(i.valid_to, now) });
    // 先に出たものに期間がなければ、同じ会社のほかの情報の期間を使う
    else if (!e.period && period) Object.assign(e, { period, ended: isEnded(i.valid_to, now) });
  }
  // 怪しい名前（共同体・2社連結・など・事業部付き）は、ほかに会社があれば出さない（なければそのまま）
  const all = [...byKey.values()];
  const clean = all.filter((e) => !isSuspectName(e.name));
  const list = clean.length ? clean : all;
  return [...list.filter((e) => !e.ended), ...list.filter((e) => e.ended)];
}

/** 役割の中の会社の名前を、確かな順に（rankCompanyEntries の名前だけ） */
export function rankCompanies(items: HintItem[]): string[] {
  return rankCompanyEntries(items).map((e) => e.name);
}

/** 調査データにある建物名（索引から。詳細ファイルは直接開けないため。2026-12-17） */
export function useHintLabel(cid: string | null | undefined): string | null {
  const data = useContext(Ctx);
  const key = cid?.replace(/^osm:/, "") ?? "";
  return data?.buildings[key]?.building_label?.trim() || null;
}
