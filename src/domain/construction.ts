/** 建設中・建設予定の場所（OpenStreetMap の建設用地と建設中の建物）。地図の印と、中にある建物のカードの案内に使う */
export type ConstructionStatus = "建設中" | "建設予定地" | "解体工事";
export type ConstructionSite = { id: string; name: string; status: ConstructionStatus; open: string; operator: string; seen: string; levels: number | null; polygon: [number, number][][][]; inside: string[] };

/** 地図の資料の時点。これより前に開業・完成の予定だった場所は、もう終わっている見込みなので印を付けない */
export const CONSTRUCTION_AS_OF = "2026-11";
const NOT_BUILDING = /道路|拡幅|バイパス|国道|県道|都道|市道|高速|自動車道|IC|JCT|SA$|PA|インターチェンジ|補助第|トンネル|非常口|立て坑|立坑|シールド|新幹線|ヤード|線路|立体交差|駅前広場|ロータリー|区画整理|分譲地|造成|ダム|河川|護岸|堤防|災害復旧|耐震工事|配水|水路|用水|橋|公園|花畑|広場|駐車場|資材置|太陽光|ソーラー|発電|送電|変電|処理場|処理施設|焼却|ごみ|最終処分|オブジェ|ゴルフ/;
const NOT_KIND = /^(?:highway|motorway|motorway_link|trunk|trunk_link|primary|secondary|tertiary|unclassified|service|footway|road|railway|rail|light_rail|subway|tram|park|garden|pitch|bridge|tunnel|reservoir|water|dam|grass|farmland|cemetery|parking|power|plant|solar|transportation|landfill|recreation_ground|brownfield|greenfield|no)$/;

const NFKC = (s: unknown) => String(s ?? "").normalize("NFKC");
/** 文字の中から、完成・開業の年月を読む（「2028年春」「2027/4/1」「2027-07-31」）。読めなければ null */
export function plannedYearMonth(s: unknown): string | null {
  const m = NFKC(s).match(/(20\d\d)(?:\s*[年\/.\-]\s*(\d{1,2})(?!\d))?/);
  if (!m) return null;
  const mo = Number(m[2]);
  return `${m[1]}-${mo >= 1 && mo <= 12 ? String(mo).padStart(2, "0") : "12"}`;
}
/** 印を付けない理由。付けるなら null */
export function keepSite(p: Record<string, unknown>): string | null {
  const t = NFKC(`${p.name ?? ""} ${p.description ?? ""}`);
  if (NOT_KIND.test(String(p.construction ?? ""))) return "道路・鉄道・公園など";
  if (NOT_BUILDING.test(t.trim())) return "建物でない工事";
  const ym = plannedYearMonth(p.opening_date) ?? plannedYearMonth(t.match(/20\d\d年.*?(?:完成|竣工|開業|開店|オープン|稼働|予定)/)?.[0]);
  if (ym && ym < CONSTRUCTION_AS_OF) return "予定の時期を過ぎた";
  return null;
}
export function siteStatus(p: Record<string, unknown>): ConstructionStatus {
  const t = NFKC(`${p.name ?? ""} ${p.description ?? ""}`);
  if (/解体/.test(t)) return "解体工事";
  if (/予定地|建設予定|用地|跡地|計画地/.test(t) || p.building === "proposed") return "建設予定地";
  return "建設中";
}

/** 地図・カードに出す名前（名前がなければ状態だけ） */
export const siteTitle = (s: { name: string; status: string }) => (s.name ? `${s.status}：${s.name}` : s.status === "建設中" ? "工事中・建設予定の場所" : s.status);
/** 地図の資料による案内文（場所の印や、その中の建物を押したとき） */
export function siteNotice(s: { name: string; status: string; open: string; seen: string }, inBuilding: boolean): string {
  const t = [inBuilding ? `この建物は、${siteTitle(s)}の中にあります。建て替え・解体で、もう無いか、これから変わる可能性があります（高さは前の建物の測量のことがあります）。` : `${siteTitle(s)}です。`];
  if (s.open) t.push(`完成・開業の予定：${s.open}`);
  t.push(`OpenStreetMap の記録から（${s.seen ? `${s.seen} に確認` : "2026年11月時点"}・未確認）。もう完成していることもあります。`);
  return t.join("\n");
}
/** 画面へ配る形：地図の形と、中にある会社不明の建物 → 場所の番号 */
export function constructionPublic(sites: ConstructionSite[]) {
  const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
  const inside: Record<string, number> = {};
  const features = sites.map((s, i) => {
    for (const c of s.inside) inside[c] ??= i;
    return { type: "Feature" as const, id: i, properties: { i, name: s.name, status: s.status, open: s.open, seen: s.seen }, geometry: { type: "MultiPolygon" as const, coordinates: s.polygon.map((p) => p.map((r) => r.map(([x, y]) => [r5(x), r5(y)]))) } };
  });
  return { type: "FeatureCollection" as const, features, inside };
}
