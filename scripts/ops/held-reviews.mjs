/**
 * 調査で「保留」にして research.json に入れていない関係の一覧を作る（管理ページの「保留」タブ用。2026-12-09）
 * 入力: ops/state/review/*.review.json（ops/run.mjs review の結果。git には入っていない）、data/focus/research.json（既存）、data/focus/*.json（場所・階数・高さ）
 * 出力: data/curated/held-reviews.json と public/data/admin/held.json（同じ中身。ops/state が無い環境でも前の一覧を使えるよう data/curated にも残す）
 *   { generated_at, count, rows: [{ cid, name, kinds[], reasons[], where, lng, lat, levels, height, existing:[{role,company,source_url?}], proposed:[{role,company,source_url,note}], file }] }
 * 使い方：node scripts/ops/held-reviews.mjs
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const rd = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const REVIEW = join(ROOT, "ops/state/review");
const norm = (s) => (s ?? "").replace(/[\s　（）()]|株式会社|有限会社/g, "");
const KINDS = [
  [/^名前が食い違う/, "名前の食い違い"],
  [/^施工会社が既存と違う/, "施工会社が既存と違う"],
  [/別の会社/, "別々の物件が重なった疑い"],
  [/^改修/, "改修工事の可能性"],
];
const kindOf = (r) => KINDS.find(([re]) => re.test(r))?.[1] ?? "その他";

if (!existsSync(REVIEW)) {
  console.log("ops/state/review がない。data/curated/held-reviews.json をそのまま使う");
  process.exit(0);
}
const db = rd("data/focus/research.json").buildings;
const rows = new Map();
for (const f of readdirSync(join(ROOT, "data/focus")).filter((f) => f.endsWith(".json"))) {
  try {
    for (const r of rd(`data/focus/${f}`).rows ?? []) if (r.cid && !rows.has(r.cid)) rows.set(r.cid, r);
  } catch { /* 一覧でないファイル */ }
}
const seen = new Map();
for (const f of readdirSync(REVIEW).filter((f) => f.endsWith(".review.json")).sort()) {
  const r = JSON.parse(readFileSync(join(REVIEW, f), "utf8"));
  for (const [cid, reasons] of Object.entries(r.held ?? {})) {
    const b = r.data[cid];
    const have = new Set((db[cid]?.relations ?? []).map((x) => x.role + norm(x.company)));
    const proposed = b.relations.filter((x) => !have.has(x.role + norm(x.company)));
    if (!proposed.length) continue; // もう research.json に入っている
    const note = proposed.map((p) => p.note ?? "").join(" ");
    const where = note.match(/（[^（）]*?「[^」]*」([^）]*)）/)?.[1]?.trim() ?? "";
    const old = rows.get(cid);
    seen.set(cid, {
      cid, name: b.name ?? old?.name ?? "", kinds: [...new Set(reasons.map(kindOf))], reasons,
      where, lng: old?.lng ?? null, lat: old?.lat ?? null, levels: old?.levels ?? null, height: old?.height ?? null,
      existing: (db[cid]?.relations ?? []).map((x) => ({ role: x.role, company: x.company, source_url: x.source_url ?? null })),
      proposed: proposed.map((p) => ({ role: p.role, company: p.company, source_url: p.source_url, note: p.note ?? "" })),
      file: f.replace(/\.review\.json$/, ""),
    });
  }
}
const out = { generated_at: new Date().toISOString(), count: seen.size, rows: [...seen.values()] };
mkdirSync(join(ROOT, "public/data/admin"), { recursive: true });
const s = JSON.stringify(out) + "\n";
writeFileSync(join(ROOT, "data/curated/held-reviews.json"), s);
writeFileSync(join(ROOT, "public/data/admin/held.json"), s);
const k = {};
for (const r of out.rows) for (const x of r.kinds) k[x] = (k[x] ?? 0) + 1;
console.log(out.count, k);
