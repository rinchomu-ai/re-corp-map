/**
 * 未検証の参考情報（Wikidata 由来の企業関係候補）
 *
 * - 出典確認・レビュー済みの「関係企業」とは別枠で、明確に「未検証」と注記して表示する（仕様§2.4）
 * - 地図の色分け・企業フィルター・ゼネコン絞り込みには使わない
 */
import { createContext, useContext, useEffect, useState } from "react";

export interface HintItem {
  key: string;
  role: string;
  role_label: string;
  company: string;
  company_wikidata: string;
  valid_from: string | null;
  valid_to: string | null;
  reference_urls: string[];
  flags: string[];
}
export interface HintsFile {
  generated_at: string;
  buildings: Record<string, { building_label: string; wikidata_item: string; items: HintItem[] }>;
}

const Ctx = createContext<HintsFile | null>(null);

export function HintsProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<HintsFile | null>(null);
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/hints.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then(setData)
      .catch(() => setData(null));
  }, []);
  return <Ctx.Provider value={data}>{children}</Ctx.Provider>;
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
        <span className="badge badge--warn">未検証</span> 参考情報（Wikidata）
      </div>
      <ul className="hints__list">
        {items.map((i) => (
          <li key={i.key}>
            <span className="hints__role">{i.role_label}</span> {i.company}
            {i.valid_to && <span className="muted">（〜{i.valid_to}）</span>}
            {!compact && (
              <span className="hints__links">
                {" "}
                <a href={`https://www.wikidata.org/wiki/${h.wikidata_item}`} target="_blank" rel="noreferrer noopener">
                  Wikidata
                </a>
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
        Wikidata（誰でも編集できる共有データベース）から自動取得した情報です。出典確認・レビューを行っていないため、事実と異なる場合があります。
      </p>
    </section>
  );
}
