/**
 * Exact-name joins from the official brand directory CSV into the consolidated GC CSV.
 * Fills separate evidence columns only; it never changes the construction company field.
 * Usage: node scripts/focus/merge-brand-building-directory.mjs [gc-csv] [directory-csv]
 */
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";

const args = process.argv.slice(2);
const gcPath = resolve(args[0] ?? join(homedir(), "Desktop", "__gc_architecture_ready.csv"));
const dirPath = resolve(args[1] ?? join(homedir(), "Desktop", "__brand_building_directory.csv"));
const parseCsv = (text) => {
  const rows = []; let row = [], value = "", quoted = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (c === '"') quoted = false;
      else value += c;
    } else if (c === '"' && value === "") quoted = true;
    else if (c === ",") { row.push(value); value = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(value); value = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else value += c;
  }
  if (value !== "" || row.length) { row.push(value); rows.push(row); }
  return rows;
};
const cell = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
const normalize = (s) => String(s ?? "").normalize("NFKC")
  .replace(/[\s　・･「」『』【】［］()（）［］\-‐‑–—,，.。]/g, "")
  .replace(/(?:新築工事|建設工事|改築工事|新築計画|建替計画|ショッピングセンター|SC)$/g, "");
if (!existsSync(gcPath) || !existsSync(dirPath)) throw new Error("Input CSV is missing");

const gc = parseCsv(readFileSync(gcPath, "utf8"));
const directory = parseCsv(readFileSync(dirPath, "utf8"));
if (gc.length < 2 || directory.length < 2) throw new Error("Input CSV has no data");
const gh = gc[0], dh = directory[0];
const gi = gh.indexOf("工事名"), di = Object.fromEntries(["建物・施設名", "住所", "住所の粒度", "事業者候補", "公式施設ページ", "一覧出典"].map((k) => [k, dh.indexOf(k)]));
if (gi < 0 || di["建物・施設名"] < 0 || di["住所"] < 0) throw new Error("Required columns are missing");
const lookup = new Map();
for (const row of directory.slice(1)) {
  const key = normalize(row[di["建物・施設名"]]);
  if (!key) continue;
  const list = lookup.get(key) ?? [];
  list.push(row); lookup.set(key, list);
}
const outputFields = ["ブランド一覧で確認した施設名", "ブランド一覧の事業者候補（要確認）", "ブランド一覧の所在地", "ブランド一覧住所の粒度", "ブランド一覧公式ページ", "ブランド一覧出典URL"];
const oi = outputFields.map((k) => { let i = gh.indexOf(k); if (i < 0) { i = gh.length; gh.push(k); } return i; });
let matched = 0, precise = 0, ambiguous = 0;
for (const row of gc.slice(1)) {
  while (row.length < gh.length) row.push("");
  const hit = lookup.get(normalize(row[gi] ?? "")) ?? [];
  if (!hit.length) continue;
  const unique = [...new Map(hit.map((x) => [x[di["住所"]], x])).values()];
  if (unique.length !== 1) { ambiguous++; continue; }
  const x = unique[0];
  const values = [x[di["建物・施設名"]], x[di["事業者候補"]], x[di["住所"]], x[di["住所の粒度"]], x[di["公式施設ページ"]], x[di["一覧出典"]]];
  values.forEach((v, j) => { row[oi[j]] = v ?? ""; });
  matched++;
  if (/番地|番号/.test(values[3] ?? "")) precise++;
}
gc[0] = gh;
const csv = "\uFEFF" + gc.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
const work = resolve(process.env.OFFICE_GC_DIR ?? join(dirname(gcPath), "..", "Downloads", "re-corp-map-work", "office-gc"));
mkdirSync(work, { recursive: true });
const backup = join(work, "gc-before-brand-directory-" + new Date().toISOString().replace(/[:.]/g, "-") + ".csv");
const tmp = gcPath + ".brand-directory.tmp";
copyFileSync(gcPath, backup);
writeFileSync(tmp, csv, "utf8");
copyFileSync(tmp, gcPath);
rmSync(tmp, { force: true });
console.log(JSON.stringify({ gcCsv: gcPath, directoryCsv: dirPath, backup, rows: gc.length - 1, exactMatches: matched, addressWithNumber: precise, ambiguousMatchesSkipped: ambiguous }, null, 2));
