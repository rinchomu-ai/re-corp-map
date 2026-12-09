/**
 * 東京駅周辺：Wikidata の座標つき項目（半径1km）から、所有・設計・施工・運営・発注者を取り、地区の建物名と完全一致するものを pending の形にする（2026-11-27 作成）
 *   node scripts/focus/area-tokyo-station-wikidata.mjs [出力.json]
 *   出力（既定）: OS の一時フォルダの area-tokyo-station-wikidata.json → scripts/focus/area-tokyo-station-add.mjs で pending に追記する
 *   プロパティ → 役割: P127 所有者 → owner、P84 設計者 → designer、P193 主な施工者 → general_contractor、P137 運営者 → operator、P88 発注者 → developer
 *   対応づけ: Wikidata の日本語ラベルと data/focus/tokyo-station.json の建物名を正規化して完全一致（同名が2棟以上なら使わない）
 *   すでに地図にある同じ役割・同じ会社の関係は出さない。人物（設計者が個人）もそのまま設計として出す。
 *   出典: Wikidata（CC0）。source_url は項目のページ
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const ROOT = join(import.meta.dirname, "..", "..");
const out = process.argv[2] ?? join(tmpdir(), "area-tokyo-station-wikidata.json");
const PROPS = { P127: "owner", P84: "designer", P193: "general_contractor", P137: "operator", P88: "developer" };
const q = `SELECT ?item ?label ?prop ?valLabel WHERE {
  SERVICE wikibase:around { ?item wdt:P625 ?loc . bd:serviceParam wikibase:center "Point(139.7671 35.6812)"^^geo:wktLiteral . bd:serviceParam wikibase:radius "1.0" . }
  VALUES ?prop { ${Object.keys(PROPS).map((p) => "wdt:" + p).join(" ")} }
  ?item ?prop ?val .
  ?item rdfs:label ?label . FILTER(lang(?label)="ja")
  SERVICE wikibase:label { bd:serviceParam wikibase:language "ja,en". }
}`;
const res = await fetch("https://query.wikidata.org/sparql?query=" + encodeURIComponent(q), {
  headers: { accept: "application/sparql-results+json", "user-agent": "re-corp-map research (building relations)" },
});
const rows = (await res.json()).results.bindings;
const norm = (s) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[\s　・･()（）]/g, "").replace(/ビルヂング|ビルディング/g, "ビル");
const area = JSON.parse(readFileSync(join(ROOT, "data/focus/tokyo-station.json"), "utf8")).rows.filter((r) => r.name);
const byName = new Map();
for (const r of area) byName.set(norm(r.name), [...(byName.get(norm(r.name)) ?? []), r]);
const result = {};
let n = 0;
const seen = new Set();
for (const b of rows) {
  const m = byName.get(norm(b.label.value));
  if (!m || m.length !== 1) continue;
  const row = m[0];
  const role = PROPS[b.prop.value.split("/").pop()];
  const company = b.valLabel.value;
  if (/^Q\d+$/.test(company) || row.roles[role]?.includes(company)) continue;
  const key = `${row.cid}|${role}|${company}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const url = b.item.value.replace("http://", "https://");
  (result[row.cid] ??= { name: row.name, relations: [], memo: `Wikidata の項目から（${url}）` }).relations.push({ role, company, source_url: url, note: "Wikidata の記載（未確認）" });
  n++;
}
writeFileSync(out, JSON.stringify(result, null, 1) + "\n");
console.log({ Wikidataの行: rows.length, 地区の建物: Object.keys(result).length, 関係: n, 出力: out });
