/**
 * ブランド推定の確認用テキストを作る（人が判断するための一覧）
 *   npx tsx scripts/tiles/brand-review.ts
 * 入力: data/ingest/brands/relations.json  出力: brand-review.txt
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRAND_RULES, ROLE_LABEL } from "../lib/brands";

const ROOT = join(import.meta.dirname, "..", "..");
const { extracted_at, buildings } = JSON.parse(readFileSync(join(ROOT, "data/ingest/brands/relations.json"), "utf8")) as {
  extracted_at: string;
  buildings: { cid: string; name: string; brand: string; company: string; role: string; lng: number; lat: number }[];
};
const by = new Map<string, typeof buildings>();
for (const b of buildings) {
  const l = by.get(b.brand) ?? [];
  l.push(b);
  by.set(b.brand, l);
}

const lines: string[] = [];
lines.push("建物名のブランドからの会社推定　確認用一覧");
lines.push(`作成: ${new Date().toISOString().slice(0, 10)}（建物名の抽出: ${extracted_at.slice(0, 10)}）　対象: ${buildings.length.toLocaleString()}棟 / ${by.size}ブランド`);
lines.push("");
lines.push("■ 見方と判断のしかた");
lines.push("・ブランドごとに「判定: [ ]」があります。正しければ ○、使わないなら ×、一部だけ違うなら △ と書いて、違う建物の行頭に × を付けてください。");
lines.push("・分譲マンションのブランドは「分譲時の開発会社（売主）」です。今の所有者・管理会社ではありません。");
lines.push("・判断が出るまでは、地図に「未検証・建物名から推定」として表示しています。× のブランドは規則から外します。");
lines.push("・規則は scripts/lib/brands.ts にあります。照合は建物名の先頭（「ザ・」「THE」は無視）が原則です。");
lines.push("・各行: 建物名　/　OpenStreetMap の地物ID　/　座標（緯度,経度）");
lines.push("");
lines.push("■ ブランド一覧（件数の多い順）");
const order = [...by].sort((a, b) => b[1].length - a[1].length);
for (const [brand, list] of order) {
  const r = BRAND_RULES.find((x) => x.brand === brand)!;
  lines.push(`  ${String(list.length).padStart(5)}棟　${brand} → ${r.company}（${ROLE_LABEL[r.role]}・${r.kind}）`);
}
for (const r of BRAND_RULES) if (!by.has(r.brand)) lines.push(`      0棟　${r.brand} → ${r.company}（地図上で該当なし）`);
lines.push("");

for (const [brand, list] of order) {
  const r = BRAND_RULES.find((x) => x.brand === brand)!;
  lines.push("=".repeat(72));
  lines.push(`【${brand}】→ ${r.company}　役割: ${ROLE_LABEL[r.role]}（${r.kind}）　${list.length}棟`);
  lines.push(`照合の規則: ${r.re.source}`);
  lines.push("判定: [ ]　（○ 正しい / × 使わない / △ 一部違う）");
  lines.push("-".repeat(72));
  for (const b of [...list].sort((a, b) => a.name.localeCompare(b.name, "ja")))
    lines.push(`  ${b.name}　/　${b.cid}　/　${b.lat.toFixed(5)},${b.lng.toFixed(5)}`);
  lines.push("");
}
writeFileSync(join(ROOT, "brand-review.txt"), lines.join("\r\n") + "\r\n");
console.log(`brand-review.txt: ${buildings.length}棟 / ${by.size}ブランド`);
