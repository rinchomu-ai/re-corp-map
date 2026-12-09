/**
 * 浜松町駅周辺（浜松町・芝大門・海岸1丁目・竹芝・芝浦1丁目の一部）で、関係が空か少ない建物を大きい・高い順に並べる
 *   node scripts/focus/area-hamamatsucho-gaps.mjs
 * 元データ：data/focus/tokyo.json（area-gaps.ts --area=tokyo の出力。5階以上・関係のある建物）
 *          + data/focus/research.json（調査済みの役割）+ data/focus/pending/area-hamamatsucho.json（このセッションの途中結果）
 * 新橋・汐留寄り（北緯35.6605より北）は新橋担当のセッションに任せるので除外する。
 * 出力：data/focus/pending/area-hamamatsucho-gaps.txt（人が見る一覧。research.json には書かない）
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const CENTER = [139.757, 35.6555];
const R_KM = 0.8;
const NORTH_LIMIT = 35.6605; // これより北は汐留・新橋
const ROLES = ["developer", "owner", "operator", "property_manager", "general_contractor", "designer"];
const JA = { developer: "開発", owner: "所有", operator: "運営", property_manager: "管理", general_contractor: "施工", designer: "設計" };

const tokyo = JSON.parse(readFileSync(join(ROOT, "data/focus/tokyo.json"), "utf8"));
const research = JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings;
const pendPath = join(ROOT, "data/focus/pending/area-hamamatsucho.json");
const pend = existsSync(pendPath) ? JSON.parse(readFileSync(pendPath, "utf8")) : {};
// ほかのセッションの pending（未合流）で埋まっている役割も「有」に数える
const otherPend = {};
for (const f of readdirSync(join(ROOT, "data/focus/pending")).filter((f) => f.endsWith(".json") && f !== "area-hamamatsucho.json")) {
  let j;
  try { j = JSON.parse(readFileSync(join(ROOT, "data/focus/pending", f), "utf8")); } catch { continue; }
  if (!j || typeof j !== "object") continue;
  for (const [cid, b] of Object.entries(j)) for (const x of b?.relations ?? []) if (x?.source_url) (otherPend[cid] ??= new Set()).add(x.role);
}

const km = (lng, lat) => {
  const dx = (lng - CENTER[0]) * 111 * Math.cos((CENTER[1] * Math.PI) / 180);
  const dy = (lat - CENTER[1]) * 111;
  return Math.hypot(dx, dy);
};
const rows = [];
for (const r of tokyo.rows) {
  if (km(r.lng, r.lat) > R_KM || r.lat > NORTH_LIMIT) continue;
  const have = new Set(Object.keys(r.roles ?? {}));
  for (const x of research[r.cid]?.relations ?? []) have.add(x.role);
  for (const x of pend[r.cid]?.relations ?? []) have.add(x.role);
  for (const k of otherPend[r.cid] ?? []) have.add(k);
  const tried = new Set([...(research[r.cid]?.unknown ?? []), ...(pend[r.cid]?.unknown ?? [])]);
  const missing = ROLES.filter((k) => !have.has(k));
  const size = (r.height ?? 0) || (r.levels ?? 0) * 3.5;
  rows.push({ ...r, have: [...have], missing, tried: [...tried], size, inPend: !!pend[r.cid] });
}
rows.sort((a, b) => b.size - a.size);
const named = rows.filter((r) => r.name);
const L = [
  `浜松町駅周辺（半径${R_KM}km、北緯${NORTH_LIMIT}以北は除外） ${rows.length}棟（名前あり ${named.length}棟）`,
  `施工なし ${rows.filter((r) => r.missing.includes("general_contractor")).length}棟 / 開発・所有なし ${rows.filter((r) => !r.have.includes("developer") && !r.have.includes("owner")).length}棟`,
  "",
];
for (const r of rows)
  L.push(
    `${r.inPend ? "＊" : "　"}${r.name ?? "（名前なし）"}　${r.levels ? `${r.levels}階` : ""}${r.height ? ` ${r.height}m` : ""}　有:${r.have.map((k) => JA[k] ?? k).join("・") || "なし"}　${r.cid}　${r.lat.toFixed(5)},${r.lng.toFixed(5)}`,
  );
writeFileSync(join(ROOT, "data/focus/pending/area-hamamatsucho-gaps.txt"), L.join("\n") + "\n");
console.log(L.slice(0, 2).join("\n"));
