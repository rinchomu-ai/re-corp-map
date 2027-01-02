/**
 * 全国の建物候補（自動生成タイル由来）の概要カード・詳細ページ。
 * 企業関係は未調査のため表示しない。値はソース（OSM）のタグのみで、推測しない。
 */
import { ConstructionNote } from "./ConstructionNote";
import { useMemo } from "react";
import { UnknownReason } from "./UnknownReason";
import type { NationalBuilding } from "../map/MapView";
import { href, isBuildingCid } from "../router";
import { useBuildingPlaceState, type PlaceStatus } from "../data/buildingPlace";
import { isAreaPending } from "../data/hintShards";
import { BuildingGlyph } from "./BuildingCard";
import { floorNumber, floorsText, heightText, UNKNOWN } from "./info";
import { heightSurveyOf, plateauAttrsOf, useMeasuredHeight } from "../domain/plateau";
import { tallInfoText, useTallInfo } from "../domain/tallInfo";
import { HintFields, HintsSection, useHints, useRegisterBuildingName } from "./Hints";
import { useLocked } from "../plan/quota";
import { formatCompletion, useBuildingOverride } from "../data/overrides";
import { useTextHeight } from "../domain/textHeights";
import { QuotaLock } from "../plan/QuotaUI";
import { AddressText } from "./Address";
import { PoiNote, useHintName, usePoiLabel } from "./PoiName";
import { ReportIssue } from "./ReportIssue";
import { facilityDisplayName, useFacility } from "../data/facilities";
import { TriviaSection } from "./Trivia";

const osmUrl = (cid: string) => `https://www.openstreetmap.org/${cid}`;

/**
 * リンク・検索・ピンから開いた建物は、地図の形に付いている高さ・階数・種別を持っていない（地図で押したときだけ付く）。
 * 建物リンク用のデータから足す（高さが「不明」と出ていた。2026-12-23）
 */
function useTagged<T extends NationalBuilding | null>(cid: string, b: T): { b: T | NationalBuilding; status: PlaceStatus; retry: () => void } {
  const bare = !b || (b.height === null && b.levels === null && b.building === null);
  const known = isBuildingCid(cid);
  const { status: s, place, retry } = useBuildingPlaceState(bare && known ? cid : null);
  const status = known ? s : "none"; // 建物の番号でなければ、読むデータがない
  if (!bare || !place) return { b, status, retry };
  const { height, levels, building } = place;
  return { b: b ? { ...b, name: b.name ?? place.name, height, levels, building } : { cid, name: place.name, height, levels, building, lng: place.lng, lat: place.lat }, status, retry };
}

export function NationalCard({ b: picked, onClose, hintsOn = false }: { b: NationalBuilding; onClose: () => void; hintsOn?: boolean }) {
  const { b } = useTagged(picked.cid, picked);
  const hintName = useHintName(b.cid, b.lng, b.lat, !b.name);
  const ov = useBuildingOverride(b.cid);
  // 管理ページで「違う」とした推定の名前は出さない（2026-12-06）
  const poiFound = usePoiLabel(b.cid, b.lng, b.lat, !b.name && !hintName);
  const poi = ov?.nameRemoved ? null : poiFound;
  // 病院・学校・団地などの施設の棟は、施設の名前にそろえる
  const fac = useFacility(b.cid);
  const own = b.name ?? hintName ?? poi?.label ?? null;
  const name = (fac?.id.startsWith("c:") ? facilityDisplayName(fac, ov?.name ?? own) : (ov?.name ?? (fac ? facilityDisplayName(fac, own) : own))) ?? "名称未登録の建物";
  const measured = useMeasuredHeight(b.cid);
  // PLATEAU の地上階・地下階・建築年（OSM の階数がないときに使う。2026-12-17）
  const pa = plateauAttrsOf(b.cid);
  // 調査データの文章から取った階数・高さ（ほかに高さがないときだけ使う）
  const textH = useTextHeight(b.cid);
  // 高い建物の階数・完成年・設計者（Wikidata、位置から推定。2026-12-03）
  const tall = useTallInfo(b.cid, b.lng, b.lat);
  // 同じ名前の別の棟の会社を出せるよう、名前と位置を登録する
  useRegisterBuildingName(b.cid, ov?.name ?? b.name ?? hintName ?? poi?.label ?? null, b.lng, b.lat);
  // 公開資料から集めた会社の情報があれば「企業関係未確認」は出さない（情報がない建物だけに出す。「関係なし」とは区別）
  const hasInfo = !!useHints(b.cid)?.items.length;
  const locked = useLocked(b.cid, hintsOn && hasInfo);
  return (
    <section className="card" aria-label={`${name} の概要`}>
      <div className="card__grip" aria-hidden="true" />
      <button className="card__close" onClick={onClose} aria-label="閉じる">
        ×
      </button>
      <div className="card__body">
        <div className="card__img" aria-label="外観画像">
          <BuildingGlyph />
          <span>外観画像なし</span>
        </div>
        <div className="card__main">
          <h2 className="card__title">
            <a href={href.national(b.cid, b.lng, b.lat)}>{name}</a>
          </h2>
          {!b.name && !hintName && poi && <PoiNote label={poi} cid={b.cid} />}
          <div className="badges">
            {!hasInfo &&
              (hintsOn && isAreaPending(b.lng, b.lat) ? (
                <span className="badge badge--status">会社の情報を読み込み中…</span>
              ) : (
                <span className="badge badge--status badge--warn">企業関係未確認</span>
              ))}
          </div>
          <dl className="kv">
            <dt>所在地</dt>
            <dd>
              <AddressText lng={b.lng} lat={b.lat} cid={b.cid} />
            </dd>
            {ov?.completion_year && (
              <>
                <dt>竣工</dt>
                <dd>{formatCompletion(ov.completion_year)}</dd>
              </>
            )}
            <dt>高さ</dt>
            <dd>
              {/* 地図の立体と同じ順：直した高さ > 実測 > 高さのタグ > 直した階数 > 階数（2026-12-02） */}
              {/* 直した階数があるときは資料の高さより先（地図の ol > th と同じ。2026-12-06） */}
              {ov?.height ? `${ov.height} m` : heightText(b.height, ov?.levels ? floorNumber(ov.levels) : (b.levels ?? pa?.above ?? null), measured, ov?.levels ? null : textH, heightSurveyOf(b.cid))}
              {(() => {
                // 地上の階数は、高さの文言にまだ出ていないときだけ。地下の階数（直した値 > 資料）はいつも（2026-12-06）
                const lv = b.levels ?? pa?.above ?? null;
                const showAbove = (ov?.levels ?? lv) !== null && (ov?.height || ov?.levels || b.height !== null || measured !== null);
                const t = floorsText(showAbove ? (floorNumber(ov?.levels) ?? lv) : null, floorNumber(ov?.basement) ?? textH?.basement ?? pa?.below ?? null);
                return t ? `（${t}）` : null;
              })()}
            </dd>
            {tall && tallInfoText(tall) && (
              <>
                <dt>建物の情報</dt>
                <dd>
                  {tallInfoText(tall)}
                  <span className="muted poi-note">
                    （
                    <a href={`https://www.wikidata.org/wiki/${tall.qid}`} target="_blank" rel="noreferrer noopener">
                      Wikidata「{tall.name}」
                    </a>
                    の位置から推定・未確認）
                  </span>
                </dd>
              </>
            )}
          </dl>
        </div>
      </div>
      {locked ? <QuotaLock /> : hintsOn && <HintFields cid={b.cid} />}
      <ConstructionNote cid={b.cid} />
      {hintsOn && !locked && !isAreaPending(b.lng, b.lat) && <UnknownReason cid={b.cid} hasName={name !== "名称未登録の建物"} />}
      <TriviaSection cid={b.cid} />
      <div className="card__actions">
        <a className="btn btn--primary" href={href.national(b.cid, b.lng, b.lat)}>
          詳細を見る
        </a>
        <ReportIssue buildingId={b.cid} buildingName={name} cid={b.cid} completionYear={ov?.completion_year ?? null} height={ov?.height ?? (b.height ?? measured)?.toString() ?? null} levels={ov?.levels ?? b.levels?.toString() ?? null} basement={ov?.basement ?? textH?.basement?.toString() ?? null} />
      </div>
    </section>
  );
}

export function NationalDetailPage({ cid, building, at, isDemo, hintsOn = false }: { cid: string; building: NationalBuilding | null; at?: [number, number]; isDemo: boolean; hintsOn?: boolean }) {
  // リンクで直接開いたとき（地図で選んでいないとき）も、名前と所在地を出す（2026-12-22）
  // 位置のデータにない建物（名前だけの建物など）は、リンクに付いている位置を使う（2027-01-02）
  const lng = at?.[0];
  const lat = at?.[1];
  const given = useMemo<NationalBuilding | null>(
    () => building ?? (lng !== undefined && lat !== undefined ? { cid, name: null, height: null, levels: null, building: null, lng, lat } : null),
    [building, cid, lng, lat],
  );
  const { b, status, retry } = useTagged(cid, given);
  const hintName = useHintName(cid, b?.lng, b?.lat, !!b && !b.name);
  const poiFound = usePoiLabel(cid, b?.lng, b?.lat, !!b && !b.name && !hintName);
  // 管理ページで「違う」とした推定の名前は出さない（2026-12-06）
  const ov = useBuildingOverride(cid);
  const poi = ov?.nameRemoved ? null : poiFound;
  const measured = useMeasuredHeight(cid, b);
  const pa = plateauAttrsOf(cid);
  const textH = useTextHeight(cid);
  const ovLevels = floorNumber(ov?.levels);
  const belowText = floorNumber(ov?.basement) ?? textH?.basement ?? null;
  const below = belowText ?? pa?.below ?? null;
  useRegisterBuildingName(cid, b?.name ?? hintName ?? poi?.label ?? null, b?.lng, b?.lat);
  const fac = useFacility(cid);
  // useHints は毎回呼ぶ（hintsOn && useHints(...) だと、会社の情報を出す設定が変わったときに部品の数がずれてページが真っ白になった。2026-12-06）
  const hintItems = useHints(cid)?.items.length ?? 0;
  const locked = useLocked(cid, hintsOn && hintItems > 0);
  const isPlateau = cid.startsWith("plateau/");
  return (
    <div className="page" role="dialog" aria-modal="true" aria-label="建物候補の詳細">
      <header className="page__head">
        <a className="page__back" href={href.back(cid, b?.lng, b?.lat)} aria-label="地図でこの建物の場所に戻る">
          ← 地図
        </a>
        <h1 className="page__title">{ov?.name ?? (fac ? facilityDisplayName(fac, b?.name ?? hintName ?? poi?.label) : null) ?? (b?.name ?? hintName ?? poi?.label ?? "建物候補")}</h1>
      </header>
      {isDemo && <div className="page__demo">デモモード中ですが、この建物候補は実際のOSMデータです（企業情報はありません）</div>}
      <div className="page__body">
        <p className="badge badge--status badge--warn">企業関係未確認（全国の建物候補）</p>
        <p>
          この建物は公開データ（{isPlateau ? "国の3D都市モデル PLATEAU" : "OpenStreetMap"}）から自動取得した<strong>建物候補</strong>です。関係企業の調査・レビューは行っていないため、確認済みの企業情報はまだありません。
          企業関係が「ない」という意味ではありません。
        </p>
        {locked ? <QuotaLock /> : hintsOn && <HintsSection cid={cid} />}
        <ConstructionNote cid={cid} />
        {hintsOn && !locked && b && !isAreaPending(b.lng, b.lat) && <UnknownReason cid={cid} hasName={!!(ov?.name ?? b.name ?? hintName ?? poi?.label)} />}
        <TriviaSection cid={cid} />
        {b ? (
          <dl className="kv kv--wide">
            <dt>名称</dt>
            <dd>
              {ov?.name ?? b.name ?? hintName ?? (poi ? <>{poi.label} <PoiNote label={poi} cid={b.cid} /></> : UNKNOWN)}
            </dd>
            <dt>所在地</dt>
            <dd>
              <AddressText lng={b.lng} lat={b.lat} cid={b.cid} note />
            </dd>
            <dt>高さ</dt>
            {/* 地図の立体と同じ高さ（以前は OSM の高さタグだけで、実測の高さがあっても「不明」と出ていた。2026-12-06） */}
            <dd>{ov?.height ? `${ov.height} m` : heightText(b.height, ovLevels ?? b.levels ?? pa?.above ?? null, measured, ovLevels ? null : textH, heightSurveyOf(cid))}</dd>
            <dt>階数</dt>
            <dd>
              {ovLevels ? `${ovLevels}階` : b.levels !== null ? `${b.levels}階（OSMのタグ）` : pa?.above ? `${pa.above}階（PLATEAU）` : UNKNOWN}
              {/* 地下の階数（2026-12-06） */}
              {below !== null && `・地下${below}階${ov?.basement ? "" : belowText !== null ? "（資料から・未確認）" : "（PLATEAU）"}`}
            </dd>
            {pa?.year && (
              <>
                <dt>建築年</dt>
                <dd>{pa.year}年（PLATEAU）</dd>
              </>
            )}
            <dt>種別タグ</dt>
            <dd>{b.building ?? UNKNOWN}</dd>
            <dt>位置</dt>
            <dd>
              {b.lat.toFixed(5)}, {b.lng.toFixed(5)}（建物の位置）
            </dd>
          </dl>
        ) : (
          // 「読み込み中」「読めなかった」「データがない」を分けて伝える（2027-01-02）
          <p className="muted" role="status">
            {status === "loading" ? (
              "建物の名前と場所を読み込み中…"
            ) : status === "failed" ? (
              <>
                建物の名前と場所を読み込めませんでした。{" "}
                <button className="btn btn--small" onClick={retry}>
                  もう一度読み込む
                </button>
              </>
            ) : (
              "この建物は名前と場所のデータがまだありません。地図で建物を選ぶと、分かっている情報が表示されます。"
            )}
          </p>
        )}
        <p className="muted small">
          {isPlateau ? (
            <>ソース: 国の3D都市モデル（PLATEAU、国土交通省、CC BY 4.0 を加工）{cid.replace("plateau/", "")}。形状・名称・高さの精度は保証されません。</>
          ) : (
            <>
              ソース: OpenStreetMap {cid}（© OpenStreetMap contributors, ODbL）。形状・名称・高さの精度は保証されません。1つのOSM地物が1棟に対応するとは限りません。{" "}
              <a href={osmUrl(cid)} target="_blank" rel="noreferrer noopener">
                OSMで見る
              </a>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
