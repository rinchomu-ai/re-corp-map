/**
 * 未検証の参考情報（Wikidata 由来の企業関係候補）
 *
 * - 出典確認・レビュー済みの「関係企業」とは別枠で、明確に「未検証」と注記して表示する（仕様§2.4）
 * - 「参考情報（未検証）も表示」がオンのときだけ、企業フィルター・ゼネコン絞り込み・会社名ピン・カードの欄に使う
 *   （確認済みの赤とは別のオレンジで表示。運営会社の色分けには使わない）
 */
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { buildHintIndex, type HintIndex, type HintsFile } from "../domain/hints";

export type { HintItem, HintsFile } from "../domain/hints";
const Ctx = createContext<HintsFile | null>(null);
const IndexCtx = createContext<HintIndex>(buildHintIndex(null));

export function useHintIndex() {
  return useContext(IndexCtx);
}

export function HintsProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<HintsFile | null>(null);
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/hints.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then(setData)
      .catch(() => setData(null));
  }, []);
  const index = useMemo(() => buildHintIndex(data), [data]);
  return (
    <Ctx.Provider value={data}>
      <IndexCtx.Provider value={index}>{children}</IndexCtx.Provider>
    </Ctx.Provider>
  );
}

/** cid: "way/123" または "osm:way/123" */
export function useHints(cid: string | null | undefined) {
  const data = useContext(Ctx);
  if (!cid || !data) return null;
  return data.buildings[cid.replace(/^osm:/, "")] ?? null;
}

export function HintsSection({ cid, compact = false }: { cid: string | null | undefined; compact?: boolean }) {
  const h = useHints(cid);
  if (!h) return null;
  const items = compact ? h.items.slice(0, 4) : h.items;
  return (
    <section className="hints" aria-label="未検証の参考情報">
      <div className="hints__head">
        <span className="badge badge--warn">未検証</span> 参考情報（自動取得）
      </div>
      <ul className="hints__list">
        {items.map((i) => (
          <li key={i.key}>
            <span className="hints__role">{i.role_label}</span> {i.company}
            <span className="muted"> ・{i.source === "official_site" ? "公式サイト" : i.source === "jawiki" ? "ウィキペディア" : i.source === "osm" ? "OSM" : "Wikidata"}</span>
            {i.flags.some((f) => f === "Wikidataと一致" || f === "公式サイトの物件一覧にも掲載" || f === "ウィキペディアにも記載" || f === "OSMのタグにも記載") ? <span className="badge badge--ok">2つの情報源で一致</span> : null}
            {i.valid_to && <span className="muted">（〜{i.valid_to}）</span>}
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
      <p className="hints__note">
        Wikidata・ウィキペディア（誰でも編集できる百科事典・データベース）や各社公式サイトの物件一覧から自動取得した情報です。建物との対応付けを含め人の確認を行っていないため、事実と異なる場合があります。
      </p>
    </section>
  );
}

const FIELD_ROLES: { role: string; label: string }[] = [
  { role: "operator", label: "運営会社" },
  { role: "general_contractor", label: "施工会社" },
  { role: "owner", label: "所有者" },
  { role: "developer", label: "開発・建築主" },
];

/**
 * 概要カード用：参考情報の会社を役割の欄に「未検証」の印付きで表示する。
 * skipRoles には確認済みの関係で既に表示している役割を渡す（確認済みを優先し、重ねて出さない）。
 */
export function HintFields({ cid, skipRoles = [] }: { cid: string | null | undefined; skipRoles?: string[] }) {
  const h = useHints(cid);
  if (!h) return null;
  const rows = FIELD_ROLES.filter((r) => !skipRoles.includes(r.role))
    .map((r) => ({ ...r, names: [...new Set(h.items.filter((i) => i.role === r.role).map((i) => i.company))] }))
    .filter((r) => r.names.length);
  if (!rows.length) return null;
  return (
    <div className="hintfields">
      <dl className="kv">
        {rows.map((r) => (
          <div key={r.role} style={{ display: "contents" }}>
            <dt>{r.label}</dt>
            <dd>
              {r.names.join("、")}
              <span className="tag-unverified">未検証</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="hints__note">「未検証」はWikidata・ウィキペディア・各社公式サイトから自動取得した、人の確認前の情報です。</p>
    </div>
  );
}
