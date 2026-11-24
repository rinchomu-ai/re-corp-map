/**
 * 地図で「施工・管理会社などだけ判明」（ベージュ）のまま残った建物について、建物名から持ち主・運営を推定する
 *   npx tsx scripts/focus/nocolor-name.ts
 * （先に nocolor-owner.ts でウィキペディアを調べ、publish.ts を通したあとに実行する）
 *
 * 推定のしかた（すべて「建物名から推定（未確認）」。間違いは建物ごとの指摘で直してもらう）
 * 1. 公共の建物：「沖縄県庁舎」「福岡市立こども病院」「名古屋市博物館」→ その自治体が所有
 * 2. 会社名＋本社・ビルなど：「村田製作所本社」「TOTOミュージアム」→ その会社が所有
 *    （会社名は、地図のデータで持ち主・開発・運営として出てくる名前だけを使う）
 * 3. ホテルのブランド：「ANAクラウンプラザホテル釧路」→ 運営会社
 * 4. マンション・商業施設のブランド（name-brand-hints.mjs）：「プラウドタワー」→ 野村不動産（開発）
 * 出力: data/ingest/name-inferred/nocolor-name.json（jawiki の結果と同じ形。publish.ts が読む）
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expandHintsIndex, type HintsIndexFile } from "../../src/domain/hints";
import { buildingCompanyColor } from "../../src/domain/companyColors";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "..", "..");
const OUT = join(ROOT, "data/ingest/name-inferred/nocolor-name.json");
const norm = (s: string) => s.normalize("NFKC").replace(/株式会社|\s/g, "");

/** 自治体名のあとに続くと「その自治体の建物」とみなす言葉 */
const PUB = /^(.{1,8}?(?:都|道|府|県|市|区|町|村))(?=立|庁舎|庁|役所|役場|議会|消防|警察|市民|区民|町民|村民|県民|都民|府民|道民|公会堂|博物館|美術館|図書館|文化|総合|保健|防災|コンベンション|記念館|旧|営|水道|交通局|中央卸売市場|体育館|競技場|運動公園)/;
/** 会社名のあとに続くと「その会社の建物」とみなす言葉 */
const CO_NEXT = /^(本社|本店|本部|本館|別館|新館|ビル|ビルディング|タワー|会館|センター|研究所|研究開発|技術|工場|事業所|支社|支店|ミュージアム|ホール|記念館|寮|社宅|博物館|美術館|病院|医療センター|キャンパス|[・\s〈（(A-Za-z0-9])/;
/** 「甲府市藤村」→「甲府市」、「旧加古川町」→「加古川町」（最初に出てくる 都道府県市区町村 で切る。1文字目は名前の一部とみなす） */
function muniName(raw: string): string {
  const s = raw.replace(/^旧/, "");
  // 市区町村を先に探す（「甲府」の「府」で切らないため）。なければ都道府県名そのもの
  const i = s.slice(1).search(/[市区町村]/);
  return i < 0 ? s : s.slice(0, i + 2);
}

/** ホテルのブランド → 運営会社（各社の公式サイトのブランド一覧に基づく。建物ごとの運営は未確認） */
const HOTEL: [RegExp, string][] = [
  [/ANAクラウンプラザ|ANAインターコンチネンタル|ANAホリデイ・?イン/i, "IHG・ANA・ホテルズグループジャパン"],
  [/ホテルニューオータニ|ニューオータニ/, "ニュー・オータニ"],
  [/ホテルオークラ|オークラ/, "ホテルオークラ"],
  [/ホテル日航|ニッコー|NIKKO/i, "オークラ ニッコー ホテルマネジメント"],
  [/アパホテル|APA\s*HOTEL/i, "アパホテル"],
  [/リーガロイヤル/, "ロイヤルホテル"],
  [/ホテルグレイスリー|ワシントンホテル/, "藤田観光"],
  [/Nohga\s*Hotel|ノーガホテル/i, "野村不動産ホテルズ"],
  [/三井ガーデンホテル|ザ\s*セレスティン/, "三井不動産ホテルマネジメント"],
  [/東急ステイ|東急REIホテル|エクセルホテル東急|東急ホテル/, "東急ホテルズ"],
  [/ドーミーイン|ラビスタ/, "共立メンテナンス"],
  [/ダイワロイネット/, "大和ハウスリアルティマネジメント"],
  [/リッチモンドホテル/, "アールエヌティーホテルズ"],
  [/ホテルルートイン|ルートイン/, "ルートインジャパン"],
  [/東横イン/, "東横イン"],
  [/ソラリア西鉄|西鉄イン|西鉄ホテル/, "西鉄ホテルズ"],
  [/ホテルモントレ/, "ホテルモントレ"],
  [/ホテルメトロポリタン|メッツ/, "日本ホテル"],
  [/JRホテルクレメント/, "JR四国ホテルズ"],
  [/京王プラザ|京王プレッソ/, "京王プラザホテル"],
  [/相鉄フレッサイン|相鉄グランドフレッサ|ホテル相鉄/, "相鉄ホテルマネジメント"],
  [/ロイヤルパークホテル|ザ\s*ロイヤルパーク|キャンバス/, "ロイヤルパークホテルズアンドリゾーツ"],
  [/プリンスホテル|プリンス/, "プリンスホテル"],
  [/阪急ホテル|阪急インターナショナル|レム/, "阪急阪神ホテルズ"],
  [/都ホテル/, "近鉄・都ホテルズ"],
  [/ヒルトン|Hilton|コンラッド|ダブルツリー/i, "ヒルトン"],
  [/マリオット|Marriott|シェラトン|Sheraton|ウェスティン|Westin|リッツ・?カールトン|Ritz|コートヤード|Courtyard|モクシー|Moxy|アロフト|Aloft/i, "マリオット・インターナショナル"],
  [/ハイアット|Hyatt|アンダーズ|Andaz/i, "ハイアット"],
  [/カラクサホテル|Karaksa/i, "ソラーレホテルズアンドリゾーツ"],
];

type Rel = { role: string; label: string; company: string; company_id: string; jv: null };
const rel = (role: "owner" | "operator" | "developer", company: string): Rel => ({ role, label: { owner: "所有者", operator: "運営者", developer: "開発・事業主" }[role], company, company_id: `name:${company}`, jv: null });

/** マンション・商業施設のブランド規則（name-brand-hints.mjs）。ファイルがなければブランドの推定は飛ばす */
async function loadBrand(): Promise<(name: string) => { company: string; brand: string }> {
  const p = join(import.meta.dirname, "name-brand-hints.mjs");
  if (!existsSync(p)) return () => ({ company: "", brand: "" });
  const m = (await import(pathToFileURL(p).href)) as { inferBrandCompany: (name: string) => { company: string; brand: string } };
  return m.inferBrandCompany;
}

async function main() {
  const inferBrandCompany = await loadBrand();
  const ix = JSON.parse(readFileSync(join(ROOT, "public/data/hints/index.json"), "utf8")) as HintsIndexFile;
  const file = expandHintsIndex(ix);
  // 持ち主・開発・運営として出てくる会社名（施工・設計だけの会社は使わない）。長い名前から当てる
  const owners = new Set<string>();
  for (const b of Object.values(file.buildings))
    for (const i of b.items)
      if (["owner", "developer", "operator"].includes(i.role)) {
        const n = norm(i.company);
        if (n.length >= 3 && !/^(東京|日本|大阪|京都|横浜|名古屋|セントラル|ジャパン|グランド|ロイヤル|ニュー|パーク|シティ|メディカル|インターナショナル|ホールディングス)$/.test(n)) owners.add(n);
      }
  const ownerList = [...owners].sort((a, b) => b.length - a.length);

  const out: unknown[] = [];
  const stat: Record<string, number> = { 公共: 0, 会社名: 0, ホテル: 0, ブランド: 0 };
  for (const [cid, b] of Object.entries(file.buildings)) {
    if (!b.items.length || buildingCompanyColor(b) || /^Q\d+$/.test(b.building_label)) continue;
    const name = b.building_label;
    const n = norm(name);
    const rels: Rel[] = [];
    let how = "";
    const hotel = HOTEL.find(([re]) => re.test(name));
    const brand = inferBrandCompany(name);
    const pub = n.match(PUB);
    if (hotel) ((how = "ホテル"), rels.push(rel("operator", hotel[1])));
    else if (brand.company) ((how = "ブランド"), rels.push(rel("developer", brand.company.split(/[（(／]/)[0].trim())));
    else if (pub) ((how = "公共"), rels.push(rel("owner", muniName(pub[1]))));
    else {
      // 会社名のすぐあとに 本社・ビル などが続くときだけ（「ジョイフル|本田」「横浜銀行|協会」のような取り違えを避ける）
      const co = ownerList.find((o) => n.startsWith(o) && n.length > o.length && CO_NEXT.test(n.slice(o.length)));
      if (co) ((how = "会社名"), rels.push(rel("owner", co)));
    }
    if (!rels.length) continue;
    stat[how]++;
    out.push({
      title: name,
      url: "",
      wikidata_item: null,
      lng: b.lng,
      lat: b.lat,
      located_by: "建物名",
      osm_cid: cid,
      osm_name: name,
      relations: rels,
      review_flags: [`建物名から推定（${how}・未確認）`],
    });
  }
  // 前回までの結果は残す（publish.ts を通すと色が付いて対象から外れるため、上書きすると前回の結果が消える）
  const prev = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, "utf8")).buildings as { osm_cid: string }[]) : [];
  const have = new Set((out as { osm_cid: string }[]).map((x) => x.osm_cid));
  for (const x of prev) if (!have.has(x.osm_cid)) out.push(x);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ generated_at: new Date().toISOString(), buildings: out }, null, 1) + "\n");
  console.log({ 出力: out.length, ...stat });
  for (const x of (out as { title: string; relations: Rel[]; review_flags: string[] }[]).slice(0, 80)) console.log(`${x.title} → ${x.relations.map((r) => `${r.label}=${r.company}`).join("、")}（${x.review_flags[0]}）`);
}

if (process.argv[1]?.endsWith("nocolor-name.ts")) main();
