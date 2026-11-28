/**
 * 東京都の建築物環境計画書の公表一覧（tokyo-kankyo-keikaku.mjs の TSV）を、地図の建物に対応づけ、建築主を開発会社（developer）の関係にする
 *   node scripts/focus/tokyo-kankyo-match.mjs <TSV> [出力=data/focus/pending/tokyo-kankyo-keikaku.json]
 *
 * - 同じ建物番号の届出（計画・変更・完了）は1件にまとめる（完了を優先）
 * - 所在地を国土地理院の住所検索で座標にする（1秒間隔・結果はキャッシュ）
 * - 対応づけ：近く（120m以内）で名前が合う地図の建物 → 関係にする
 *            名前のない地図の建物が近く（30m以内）に1棟だけ → 「未確認（位置だけで対応）」として関係にする（ユーザー方針：7割の情報も使う）
 * - 建築主の欄の代表者の役職・氏名は使わない。個人の建築主（法人・団体と読めないもの）は使わない
 * - 出典は東京都 建築物環境計画書制度システムの公表情報（2026-11-27 ユーザーが都に確認済み）
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const [tsv, outArg] = process.argv.slice(2);
const ROOT = join(import.meta.dirname, "..", "..");
const OUT = outArg ?? join(ROOT, "data/focus/pending/tokyo-kankyo-keikaku.json");
const CACHE = join(process.env.TEMP ?? "/tmp", "condo-navi-cache");
mkdirSync(CACHE, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => (s ?? "").normalize("NFKC").replace(/[\s・･\-ー－()（）「」『』]/g, "").replace(/ビルディング/g, "ビル").toLowerCase();
const cleanName = (s) => norm(s).replace(/仮称/g, "").replace(/(新築|増築|改築)?(工事|計画)+$/g, "").replace(/計画$/, "");
const dist = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111000;
const CORP = /株式会社|有限会社|合同会社|合資会社|合名会社|法人|組合|会社|機構|公社|協会|財団|社団|銀行|信託|生命|大学|学園|学院|区$|市$|町$|村$|都$|東京都|区長|市長|知事|国$|省|庁|特定目的/;

// 1. 一覧を読む（同じ建物番号は完了 > 変更 > 計画 の順に1件）
const lines = readFileSync(tsv, "utf8").split(/\r?\n/).filter(Boolean).slice(1);
const rank = { 完了: 3, 変更: 2, 計画: 1 };
const byNo = new Map();
for (const l of lines) {
  const c = l.split("\t");
  const [no, owner, , name, addr, area, status, done] = c;
  if (!/^\d+$/.test(no)) continue;
  const prev = byNo.get(no);
  if (!prev || (rank[status] ?? 0) > (rank[prev.status] ?? 0)) byNo.set(no, { no, owner, name, addr, area: Number(area), status, done, detail: c[c.length - 1] });
}
console.error("届出（建物番号ごと）", byNo.size);

/** 建築主の欄から、法人・団体の名前だけを取り出す（代表者の役職・氏名は外す。個人の建築主は使わない） */
const ROLES_RE = /(代表取締役社長|代表取締役会長|代表取締役|取締役社長|取締役会長|代表執行役社長|代表執行役|執行役員|本店長|支店長|支社長|取締役|代表理事|理事長|理事|代表役員|代表社員|業務執行社員|職務執行者|代表者|社長|会長|学長|総長|局長|所長|管理者|頭取|総裁)/;
const CORP_PREFIX = /^(株式会社|有限会社|合同会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|学校法人|医療法人|社会福祉法人|宗教法人|独立行政法人|地方独立行政法人)/;
const CORP_WORD = /株式会社|有限会社|合同会社|合資会社|法人|組合|機構|公社|財団|社団|銀行|信託|生命|大学|学園|特定目的会社/;
function owners(raw) {
  const s = (raw ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
  const out = [];
  // 自治体の長（「豊島区長 高野之夫」「東京都知事 小池百合子」）は自治体名にする
  const gov = s.match(/^(\S+?[区市町村])長(\s|$)/) ?? s.match(/^(東京都)知事(\s|$)/);
  if (gov) return [gov[1]];
  // 役職の言葉で区切る。先頭の区切りは法人名。2つ目以降は「氏名＋次の法人名」なので、法人名が頭に来ているときだけ使う
  const segs = s.split(ROLES_RE).filter((x, i) => i % 2 === 0);
  segs.forEach((seg, i) => {
    let t = seg.trim();
    if (i > 0) {
      // 「芳井 敬一小田急不動産株式会社」のように氏名と次の法人名がくっついているものは、切り分けられないので使わない
      const m = t.match(/(株式会社|有限会社|合同会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|学校法人|医療法人|社会福祉法人|宗教法人).*$/);
      if (!m || !CORP_PREFIX.test(m[0])) return;
      t = m[0];
    }
    t = t.replace(/\s+\S*(本店|支店|支社|事業部|本部)$/, "").trim();
    t = t.replace(/(株式会社|有限会社|合同会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|学校法人|医療法人|社会福祉法人|宗教法人|独立行政法人)\s+/g, "$1").replace(/\s+(株式会社|有限会社|合同会社)/g, "$1");
    // 「大和ハウス工業株式会社 東京本店」のような支店名は外す
    t = t.replace(/\s+\S*(本店|支店|支社|事業部|本部)$/, "").trim();
    if (t.length >= 2 && CORP_WORD.test(t) && !/\s/.test(t.replace(/^(学校法人|一般社団法人|一般財団法人|公益社団法人|公益財団法人|医療法人|社会福祉法人|宗教法人)/, "")))
      out.push(t.replace(/株式会社|有限会社/g, "").trim());
  });
  return [...new Set(out.filter((x) => x.length >= 2))];
}

// 2. 地図の建物
const rows = JSON.parse(readFileSync(join(ROOT, "data/focus/tokyo.json"), "utf8")).rows;
const grid = new Map();
const gk = (lng, lat) => `${Math.floor(lng * 200)}:${Math.floor(lat * 200)}`;
for (const r of rows) {
  const k = gk(r.lng, r.lat);
  (grid.get(k) ?? grid.set(k, []).get(k)).push(r);
}
const near = (pt, m) => {
  const out = [];
  const [x, y] = [Math.floor(pt[0] * 200), Math.floor(pt[1] * 200)];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const r of grid.get(`${x + dx}:${y + dy}`) ?? []) {
    const d = dist(pt, [r.lng, r.lat]);
    if (d <= m) out.push({ r, d });
  }
  return out.sort((a, b) => a.d - b.d);
};

async function geocode(addr) {
  const q = ("東京都" + addr.replace(/^東京都/, "")).replace(/(外|他)[0-9０-９]*筆.*$/, "").replace(/、.*$/, "").replace(/ほか.*$/, "");
  const u = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`;
  const enc = encodeURIComponent(u);
  const f = join(CACHE, enc.length <= 180 ? enc : "h_" + createHash("sha1").update(u).digest("hex"));
  let t;
  if (existsSync(f)) t = readFileSync(f, "utf8");
  else {
    await sleep(1000);
    try {
      t = await (await fetch(u, { headers: { "User-Agent": "re-corp-map-research/0.1" }, signal: AbortSignal.timeout(15_000) })).text();
      writeFileSync(f, t);
    } catch {
      return null;
    }
  }
  try { return JSON.parse(t || "[]")[0]?.geometry?.coordinates ?? null; } catch { return null; }
}

// 3. 対応づけ
const TILE_FILE = join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
let tiles = null;
try {
  if (existsSync(TILE_FILE)) tiles = (await import("../lib/locate.ts")).TileLocator && (await (await import("../lib/locate.ts")).TileLocator.open(TILE_FILE));
} catch {
  console.error("全国の建物の形は使わない（npx tsx で動かすと使える）");
}
const out = {};
let i = 0, byName = 0, byPos = 0, noGeo = 0, noOwner = 0;
for (const b of byNo.values()) {
  if (++i % 200 === 0) console.error("処理", i, "名前", byName, "位置", byPos);
  const orgs = owners(b.owner);
  if (!orgs.length) { noOwner++; continue; }
  const pt = await geocode(b.addr);
  if (!pt) { noGeo++; continue; }
  const key = cleanName(b.name);
  const cands = near(pt, 120);
  let hit = cands.find(({ r }) => r.name && key.length >= 2 && (norm(r.name).includes(key) || key.includes(norm(r.name))))?.r;
  let how = "名前";
  if (!hit) {
    const close = cands.filter(({ d }) => d <= 30);
    if (close.length === 1 && !close[0].r.name) { hit = close[0].r; how = "位置"; }
  }
  // 5階建て以上の一覧で見つからなければ、全国の建物の形（地図が描いている建物そのもの）で、所在地の点を含む建物を引く
  //（2026-11-28：低い建物も結び付けるため。tsx で動かすときだけ使える）
  if (!hit && tiles) {
    const t = await tiles.at(pt[0], pt[1], 0);
    if (t?.exact && t.cid) {
      const same = t.name && key.length >= 2 && (norm(t.name).includes(key) || key.includes(norm(t.name)));
      hit = { cid: t.cid, name: t.name ?? null };
      how = same ? "名前" : "位置";
    }
  }
  if (!hit) continue;
  how === "名前" ? byName++ : byPos++;
  const e = (out[hit.cid] ??= { name: hit.name ?? b.name, relations: [], unknown: [] });
  for (const o of orgs) {
    if (e.relations.some((x) => x.company === o)) continue;
    e.relations.push({
      role: "developer",
      company: o,
      source_url: "https://green-building-pgm.metro.tokyo.lg.jp/KSE00103",
      note: `${how === "位置" ? "未確認（位置だけで対応・名前の確認なし）。" : ""}東京都 建築物環境計画書の建築主（建物番号${b.no}・「${b.name}」・${b.status}・竣工${b.done}・延べ${b.area}㎡）`,
    });
  }
}
writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
console.error(`対応した建物 ${Object.keys(out).length}棟（名前 ${byName}・位置だけ ${byPos}）／座標にできない ${noGeo}・建築主が法人でない ${noOwner} → ${OUT}`);
