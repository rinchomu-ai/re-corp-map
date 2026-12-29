/**
 * 建物と企業の関係の定期更新（取得 → 点検 → 反映）
 *
 *   node ops/run.mjs status                         いまの状態（取得元ごとの前回実行・点検待ち・件数）
 *   node ops/run.mjs auto                           期限が来た取得元だけ取得して点検まで行う（定期実行用。反映はしない）
 *   node ops/run.mjs fetch <reit|gc|ondanka|condo>  1つの取得元を今すぐ取得して点検まで行う
 *        condo は --pref=神奈川県,埼玉県 / --city=東京都港区 で範囲を絞れる（省略時は東京都と関東6県の全市区町村）
 *   node ops/run.mjs import <取得元> <ファイル>      手元の取得結果（調査セッションの出力など）を点検待ちに入れて点検する
 *   node ops/run.mjs review [点検待ちファイル名]     点検をやり直す（省略時はすべて）
 *   node ops/run.mjs approve <点検待ちファイル名> [--drop=cid,…] [--keep=cid,…] [--no-commit] [--no-push]
 *        点検を通った分を research.json に反映 → 公開データ・未調査一覧を更新 → テスト・ビルド → コミット → GitHub に送る
 *        保留になった建物は入れない。確かめて問題なければ --keep で入れる。ほかに外したい建物は --drop
 *
 * 決まり（プロジェクトの方針）
 *  - 自動で行うのは「取得」と「点検」まで。公開データへの反映は、人が点検結果を見て approve したときだけ
 *  - 出典URLのない関係・テナント区画の事業者・個人名らしい名前は、点検の段階で捨てる
 *  - 名前の食い違い・1棟に別々の物件が重なった疑い・施工会社の食い違い・改修工事らしいものは「保留」にする
 * 作業ファイルは ops/state/（git に入れない）
 */
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const OPS = join(ROOT, "ops");
const STATE = join(OPS, "state");
const DIRS = { queue: join(STATE, "queue"), done: join(STATE, "done"), out: join(STATE, "out"), logs: join(STATE, "logs"), review: join(STATE, "review"), condo: join(STATE, "condo") };
for (const d of Object.values(DIRS)) mkdirSync(d, { recursive: true });
const LAST = join(STATE, "last.json");
const CONFIG = JSON.parse(readFileSync(join(OPS, "sources.json"), "utf8")).sources;
const RESEARCH = join(ROOT, "data/focus/research.json");
const ROLES = new Set(["developer", "owner", "operator", "property_manager", "general_contractor", "designer"]);
const ROLE_JA = { developer: "開発・建築主", owner: "所有", operator: "運営", property_manager: "管理", general_contractor: "施工", designer: "設計" };

// ---------- 共通 ----------
const pad = (n) => String(n).padStart(2, "0");
const now = () => new Date();
const stampOf = (d = now()) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const LOG = join(DIRS.logs, stampOf().slice(0, 8) + ".log");
function log(msg) {
  const line = `${fmt(now())} ${msg}`;
  console.log(line);
  appendFileSync(LOG, line + "\n");
}
const readJson = (p, d = null) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
const writeJson = (p, o) => writeFileSync(p, JSON.stringify(o, null, 1) + "\n");
const q = (a) => (/^[\w./:=,-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '\\"')}"`);

/** コマンドを実行し、出力は当日のログに追記する。成功なら true */
function sh(cmd, args = [], env = {}, outFile = null) {
  const line = [cmd, ...args].map(q).join(" ");
  appendFileSync(LOG, `\n$ ${line}\n`);
  const fdOut = outFile ? openSync(outFile, "w") : openSync(LOG, "a");
  const fdErr = openSync(LOG, "a");
  // 窓のない裏の処理（split-condo など）から起動すると、shell の cmd ごとに空の窓が開くため隠す
  const r = spawnSync(line, { cwd: ROOT, shell: true, windowsHide: true, stdio: ["ignore", fdOut, fdErr], env: { ...process.env, ...env } });
  closeSync(fdOut);
  closeSync(fdErr);
  return r.status === 0;
}

/** 同じ取得元を二重に動かさない */
function lock(name) {
  const f = join(STATE, `lock-${name}`);
  if (existsSync(f)) {
    const pid = Number(readFileSync(f, "utf8"));
    try {
      process.kill(pid, 0);
      return null;
    } catch {
      /* 前回の実行が途中で終わった */
    }
  }
  writeFileSync(f, String(process.pid));
  return () => existsSync(f) && unlinkSync(f);
}

const lastAll = () => readJson(LAST, {});
function setLast(src, patch) {
  const l = lastAll();
  l[src] = { ...(l[src] ?? {}), ...patch };
  writeJson(LAST, l);
}

// ---------- 地図の建物名 ----------
let mapNames = null;
function mapName(cid) {
  if (!mapNames) {
    mapNames = {};
    for (const f of readdirSync(join(ROOT, "data/focus")).filter((f) => f.endsWith(".json"))) {
      try {
        for (const r of readJson(join(ROOT, "data/focus", f)).rows ?? []) if (r.name) mapNames[r.cid] = r.name;
      } catch {
        /* 一覧でないファイル */
      }
    }
  }
  return mapNames[cid] ?? null;
}

// ---------- 点検 ----------
const normCo = (s) => (s ?? "").normalize("NFKC").replace(/株式会社|有限会社|\(株\)|（株）|\s/g, "");
const normName = (s) =>
  (s ?? "")
    .normalize("NFKC")
    .replace(/[(（][^)）]*[)）]/g, "")
    .replace(/ビルディング/g, "ビル")
    .replace(/[\s・･\-ー－.,、。'"「」]/g, "")
    .toLowerCase();
const TENANT = /特定テナント|テナント等事業所|テナント区画/;
const RENOVATION = /改修|改装|増築|耐震|リニューアル|内装|解体|修繕|改築/;
const JUNK = /^(自主管理|なし|不明|未登録|-|－|—)$/;
const PERSON = /^[一-龥々]{1,4}[ 　][一-龥々ぁ-ん]{1,4}$|[様氏]$/;

/** 出典の側の建物名（note から読む） */
function sourceNames(r) {
  const n = r.note ?? "";
  const named = [...n.matchAll(/(?:マンションナビ|事業所|物件名)「([^」]+)」/g)].map((m) => m[1]);
  if (named.length) return named;
  const seg = n.replace(/^建築主（発注者）／/, "").split("／")[0];
  return seg && n.includes("／") ? [seg] : [];
}

/** 点検待ちファイルを点検し、結果を ops/state/review/ に書く */
function review(name) {
  const file = join(DIRS.queue, name);
  const data = readJson(file);
  const db = readJson(RESEARCH).buildings;
  const out = {};
  const held = {};
  let dropped = { 出典なし: 0, テナント: 0, 社名でない: 0, 個人名の疑い: 0 };
  let relCount = 0;
  for (const [cid, b] of Object.entries(data)) {
    const reasons = [];
    const rels = [];
    for (const r of b.relations ?? []) {
      if (!r.source_url || !ROLES.has(r.role)) { dropped.出典なし++; continue; }
      if (TENANT.test(r.note ?? "")) { dropped.テナント++; continue; }
      if (!r.company || JUNK.test(r.company.trim())) { dropped.社名でない++; continue; }
      if (PERSON.test(r.company.trim())) { dropped.個人名の疑い++; continue; }
      rels.push(r);
    }
    const mName = mapName(cid) ?? b.name;
    // 名前の食い違い
    for (const s of new Set(rels.flatMap(sourceNames))) {
      const a = normName(mName), c = normName(s);
      if (a && c && !a.includes(c) && !c.includes(a)) reasons.push(`名前が食い違う（地図「${mName}」・出典「${s}」）`);
    }
    // 1棟に別々の物件が重なった疑い（同じ役割で、別々の出典ページから別の会社）
    for (const role of ["general_contractor", "developer"]) {
      const byCo = new Map();
      for (const r of rels.filter((r) => r.role === role)) byCo.set(normCo(r.company), r.source_url);
      if (byCo.size > 1 && new Set(byCo.values()).size > 1) reasons.push(`${ROLE_JA[role]}が出典ごとに別の会社（${[...byCo.keys()].join("／")}）`);
    }
    // 既存の施工会社との食い違い
    const oldGc = new Set((db[cid]?.relations ?? []).filter((r) => r.role === "general_contractor").map((r) => normCo(r.company)));
    const newGc = rels.filter((r) => r.role === "general_contractor" && !oldGc.has(normCo(r.company)));
    if (oldGc.size && newGc.length) reasons.push(`施工会社が既存と違う（既存：${[...oldGc].join("／")}、新：${newGc.map((r) => r.company).join("／")}）`);
    // 改修工事らしいもの
    if (rels.some((r) => ["general_contractor", "developer"].includes(r.role) && RENOVATION.test(r.note ?? "") && !/新築（/.test(r.note ?? "")))
      reasons.push("改修・増築などの工事の可能性");
    if (!rels.length && !b.memo && !(b.unknown ?? []).length) continue;
    out[cid] = { ...b, name: mName ?? b.name, relations: rels };
    relCount += rels.length;
    if (reasons.length && rels.length) held[cid] = [...new Set(reasons)];
  }
  const heldRel = Object.keys(held).reduce((n, c) => n + out[c].relations.length, 0);
  const res = { file: name, reviewedAt: new Date().toISOString(), buildings: Object.keys(out).length, relations: relCount, held, heldRelations: heldRel, dropped };
  writeJson(join(DIRS.review, name.replace(/\.json$/, ".review.json")), { ...res, data: out });
  // 人が読む点検結果
  const md = [
    `# 点検結果：${name}`,
    "",
    `- 点検日時：${fmt(now())}`,
    `- 建物 ${res.buildings}棟・関係 ${relCount}件（うち保留 ${Object.keys(held).length}棟・${heldRel}件）`,
    `- 捨てた関係：${Object.entries(dropped).map(([k, v]) => `${k} ${v}`).join("・")}`,
    "",
    "## 保留（確かめて問題なければ approve の --keep=cid で入れる）",
    "",
    ...Object.entries(held).map(([c, rs]) => `- \`${c}\` ${out[c].name ?? "（名前なし）"}：${rs.join("／")}\n  - ${out[c].relations.map((r) => `${ROLE_JA[r.role]} ${r.company} ${r.source_url}`).join("\n  - ")}`),
    "",
    "## 反映される関係（先頭50棟）",
    "",
    ...Object.entries(out)
      .filter(([c]) => !held[c] && out[c].relations.length)
      .slice(0, 50)
      .map(([c, b]) => `- \`${c}\` ${b.name ?? "（名前なし）"}：${b.relations.map((r) => `${ROLE_JA[r.role]} ${r.company}`).join("、")}`),
    "",
  ].join("\n");
  writeFileSync(join(DIRS.review, name.replace(/\.json$/, ".md")), md);
  log(`点検 ${name}：建物 ${res.buildings}棟・関係 ${relCount}件、保留 ${Object.keys(held).length}棟（${heldRel}件）`);
  return res;
}

/** 取得結果から、research.json にまだない関係だけを点検待ちに入れる */
function enqueue(src, file, stamp) {
  const data = readJson(file) ?? {};
  const db = readJson(RESEARCH).buildings;
  const out = {};
  for (const [cid, b] of Object.entries(data)) {
    const cur = db[cid];
    const have = new Set((cur?.relations ?? []).map((r) => r.role + "|" + normCo(r.company)));
    const rels = (b.relations ?? []).filter((r) => !have.has(r.role + "|" + normCo(r.company)));
    const memo = b.memo && !cur?.memo ? b.memo : undefined;
    const unknown = (b.unknown ?? []).filter((u) => !(cur?.unknown ?? []).includes(u) && !(cur?.relations ?? []).some((r) => r.role === u));
    if (!rels.length && !memo && !unknown.length) continue;
    out[cid] = { name: b.name, relations: rels, unknown, ...(memo ? { memo } : {}) };
  }
  const name = `${src}-${stamp}.json`;
  if (!Object.keys(out).length) {
    log(`${src}：新しい関係はなし`);
    return null;
  }
  writeJson(join(DIRS.queue, name), out);
  return review(name);
}

// ---------- 取得 ----------
function fetchSource(src, opts = {}) {
  const cfg = CONFIG[src];
  if (!cfg) throw new Error(`取得元が設定にない：${src}（${Object.keys(CONFIG).join("・")}）`);
  if (cfg.hours) {
    const h = now().getHours();
    if (h < cfg.hours[0] || h > cfg.hours[1]) {
      log(`${src}：${cfg.hours[0]}時〜${cfg.hours[1]}時以外は取得しない（${cfg.hoursNote ?? ""}）。飛ばした`);
      return false;
    }
  }
  // マンションは回（フォルダ）ごとにロックする（並列実行のため。fetchCondo の中で取る）
  const unlock = cfg.builtin === "condo" ? () => {} : lock(src);
  if (!unlock) {
    log(`${src}：ほかで実行中のため飛ばした`);
    return false;
  }
  const stamp = stampOf();
  setLast(src, { lastRun: new Date().toISOString() });
  try {
    if (cfg.builtin === "condo") return fetchCondo(cfg, stamp, opts);
    const outPath = join(DIRS.out, `${src}-${stamp}.json`);
    const sub = (s) => s.replace("{OUT}", outPath);
    const t0 = Date.now();
    log(`${src}：取得を開始（${cfg.label}）`);
    for (const c of cfg.commands) {
      if (!sh(c[0], c.slice(1).map(sub), Object.fromEntries(Object.entries(cfg.env ?? {}).map(([k, v]) => [k, sub(v)])))) {
        log(`${src}：失敗（${c.join(" ")}）。詳しくはログ ${LOG}`);
        setLast(src, { lastFail: new Date().toISOString() });
        return false;
      }
    }
    const result = resolve(ROOT, sub(cfg.output)); // {OUT} は絶対パスになるので join ではつながらない
    if (!existsSync(result) || statSync(result).mtimeMs < t0) {
      log(`${src}：出力 ${cfg.output} が更新されなかった`);
      setLast(src, { lastFail: new Date().toISOString() });
      return false;
    }
    enqueue(src, result, stamp);
    setLast(src, { lastOk: new Date().toISOString() });
    return true;
  } finally {
    unlock();
  }
}

const PREF_KEY = { 東京都: "tokyo", 神奈川県: "kanagawa", 埼玉県: "saitama", 千葉県: "chiba", 茨城県: "ibaraki", 栃木県: "tochigi", 群馬県: "gunma" };
// 関東の外の40道府県（2026-11-20 全国へ拡大。scripts/focus/condo-japan-setup.mjs が作る）
const PREFS_JAPAN = readJson(join(ROOT, "data/focus/prefs-japan.json"), { prefs: {} }).prefs;
for (const [k, p] of Object.entries(PREFS_JAPAN)) PREF_KEY[p.pref] = k;
/** 省略時は東京都と関東6県（--pref=全国 で関東の外の40道府県、--pref=全部 で47都道府県） */
function condoCities(scope = "kanto") {
  const t = readJson(join(ROOT, "data/focus/muni-codes-tokyo.json")).codes;
  const k = readJson(join(ROOT, "data/focus/muni-codes-kanto.json")).codes;
  const j = readJson(join(ROOT, "data/focus/muni-codes-japan.json"), { codes: {} }).codes;
  // 長崎（重点）と大都市圏を先に。県ごとに点検待ちへ回るので、先に終わった県から反映できる
  const FIRST = ["長崎県", "大阪府", "愛知県", "福岡県", "兵庫県", "京都府", "北海道", "宮城県", "広島県", "静岡県"];
  const rank = (c) => { const i = FIRST.findIndex((p) => c.startsWith(p)); return i < 0 ? FIRST.length : i; };
  if (scope === "japan") return Object.keys(j).sort((a, b) => rank(a) - rank(b));
  if (scope === "all") return [...Object.keys(t), ...Object.keys(k), ...Object.keys(j)];
  return [...Object.keys(t), ...Object.keys(k)];
}

/** マンションナビ：市区町村を1つずつ（並列にしない）。途中で止まっても、次の実行で続きから */
function fetchCondo(cfg, stamp, opts) {
  // 終わっていない回があれば続きから
  // --run=<回> でその回を、指定がなければ「ほかで動いていない、終わっていない回」の続きから
  const runs = readdirSync(DIRS.condo).sort();
  const alive = (d) => { const f = join(STATE, `lock-condo-${basename(d)}`); if (!existsSync(f)) return false; try { process.kill(Number(readFileSync(f, "utf8")), 0); return true; } catch { return false; } };
  let dir = opts.run ? join(DIRS.condo, opts.run) : runs.map((r) => join(DIRS.condo, r)).find((d) => !readJson(join(d, "progress.json"), { done: true }).done && !alive(d));
  if (!opts.run && !dir && !opts.pref && !opts.city && runs.some((r) => !readJson(join(DIRS.condo, r, "progress.json"), { done: true }).done)) {
    log("condo：終わっていない回はすべてほかで実行中のため飛ばした");
    return false;
  }
  let prog;
  if (dir && !opts.pref && !opts.city) {
    prog = readJson(join(dir, "progress.json"));
    log(`condo：前回（${basename(dir)}）の続きから。残り ${prog.cities.length - Object.keys(prog.finished).length}市区町村`);
  } else {
    const scope = opts.pref === "全国" ? "japan" : opts.pref === "全部" ? "all" : "kanto";
    let cities = condoCities(opts.pref && scope === "kanto" ? "all" : scope);
    if (opts.pref && scope === "kanto") cities = cities.filter((c) => opts.pref.split(",").some((p) => c.startsWith(p)));
    if (opts.city) cities = opts.city.split(",");
    dir = join(DIRS.condo, stamp);
    mkdirSync(dir, { recursive: true });
    prog = { cities, finished: {}, enqueued: [], done: false };
    writeJson(join(dir, "progress.json"), prog);
    log(`condo：取得を開始（${cities.length}市区町村）`);
  }
  const unlockRun = lock(`condo-${basename(dir)}`);
  if (!unlockRun) {
    log(`condo：${basename(dir)} はほかで実行中のため飛ばした`);
    return false;
  }
  try {
    return runCondo(cfg, dir, prog);
  } finally {
    unlockRun();
  }
}

function runCondo(cfg, dir, prog) {
  const env = cfg.cacheMaxAgeDays ? { CONDO_CACHE_MAX_AGE_DAYS: String(cfg.cacheMaxAgeDays) } : {};
  for (const city of prog.cities) {
    if (prog.finished[city]) continue;
    const pref = Object.keys(PREF_KEY).find((p) => city.startsWith(p));
    // 県の建物一覧（5階以上）がまだなければ作る
    if (!existsSync(join(ROOT, `data/focus/${PREF_KEY[pref]}.json`))) sh("npx", ["tsx", "scripts/focus/area-gaps.ts", `--area=${PREF_KEY[pref]}`]);
    const tsv = join(dir, `${city}.tsv`), js = join(dir, `${city}.json`);
    const ok = sh("node", ["scripts/focus/condo-navi.mjs", PREF_KEY[pref], "5", city], env, tsv) && sh("node", ["scripts/focus/condo-to-research.mjs", tsv, js]);
    prog.finished[city] = ok ? "ok" : "failed";
    writeJson(join(dir, "progress.json"), prog);
    log(`condo：${city} ${ok ? "終了" : "失敗"}`);
    // 県の全市区町村が終わったら、その県の分を点検待ちに回す
    const prefCities = prog.cities.filter((c) => c.startsWith(pref));
    if (prefCities.every((c) => prog.finished[c]) && !prog.enqueued.includes(pref)) {
      const merged = {};
      for (const c of prefCities) {
        for (const [cid, b] of Object.entries(readJson(join(dir, `${c}.json`), {}))) {
          const m = (merged[cid] ??= { name: b.name, relations: [], unknown: [] });
          m.relations.push(...b.relations);
          m.unknown = [...new Set([...m.unknown, ...(b.unknown ?? [])])];
          if (b.memo && !m.memo) m.memo = b.memo;
        }
      }
      const f = join(dir, `${pref}.json`);
      writeJson(f, merged);
      enqueue(`condo-${PREF_KEY[pref]}`, f, basename(dir));
      prog.enqueued.push(pref);
      writeJson(join(dir, "progress.json"), prog);
    }
  }
  prog.done = true;
  writeJson(join(dir, "progress.json"), prog);
  if (!readdirSync(DIRS.condo).some((r) => !readJson(join(DIRS.condo, r, "progress.json"), { done: true }).done)) setLast("condo", { lastOk: new Date().toISOString() });
  log(`condo：すべて終了（失敗 ${Object.values(prog.finished).filter((v) => v === "failed").length}市区町村）`);
  return true;
}

/**
 * 終わっていないマンション取得の回を、県ごとに N 本へ分けて同時に回す（2026-11-21 ユーザー指示「もっと並行処理で」）
 *   node ops/run.mjs split-condo 3
 * 各本は別の回（<元の回>-w1…）になり、それぞれの県が終わるたびに点検待ちへ回る。途中の県の終わった市区町村は引き継ぐ。
 * 元の回が動いていたら先に止める（市区町村の途中で止めても、キャッシュがあるので取り直しは速い）
 */
function splitCondo(n) {
  const src = readdirSync(DIRS.condo).sort().map((r) => join(DIRS.condo, r)).filter((d) => !readJson(join(d, "progress.json"), { done: true }).done);
  for (const d of src) for (const f of [join(STATE, `lock-condo-${basename(d)}`), join(STATE, "lock-condo")]) {
    if (!existsSync(f)) continue;
    try { process.kill(Number(readFileSync(f, "utf8"))); } catch {}
    unlinkSync(f);
  }
  const groups = Array.from({ length: n }, () => ({ cities: [], finished: {}, load: 0, from: [] }));
  for (const d of src) {
    const prog = readJson(join(d, "progress.json"));
    const prefs = [];
    for (const c of prog.cities) { const p = Object.keys(PREF_KEY).find((x) => c.startsWith(x)); if (!prefs.includes(p) && !prog.enqueued.includes(p)) prefs.push(p); }
    for (const p of prefs) {
      const cs = prog.cities.filter((c) => c.startsWith(p));
      const rows = readJson(join(ROOT, `data/focus/${PREF_KEY[p]}.json`), { rows: [] }).rows;
      // 残りの手間の目安：まだの市区町村にある5階以上の建物数（住所の先頭で数えられないので、県全体×まだの割合）
      const load = rows.length * (cs.filter((c) => !prog.finished[c]).length / cs.length) + 1;
      const g = groups.reduce((a, b) => (b.load < a.load ? b : a));
      g.cities.push(...cs);
      for (const c of cs) if (prog.finished[c]) { g.finished[c] = prog.finished[c]; g.from.push([d, c]); }
      g.load += load;
    }
    prog.done = true;
    prog.splitAt = new Date().toISOString();
    writeJson(join(d, "progress.json"), prog);
  }
  const stamp = stampOf();
  groups.filter((g) => g.cities.length).forEach((g, i) => {
    const dir = join(DIRS.condo, `${stamp}-w${i + 1}`);
    mkdirSync(dir, { recursive: true });
    for (const [d, c] of g.from) for (const ext of [".tsv", ".json"]) if (existsSync(join(d, c + ext))) copyFileSync(join(d, c + ext), join(dir, c + ext));
    writeJson(join(dir, "progress.json"), { cities: g.cities, finished: g.finished, enqueued: [], done: false });
    const prefs = [...new Set(g.cities.map((c) => Object.keys(PREF_KEY).find((x) => c.startsWith(x))))];
    log(`condo：${basename(dir)} を起動（${prefs.join("・")}、残り ${g.cities.length - Object.keys(g.finished).length}市区町村）`);
    spawn(process.execPath, [join(ROOT, "ops/run.mjs"), "fetch", "condo", `--run=${basename(dir)}`], { cwd: ROOT, detached: true, stdio: "ignore", windowsHide: true }).unref();
  });
}

// ---------- 反映 ----------
/** 関東の外の40道府県は、その県の結果を反映するときだけ一覧を作り直す（毎回40県分を回すと7分ほど延びるため） */
function areaKeys(name = "") {
  const s = readFileSync(join(ROOT, "scripts/focus/area-gaps.ts"), "utf8");
  const keys = [...s.matchAll(/^\s{2}"?([a-z-]+)"?: \{ label/gm)].map((m) => m[1]);
  const k = Object.keys(PREFS_JAPAN).find((x) => name.startsWith(`condo-${x}-`));
  return k ? [...keys, k] : keys;
}

function approve(name, opts) {
  const rv = join(DIRS.review, name.replace(/\.json$/, ".review.json"));
  if (!existsSync(join(DIRS.queue, name))) throw new Error(`点検待ちにない：${name}`);
  if (!existsSync(rv)) review(name);
  const { data, held } = readJson(rv);
  const drop = new Set((opts.drop ?? "").split(",").filter(Boolean));
  const keep = new Set((opts.keep ?? "").split(",").filter(Boolean));
  const add = {};
  let n = 0;
  for (const [cid, b] of Object.entries(data)) {
    if (drop.has(cid) || (held[cid] && !keep.has(cid))) continue;
    add[cid] = b;
    n += b.relations.length;
  }
  const unlock = lock("approve");
  if (!unlock) throw new Error("ほかで反映中");
  try {
    const f = join(DIRS.out, "approve-" + name);
    writeJson(f, add);
    log(`反映 ${name}：建物 ${Object.keys(add).length}棟・関係 ${n}件（保留のまま ${Object.keys(held).filter((c) => !keep.has(c)).length}棟）`);
    const steps = [
      ["research.json に合流", () => sh("node", ["scripts/focus/merge-research.mjs", f])],
      ["公開データを作り直す", () => sh("npx", ["tsx", "scripts/publish.ts"])],
      ["未調査一覧を更新", () => areaKeys(name).every((a) => sh("npx", ["tsx", "scripts/focus/area-gaps.ts", `--area=${a}`]) || sh("npx", ["tsx", "scripts/focus/area-gaps.ts", `--area=${a}`]))],
      ["テスト", () => sh("npx", ["vitest", "run"]) || sh("npx", ["vitest", "run"])],
      ["ビルド", () => sh("npm", ["run", "build"])],
      // 件数の推移（data/stats/daily.json・docs/データ件数の推移.md）。同じ日は上書きなので、反映のたびに呼んでよい
      ["件数の推移を記録", () => sh("node", ["scripts/stats/daily.mjs"])],
    ];
    for (const [label, fn] of steps) {
      log(`  ${label}`);
      if (!fn()) {
        log(`  ${label}で失敗。research.json と公開データは途中まで更新されている。ログ ${LOG} を見て直すか、git で戻す`);
        return false;
      }
    }
    if (!opts["no-commit"]) {
      sh("git", ["add", ":(glob)data/focus/*.json", ":(glob)data/focus/*.txt", "public/data", "data/stats", "docs/データ件数の推移.md", "data/ingest/osm", "data/reports/national-tiles-stats.json"]);
      const label = CONFIG[name.split("-")[0]]?.label ?? name;
      const msgFile = join(DIRS.out, "commit-msg.txt");
      writeFileSync(msgFile, `定期更新：${label}の結果を反映（${name.replace(/\.json$/, "")}）\n\n建物 ${Object.keys(add).length}棟・関係 ${n}件。点検で保留にした ${Object.keys(held).length - keep.size}棟は入れていない。\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n`);
      if (sh("git", ["commit", "-q", "-F", msgFile])) {
        log("  コミットした");
        // GitHub（origin）があれば送る。失敗しても反映そのものは終わっているので止めない（--no-push で送らない）
        if (!opts["no-push"]) sh("git", ["push", "-q", "origin", "HEAD"]) ? log("  GitHub に送った") : log("  GitHub に送れなかった（ログを見る）");
      } else log("  コミットできなかった（変更なし、または git の設定）");
    }
    renameSync(join(DIRS.queue, name), join(DIRS.done, name));
    log(`反映 ${name}：完了。公開するときは npm run deploy:pages`);
    return true;
  } finally {
    unlock();
  }
}

// ---------- 状態 ----------
function status() {
  const l = lastAll();
  console.log("■ 取得元");
  for (const [k, c] of Object.entries(CONFIG)) {
    const x = l[k] ?? {};
    const next = x.lastOk ? new Date(new Date(x.lastOk).getTime() + c.intervalDays * 86400_000) : null;
    const running = existsSync(join(STATE, `lock-${k}`)) ? "（実行中）" : "";
    console.log(`  ${k.padEnd(8)} ${c.label}${running}\n           前回成功 ${x.lastOk ? fmt(new Date(x.lastOk)) : "なし"}・次回 ${next ? fmt(next) : "次の自動実行で"}（${c.intervalDays}日ごと）${x.lastFail && (!x.lastOk || x.lastFail > x.lastOk) ? `・前回失敗 ${fmt(new Date(x.lastFail))}` : ""}`);
  }
  console.log("\n■ 点検待ち（approve で反映）");
  const qs = readdirSync(DIRS.queue).filter((f) => f.endsWith(".json"));
  if (!qs.length) console.log("  なし");
  for (const f of qs) {
    const r = readJson(join(DIRS.review, f.replace(/\.json$/, ".review.json")));
    console.log(`  ${f}  ${r ? `建物 ${r.buildings}棟・関係 ${r.relations}件・保留 ${Object.keys(r.held).length}棟` : "未点検"}\n    点検結果：ops/state/review/${f.replace(/\.json$/, ".md")}`);
  }
  for (const d of readdirSync(DIRS.condo).sort()) {
    const p = readJson(join(DIRS.condo, d, "progress.json"));
    if (p && !p.done) console.log(`\n■ マンション取得の途中（${d}）：${Object.keys(p.finished).length}/${p.cities.length}市区町村`);
  }
  const db = readJson(RESEARCH).buildings;
  let rel = 0, withRel = 0;
  for (const b of Object.values(db)) {
    rel += (b.relations ?? []).length;
    if ((b.relations ?? []).length) withRel++;
  }
  console.log(`\n■ いまの調査記録：関係のある建物 ${withRel}棟・関係 ${rel}件`);
}

// ---------- 入口 ----------
const [cmd, ...rest] = process.argv.slice(2);
const opts = Object.fromEntries(rest.filter((a) => a.startsWith("--")).map((a) => { const [k, v] = a.slice(2).split("="); return [k, v ?? true]; }));
const pos = rest.filter((a) => !a.startsWith("--"));
try {
  if (cmd === "status" || !cmd) status();
  else if (cmd === "fetch") {
    if (!pos.length) throw new Error(`取得元を指定：${Object.keys(CONFIG).join("・")}`);
    for (const s of pos) fetchSource(s, opts);
  } else if (cmd === "auto") {
    log("自動実行を開始");
    const l = lastAll();
    for (const [k, c] of Object.entries(CONFIG)) {
      const x = l[k] ?? {};
      const unfinishedCondo = k === "condo" && readdirSync(DIRS.condo).some((d) => !readJson(join(DIRS.condo, d, "progress.json"), { done: true }).done);
      const due = !x.lastOk || Date.now() - new Date(x.lastOk).getTime() > c.intervalDays * 86400_000;
      if (due || unfinishedCondo) fetchSource(k);
    }
    log("自動実行を終了。点検待ちは node ops/run.mjs status で確認");
  } else if (cmd === "split-condo") {
    splitCondo(Number(pos[0] ?? 3));
  } else if (cmd === "import") {
    if (pos.length < 2) throw new Error("使い方：import <取得元> <ファイル>");
    enqueue(pos[0], join(ROOT, pos[1]), stampOf()) ?? log("点検待ちに入れるものはなかった");
  } else if (cmd === "review") {
    for (const f of pos.length ? pos : readdirSync(DIRS.queue).filter((f) => f.endsWith(".json"))) review(f);
  } else if (cmd === "approve") {
    if (!pos[0]) throw new Error("点検待ちファイル名を指定（node ops/run.mjs status で一覧）");
    approve(pos[0], opts);
  } else throw new Error(`不明なコマンド：${cmd}`);
} catch (e) {
  log(`エラー：${e.message}`);
  process.exitCode = 1;
}
