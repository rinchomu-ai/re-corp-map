import { useId, useMemo, useState } from "react";
import { search, type CandidateLite, type Place } from "../domain/search";
import type { Building, Company } from "../domain/types";

interface Props {
  buildings: Building[];
  companies: Company[];
  candidates: CandidateLite[];
  companyCounts: Map<string, number>;
  onBuilding: (b: Building) => void;
  onCandidate: (c: CandidateLite) => void;
  onCompanyFilter: (c: Company) => void;
  onCompanyDetail: (c: Company) => void;
  onPlace: (p: Place) => void;
  gsiEnabled: boolean;
}

interface GsiHit {
  title: string;
  lng: number;
  lat: number;
}

export function SearchBox(p: Props) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [gsi, setGsi] = useState<GsiHit[] | null>(null);
  const listId = useId();
  const r = useMemo(
    () =>
      search(q, {
        buildings: p.buildings,
        companies: p.companies,
        candidates: p.candidates,
        companyBuildingCounts: p.companyCounts,
      }),
    [q, p.buildings, p.companies, p.candidates, p.companyCounts],
  );
  const total = r.buildings.length + r.candidates.length + r.companies.length + r.places.length;
  const close = () => {
    setOpen(false);
    setGsi(null);
  };

  async function gsiSearch() {
    // 国土地理院 住所検索（外部送信。環境変数で明示的に有効化した場合のみ）
    const res = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`);
    const json = (await res.json()) as { geometry: { coordinates: [number, number] }; properties: { title: string } }[];
    setGsi(json.slice(0, 5).map((h) => ({ title: h.properties.title, lng: h.geometry.coordinates[0], lat: h.geometry.coordinates[1] })));
  }

  return (
    <div className="search" role="search">
      <svg className="search__icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
        <path d="m15.5 15.5 5 5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
      <input
        className="search__input"
        type="search"
        value={q}
        placeholder="駅、建物名、企業名、所在地で検索"
        aria-label="駅、建物名、企業名、所在地で検索"
        aria-expanded={open && !!q}
        aria-controls={listId}
        role="combobox"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setGsi(null);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => e.key === "Escape" && close()}
      />
      {open && q.trim() && (
        <div className="search__results" id={listId} role="listbox">
          {r.places.length > 0 && <Group title="場所" />}
          {r.places.map((pl) => (
            <Item key={pl.id} title={pl.name} sub="地図を移動" onClick={() => (p.onPlace(pl), close())} />
          ))}
          {r.buildings.length > 0 && <Group title="建物" />}
          {r.buildings.map(({ building: b, matchedOn }) => (
            <Item
              key={b.building_id}
              title={b.name}
              sub={matchedOn === "address" ? (b.address ?? "") : matchedOn === "alias" ? `別名: ${b.aliases.join("、")}` : (b.address ?? "")}
              onClick={() => (p.onBuilding(b), close())}
            />
          ))}
          {r.candidates.map((c) => (
            <Item key={c.candidate_id} title={c.name ?? ""} sub="建物候補（企業関係未確認）" onClick={() => (p.onCandidate(c), close())} />
          ))}
          {r.companies.length > 0 && <Group title="企業" />}
          {r.companies.map(({ company: c, buildingCount }) => (
            <div key={c.company_id} className="search__company">
              <Item title={c.name} sub={`関係が確認された建物 ${buildingCount}棟`} onClick={() => (p.onCompanyDetail(c), close())} />
              {buildingCount > 0 && (
                <button className="btn btn--small" onClick={() => (p.onCompanyFilter(c), close())}>
                  地図で絞り込む
                </button>
              )}
            </div>
          ))}
          {total === 0 && <p className="search__empty">該当する建物・企業・場所が見つかりません</p>}
          {p.gsiEnabled && !gsi && (
            <button className="search__gsi" onClick={gsiSearch}>
              住所として検索（国土地理院の検索サービスに送信）
            </button>
          )}
          {gsi?.map((h, i) => (
            <Item key={i} title={h.title} sub="住所（国土地理院）" onClick={() => (p.onPlace({ id: `gsi${i}`, name: h.title, aliases: [], lng: h.lng, lat: h.lat, zoom: 17.5 }), close())} />
          ))}
        </div>
      )}
    </div>
  );
}

function Group({ title }: { title: string }) {
  return <div className="search__group">{title}</div>;
}
function Item({ title, sub, onClick }: { title: string; sub: string; onClick: () => void }) {
  return (
    <button className="search__item" role="option" aria-selected={false} onClick={onClick}>
      <span className="search__title">{title}</span>
      {sub && <span className="search__sub">{sub}</span>}
    </button>
  );
}
