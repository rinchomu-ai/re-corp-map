/**
 * REIT の取得資料 PDF から、物件名の後ろに出てくる 設計／施工／竣工 の行を抜き出す（調査の手がかり用）
 *   node scripts/focus/area-shibuya-reitpdf.mjs <PDFのURL> <物件名の一部> [作業フォルダ]
 * pdftotext（poppler）を使う。PDF は作業フォルダに保存して使い回す
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
const [url, key, dir = join(tmpdir(), "area-shibuya-pdf")] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const f = join(dir, createHash("md5").update(url).digest("hex").slice(0, 12) + ".pdf");
if (!existsSync(f)) writeFileSync(f, Buffer.from(await (await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } })).arrayBuffer()));
execFileSync("pdftotext", ["-enc", "UTF-8", "-layout", f, f + ".txt"]);
const lines = readFileSync(f + ".txt", "utf8").split(/\r?\n/).map((s) => s.replace(/[\s　]/g, ""));
const k = key.replace(/[\s　]/g, "");
const LABEL = /^(設計|施工|竣工|建築時期|建築主|事業主|Architect|Generalcontractor|Designer|Constructor|Completion)/i;
let out = 0;
lines.forEach((s, i) => {
  if (!s.includes(k)) return;
  for (let j = i; j < Math.min(lines.length, i + 150) && out < 30; j++) if (LABEL.test(lines[j])) { console.log(j + 1 + ": " + lines[j].slice(0, 90)); out++; }
});
if (!out) console.log("該当なし（物件名の出現:", lines.filter((s) => s.includes(k)).length, "回）");
