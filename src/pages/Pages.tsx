import { isOwnShape } from "../domain/buildingSplits";
import type { ReactNode } from "react";
import { companyFilterBuildings, generalContractorBuildings, groupByRole, isActive } from "../domain/logic";
import { ROLES, ROLE_LABELS, ROLE_LONG_LABELS, isLastingRole, type Relationship } from "../domain/types";
import { href } from "../router";
import type { ViewModel } from "../viewModel";
import { BuildingGlyph } from "../components/BuildingCard";
import { centroidOfFeature } from "../data/load";
import { heightSurveyOf, useMeasuredHeight } from "../domain/plateau";
import { heightText, latestCheckedDate, operatorSummary, RelationshipMeta, relationshipStatusLabel, UNKNOWN } from "../components/info";
import { HintsSection, useHints } from "../components/Hints";
import { LegalLinks } from "./Legal";
import { useLocked } from "../plan/quota";
import { QuotaLock } from "../plan/QuotaUI";

function Shell({ title, children, isDemo, cid }: { title: string; children: ReactNode; isDemo: boolean; /** この建物の場所に戻す */ cid?: string }) {
  return (
    <div className="page" role="dialog" aria-modal="true" aria-label={title}>
      <header className="page__head">
        <a className="page__back" href={href.back(cid)} aria-label="地図に戻る">
          ← 地図
        </a>
        <h1 className="page__title">{title}</h1>
      </header>
      {isDemo && <div className="page__demo">デモモード：この画面の企業・建物名・関係・出典はすべて架空です</div>}
      <div className="page__body">{children}</div>
    </div>
  );
}

const v = (x: unknown) => (x === null || x === undefined || x === "" ? UNKNOWN : String(x));

export function BuildingDetailPage({ vm, id, today, isDemo }: { vm: ViewModel; id: string; today: string; isDemo: boolean }) {
  const b = vm.buildingById.get(id);
  // 会社の情報（確認済みの関係、または参考情報）がある建物だけ、無料の件数に数える（フックは早い return より前に置く）
  const fid0 = b ? vm.fidsByBuilding.get(b.building_id)?.[0] : undefined;
  const cid0 = fid0 !== undefined ? vm.featureByFid.get(fid0)?.properties.candidate_id : undefined;
  const hintCount = useHints(b && !b.is_fictional ? cid0 : undefined)?.items.length ?? 0;
  const locked = useLocked(b?.building_id, (vm.relsByBuilding.get(id)?.length ?? 0) > 0 || hintCount > 0);
  if (!b) return <Shell title="建物が見つかりません" isDemo={isDemo}>指定の建物は公開されていないか、存在しません。</Shell>;
  const rels = vm.relsByBuilding.get(b.building_id) ?? [];
  const current = rels.filter((r) => isLastingRole(r.role) || isActive(r, today));
  const past = rels.filter((r) => !current.includes(r));
  const byRole = groupByRole(current);
  const status = relationshipStatusLabel(b, rels.length);
  const op = operatorSummary(rels, vm.companyById, today);
  const facility = b.facility_id ? vm.bundle.facilities.find((f) => f.facility_id === b.facility_id) : undefined;
  const siblings = facility ? vm.bundle.buildings.filter((x) => x.facility_id === facility.facility_id && x.building_id !== b.building_id) : [];
  const fid = vm.fidsByBuilding.get(b.building_id)?.[0];
  const feat = fid !== undefined ? vm.featureByFid.get(fid) : undefined;
  const capital = current.filter((r) => r.role === "investor" || r.role === "owner");

  return (
    <Shell title={b.name} isDemo={isDemo} cid={cid0}>
      <div className="detail__hero">
        <BuildingGlyph />
        <span>外観画像なし（権利・ライセンス確認済みの画像のみ掲載します）</span>
      </div>
      <p className={`badge badge--status badge--${status.tone}`}>{status.text}</p>

      <h2>1. 基本情報</h2>
      <dl className="kv kv--wide">
        <dt>建物名</dt>
        <dd>{b.name}</dd>
        <dt>別名・旧称</dt>
        <dd>{b.aliases.length ? b.aliases.join("、") : UNKNOWN}</dd>
        <dt>所在地</dt>
        <dd>{v(b.address)}</dd>
        <dt>竣工</dt>
        <dd>{v(b.completion_date ?? b.completion_year)}</dd>
        <dt>用途</dt>
        <dd>{v(b.usage)}</dd>
        <dt>高さ</dt>
        <dd>{b.height_m !== null ? `${b.height_m} m` : UNKNOWN}</dd>
        <dt>階数</dt>
        <dd>
          {b.above_ground_floors !== null || b.below_ground_floors !== null
            ? `地上${v(b.above_ground_floors)}階／地下${v(b.below_ground_floors)}階`
            : UNKNOWN}
        </dd>
        <dt>主たる運営会社</dt>
        <dd>{locked ? "（下の案内をご覧ください）" : op ? op.text : UNKNOWN}</dd>
      </dl>
      {feat && (
        <p className="muted small">
          地図上の形状: {feat.properties.candidate_id}（OpenStreetMap、データ版 {feat.properties.src_ver}）。描画高さは
          {feat.properties.render_height_basis === "source_height" ? "ソースの高さタグ" : feat.properties.render_height_basis === "levels_estimate" ? "階数からの推定" : "仮の既定値"}
          によるもので、表示用です。
        </p>
      )}

      {locked ? (
        <>
          <h2>2. 関係企業・出典</h2>
          <QuotaLock />
        </>
      ) : (
        <>
      <h2>2. 関係企業一覧（役割別）</h2>
      {current.length === 0 && <p>{b.relationship_review.status === "completed" ? "調査済みですが、公開情報では関係企業を確認できませんでした（「関係なし」ではありません）。" : "企業関係はまだ確認されていません。"}</p>}
      {ROLES.filter((r) => byRole.has(r)).map((r) => (
        <section key={r} className="rolegroup">
          <h3>{ROLE_LONG_LABELS[r]}</h3>
          <ul>
            {byRole.get(r)!.map((rel) => (
              <RelItem key={rel.relationship_id} rel={rel} vm={vm} />
            ))}
          </ul>
        </section>
      ))}

      {!b.is_fictional && <HintsSection cid={feat?.properties.candidate_id} />}

      <h2>3. 資本・投資関係</h2>
      {capital.some((r) => r.stake_percentage !== null) ? (
        <ul>
          {capital
            .filter((r) => r.stake_percentage !== null)
            .map((r) => (
              <li key={r.relationship_id}>
                {vm.companyById.get(r.company_id)?.name}：{r.stake_percentage}%（{ROLE_LABELS[r.role]}）
              </li>
            ))}
          <li className="muted small">確認できた比率のみ掲載しています。合計が100%にならない場合も補完・推測はしていません。</li>
        </ul>
      ) : (
        <p>出資比率：{UNKNOWN}</p>
      )}

      <h2>4. 出典・確認日・対象時点</h2>
      <p>最終確認日：{latestCheckedDate(rels, vm.evidenceById) ?? UNKNOWN}</p>
      <p className="muted small">各関係の出典は上の一覧に記載しています。</p>

      {past.length > 0 && (
        <>
          <h2>過去の関係</h2>
          <ul>
            {past.map((rel) => (
              <RelItem key={rel.relationship_id} rel={rel} vm={vm} showRole />
            ))}
          </ul>
        </>
      )}

        </>
      )}

      <h2>5. 関連施設・同一敷地内の別建物</h2>
      {facility ? (
        <>
          <p>
            施設：{facility.name}
            {facility.notes ? `（${facility.notes}）` : ""}
          </p>
          <ul>
            {siblings.map((s) => (
              <li key={s.building_id}>
                <a href={href.building(s.building_id)}>{s.name}</a>
              </li>
            ))}
          </ul>
          <p className="muted small">施設全体に対する関係と、この建物単体の関係は区別して記録しています。</p>
        </>
      ) : (
        <p>{UNKNOWN}</p>
      )}

      <h2>6. 情報の訂正・提供</h2>
      <p className="muted">訂正・情報提供の窓口は運用設計時に追加予定です（未実装）。</p>
    </Shell>
  );
}

function RelItem({ rel, vm, showRole }: { rel: Relationship; vm: ViewModel; showRole?: boolean }) {
  const c = vm.companyById.get(rel.company_id);
  return (
    <li className="relitem">
      {showRole && <span className="badge badge--role">{ROLE_LABELS[rel.role]}</span>}
      <a href={href.company(rel.company_id)}>{c?.name ?? rel.company_id}</a>
      {rel.primary_designation === "primary" && <span className="badge badge--ok">主たる運営会社</span>}
      <RelationshipMeta r={rel} evidenceById={vm.evidenceById} />
    </li>
  );
}

export function CandidateDetailPage({ vm, fid, today, isDemo }: { vm: ViewModel; fid: number; today: string; isDemo: boolean }) {
  const f = vm.featureByFid.get(fid);
  const c = f ? centroidOfFeature(f) : null;
  // 地図・カードと同じく実測の高さも使う（以前は OSM の高さタグだけだった。2026-12-23）
  const measured = useMeasuredHeight(f?.properties.candidate_id, c && { lng: c[0], lat: c[1] });
  if (!f) return <Shell title="建物候補が見つかりません" isDemo={isDemo}>指定の建物候補は存在しません。</Shell>;
  const b = vm.buildingByFid.get(fid);
  if (b) return <BuildingDetailPage vm={vm} id={b.building_id} today={today} isDemo={isDemo} />;
  const p = f.properties;
  return (
    <Shell title={p.name ?? "名称未登録の建物"} isDemo={isDemo} cid={p.candidate_id}>
      <p className="badge badge--status badge--warn">企業関係未確認（建物候補）</p>
      <p>
        この建物は公開データから自動取得した<strong>建物候補</strong>です。関係企業の調査・レビューが済んでいないため、確認済みの企業情報はまだありません。
        企業関係が「ない」という意味ではありません。
      </p>
      <HintsSection cid={p.candidate_id} />
      <dl className="kv kv--wide">
        <dt>名称</dt>
        <dd>{v(p.name)}</dd>
        <dt>所在地</dt>
        <dd>{v(p.address)}</dd>
        <dt>高さ</dt>
        <dd>{heightText(p.height_m, p.levels, measured, null, heightSurveyOf(p.candidate_id))}</dd>
        <dt>階数</dt>
        <dd>{p.levels !== null ? `${p.levels}階（OSMのタグ）` : UNKNOWN}</dd>
        <dt>ソース</dt>
        <dd>
          {isOwnShape(p.candidate_id) ? "OpenStreetMap の形を航空写真で棟ごとに分けたもの" : `OpenStreetMap ${p.candidate_id.replace("osm:", "")}`}（データ版 {p.src_ver}）
        </dd>
        <dt>同定の注意</dt>
        <dd>{p.dup ? `重複・分割の可能性あり（要確認: ${p.dup}）` : "OSMの1地物が1棟に対応するとは限りません"}</dd>
      </dl>
      <p className="muted small">
        © OpenStreetMap contributors（ODbL）。形状・名称・高さの精度は保証されません。{" "}
        {!isOwnShape(p.candidate_id) && (
          <a href={`https://www.openstreetmap.org/${p.candidate_id.replace("osm:", "")}`} target="_blank" rel="noreferrer noopener">
            OSMで見る
          </a>
        )}
      </p>
    </Shell>
  );
}

export function CompanyDetailPage({
  vm,
  id,
  today,
  isDemo,
  onFilter,
  onGc,
}: {
  vm: ViewModel;
  id: string;
  today: string;
  isDemo: boolean;
  onFilter: () => void;
  onGc: () => void;
}) {
  const c = vm.companyById.get(id);
  if (!c) return <Shell title="企業が見つかりません" isDemo={isDemo}>指定の企業は公開されていないか、存在しません。</Shell>;
  const rels = vm.bundle.relationships.filter((r) => r.company_id === id);
  const all = companyFilterBuildings(id, rels, today);
  const gc = generalContractorBuildings(id, rels);
  const byRole = groupByRole(rels.filter((r) => isLastingRole(r.role) || isActive(r, today)));
  const updated = latestCheckedDate(rels, vm.evidenceById);
  return (
    <Shell title={c.name} isDemo={isDemo}>
      <dl className="kv kv--wide">
        <dt>別名</dt>
        <dd>{c.aliases.length ? c.aliases.join("、") : UNKNOWN}</dd>
        <dt>公式サイト</dt>
        <dd>{c.official_website ? <a href={c.official_website} target="_blank" rel="noreferrer noopener">{c.official_website}</a> : UNKNOWN}</dd>
        <dt>表示色</dt>
        <dd>
          {c.display_color ? (
            <>
              <span className="swatch" style={{ background: c.display_color.value }} />{" "}
              {c.display_color.kind === "official_verified" ? "公式ブランド色（出典確認済み）" : "アプリ内の識別色（公式色ではありません）"}
            </>
          ) : (
            "設定なし"
          )}
        </dd>
        <dt>情報の更新日</dt>
        <dd>{updated ?? UNKNOWN}</dd>
      </dl>
      <div className="row">
        {all.size > 0 && (
          <button className="btn btn--primary" onClick={onFilter}>
            関係する建物 {all.size}棟を地図で表示
          </button>
        )}
        {gc.size > 0 && (
          <button className="btn" onClick={onGc}>
            施工した建物 {gc.size}棟を地図で表示
          </button>
        )}
      </div>
      <h2>役割別の関連建物</h2>
      {ROLES.filter((r) => byRole.has(r)).map((r) => (
        <section key={r} className="rolegroup">
          <h3>
            {ROLE_LONG_LABELS[r]}として（{new Set(byRole.get(r)!.map((x) => x.building_id)).size}棟）
          </h3>
          <ul>
            {byRole.get(r)!.map((rel) => {
              const b = vm.buildingById.get(rel.building_id);
              return (
                <li key={rel.relationship_id} className="relitem">
                  <a href={href.building(rel.building_id)}>{b?.name ?? rel.building_id}</a>
                  <RelationshipMeta r={rel} evidenceById={vm.evidenceById} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {rels.length === 0 && <p>公開されている建物との関係はありません（未確認を含みません）。</p>}
      <p className="muted small">親会社・子会社など企業グループ経由の関係は、この一覧に含めていません。</p>
    </Shell>
  );
}

export function AboutPage({ vm, isDemo }: { vm: ViewModel; isDemo: boolean }) {
  const s = vm.bundle.stats;
  return (
    <Shell title="データと表示について" isDemo={isDemo}>
      <h2>表示中のデータ</h2>
      <ul>
        <li>モード：{isDemo ? "デモ（架空データ）" : "実データ"}</li>
        <li>建物候補（形状）：{s.candidate_count.toLocaleString()}件（OpenStreetMap、初期エリアのみ）</li>
        <li>公開中の建物レコード：{s.published_building_count}件</li>
        <li>公開中の企業関係：{s.published_relationship_count}件（出典確認・レビュー済みのみ）</li>
        <li>レビュー未完了などで非公開の関係：{s.withheld_relationship_count}件</li>
        <li>データ生成日時：{vm.bundle.generated_at}</li>
      </ul>
      <h2>色の意味</h2>
      <ul>
        <li>会社色：主たる運営会社が根拠付きで確認できた建物（色はアプリ内の識別色。公式ブランド色とは限りません）</li>
        <li>濃いグレー：企業関係は確認済みだが主たる運営会社を判定できない、または調査済みで確認できず</li>
        <li>薄いグレー：企業関係未確認の建物候補（関係がないという意味ではありません）</li>
        <li>赤＋チェックのピン：企業フィルター／ゼネコン絞り込みに該当（フィルター状態色）</li>
        <li>青：選択中の建物</li>
      </ul>
      <h2>出典・ライセンス</h2>
      <ul>
        {vm.bundle.attributions.map((a) => (
          <li key={a.source}>
            {a.source}：{a.text}（{a.license}）{" "}
            <a href={a.url} target="_blank" rel="noreferrer noopener">
              利用条件
            </a>
          </li>
        ))}
        <li>
          保育施設の運営会社・名前：子ども・子育て支援情報公表システム「ここdeサーチ」（2026年12月31日版）を加工して作成（公共データ利用規約 第1.0版）{" "}
          <a href="https://www.wam.go.jp/content/wamnet/pcpub/jidou/kdmsyspub/public/kd003.html" target="_blank" rel="noreferrer noopener">
            利用条件
          </a>
        </li>
        <li>
          介護・医療の施設の運営法人・名前：厚生労働省「介護サービス情報の公表」オープンデータ、地方厚生局「コード内容別医療機関一覧表」を加工して作成{" "}
          <a href="https://www.mhlw.go.jp/stf/kaigo-kouhyou_opendata.html" target="_blank" rel="noreferrer noopener">
            利用条件
          </a>
        </li>
        <li>
          障害福祉の事業所の運営法人：WAM NET「障害福祉サービス等情報公表システム」オープンデータ（2026年9月）を加工して作成{" "}
          <a href="https://www.wam.go.jp/content/wamnet/pcpub/top/sfkopendata/" target="_blank" rel="noreferrer noopener">
            利用条件
          </a>
        </li>
        <li>
          駅の鉄道会社：「国土数値情報（鉄道データ）」（国土交通省、2023年度版）を加工して作成（CC BY 4.0）{" "}
          <a href="https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2023.html" target="_blank" rel="noreferrer noopener">
            利用条件
          </a>
        </li>
        <li>工事中・建設予定の場所：© OpenStreetMap contributors（ODbL、2026年11月時点）</li>
        <li>
          店・会社の地点（2026年12月版。入居の推定に使用）：© OpenStreetMap contributors, Overture Maps Foundation（
          <a href="https://docs.overturemaps.org/attribution/" target="_blank" rel="noreferrer noopener">
            overturemaps.org
          </a>
          。Meta・Microsoft ほか：CDLA-Permissive-2.0、AllThePlaces：CC0、Foursquare：Copyright 2024 Foursquare Labs, Inc.、Apache-2.0）。位置と会社は当サイトが加工
        </li>
        <li>
          一部のマンション名の位置：「位置参照情報ダウンロードサービス」（国土交通省、街区レベル位置参照情報 2025年度版）を加工して作成{" "}
          <a href="https://nlftp.mlit.go.jp/isj/" target="_blank" rel="noreferrer noopener">
            利用条件
          </a>
        </li>
      </ul>
      <p className="muted small">建物形状・高さ・名称の精度はソースに依存し、保証されません。企業関係は人による出典確認を経たもののみ掲載します。</p>
      <LegalLinks />
    </Shell>
  );
}
