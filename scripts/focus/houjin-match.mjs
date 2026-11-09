/**
 * 建物名と同じ名前の法人が、同じ町に登記されているかを国税庁の法人番号公表データ（都道府県別の全件CSV）で照合する
 *   node scripts/focus/houjin-match.mjs <area> <法人番号CSV> <市区町村名> [最小階数=5]
 *
 * 例：「佐藤ビル」→「株式会社佐藤ビル」「佐藤ビル有限会社」、「マルトモビル」→「マルトモビル株式会社」
 * 建物の町名は国土地理院の逆ジオコーダで得る。法人の所在地（町名）が建物の町と同じものだけを候補にする
 * 出力: 候補の TSV（標準出力）。所有者・運営者かどうかは確定しないので、確認してから「推定」として記録する
 * 出典: 国税庁法人番号公表サイト（https://www.houjin-bangou.nta.go.jp/）。利用規約に従い出典を明記する
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [area, csvPath, city, minLArg] = process.argv.slice(2);
const minL = Number(minLArg ?? 5);
const ROOT = join(import.meta.dirname, "..", "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => (s ?? "").normalize("NFKC").replace(/[\s・･]/g, "").toLowerCase();
const strip = (s) => norm(s).replace(/(株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|一般財団法人|\(株\)|\(有\))/g, "");

// CSV（0始まり）: 1=法人番号 6=商号 10=市区町村 11=丁目番地 18=閉鎖年月日
const parse = (line) => {
  const out = [];
  let cur = "", q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur.replace(/\r$/, ""));
  return out;
};
const corps = [];
for (const line of readFileSync(csvPath, "utf8").split("\n")) {
  if (!line.includes(city)) continue;
  const c = parse(line);
  if (c[10] !== city || c[18]) continue; // 閉鎖済みは除く
  corps.push({ no: c[1], name: c[6], street: c[11] });
}
console.error("法人", corps.length);

const rows = JSON.parse(readFileSync(join(ROOT, `data/focus/${area}.json`), "utf8")).rows.filter((r) => r.name && (r.levels ?? 0) >= minL);
const out = [];
for (const r of rows) {
  const core = strip(r.name).replace(/(ビルディング|ビル|bld\.?|building)$/i, "");
  if (core.length < 2) continue;
  const res = await fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${r.lat}&lon=${r.lng}`).then((x) => x.json()).catch(() => ({}));
  await sleep(300);
  const town = (res.results?.lv01Nm ?? "").replace(/[一二三四五六七八九十]+丁目$/, "");
  for (const k of corps) {
    const kn = strip(k.name);
    if (!(kn === strip(r.name) || kn === core + "ビル" || kn === core + "ビルディング" || (kn.startsWith(core) && /ビル|不動産|興産|地所|建物/.test(kn)))) continue;
    const sameTown = town && norm(k.street).startsWith(norm(town));
    out.push([r.cid, r.name, r.levels, town, k.name, k.no, k.street, sameTown ? "同じ町" : "別の町"].join("\t"));
  }
}
console.log(["cid", "建物名", "階", "建物の町", "法人名", "法人番号", "法人の所在地", "町"].join("\t"));
console.log(out.join("\n"));
