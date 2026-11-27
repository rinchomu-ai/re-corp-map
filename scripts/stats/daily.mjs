/**
 * 調査データ（data/focus/research.json）の件数の推移を日ごとに記録する
 *   node scripts/stats/daily.mjs            … 今日の分を記録（同じ日は上書き）
 *   node scripts/stats/daily.mjs --backfill … git の履歴から、各日の最後のコミット時点の件数をさかのぼって作り直す
 * 出力: data/stats/daily.json（機械用）と docs/データ件数の推移.md（人が読む表）
 * 数えるもの: 調べた建物、関係のある建物、関係の数（役割別）、関係ゼロのまま「調べたが見つからない」建物、保留データの未合流の見込み
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const OUT = join(ROOT, "data", "stats", "daily.json");
const MD = join(ROOT, "docs", "データ件数の推移.md");
const ROLES = ["developer", "owner", "operator", "property_manager", "general_contractor"];
const ROLE_JA = { developer: "開発", owner: "所有", operator: "運営", property_manager: "管理", general_contractor: "施工" };
const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 30 });

function count(db) {
  const bs = Object.values(db.buildings ?? {});
  const role = Object.fromEntries(ROLES.map((r) => [r, 0]));
  let rel = 0, withRel = 0, unknownOnly = 0;
  for (const b of bs) {
    const rs = b.relations ?? [];
    rel += rs.length;
    if (rs.length) withRel++;
    else if ((b.unknown ?? []).length) unknownOnly++;
    for (const r of rs) if (r.role in role) role[r.role]++;
  }
  return { buildings: bs.length, with_relations: withRel, relations: rel, by_role: role, checked_not_found: unknownOnly };
}

/** 地図全体（公開データ public/data/hints/index.json）の件数：地図に出る建物と、関係（参考情報を含む）の数 */
function mapCount(idx) {
  const bs = Object.values(idx?.buildings ?? {});
  // 役割ごと（運営・施工など）。索引の roles の並びで、各関係の2番目がその番号
  const roleKeys = (idx?.roles ?? []).map((r) => r[0]);
  const by_role = Object.fromEntries(MAP_ROLES.map((r) => [r, 0]));
  let items = 0;
  for (const b of bs)
    for (const it of Array.isArray(b?.[4]) ? b[4] : []) {
      items++;
      const k = roleKeys[it?.[1]]; // [会社, 役割, 期限, 出典]
      if (k in by_role) by_role[k]++;
    }
  return { buildings: bs.length, relations: items, by_role };
}
const MAP_INDEX = "public/data/hints/index.json";
const MAP_ROLES = ["operator", "general_contractor", "developer", "owner", "property_manager", "designer", "other"];
const MAP_ROLE_JA = { operator: "運営", general_contractor: "施工", developer: "開発", owner: "所有", property_manager: "管理", designer: "設計", other: "設置者ほか" };

function pendingEstimate(db) {
  // data/focus/pending の保留データのうち、research.json と重ならない関係の数（合流すれば増える見込み）
  const dir = join(ROOT, "data", "focus", "pending");
  if (!existsSync(dir)) return null;
  let rel = 0, bld = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    let j;
    try { j = JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { continue; }
    for (const [cid, b] of Object.entries(j ?? {})) {
      if (!b || !Array.isArray(b.relations)) continue;
      const cur = db.buildings?.[cid];
      // テナント（特定テナント等事業者）の関係は合流しない方針なので数えない
      const add = b.relations.filter((r) => r.source_url && r.company && !/特定テナント/.test(r.note ?? "") && !cur?.relations?.some((y) => y.role === r.role && y.company === r.company)).length;
      if (add) { rel += add; bld++; }
    }
  }
  return { buildings: bld, relations: rel };
}

function load() {
  return existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { about: "data/focus/research.json の件数の日ごとの推移（その日の最後の状態）", days: {} };
}

function save(hist) {
  mkdirSync(join(ROOT, "data", "stats"), { recursive: true });
  hist.days = Object.fromEntries(Object.entries(hist.days).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(OUT, JSON.stringify(hist, null, 1) + "\n");
  const days = Object.entries(hist.days);
  const head = `| 日付 | 地図の建物 | 地図の関係 | 地図の前日比 | ${MAP_ROLES.map((r) => "地図の" + MAP_ROLE_JA[r]).join(" | ")} | 調べた建物 | 関係のある建物 | 関係の数 | 前日比 | ${ROLES.map((r) => ROLE_JA[r]).join(" | ")} | 未合流の見込み |`;
  const sep = "|" + " --- |".repeat(9 + MAP_ROLES.length + ROLES.length);
  const rows = days.map(([d, s], i) => {
    const prev = i ? days[i - 1][1].relations : null;
    const diff = prev == null ? "" : (s.relations - prev >= 0 ? "+" : "") + (s.relations - prev);
    const mp = i ? days[i - 1][1].map?.relations : null;
    const mdiff = mp == null || !s.map ? "" : (s.map.relations - mp >= 0 ? "+" : "") + (s.map.relations - mp);
    const pend = s.pending ? `${s.pending.relations}件（${s.pending.buildings}棟）` : "";
    return `| ${d} | ${s.map?.buildings ?? ""} | ${s.map?.relations ?? ""} | ${mdiff} | ${MAP_ROLES.map((r) => s.map?.by_role?.[r] ?? "").join(" | ")} | ${s.buildings} | ${s.with_relations} | ${s.relations} | ${diff} | ${ROLES.map((r) => s.by_role[r]).join(" | ")} | ${pend} |`;
  });
  writeFileSync(MD, `# データ件数の推移\n\n\`node scripts/stats/daily.mjs\` で記録（毎日1回）。「地図の建物・地図の関係」は公開データ（public/data/hints/index.json）の、地図全体に出る建物と関係（参考情報を含む）の数。それより右は、調べた結果を記録した data/focus/research.json の数。どちらもその日の最後の状態。「未合流の見込み」は data/focus/pending の保留データのうち重ならない関係（テナントを除く）で、記録した日の分だけ。\n\n${head}\n${sep}\n${rows.join("\n")}\n`);
}

const hist = load();
if (process.argv.includes("--backfill")) {
  const log = git("log", "--format=%H %ad", "--date=format:%Y-%m-%d", "--", "data/focus/research.json").trim().split("\n");
  const lastOfDay = new Map();
  for (const line of log) {
    const [h, d] = line.split(" ");
    if (!lastOfDay.has(d)) lastOfDay.set(d, h); // log は新しい順なので、最初に出たものがその日の最後
  }
  for (const [d, h] of lastOfDay) {
    const db = JSON.parse(git("show", `${h}:data/focus/research.json`));
    hist.days[d] = { ...count(db), commit: h.slice(0, 7), ...(hist.days[d]?.pending ? { pending: hist.days[d].pending } : {}) };
  }
  // 地図全体の件数も、その日の最後のコミットの公開データから数える
  const mlog = git("log", "--format=%H %ad", "--date=format:%Y-%m-%d", "--", MAP_INDEX).trim().split(String.fromCharCode(10));
  const mLast = new Map();
  for (const line of mlog) {
    const [h, d] = line.split(" ");
    if (!mLast.has(d)) mLast.set(d, h);
  }
  for (const [d, h] of mLast) {
    let idx;
    try { idx = JSON.parse(git("show", h + ":" + MAP_INDEX)); } catch { continue; }
    if (hist.days[d]) hist.days[d].map = mapCount(idx);
  }
}
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 日本時間の日付
const db = JSON.parse(readFileSync(join(ROOT, "data", "focus", "research.json"), "utf8"));
hist.days[today] = { ...count(db), commit: git("rev-parse", "--short", "HEAD").trim(), pending: pendingEstimate(db), ...(existsSync(join(ROOT, MAP_INDEX)) ? { map: mapCount(JSON.parse(readFileSync(join(ROOT, MAP_INDEX), "utf8"))) } : {}) };
save(hist);
console.log(Object.entries(hist.days).map(([d, s]) => `${d} 関係${s.relations} 建物${s.with_relations}`).join("\n"));
