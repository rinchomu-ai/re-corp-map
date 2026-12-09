/**
 * ゼネコン施工実績のうち地図の建物に付けられなかったものを、Yahoo!の地域検索（YOLP ローカルサーチ）で
 * 「物件名＋都道府県」で探し、見つかった地点の座標を保存する（office-gc.mjs の照合がこの座標を使う）
 *   node scripts/focus/office-gc-yahoo.mjs [件数=100]
 *
 * - アプリケーションID は ../re-corp-map-work/office-gc/yahoo-appid.txt（ユーザーが置く。リポジトリの外）
 * - 対象は ../re-corp-map-work/office-gc/unmatched2.json（office-gc.mjs match の出力）のうち、
 *   「（仮称）」「〇〇計画」「〇〇新築工事」など工事名のままの実績を除いたもの
 * - アクセスは1.1秒以上空ける。結果は1件ずつ保存し、続きから再開できる
 * - 返ってきた地点名が物件名と80%以上一致するものだけを住所候補として採用する
 * 出力: ../re-corp-map-work/office-gc/yahoo-hits.json  { "<都道府県>|<正規化した物件名>": { lng, lat, name, address, query } }
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const DIR = join(ROOT, "..", "re-corp-map-work", "office-gc");
const N = Number(process.argv[2] ?? 100);
const SOURCE = process.argv[3] ?? ""; // 任意: 住所欄が空の公式一覧データを取得キーで指定
const idFile = join(DIR, "yahoo-appid.txt");
if (!existsSync(idFile)) { console.error("アプリケーションIDがありません:", idFile); process.exit(1); }
const APPID = readFileSync(idFile, "utf8").trim();
if (!APPID) { console.error("アプリケーションIDのファイルが空です（Client ID を1行で貼り付けて保存してください）:", idFile); process.exit(1); }
const PREFS = ["北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県", "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県", "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県", "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県", "鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"];
const norm = (s) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[(（]仮称[)）]|仮称/g, "").replace(/[(（][^)）]*[)）]/g, "").replace(/(新築|建替|改修|増築)?(工事|計画|プロジェクト)$/g, "").replace(/株式会社|\(株\)/g, "").replace(/[\s・･\-ー－―‐_.,、。'’"“”&＆!！:：/／]/g, "");
const lcs = (a, b) => { let best = 0; for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) { let k = 0; while (a[i + k] && a[i + k] === b[j + k]) k++; if (k > best) best = k; } return best; };
const BAD = /仮称|計画|プロジェクト|新築工事|建設工事|整備事業|整備工事|改築工事|その他工事|建築工事|工事$/;

const outFile = join(DIR, "yahoo-hits.json");
const triedFile = join(DIR, "yahoo-tried.json");
const hits = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf8")) : {};
const tried = new Set(existsSync(triedFile) ? JSON.parse(readFileSync(triedFile, "utf8")) : []);
// YAHOO_INPUT（2026-11-25 追加）：[{title, pref}] の JSON を渡すと、unmatched2.json の代わりにそれを検索する
const unmatched = process.env.YAHOO_INPUT ? JSON.parse(readFileSync(process.env.YAHOO_INPUT, "utf8")) : SOURCE
  ? (JSON.parse(readFileSync(join(DIR, "works.json"), "utf8"))[SOURCE]?.csvItems ?? JSON.parse(readFileSync(join(DIR, "works.json"), "utf8"))[SOURCE]?.items ?? [])
  : JSON.parse(readFileSync(join(DIR, "unmatched2.json"), "utf8"));
const todo = [];
const seen = new Set();
for (const it of unmatched) {
  const n = norm(it.title);
  const key = `${it.pref}|${n}`;
  // YAHOO_RELAX=1（2026-11-25 追加）：工事名は末尾の「新築工事」などを外した名前（norm 済み）で検索する。計画・プロジェクト名は今まで通り飛ばす
  const relaxOk = process.env.YAHOO_RELAX === "1" && !/計画|プロジェクト|仮称|その他工事|整備事業/.test(it.title) && n.length >= 4;
  if ((BAD.test(it.title) && !relaxOk) || n.length < 4 || (it.pref && !PREFS.includes(it.pref)) || (SOURCE && it.loc) || tried.has(key) || seen.has(key)) continue;
  seen.add(key);
  todo.push({ key, title: it.title.replace(/[(（](東京都|北海道|[^）)]{2,3}[府県])[）)]\s*$/, "").trim(), pref: it.pref });
}
console.error("検索にかける残り", todo.length, "今回", Math.min(N, todo.length));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let found = 0, done = 0;
// 検索する言葉を整える（「株式会社」「（株）」を外し、「／」は区切りに、「本社ビル」「新工場」「社屋」などを短く）。
// 見つからなければ言い換えてもう一度だけ検索する
const queries = (title) => {
  const a = title.normalize("NFKC").replace(/株式会社|\(株\)|㈱|有限会社/g, " ").replace(/[／/・]/g, " ").replace(/[（(][^）)]*[）)]/g, " ").replace(/\s+/g, " ").trim();
  const b = a.replace(/(新)?(本社ビル|本社社屋|新社屋|社屋|本館|新本館|新館|棟)$/, (m) => (/本社/.test(m) ? "本社" : "")).replace(/新(工場|事務所|本社|営業所|倉庫)/, "$1").trim();
  // 工事名の末尾（「新築工事」「建設工事」など）を外した言い方も試す
  const c = b.replace(/(新築|改築|増築|建設|建替え?|改修|耐震改修|大規模改修|増改築|移転新築|整備)?(主体)?工事$/, "").replace(/(新築|増築|改築)$/, "").trim();
  return [...new Set([a, b, c].filter((q) => q.length >= 3))];
};
// 同時に進める件数（YAHOO_CONCURRENCY、既定1）。全体の呼び出し間隔は 1100ms ÷ 件数。
// 拒否（HTTP 403/429/5xx）が出たら間隔を2倍に広げる（最大 1100ms）
const CONC = Math.max(1, Number(process.env.YAHOO_CONCURRENCY ?? 1));
let gap = 1100 / CONC, nextAt = 0;
const slotWait = async () => { const now = Date.now(); const at = Math.max(now, nextAt); nextAt = at + gap; if (at > now) await sleep(at - now); };
const queue = todo.slice(0, N);
async function worker() { for (;;) { const t = queue.shift(); if (!t) return; await one(t); } }
async function one(t) {
  const qn = norm(t.title);
  let best = null, ok = false;
  for (const q of queries(t.title)) {
    const area = t.pref ? `&ac=${String(PREFS.indexOf(t.pref) + 1).padStart(2, "0")}` : "";
    const url = `https://map.yahooapis.jp/search/local/V1/localSearch?appid=${encodeURIComponent(APPID)}&output=json&results=5${area}&query=${encodeURIComponent(q)}`;
    await slotWait();
    let j = null;
    try { const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (!r.ok && (r.status === 403 || r.status === 429 || r.status >= 500)) { gap = Math.min(1100, gap * 2); console.error("HTTP", r.status, "間隔を", Math.round(gap), "ms に広げる"); } j = r.ok ? await r.json() : (console.error("HTTP", r.status), null); } catch (e) { console.error("ERR", String(e).slice(0, 60)); }
    if (!j) continue;
    ok = true;
    best = (j.Feature ?? []).map((f) => ({ f, l: lcs(qn, norm(f.Name)) })).filter((x) => x.l >= 0.8 * Math.min(qn.length, norm(x.f.Name).length) && x.l >= 4).sort((a, b) => b.l - a.l)[0];
    if (best) break;
  }
  done++;
  if (!ok) return;
  tried.add(t.key);
  if (best) {
    const [lng, lat] = best.f.Geometry.Coordinates.split(",").map(Number);
    hits[t.key] = { lng, lat, name: best.f.Name, address: best.f.Property?.Address ?? "", query: t.title };
    found++;
  }
  if (done % 20 === 0) { writeFileSync(outFile, JSON.stringify(hits, null, 1)); writeFileSync(triedFile, JSON.stringify([...tried])); }
}
await Promise.all(Array.from({ length: CONC }, worker));
writeFileSync(outFile, JSON.stringify(hits, null, 1));
writeFileSync(triedFile, JSON.stringify([...tried]));
console.log({ 調べた: done, 見つかった: found, 累計: Object.keys(hits).length });
