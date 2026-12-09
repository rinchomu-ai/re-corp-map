/**
 * ゼネコン施工実績CSV（デスクトップ __gc_architecture_ready.csv、office-gc.mjs の出力）から、
 * 神保町周辺（千代田区の神田神保町・一ツ橋・西神田・神田小川町・神田錦町・神田駿河台・九段・三崎町・猿楽町など）の実績と、
 * 範囲内の建物名に一致する実績を出す（照合候補の一覧。pending への記入は人が確かめてから）
 *   node scripts/focus/area-jimbocho-gc.mjs [CSV]
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
const csvPath = process.argv[2] ?? join(homedir(), "Desktop", "__gc_architecture_ready.csv");
const text = readFileSync(csvPath, "utf8").replace(/^﻿/, "");
const rows = [];
{ let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(f); f = ""; } else if (c === "\n") { row.push(f.replace(/\r$/, "")); rows.push(row); row = []; f = ""; } else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); } }
const H = rows.shift();
const col = (r, k) => r[H.indexOf(k)] ?? "";
const AREA = /千代田区.*(神保町|一ツ橋|一橋|西神田|小川町|錦町|駿河台|九段|三崎町|猿楽町|淡路町|北の丸|飯田橋[12]|神田司町|美土代町)/;
const norm = (s) => s.normalize("NFKC").replace(/[\s・()（）「」『』]/g, "").replace(/新築工事|新築|工事|計画|（仮称）|仮称/g, "");
const gaps = JSON.parse(readFileSync(join(import.meta.dirname, "../../data/focus/area-jimbocho-gaps.json"), "utf8")).gaps.filter((r) => r.name && r.name.length >= 4);
const names = gaps.map((r) => [norm(r.name), r]);
let n = 0;
for (const r of rows) {
  const name = col(r, "工事名"), addr = col(r, "所在地");
  const nn = norm(name);
  const hit = names.filter(([g]) => g.length >= 4 && (nn.includes(g) || (nn.length >= 5 && g.includes(nn))));
  if (!AREA.test(addr) && !hit.length) continue;
  if (!AREA.test(addr) && addr && !/千代田/.test(addr)) continue; // 名前だけ一致して千代田区外の実績は除く
  n++;
  console.log([col(r, "会社名"), name, addr, col(r, "竣工年"), col(r, "発注者・建築主"), col(r, "設計会社"), col(r, "用途"), col(r, "出典URL"), hit.map(([, g]) => `${g.name}=${g.cid}`).join(" ")].join(" | "));
}
console.error({ 実績: rows.length, 候補: n });
