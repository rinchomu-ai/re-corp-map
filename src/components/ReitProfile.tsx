/**
 * 建物カード・詳細ページの「REITの詳細」欄（2026-12-02 ユーザー指示「REITの詳細を詳細や豆知識に入れて」）
 * - 何系か・証券コード・状態、名前の移り変わり、スポンサーと出資比率、設立・スポンサー交代の経緯（data/curated/reit-profiles.json）
 * - 所有している建物の傾向（地図の参考情報の、そのREITが所有する建物の地域と種類。目安）
 * 資産運用会社の株主と比率の表は ReitSponsors（Hints.tsx）がこの上に出す
 */
import { useEffect, useMemo, useState } from "react";
import { href } from "../router";
import { useHintIndex } from "./Hints";
import { useCompanyLabel } from "./CompanyNotes";
import { normalizeCompany } from "../domain/companyNotes";
import { portfolioOf, summarize, type OwnedBuilding } from "../domain/reitPortfolio";
import type { HintIndex } from "../domain/hints";
import type { ReitProfile, ReitProfilesFile } from "../pages/ReitList";

let profilesPromise: Promise<ReitProfilesFile | null> | null = null;
export function useReitProfiles(): ReitProfilesFile | null {
  const [f, setF] = useState<ReitProfilesFile | null>(null);
  useEffect(() => {
    let alive = true;
    profilesPromise ??= fetch(`${import.meta.env.BASE_URL}data/reit-profiles.json`)
      .then((r) => (r.ok ? (r.json() as Promise<ReitProfilesFile>) : null))
      .catch(() => null);
    profilesPromise.then((x) => alive && setF(x));
    return () => {
      alive = false;
    };
  }, []);
  return f;
}

/** REIT 名（旧名でもよい）から詳細を探す */
export function findProfile(file: ReitProfilesFile | null, name: string): [string, ReitProfile] | null {
  const k = normalizeCompany(name);
  for (const [n, p] of Object.entries(file?.reits ?? {})) if (normalizeCompany(n) === k || (p.aliases ?? []).some((a) => normalizeCompany(a) === k)) return [n, p];
  return null;
}

/** 地図の参考情報で、その REIT（旧名を含む）が所有している建物 */
export function ownedBy(index: HintIndex, names: string[]): OwnedBuilding[] {
  const keys = new Set(names.map(normalizeCompany));
  const cids = new Set<string>();
  for (const c of index.companies.values()) if (keys.has(normalizeCompany(c.name))) c.byRole.get("owner")?.forEach((x) => cids.add(x));
  return [...cids].map((cid) => {
    const b = index.byCid.get(cid);
    return { name: b?.building_label ?? "", lng: b?.lng ?? null, lat: b?.lat ?? null };
  });
}

const STATUS_LABEL: Record<string, string> = { listed: "上場", private: "私募（非上場）", merged: "合併で消滅", delisted: "上場廃止" };

/** 所有の傾向の文（地図の物件がなければ null） */
export function PortfolioLine({ names }: { names: string[] }) {
  const index = useHintIndex();
  const p = useMemo(() => portfolioOf(ownedBy(index, names)), [index, names]);
  if (!p.count) return null;
  return (
    <div className="reit-profile__trend">
      <p>
        <strong>所有している建物の傾向</strong>（地図に出ている{p.count.toLocaleString()}棟から数えた目安）
      </p>
      <p>場所：{summarize(p.areas, p.count)}</p>
      <p>種類：{summarize(p.kinds, p.count)}</p>
    </div>
  );
}

export function ReitProfileSection({ reits, compact = false }: { reits: string[]; compact?: boolean }) {
  const file = useReitProfiles();
  const label = useCompanyLabel();
  const list = reits.map((r) => [r, findProfile(file, r)] as const);
  if (!reits.length) return null;
  return (
    <div className="reit-profile">
      {list.map(([reit, found]) => {
        const [name, p] = found ?? [reit, null];
        const names = [name, ...(p?.aliases ?? [])];
        return (
          <section key={reit} className="reit-profile__item" aria-label={`${reit} の詳細`}>
            <h3 className="sponsors__title">
              {label(name)}の詳細
              {p?.code && <span className="muted">（証券コード {p.code}）</span>}
            </h3>
            {p && (
              <>
                {p.status && <p>状態：{STATUS_LABEL[p.status] ?? p.status}</p>}
                {(p.aliases?.length ?? 0) > 0 && <p>名前の移り変わり：{[...(p.aliases ?? []), name].join(" → ")}</p>}
                {p.asset_manager && <p>資産運用会社：{p.asset_manager}</p>}
                {(p.sponsors?.length ?? 0) > 0 && <p>スポンサー：{p.sponsors!.join("・")}</p>}
                {(p.facts?.length ?? 0) > 0 && (
                  <ul className="reit-profile__facts">
                    {(compact ? p.facts!.slice(0, 2) : p.facts!).map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <PortfolioLine names={names} />
            <p className="hints__note">
              {p ? "スポンサー・経緯は調べた内容です。" : ""}
              所有の傾向は、地図の参考情報で所有者がこのREITになっている建物の位置と建物名から数えた目安です。
              <a href={href.reits()}>REITの一覧</a>
            </p>
          </section>
        );
      })}
    </div>
  );
}
