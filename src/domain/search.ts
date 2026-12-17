/**
 * 検索（仕様書 §2.8）：建物名・別名 / 企業名 / 所在地。
 * 企業ヒットと「その企業の関連建物」は区別して返す。
 */
import type { Building, Company } from "./types";

/** 旧字・異体字 → 新字（検索だけ。淺沼組を「浅沼組」、髙松建設を「高松建設」で見つける。2026-12-17） */
const OLD_KANJI: Record<string, string> = { 髙: "高", 淺: "浅", 澤: "沢", 濱: "浜", 﨑: "崎", 嵜: "崎", 齋: "斎", 齊: "斉", 國: "国", 冨: "富", 綜: "総", 槇: "槙", 邊: "辺", 邉: "辺", 廣: "広", 榮: "栄", 藝: "芸", 會: "会", 鐵: "鉄", 壽: "寿", 圓: "円", 實: "実", 舘: "館", 德: "徳", 黑: "黒" };
const OLD_KANJI_RE = new RegExp(`[${Object.keys(OLD_KANJI).join("")}]`, "gu");

export function normalizeText(s: string): string {
  return s
    .normalize("NFKC")
    .replace(OLD_KANJI_RE, (c) => OLD_KANJI[c] ?? c)
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)) // カタカナ→ひらがな
    .replace(/(丁目|番地|番|号)/g, "") // 「2丁目24-12」と「2-24-12」を同一視
    .replace(/[\s　・･\-‐－−—]/g, "");
}

export interface Place {
  id: string;
  name: string;
  aliases: string[];
  lng: number;
  lat: number;
  zoom: number;
}

/** 初期エリアの主要地点（座標は駅の概略位置。地図移動用でデータの事実主張ではない） */
export const INITIAL_PLACES: Place[] = [
  { id: "shibuya-sta", name: "渋谷駅", aliases: ["しぶや", "shibuya"], lng: 139.7016, lat: 35.658, zoom: 16.5 },
  { id: "harajuku-sta", name: "原宿駅", aliases: ["はらじゅく", "harajuku"], lng: 139.7027, lat: 35.6702, zoom: 16.5 },
  { id: "omotesando-sta", name: "表参道駅", aliases: ["おもてさんどう", "omotesando"], lng: 139.7123, lat: 35.6652, zoom: 16.5 },
  { id: "meijijingumae-sta", name: "明治神宮前〈原宿〉駅", aliases: ["明治神宮前", "meiji-jingumae"], lng: 139.7053, lat: 35.6685, zoom: 16.5 },
];

export interface CandidateLite {
  candidate_id: string;
  name: string | null;
  building_id: string | null;
  lng: number;
  lat: number;
}

export interface SearchResults {
  buildings: { building: Building; matchedOn: "name" | "alias" | "address" }[];
  candidates: CandidateLite[]; // 建物レコード未作成の候補（名称のみ一致）
  companies: { company: Company; buildingCount: number }[];
  places: Place[];
}

export function search(
  query: string,
  data: {
    buildings: Building[];
    companies: Company[];
    candidates: CandidateLite[];
    companyBuildingCounts: Map<string, number>;
    places?: Place[];
  },
  limit = 8,
): SearchResults {
  const q = normalizeText(query.trim());
  const empty: SearchResults = { buildings: [], candidates: [], companies: [], places: [] };
  if (!q) return empty;
  const has = (s: string | null | undefined) => !!s && normalizeText(s).includes(q);

  const buildings: SearchResults["buildings"] = [];
  for (const b of data.buildings) {
    if (has(b.name)) buildings.push({ building: b, matchedOn: "name" });
    else if (b.aliases.some(has)) buildings.push({ building: b, matchedOn: "alias" });
    else if (has(b.address)) buildings.push({ building: b, matchedOn: "address" });
  }
  const recordIds = new Set(data.buildings.map((b) => b.building_id));
  const candidates = data.candidates
    .filter((c) => !(c.building_id && recordIds.has(c.building_id)) && has(c.name))
    .slice(0, limit);

  const companies = data.companies
    .filter((c) => has(c.name) || c.aliases.some(has))
    .map((company) => ({ company, buildingCount: data.companyBuildingCounts.get(company.company_id) ?? 0 }))
    .slice(0, limit);

  const places = (data.places ?? INITIAL_PLACES).filter((p) => has(p.name) || p.aliases.some(has));

  return { buildings: buildings.slice(0, limit), candidates, companies, places };
}
