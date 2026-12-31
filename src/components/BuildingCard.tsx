import { isAreaPending } from "../data/hintShards";
import { groupByRole } from "../domain/logic";
import { ROLE_LABELS, type Role } from "../domain/types";
import type { CandidateFeature } from "../data/load";
import { href } from "../router";
import type { ViewModel } from "../viewModel";
import { companyNames, floorNumber, floorsText, heightText, latestCheckedDate, operatorSummary, relationshipStatusLabel, UNKNOWN } from "./info";
import { HintFields, useHints } from "./Hints";
import { useTenure } from "../data/tenure";
import { tenureInfo } from "../domain/tenure";
import { AddressText, MapLink } from "./Address";
import { ringCenter } from "../domain/address";
import { PoiNote, usePoiLabel } from "./PoiName";
import { ReportIssue } from "./ReportIssue";
import { heightSurveyOf, useMeasuredHeight } from "../domain/plateau";
import { TriviaSection } from "./Trivia";
import { useLocked } from "../plan/quota";
import { formatCompletion, useBuildingOverride } from "../data/overrides";
import { useTextHeight } from "../domain/textHeights";
import { QuotaLock } from "../plan/QuotaUI";

interface Props {
  vm: ViewModel;
  fid: number;
  nearby: number[];
  today: string;
  isDemo: boolean;
  onClose: () => void;
  onPick: (fid: number) => void;
  /** 未検証の参考情報も表示するか */
  hintsOn?: boolean;
}

const SUMMARY_ROLES: Role[] = ["developer", "owner", "general_contractor", "designer"];

export function BuildingCard({ vm, fid, nearby, today, isDemo, onClose, onPick, hintsOn = false }: Props) {
  const f = vm.featureByFid.get(fid);
  if (!f) return null;
  const b = vm.buildingByFid.get(fid);
  const rels = b ? (vm.relsByBuilding.get(b.building_id) ?? []) : [];
  const byRole = groupByRole(rels);
  const status = relationshipStatusLabel(b, rels.length);
  const op = operatorSummary(rels, vm.companyById, today);
  const checked = latestCheckedDate(rels, vm.evidenceById);
  const center = ringCenter(f.geometry);
  const hasName = !!(b?.name ?? f.properties.name);
  const poiFound = usePoiLabel(f.properties.candidate_id, center?.[0], center?.[1], !hasName);
  const measured = useMeasuredHeight(f.properties.candidate_id);
  const ov = useBuildingOverride(f.properties.candidate_id);
  // 地下の階数：直した値 > 資料の「地下◯階」（2026-12-06）
  const textH = useTextHeight(f.properties.candidate_id);
  const below = floorNumber(ov?.basement) ?? textH?.basement ?? null;
  // 管理ページで「違う」とした推定の名前は出さない（2026-12-06）
  const poi = ov?.nameRemoved ? null : poiFound;
  const name = ov?.name ?? b?.name ?? f.properties.name ?? poi?.label ?? "名称未登録の建物";
  const detailHref = b ? href.building(b.building_id) : href.candidate(fid);
  const others = nearby.filter((x) => x !== fid);
  // 会社の情報（確認済みの関係、または参考情報）がある建物だけ、無料の件数に数える
  const hintCount = useHints(hintsOn && !b?.is_fictional ? f.properties.candidate_id : undefined)?.items.length ?? 0;
  const tenure = useTenure(hintsOn && !b?.is_fictional ? f.properties.candidate_id : undefined);
  const tn = tenure ? tenureInfo(tenure) : null;
  // 会社データが届く前に「未確認」と言い切らない（全国の建物のカードと同じ。2026-12-23）
  const pending = !b && hintsOn && hintCount === 0 && !!center && isAreaPending(center[0], center[1]);
  const locked = useLocked(b?.building_id ?? f.properties.candidate_id ?? String(fid), rels.length > 0 || hintCount > 0);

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
            <a href={detailHref}>{name}</a>
          </h2>
          {!hasName && poi && <PoiNote label={poi} cid={f.properties.candidate_id} />}
          <div className="badges">
            {isDemo && b?.is_fictional && <span className="badge badge--demo">架空データ</span>}
            {[...byRole.keys()].map((r) => (
              <span key={r} className={`badge badge--role badge--${r}`}>
                {ROLE_LABELS[r]}
              </span>
            ))}
            {tn && (
              <span className="badge badge--tenure" title={tn.estimated ? "建物名のブランドからの推定" : "資料に記載あり"}>
                {tn.label}
                {tn.estimated ? "（推定）" : ""}
              </span>
            )}
            {pending ? <span className="badge badge--status">会社の情報を読み込み中…</span> : <span className={`badge badge--status badge--${status.tone}`}>{status.text}</span>}
          </div>
          <dl className="kv">
            {op && !locked && (
              <>
                <dt>運営会社</dt>
                <dd>{op.text}</dd>
              </>
            )}
            {!locked && SUMMARY_ROLES.filter((r) => byRole.has(r)).map((r) => (
              <FragmentKV key={r} k={r === "general_contractor" ? "施工会社" : r === "designer" ? "設計" : r === "developer" ? "開発会社" : "所有者"} v={companyNames(byRole.get(r)!, vm.companyById)} />
            ))}
            <dt>所在地</dt>
            <dd>{b?.address ?? f.properties.address ?? (center ? <AddressText lng={center[0]} lat={center[1]} cid={f.properties.candidate_id} /> : UNKNOWN)}{(b?.address || f.properties.address) && center && <> <MapLink lng={center[0]} lat={center[1]} /></>}</dd>
            {(ov?.completion_year || b?.completion_year) && (
              <>
                <dt>竣工</dt>
                <dd>{ov?.completion_year ? formatCompletion(ov.completion_year) : b?.completion_year}</dd>
              </>
            )}
            <dt>高さ</dt>
            <dd>
              {ov?.height || ov?.levels ? (
                <>
                  {/* 直した階数は地図の立体（ol）と同じく、高さタグ・実測がないときの目安に使う（2026-12-06） */}
                  {ov?.height ? `${ov.height} m` : heightText(f.properties.height_m, floorNumber(ov?.levels), measured, null, heightSurveyOf(f.properties.candidate_id))}
                  {(() => {
                    const t = floorsText(floorNumber(ov?.levels) ?? f.properties.levels, below);
                    return t ? `（${t}）` : null;
                  })()}
                </>
              ) : (
                <>
                  {heightText(f.properties.height_m, f.properties.levels, measured, null, heightSurveyOf(f.properties.candidate_id))}
                  {(() => {
                    const t = floorsText((f.properties.height_m !== null || measured !== null) ? f.properties.levels : null, below);
                    return t ? `（${t}）` : null;
                  })()}
                </>
              )}
            </dd>
            {checked && (
              <>
                <dt>確認日</dt>
                <dd>{checked}</dd>
              </>
            )}
          </dl>
        </div>
      </div>
      {/* デモの架空建物（実在建物の形状を借用）には実在企業の参考情報を出さない */}
      {locked && <QuotaLock />}
      {!locked && hintsOn && !b?.is_fictional && (
        <HintFields
          cid={f.properties.candidate_id}
          skipRoles={[...(op ? ["operator"] : []), ...SUMMARY_ROLES.filter((r) => byRole.has(r)).map((r) => (r === "developer" ? "developer" : r))]}
          reitsAlso={rels.map((r) => vm.companyById.get(r.company_id)?.name ?? "").filter(Boolean)}
        />
      )}
      {!b?.is_fictional && <TriviaSection cid={f.properties.candidate_id} />}
      {!b && (
        <p className="card__note">
          この建物は自動取得した建物候補です（出典: OpenStreetMap）。出典確認済みの関係企業はまだ登録されていません。関係が「ない」という意味ではありません。
        </p>
      )}
      <div className="card__actions">
        <a className="btn btn--primary" href={detailHref}>
          詳細を見る
        </a>
        <ReportIssue buildingId={b?.building_id ?? f.properties.candidate_id ?? fid} buildingName={name} cid={f.properties.candidate_id} completionYear={ov?.completion_year ?? (b?.completion_year ? String(b.completion_year) : null)} height={ov?.height ?? (f.properties.height_m ?? measured)?.toString() ?? null} levels={ov?.levels ?? f.properties.levels?.toString() ?? null} basement={ov?.basement ?? (below !== null ? String(below) : null)} />
      </div>
      {others.length > 0 && (
        <div className="nearby">
          <div className="nearby__title">この付近の別の建物</div>
          {others.map((o) => {
            const ob = vm.buildingByFid.get(o);
            const of = vm.featureByFid.get(o);
            return (
              <button key={o} className="nearby__item" onClick={() => onPick(o)}>
                <NearbyName name={ob?.name ?? of?.properties.name ?? null} cid={of?.properties.candidate_id} geometry={of?.geometry} fallback={`名称未登録の建物 #${o}`} />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** 「この付近の別の建物」の名前（名前がなければ中の施設名から） */
function NearbyName({ name, cid, geometry, fallback }: { name: string | null; cid?: string; geometry?: CandidateFeature["geometry"]; fallback: string }) {
  const c = geometry ? ringCenter(geometry) : null;
  const poi = usePoiLabel(cid, c?.[0], c?.[1], !name);
  const removed = !!useBuildingOverride(cid)?.nameRemoved;
  return <>{name ?? (removed ? null : poi?.label) ?? fallback}</>;
}

function FragmentKV({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </>
  );
}

export function BuildingGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="36" height="36" aria-hidden="true">
      <path
        fill="currentColor"
        d="M5 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v5h3a1 1 0 0 1 1 1v11h-6v-4h-2v4H5Zm3-14v2h2V7H8Zm4 0v2h2V7h-2Zm-4 4v2h2v-2H8Zm4 0v2h2v-2h-2Zm4 1v2h2v-2h-2Zm0 4v2h2v-2h-2Z"
      />
    </svg>
  );
}

export type { CandidateFeature };
