/**
 * Building names are matched against a small, auditable list of official brands.
 * Adds candidate company, matched brand, and supporting official URL to the
 * consolidated CSV. These are brand-level leads, not verified project owners.
 *
 *   node scripts/focus/enrich-gc-name-hints.mjs [csv-path] [--wait-pid PID]
 * The wait option prevents writes while the acquisition process is updating CSV.
 */
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { inferBrandCompany } from "./name-brand-hints.mjs";

const args = process.argv.slice(2);
const pidAt = args.indexOf("--wait-pid");
const waitPid = pidAt >= 0 ? Number(args[pidAt + 1]) : 0;
const csvPath = resolve(args.find((x, i) => !x.startsWith("--") && i !== pidAt + 1) ?? join(homedir(), "Desktop", "__gc_architecture_ready.csv"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (waitPid > 0) {
  while (true) {
    try { process.kill(waitPid, 0); await sleep(15_000); }
    catch { break; }
  }
}

function parseCsv(text) {
  const rows = [];
  let row = [], value = "", quoted = false;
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
}
const cell = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;

if (!existsSync(csvPath)) throw new Error(`CSV not found: ${csvPath}`);
const input = readFileSync(csvPath, "utf8").replace(/^\uFEFF/, "");
const rows = parseCsv(input);
if (rows.length < 2) throw new Error("CSV has no data rows");
const headers = rows[0];
const titleIndex = headers.indexOf("工事名");
if (titleIndex < 0) throw new Error("工事名 column not found");
const fields = ["建物名からの推定事業者候補（要確認）", "一致ブランド名", "ブランド根拠URL"];
const indexes = fields.map((field) => {
  let i = headers.indexOf(field);
  if (i < 0) { i = headers.length; headers.push(field); }
  return i;
});
let matched = 0;
const companies = new Map();
for (const row of rows.slice(1)) {
  while (row.length < headers.length) row.push("");
  const hint = inferBrandCompany(row[titleIndex] ?? "");
  row[indexes[0]] = hint.company;
  row[indexes[1]] = hint.brand;
  row[indexes[2]] = hint.basisUrl;
  if (hint.company) { matched++; companies.set(hint.company, (companies.get(hint.company) ?? 0) + 1); }
}
rows[0] = headers;
const output = "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const workDir = resolve(process.env.OFFICE_GC_DIR ?? join(import.meta.dirname, "..", "..", "..", "re-corp-map-work", "office-gc"));
const backup = join(workDir, `gc-before-name-hints-${stamp}.csv`);
const temporary = `${csvPath}.name-hints.tmp`;
mkdirSync(dirname(csvPath), { recursive: true });
mkdirSync(workDir, { recursive: true });
copyFileSync(csvPath, backup);
writeFileSync(temporary, output, "utf8");
copyFileSync(temporary, csvPath);
rmSync(temporary, { force: true });
console.log(JSON.stringify({ csvPath, backup, rows: rows.length - 1, matched, companies: Object.fromEntries(companies) }, null, 2));
