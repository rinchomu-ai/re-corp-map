/**
 * 地図の建物名（名前の上書き・調査で付いた名前も含む）を、ブランド → 会社の表（data/curated/brands.json）に照らし、
 * 開発・所有・運営の会社がまだ1社もない建物に「推定（未確認）」として付ける（2026-12-31 ユーザー指示「登録してる不動産名からも調べれそう」）。
 * brand-all.ts・brand-buildings.ts は建物タイルの名前だけを見るので、あとから付いた名前の建物が漏れていた。
 *   node scripts/focus/brand-from-index.mjs   → data/ingest/brands/relations-index.json（publish.ts が読む）
 * 店舗のチェーンは中の店（テナント）なので付けない。
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { inferBrandCompany } from "./name-brand-hints.mjs";
const OUT = "data/ingest/brands/relations-index.json";
const idx = JSON.parse(readFileSync("public/data/hints/index.json", "utf8"));
const LABEL = { developer: "開発・事業主", operator: "運営者", owner: "所有者" };
const KINDS = new Set(["分譲マンション", "賃貸マンション", "オフィス", "物流施設", "ホテル"]);
const MALL = /^(?:イオンモール|(?:三井ショッピングパーク ?)?ららぽーと|三井アウトレットパーク|東急プラザ)/;
// 建物の中の店・郵便局や、販売所などブランドの建物そのものではない名前
const NOT_SELF = /郵便局|(?:店|SS|支店|営業所|駐車場|公園|サロン.*|モデルルーム|ギャラリー)$/;
// 前回この仕組みで付けた建物は、会社が入っていても計算し直す
const prev = new Set((existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")).buildings : []).map((b) => b.cid));
const ids = new Map(idx.companies.map((c) => [c[1], c[0]]));
const out = [], by = {};
for (const [cid, b] of Object.entries(idx.buildings)) {
  const name = b[0]?.normalize("NFKC").trim();
  if (!name || NOT_SELF.test(name)) continue;
  if (!prev.has(cid) && b[4].some((r) => ["developer", "owner", "operator"].includes(idx.roles[r[1]][0]))) continue;
  const h = inferBrandCompany(name, b[2], b[3]);
  if (!h.company || !(KINDS.has(h.category) || MALL.test(name))) continue;
  if (h.category.includes("マンション") && name === h.brand) continue; // 「コスモ」だけのガソリンスタンドなど
  const company = h.company.split(/[（(／]/)[0].trim(), role = h.role || "developer";
  out.push({ cid, name: b[0], brand: h.brand, company, company_id: ids.get(company) ?? `brand:${company}`, role, role_label: LABEL[role], note: `建物名のブランド「${h.brand}」から推定`, lng: b[2], lat: b[3] });
  (by[company] ??= []).push(b[0]);
}
writeFileSync(OUT, JSON.stringify({ extracted_at: new Date().toISOString(), license: "会社はブランド名からの推定", buildings: out }) + "\n");
for (const [c, l] of Object.entries(by).sort((a, b) => b[1].length - a[1].length)) console.log(l.length, c, l.slice(0, 8).join("、"));
console.log("合計", out.length);
