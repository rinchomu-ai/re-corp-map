import { versioned } from "../data/dataVersion";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { normalizeText, search, type CandidateLite, type Place } from "../domain/search";
import { plannedSearchPlaces } from "../domain/planned";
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

/**
 * 検索履歴（2026-12-03 ユーザー指示「検索履歴の保持」）：検索で選んだもの（建物・建物候補・会社・場所）を、この端末に最近の10件まで覚える。
 * 検索欄を押して、まだ何も打っていないときに「最近の検索」として出す。端末の保存が使えないときは覚えない
 */
type HistoryItem =
  | { kind: "building"; id: string; title: string; sub: string }
  | { kind: "candidate"; id: string; title: string; sub: string }
  | { kind: "company"; id: string; title: string; sub: string }
  | { kind: "place"; place: Place; title: string; sub: string };
const HISTORY_KEY = "rcm.searchHistory.v1";
const HISTORY_MAX = 10;
function loadHistory(): HistoryItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
    return Array.isArray(v) ? (v as HistoryItem[]).slice(0, HISTORY_MAX) : [];
  } catch {
    return [];
  }
}
function saveHistory(list: HistoryItem[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_MAX)));
  } catch {
    // 保存できない端末（プライベートモードなど）では覚えない
  }
}
const historyKey = (h: HistoryItem) => (h.kind === "place" ? `place:${h.place.lng},${h.place.lat}` : `${h.kind}:${h.id}`);

interface GsiHit {
  title: string;
  lng: number;
  lat: number;
}

export function SearchBox(p: Props) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // 検索欄の外を押したら候補を閉じる（地図を押しても閉じる。入力した文字は残す）
  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      if (rootRef.current && e.target instanceof Node && !rootRef.current.contains(e.target)) {
        setOpen(false);
        setGsi(null);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("touchstart", onDown, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("touchstart", onDown, true);
    };
  }, [open]);
  const [gsi, setGsi] = useState<GsiHit[] | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>(() => loadHistory());
  const remember = (h: HistoryItem) => {
    const next = [h, ...history.filter((x) => historyKey(x) !== historyKey(h))].slice(0, HISTORY_MAX);
    setHistory(next);
    saveHistory(next);
  };
  const clearHistory = () => {
    setHistory([]);
    saveHistory([]);
  };
  /** 履歴から開く（建物・会社は今のデータから探し直す。見つからなければ履歴から外す） */
  const openHistory = (h: HistoryItem) => {
    if (h.kind === "place") return (p.onPlace(h.place), remember(h), close());
    if (h.kind === "building") {
      const b = p.buildings.find((x) => x.building_id === h.id);
      if (b) return (p.onBuilding(b), remember(h), close());
    } else if (h.kind === "candidate") {
      const c = p.candidates.find((x) => x.candidate_id === h.id);
      if (c) return (p.onCandidate(c), remember(h), close());
    } else {
      const c = p.companies.find((x) => x.company_id === h.id);
      if (c) return (p.onCompanyDetail(c), remember(h), close());
    }
    const next = history.filter((x) => historyKey(x) !== historyKey(h));
    setHistory(next);
    saveHistory(next);
  };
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
  // 計画中・工事中の建物（public/data/planned.json）。検索に「（予定）」付きで出す
  const [plannedFc, setPlannedFc] = useState<Parameters<typeof plannedSearchPlaces>[0] | null>(null);
  useEffect(() => {
    if (!open || plannedFc) return;
    fetch(versioned(`${import.meta.env.BASE_URL}data/planned.json`))
      .then((x) => (x.ok ? x.json() : null))
      .then((j) => j && setPlannedFc(j))
      .catch(() => {});
  }, [open, plannedFc]);
  const plannedHits = useMemo(() => (plannedFc ? plannedSearchPlaces(plannedFc, normalizeText, q) : []), [plannedFc, q]);
  const total = r.buildings.length + r.candidates.length + r.companies.length + r.places.length + plannedHits.length;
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
    <div className="search" role="search" ref={rootRef}>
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
        aria-expanded={open && (!!q || history.length > 0)}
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
      {open && !q.trim() && history.length > 0 && (
        <div className="search__results" id={listId} role="listbox">
          <div className="search__group search__group--history">
            最近の検索
            <button type="button" className="search__clear" onClick={clearHistory}>
              履歴を消す
            </button>
          </div>
          {history.map((h) => (
            <Item key={historyKey(h)} title={h.title} sub={h.sub} onClick={() => openHistory(h)} />
          ))}
        </div>
      )}
      {open && q.trim() && (
        <div className="search__results" id={listId} role="listbox">
          {r.places.length > 0 && <Group title="場所" />}
          {r.places.map((pl) => (
            <Item key={pl.id} title={pl.name} sub="地図を移動" onClick={() => (p.onPlace(pl), remember({ kind: "place", place: pl, title: pl.name, sub: "場所" }), close())} />
          ))}
          {plannedHits.length > 0 && <Group title="計画中・工事中" />}
          {plannedHits.map((pl) => (
            <Item key={pl.id} title={pl.name} sub={`計画中・工事中　竣工 ${pl.completion}`} onClick={() => (p.onPlace(pl), close())} />
          ))}
          {r.buildings.length > 0 && <Group title="建物" />}
          {r.buildings.map(({ building: b, matchedOn }) => (
            <Item
              key={b.building_id}
              title={b.name}
              sub={matchedOn === "address" ? (b.address ?? "") : matchedOn === "alias" ? `別名: ${b.aliases.join("、")}` : (b.address ?? "")}
              onClick={() => (p.onBuilding(b), remember({ kind: "building", id: b.building_id, title: b.name, sub: b.address ?? "建物" }), close())}
            />
          ))}
          {r.candidates.map((c) => (
            <Item key={c.candidate_id} title={c.name ?? ""} sub="建物候補（企業関係未確認）" onClick={() => (p.onCandidate(c), remember({ kind: "candidate", id: c.candidate_id, title: c.name ?? "", sub: "建物候補" }), close())} />
          ))}
          {r.companies.length > 0 && <Group title="企業" />}
          {r.companies.map(({ company: c, buildingCount }) => (
            <div key={c.company_id} className="search__company">
              <Item title={c.name} sub={`関係が確認された建物 ${buildingCount}棟`} onClick={() => (p.onCompanyDetail(c), remember({ kind: "company", id: c.company_id, title: c.name, sub: "企業" }), close())} />
              {buildingCount > 0 && (
                <button className="btn btn--small" onClick={() => (p.onCompanyFilter(c), remember({ kind: "company", id: c.company_id, title: c.name, sub: "企業" }), close())}>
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
            <Item
              key={i}
              title={h.title}
              sub="住所（国土地理院）"
              onClick={() => {
                const pl: Place = { id: `gsi${i}`, name: h.title, aliases: [], lng: h.lng, lat: h.lat, zoom: 17.5 };
                p.onPlace(pl);
                remember({ kind: "place", place: pl, title: h.title, sub: "住所" });
                close();
              }}
            />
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
