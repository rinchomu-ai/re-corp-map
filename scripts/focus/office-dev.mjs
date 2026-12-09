/**
 * 【不動産会社版】office-gc.mjs（ゼネコンの施工実績）を写して、不動産会社の公式サイトの実績・物件一覧から
 * 建物名・所在地・竣工年・設計・施工を取り、地図の建物に対応づける（2026-11-25 作成）
 *   node scripts/focus/office-dev.mjs [fetch|match|all] [crawl:<ホスト>,...]
 *   対象の会社: data/focus/dev-sources.json（環境変数 DEV_SOURCES で変更可）。[会社名, ホスト, 入口URL?, オプション?]
 *   役割: 読んだ会社 → 開発・事業主（developer）、ページの施工欄 → 施工会社、設計欄 → 設計
 *   出力: data/focus/pending/office-dev.json、デスクトップの __dev_*.csv、作業フォルダ ../re-corp-map-work/office-dev/
 *   以下はもとの office-gc.mjs の説明（ゼネコンを不動産会社に読み替える）
 *
 * ゼネコン各社の公式サイトの施工実績から、全国の建築用途全般の情報を取り、地図の建物に対応づける
 *   node scripts/focus/office-gc.mjs [fetch|match|all]（省略時 all）[会社キー,...]
 *   定期更新（ops/run.mjs）からは `node scripts/focus/office-gc.mjs all`。環境変数:
 *     OFFICE_GC_OUT          出力先（既定 data/focus/pending/office-gc2.json。相対ならリポジトリ基準、絶対パスも可）
 *     RCM_CACHE_MAX_AGE_DAYS 指定したときだけ、それより古い一覧ページ・一覧JSONを取り直す（詳細ページ・国土地理院は期限なし）。未指定は無期限
 *     NAME_INDEX_FILE        全国の建物名索引（既定 ../re-corp-map-work/out/osm-name-index.json。無ければ関東の行だけで照合）
 *
 * 出典は各社自身の実績ページだけ（施工会社はその会社のページが出典）。ポータル・有料データは使わない。
 * アクセス: 会社（ホスト）ごとに順番に、1.5秒以上空ける。竹中工務店は robots.txt の Crawl-delay: 10 に従い10秒。
 *   robots.txt で禁止されたパスは読まない（2026-11-16 確認。各社とも実績ページは禁止されていない）。
 *   利用規約は「コンテンツの複製・転載の禁止」で、自動取得そのものの禁止は無い。本文や写真は保存・転載せず、
 *   事実（物件名・施工会社・発注者・竣工年）と出典URLだけを使う。
 * 中間ファイル: ..\re-corp-map-work\office-gc\（cache\<ホスト名>=会社ごとに取得したページ、works.json=実績の一覧、status.json=進み具合、unmatched.json=対応できなかった実績）
 * 出力: data/focus/pending/office-gc2.json（環境変数 OFFICE_GC_OUT で変更可。scripts/focus/merge-research.mjs で research.json に合流できる形。自動では合流しない）
 *   前回分（data/focus/pending/office-gc.json）と research.json に既にある関係・同じ出典URLのメモは出さない。
 *   前回分のうち今回の判定で改修・竣工年不一致になったものは ..\re-corp-map-work\office-gc\suspects.json に書く
 * 建築用途はオフィス・ホテル・住宅・商業・工場・学校・医療福祉などを広く対象とする。土木インフラは別扱い。
 *   工事種別は題名に加えて「概要」「工事種別」などの欄も見る。種別の明記がなく建物の竣工年（research.json）と4年以上ずれるものはメモ止まり。
 *   名前で見つからないものは、番地まである所在地の70m以内の建物を名前の一部一致で拾う（棟名が違うものは除く）
 *
 * 対応づけ:
 *  - 実績の都県から data/focus/<エリア>.json（tokyo/kanagawa/saitama/chiba/ibaraki/tochigi/gunma）を選ぶ
 *  - 名前を正規化して（全角半角・空白・記号・（仮称）・新築工事 などを除く）一致する建物、または長い方の8割以上を占めて含む建物を候補にする
 *  - 実績の所在地（区市町村まで、番地まであればそれも）を国土地理院の住所検索で座標にし、遠すぎる候補は外す
 *  - 名前が一致したものだけ relations に入れる。名前の一部だけ一致など確かめきれないものは memo に残す
 *  - 増築・改修・内装・耐震などの工事は新築の施工会社として扱わず、memo に工事の種類を書く
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, copyFileSync, utimesSync, readdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { createHash } from "node:crypto";
import { inferBrandCompany } from "./name-brand-hints.mjs";

const [modeArg = "all", onlyArg] = process.argv.slice(2);
const ONLY = onlyArg ? new Set(onlyArg.split(",")) : null;
const ROOT = join(import.meta.dirname, "..", "..");
// 取得したページと中間ファイルは、一時フォルダではなく消えない作業フォルダに置く（2026-11-20 ユーザー指示「会社ごとにページ保持」）
//   既定 ../re-corp-map-work/office-gc/（OFFICE_GC_DIR で変更可）。ページは cache/<サイトのホスト名>/<URLのsha1>.html（＝会社ごと）
//   以前の一時フォルダ（%TEMP%\office-gc\cache）にあるページは、見つかったら新しい場所へ写して使う
const TMP = resolve(process.env.OFFICE_GC_DIR ?? join(ROOT, "..", "re-corp-map-work", "office-dev"));
const CSV_OUT = resolve(process.env.OFFICE_GC_CSV_DIR ?? join(process.env.USERPROFILE ?? ROOT, "Desktop"));
const CACHE = join(TMP, "cache");
const OLD_CACHE = join(process.env.TEMP ?? "/tmp", "office-gc", "cache");
mkdirSync(CACHE, { recursive: true });
const UA = "re-corp-map-research/0.1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STATUS = join(TMP, "status.json");
const status = {};
const writeStatus = () => writeFileSync(STATUS, JSON.stringify({ ...status, updatedAt: new Date().toISOString() }, null, 1));

// ---- 取得（ホストごとに間隔を守る。キャッシュは調査時と同じ sha1 名） ----
const lastAt = {};
const deadHost = {};
const WAIT = { "www.takenaka.co.jp": 10_000, "msearch.gsi.go.jp": 1_000, "mreversegeocoder.gsi.go.jp": 1_000 };
// キャッシュの期限（定期更新用）。RCM_CACHE_MAX_AGE_DAYS が指定されたときだけ、それより古い「更新されうるページ」
// （実績の一覧・一覧JSON）を取り直す。実績ごとの詳細ページと国土地理院の住所検索は変わりにくいので期限なし。未指定なら全部無期限
const MAX_AGE_MS = Number(process.env.RCM_CACHE_MAX_AGE_DAYS) > 0 ? Number(process.env.RCM_CACHE_MAX_AGE_DAYS) * 86_400_000 : null;
const STABLE_HOSTS = /(^|\.)gsi\.go\.jp$/;
async function get(url, { detail = false } = {}) {
  const host0 = new URL(url).host;
  const name = createHash("sha1").update(url).digest("hex") + ".html";
  mkdirSync(join(CACHE, host0), { recursive: true });
  const f = join(CACHE, host0, name);
  const old = join(OLD_CACHE, name);
  if (!existsSync(f) && existsSync(old)) { copyFileSync(old, f); utimesSync(f, statSync(old).atime, statSync(old).mtime); }
  const expired = MAX_AGE_MS && !detail && !STABLE_HOSTS.test(host0) && existsSync(f) && Date.now() - statSync(f).mtimeMs > MAX_AGE_MS;
  // 石黒建設の画像ギャラリーは文字コードの取り違えた古いキャッシュがあるため、毎回公式ページを取り直す。
  const refetchUtf8 = host0 === "www.ishigurokensetsu.co.jp";
  if (existsSync(f) && !expired && !refetchUtf8) return readFileSync(f, "utf8");
  const host = new URL(url).host;
  const wait = WAIT[host] ?? 1_500;
  for (;;) {
    const d = (lastAt[host] ?? 0) + wait - Date.now();
    if (d <= 0) break;
    await sleep(d);
  }
  lastAt[host] = Date.now();
  let t = "";
  // つながらないサイトは2回失敗したらその回は読みに行かない（大量の時間切れで処理が落ちるのを防ぐ）
  if ((deadHost[host] ?? 0) >= 2) return expired ? readFileSync(f, "utf8") : "";
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 30_000);
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: ac.signal });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      const ct = res.headers.get("content-type") ?? "";
      t = buf.toString("utf8");
      if (/shift_jis|sjis/i.test(ct) || /charset=["']?(shift_jis|sjis)/i.test(t.slice(0, 2000))) t = new TextDecoder("shift_jis").decode(buf);
    } else console.error("HTTP", res.status, url);
  } catch (e) {
    console.error("ERR", url, String(e).slice(0, 80));
    deadHost[host] = (deadHost[host] ?? 0) + 1;
    return expired ? readFileSync(f, "utf8") : ""; // 取り直しに失敗したら古いキャッシュを使う
  } finally {
    clearTimeout(timer);
  }
  if (expired && !t) return readFileSync(f, "utf8");
  writeFileSync(f, t);
  return t;
}
const getJson = async (url) => {
  try {
    return JSON.parse((await get(url)) || "null");
  } catch {
    return null;
  }
};

// ---- HTML から項目を読む ----
const ent = (s) =>
  s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d));
const txt = (h) => ent(h.replace(/<br\s*\/?>/gi, "／").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const lines = (h) =>
  ent(h.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>/gi, "／").replace(/<[^>]*>/g, "\n"))
    .split("\n").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
const LABELS = {
  client: /^(発注者|発注|発注者名|発注元|建築主|事業主|施主|事業者|発注者・事業主)$/,
  operator: /^(運営|運営者|運営会社|施設運営者|管理者)$/,
  design: /^(設計|設計・監理|設計監理|設計者|基本設計|実施設計|デザイン)$/,
  builder: /^(施工|施工者|施工会社|設計施工|設計・施工|施工者名)$/,
  loc: /^(所在地|所在|場所|建設地|住所|工事場所|建設場所|施工地|施工場所)$/,
  done: /^(竣工|竣工年月|竣工年|完成|完成年|完成年月|竣工年月日)$/,
  period: /^(工期)$/,
  scale: /^(工事概要|構造・規模|構造／規模|構造\/規模|規模|階数|構造|構造・階数)$/,
  area: /^(延床面積|延べ床面積|延べ面積)(?:\(㎡\)|（㎡）|㎡)?$/,
  use: /^(用途|施設用途|主要用途|建物用途)$/,
  pname: /^(名称|物件名|建物名|施設名|工事名称)$/,
  kind: /^(概要|工事概要|工事種別|工事内容|工事区分|種別|工種|工事名|工事件名)$/,
};
function fields(html) {
  const f = {};
  const put = (k, v) => {
    k = k.replace(/[／\/]\s*[A-Za-z].*$/, "").replace(/[\s：:]/g, ""); // 「発注者／Client」
    for (const [key, re] of Object.entries(LABELS)) if (re.test(k) && v && !f[key]) f[key] = v.slice(0, 300);
    if (k === "設計施工" && v && !f.builder) f.builder = v;
    if (/^設計[・･]?施工$/.test(k) && v) f.designBuild = true; // 欄名が「設計施工」＝施工会社が設計も担当
  };
  const body = html.replace(/<(script|style|noscript|header|nav|footer)[\s\S]*?<\/\1>/gi, "");
  for (const m of body.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/gi)) put(txt(m[1]), txt(m[2]));
  for (const m of body.matchAll(/<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/gi)) put(txt(m[1]), txt(m[2]));
  // 表になっていないページは「見出しの次の行」を値として読む
  const L = lines(body);
  for (let i = 0; i < L.length - 1; i++) {
    const k = L[i].replace(/[／\/]\s*[A-Za-z].*$/, "").replace(/[\s：:]/g, "");
    if (k.length <= 8) put(k, L[i + 1]);
    const m = L[i].match(/^(発注者|建築主|事業主|設計|施工|所在地|竣工)[：:]\s*(.+)$/);
    if (m) put(m[1], m[2]);
  }
  f.title = txt(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "") || txt(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  f.text = L.join("\n");
  return f;
}

// ---- 会社ごとの一覧 ----
const KANTO = ["東京都", "神奈川県", "埼玉県", "千葉県", "茨城県", "栃木県", "群馬県"];
const PREF_AREA = { 東京都: "tokyo", 神奈川県: "kanagawa", 埼玉県: "saitama", 千葉県: "chiba", 茨城県: "ibaraki", 栃木県: "tochigi", 群馬県: "gunma" };
// 2026-11-17 全国に拡大（ユーザー指示）。都道府県コード順
const PREFS = ["北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県", "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県", "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県", "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県", "鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"];
const BIGCITY = { 札幌: "北海道", 函館: "北海道", 旭川: "北海道", 仙台: "宮城県", 新潟: "新潟県", 金沢: "石川県", 静岡: "静岡県", 浜松: "静岡県", 名古屋: "愛知県", 豊田: "愛知県", 四日市: "三重県", 大阪: "大阪府", 堺: "大阪府", 京都市: "京都府", 神戸: "兵庫県", 姫路: "兵庫県", 尼崎: "兵庫県", 岡山: "岡山県", 広島: "広島県", 北九州: "福岡県", 福岡市: "福岡県", 博多: "福岡県", 熊本: "熊本県", 那覇: "沖縄県" };
const prefOf = (s) => {
  s = (s ?? "").normalize("NFKC");
  for (const p of PREFS) if (s.includes(p)) return p;
  if (/^東京/.test(s)) return "東京都";
  for (const p of PREFS) if (p.length > 2 && s.startsWith(p.replace(/[都府県]$/, "")) && !(p === "京都府" && /^東京/.test(s))) return p;
  for (const [c, p] of Object.entries(BIGCITY)) if (s.includes(c)) return p;
  if (/^([^\s]+区$)/.test(s) && !/大阪|名古屋|福岡|札幌|京都|神戸|仙台|広島|北九州|堺|岡山|熊本|静岡|浜松|新潟/.test(s)) return /区/.test(s) && !/東京/.test(s) ? null : "東京都";
  if (/横浜|川崎|相模原|藤沢|鎌倉|横須賀|厚木|海老名|大和市/.test(s)) return "神奈川県";
  if (/さいたま|川口|川越|所沢|越谷|草加|春日部|熊谷/.test(s)) return "埼玉県";
  if (/千葉市|船橋|柏|市川|松戸|幕張|浦安|成田|習志野/.test(s)) return "千葉県";
  if (/水戸|つくば|日立|土浦/.test(s)) return "茨城県";
  if (/宇都宮|小山/.test(s)) return "栃木県";
  if (/前橋|高崎|太田/.test(s)) return "群馬県";
  return null;
};
const abs = (base, u) => new URL(u, base).href;

// 土木（橋・ダム・道路・トンネル・河川・港湾・上下水道・造成・発電など）。建築はこれ以外を全部取る（2026-11-21 ユーザー指示）
// 建設会社の一覧（ウィキペディア）に入っているが、建物を建てる元請ではない会社（電気・空調設備、屋根・膜、PC・鉄骨・橋、道路、設計など）
const NOT_GC = /^(トーエネック|きんでん|関電工|九電工|ユアテック|朝日工業社|大気社|ダイダン|大成温調|菱機工業|高砂熱学工業|三機工業|新日本空調|三晃金属工業|太陽工業|高田機工|コーアツ工業|富士ピー・エス|フソウ|トリスミ集成材|四国通建|RANTEC|イブリアスコン|大成ロテック|大阪テクノクラート|不動テトラ)/;
const CIVIL = /(インフラ|土木|橋梁|^橋|ダム|道路|トンネル|シールド|河川|砂防|護岸|堤防|港湾|海岸|空港施設|^空港|上下水道|上水道|下水道|造成|土工|区画整理|発電|エネルギー|プラント|ライフライン|処理場|資源循環|災害復旧|維持・更新|環境整備|街づくり|dam|tunnel|bridge|road|railroad|railway|river|water|harbor|airport|creation|energy|agriculture|land_reclamation|ground|structure|shield|civil)/i;
const GC = {
  kajima: {
    name: "鹿島建設",
    async list() {
      const a = (await getJson("https://www.kajima.co.jp/data/project/n_project_list_cms.json")) ?? [];
      // 同じ物件が実績ページ（/project/detail/YYYYMM…）と旧作品ページ（kd###.html）の2つに載っていることがあるので、名前で1つにする
      const seen = new Set();
      const b = a.filter((x) => !CIVIL.test(x.category_use ?? "")).sort((x, y) => /\/kd\d+\.html$/.test(x.url) - /\/kd\d+\.html$/.test(y.url)).filter((x) => { const n = x.name.normalize("NFKC").replace(/\s/g, ""); return seen.has(n) ? false : (seen.add(n), true); });
      return { total: a.length, items: b.map((x) => ({ title: x.name, url: abs("https://www.kajima.co.jp/", x.url), pref: prefOf(x.category_area + " " + x.location), use: x.category_use, year: x.completion_date, tag: x.category_sort })) };
    },
  },
  obayashi: {
    name: "大林組",
    async list() {
      const a = (await getJson("https://www.obayashi.co.jp/works/api/entry_list.json"))?.entries ?? [];
      return { total: a.length, items: a.filter((x) => !x.works_category.length || x.works_category.some((c) => c.parent?.id !== "19")).map((x) => ({ title: x.title, url: abs("https://www.obayashi.co.jp/", x.page_url), pref: prefOf(x.location), loc: x.location, use: x.works_category.map((c) => c.item?.label).join(","), year: x.completion_year })) };
    },
  },
  taisei: {
    name: "大成建設",
    async list() {
      const a = (await getJson("https://www.taisei.co.jp/works/json/search.json")) ?? [];
      return { total: a.length, items: a.filter((x) => x.architecture_categories && !x.civil_work_categories).map((x) => ({ title: x.title, url: abs("https://www.taisei.co.jp/", x.url), pref: prefOf(x.location), loc: x.location, use: x.architecture_categories, year: x.completion, tag: [x.icon, x.theme_categories].filter(Boolean).join(",") })) };
    },
  },
  shimizu: {
    name: "清水建設",
    async list() {
      const items = [];
      let pages = 1, total = null;
      const top = await get("https://www.shimz.co.jp/works/");
      total = Number(top.match(/name="resultCount" value="(\d+)"/)?.[1]) || null;
      for (const u of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) for (let p = 1, pages = 1; p <= pages; p++) {
        const h = await get(`https://www.shimz.co.jp/works/result.html?facilityUsage=${u}${p > 1 ? `&page=${p}` : ""}`);
        for (const m of h.matchAll(/page=(\d+)#Result/g)) pages = Math.max(pages, +m[1]);
        for (const m of h.matchAll(/<a[^>]+href="(\/works\/[a-z]{2}_[^"]+\.html)"[^>]*>([\s\S]*?)<\/a>/g)) {
          const L = lines(m[2]);
          const cat = L.find((s) => /^(建築|土木)\//.test(s)) ?? "";
          if (!cat) continue;
          items.push({ title: L.find((s) => !/^(建築|土木)\//.test(s) && !/^\d{4}年$/.test(s)) ?? "", url: abs("https://www.shimz.co.jp/", m[1]), pref: prefOf(cat.split("/").pop()), use: cat, year: L.find((s) => /^\d{4}年$/.test(s)) });
        }
      }
      return { total, items: dedupe(items) };
    },
  },
  takenaka: {
    name: "竹中工務店",
    async list() {
      const T = "https://www.takenaka.co.jp";
      const ids = (h) => new Set([...h.matchAll(/href="(?:https:\/\/www\.takenaka\.co\.jp)?\/majorworks\/(\d+)\.html"/g)].map((m) => m[1]));
      let office = "";
      for (const pp of ["office", "commercia", "hotel", "housing", "medical", "education", "museum", "industrial", "traditional"]) office += await get(T + `/majorworks/purpose/${pp}/index.html`);
      const names = {};
      for (const m of office.matchAll(/href="\/majorworks\/(\d+)\.html">([\s\S]*?)<\/a>/g)) names[m[1]] = lines(m[2]).filter((s) => s !== "設計関与").pop();
      const tokyo = ids(await get(T + "/majorworks/area/tokyo23/index.html"));
      const kanto = ids(await get(T + "/majorworks/area/kanto/index.html"));
      const all = ids(await get(T + "/majorworks/index.html"));
      // 「改修・再生プロジェクト」の一覧に載っている作品は改修工事として扱う
      const renewal = ids(await get(T + "/majorworks/renewal/index.html"));
      const o = [...ids(office)];
      return { total: null, totalNote: "全件数の表示なし", items: o.map((id) => ({ title: names[id] ?? "", url: `${T}/majorworks/${id}.html`, pref: tokyo.has(id) ? "東京都" : kanto.has(id) ? "関東" : "関東外", use: "オフィス", tag: renewal.has(id) ? "改修・再生" : "" })) };
    },
  },
  toda: {
    name: "戸田建設",
    async list() {
      const a = (await getJson("https://www.toda.co.jp/assets/scripts/json/works.json"))?.data ?? [];
      return { total: a.length, items: a.filter((x) => !CIVIL.test(x.category ?? "")).map((x) => ({ title: x.title, url: abs("https://www.toda.co.jp/", x.url), pref: prefOf(x.area), loc: (x.area ?? "") + (x.location ?? ""), use: x.category, year: x.date, tag: x.design_and_construction === "1" ? "設計施工" : "" })) };
    },
  },
  maeda: {
    name: "前田建設工業",
    async list() {
      let h = "";
      for (const t of [300, 301, 302, 304, 305, 306, 307, 308, 309, 310]) h += await get(`https://www.maeda.co.jp/works/tags/${t}.html`);
      const items = [];
      for (const m of h.matchAll(/<a href="(\/works\/\d{4}\/\d{2}\/\d{2}\/\d+\.html)">([\s\S]*?)<\/a>/g)) items.push({ title: lines(m[2]).pop() ?? "", url: abs("https://www.maeda.co.jp/", m[1]), pref: undefined, use: "オフィス" });
      return { total: null, items: dedupe(items) };
    },
  },
  arsocia: {
    name: "アルソシア建設（旧 三井住友建設）",
    company: "アルソシア建設",
    async list() {
      const items = [];
      let pages = 1, total = null;
      for (const fac of ["office-building", "business-space", "jyutaku", "medical-welfare", "lodging-facility", "production-architecture", "amusement", "research-facility", "education-culture", "muturtyu", "cultural-facility", "other"]) for (let p = 1, pages = 1; p <= pages; p++) {
        const j = await getJson(`https://www.arsocia.co.jp/works/search/api.php?facility=${fac}&p=${p}`);
        if (!j) break;
        pages = j.count?.pages?.all ?? 1;
        for (const x of j.result ?? []) items.push({ title: x.title, url: abs("https://www.arsocia.co.jp/", x.permalink), pref: prefOf(x.place), loc: x.place, use: x.categories, year: `${x.year}年${x.month ? +x.month + "月" : ""}`, client: x.client });
      }
      const all = await getJson("https://www.arsocia.co.jp/works/search/api.php?p=1");
      total = all?.count?.items?.all ?? null;
      return { total, items: dedupe(items) };
    },
  },
  kumagai: {
    name: "熊谷組",
    async list() {
      const a = (await getJson("https://www.kumagaigumi.co.jp/works/json/list.json"))?.data ?? [];
      return { total: a.length, items: a.filter((x) => (x.purpose_category ?? []).some((p) => !CIVIL.test(p.basename) && !/tunnel|railway|water-and-sewerage|road-bridge|environment|airport-marine-port|dam|civil-engineering/.test(p.basename))).map((x) => ({ title: x.title, url: abs("https://www.kumagaigumi.co.jp/", x.url), pref: prefOf(x.area_category?.prefecture?.name), loc: x.area_category?.prefecture?.name, use: x.purpose_category.map((p) => p.name).join(","), year: x.year?.slice(0, 4), tag: x.purpose_category.some((p) => p.basename === "renewal") ? "リニューアル" : "" })) };
    },
  },
  nishimatsu: {
    name: "西松建設",
    async list() {
      const a = (await getJson("https://www.nishimatsu.co.jp/ourworks/json/ourworks.json")) ?? [];
      return { total: a.length, items: a.filter((x) => !CIVIL.test(x.facility_basename ?? "") && !/environment|railroad/.test(x.facility_basename ?? "")).map((x) => ({ title: x.name, url: abs("https://www.nishimatsu.co.jp/", x.link_url), pref: prefOf(x.area), loc: x.area, use: x.type, year: x.completed_year })) };
    },
  },
  ando: {
    name: "安藤ハザマ",
    async list() {
      const j = await getJson("https://www.ad-hzm.co.jp/works/pages.json");
      const a = Array.isArray(j) ? j : Object.values(j ?? {}).find(Array.isArray) ?? [];
      return { total: a.length, items: a.filter((x) => (x.work_list ?? []).some((w) => !CIVIL.test(w.basename) && !/environment/.test(w.basename))).map((x) => ({ title: x.title, url: abs("https://www.ad-hzm.co.jp/", x.url), pref: (x.place_list ?? []).some((p) => p.basename === "knt") ? undefined : "関東外", use: x.work_list.map((w) => w.title).join(","), year: x.work_year, tag: (x.tag_list ?? []).map((t) => t.title).join(",") })) };
    },
  },
  tokyu: {
    name: "東急建設",
    async list() {
      const j = await getJson("https://www.tokyu-cnst.co.jp/works/data/entries.json");
      const a = Array.isArray(j) ? j : Object.values(j ?? {}).find(Array.isArray) ?? [];
      return { total: a.length, items: a.filter((x) => !CIVIL.test(x.description.split(",")[0] ?? "") && !/^(鉄道)/.test(x.description)).map((x) => { const d = x.description.split(","); return { title: x.title, url: x.url, pref: prefOf(d[2]), loc: d[2], use: d[0], year: d[3], kw: x.keyword }; }) };
    },
  },
  fujita: {
    name: "フジタ",
    async list() {
      const items = [];
      // 検索結果は40件ずつ（続きは画面の操作で読む）なので、都道府県ごとに分けて読む（ibaragi はサイトの綴り）
      const FA = "hokkaido aomori iwate miyagi akita yamagata fukushima ibaragi tochigi gunma saitama chiba tokyo kanagawa niigata toyama ishikawa fukui yamanashi nagano gifu shizuoka aichi mie shiga kyoto osaka hyogo nara wakayama tottori shimane okayama hiroshima yamaguchi tokushima kagawa ehime kochi fukuoka saga nagasaki kumamoto oita miyazaki kagoshima okinawa".split(" ");
      for (const use of ["office", "commercial", "logistics", "production", "residential", "hotel", "medical", "education", "leisure"]) for (const [a, pref] of FA.map((a, i) => [a, PREFS[i]])) {
        const h = await get(`https://www.fujita.co.jp/works/search/?use=${use}&area=${a}`);
        for (const m of h.matchAll(/<a[^>]+href="(\/works\/\d+\/)"[^>]*>([\s\S]*?)<\/a>/g)) {
          const L = lines(m[2]);
          if (!L.length) continue;
          items.push({ title: L.find((s) => !/^\d{4}年|^【|^(東京都|神奈川県|埼玉県|千葉県|茨城県|栃木県|群馬県)/.test(s) && s.length > 1) ?? L[0], url: abs("https://www.fujita.co.jp/", m[1]), pref, use });
        }
      }
      const off = await get("https://www.fujita.co.jp/works/search/?use=office");
      const all = await get("https://www.fujita.co.jp/works/search/");
      const n = (h) => Number(txt(h).match(/(\d+)件/)?.[1]) || null;
      return { total: n(all), officeAll: n(off), items: dedupe(items) };
    },
  },
  tekken: {
    name: "鉄建建設",
    async list() {
      const h = await get("https://www.tekken.co.jp/works/");
      const items = [];
      let total = 0;
      for (const m of h.matchAll(/<li class="([^"]*)">\s*<a href="(https:\/\/www\.tekken\.co\.jp\/works\/\d+\.html)">([\s\S]*?)<\/a>/g)) {
        total++;
        const label = m[3].match(/class="label">([^<]*)/)?.[1] ?? "";
        if (!/【国内】/.test(label) || /(トンネル|橋梁|造成|災害復旧|維持・更新|ダム|河川|耐震補強)/.test(label)) continue;
        items.push({ title: txt(m[3].match(/<figcaption>([\s\S]*?)<\/figcaption>/)?.[1] ?? ""), url: m[2], pref: undefined, use: label });
      }
      return { total, items };
    },
  },
  okumura: {
    name: "奥村組",
    async list() {
      const h = await get("https://www.okumuragumi.co.jp/works/list.html?cate=office?parent=architecture");
      // このページに建築・土木の全実績が class 付きで並ぶ（office / commercial で用途を見分ける）
      const all = [...h.matchAll(/<li class="([^"]*)">\s*<a href="([^"]+)">([\s\S]*?)<\/a>/g)];
      const items = all.filter((m) => /\barchitecture\b/.test(m[1])).map((m) => ({ title: txt(m[3].match(/<dt>([\s\S]*?)<\/dt>/)?.[1] ?? ""), url: abs("https://www.okumuragumi.co.jp/works/", m[2].replace(/#.*$/, "")), pref: /\bkanto\b/.test(m[1]) ? undefined : "関東外", use: /\boffice\b/.test(m[1]) ? "オフィス" : "商業・娯楽", tag: /design_construction/.test(m[1]) ? "設計施工" : "" }));
      return { total: all.length, items: dedupe(items) };
    },
  },
  zenitaka: {
    name: "錢高組",
    async list() {
      const h = await get("https://www.zenitaka.co.jp/works/index.html");
      const all = [...h.matchAll(/<li class="works-list__article"><a href="([^"]+)">([\s\S]*?)<\/a>/g)];
      const items = all.map((m) => ({ url: m[1], title: txt(m[2].match(/works-list__article-hdg">([\s\S]*?)<\/p>/)?.[1] ?? ""), tags: [...m[2].matchAll(/article-tag">([^<]*)/g)].map((t) => t[1].trim()) }))
        .filter((x) => x.tags.includes("建築")).map((x) => ({ title: x.title, url: x.url, pref: x.tags.includes("関東") ? undefined : "関東外", use: x.tags.join(",") }));
      return { total: all.length, items: dedupe(items) };
    },
  },
  asanuma: {
    name: "淺沼組",
    async list() {
      let h = "";
      for (const pg of ["office", "leisure", "education", "medical", "house", "production", "other"]) h += await get(`https://www.asanuma.co.jp/seko/${pg}.html`);
      const items = [...h.matchAll(/<a href="(\d+\.html)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({ title: txt(m[2].match(/class="name">([\s\S]*?)<\/li>/)?.[1] ?? ""), url: abs("https://www.asanuma.co.jp/seko/", m[1]), pref: undefined, use: "庁舎・オフィス" }));
      return { total: null, items: dedupe(items) };
    },
  },
  tobishima: {
    name: "飛島建設",
    async list() {
      const items = [];
      for (const cat of ["office", "commercial", "education", "medical", "production", "childcare", "apartment", "other"]) for (let skip = 0; skip < 600; skip += 15) {
        const h = await get(`https://www.tobishima.co.jp/result/architecture/${cat}/index.html${skip ? `?rt_bn_results_list_skip=${skip}` : ""}`);
        const ms = [...h.matchAll(/<a class="rt_cf_ref" href="(\/result\/detail\/\d+\.html)">([\s\S]*?)<\/a>/g)];
        for (const m of ms) items.push({ title: lines(m[2]).find((s) => s.length > 2) ?? "", url: abs("https://www.tobishima.co.jp/", m[1]), pref: undefined, use: "オフィス・庁舎" });
        if (!h.includes(`rt_bn_results_list_skip=${skip + 15}`)) break;
      }
      return { total: null, items: dedupe(items) };
    },
  },
// ---- 用途カテゴリごとの一覧を1ページ目から最大30ページまで順番に取得。次ページが無い／実績が無い時点で終了 ----
  ...Object.fromEntries([
    ["yahagi", "矢作建設工業", [["https://www.yahagi.co.jp/works/architecture/logistics/", "物流施設・工場"], ["https://www.yahagi.co.jp/works/architecture/mansion/", "住宅"], ["https://www.yahagi.co.jp/works/architecture/hotel/", "商業施設・ホテル"], ["https://www.yahagi.co.jp/works/architecture/office/", "オフィス"], ["https://www.yahagi.co.jp/works/architecture/medical/", "教育・文化・医療・その他"]], /\/works\/architecture\/[^/]+\/[^"\/]+\.html$/],
    ["ohmoto", "大本組", [["https://www.ohmoto.co.jp/works/use-commercial/", "商業施設"], ["https://www.ohmoto.co.jp/works/use-office/", "オフィス"], ["https://www.ohmoto.co.jp/works/use-industry-logistics/", "生産・物流施設"], ["https://www.ohmoto.co.jp/works/use-medical-welfare/", "医療・福祉施設"], ["https://www.ohmoto.co.jp/works/use-accommodation/", "宿泊施設"], ["https://www.ohmoto.co.jp/works/use-culture-education/", "文化・教育施設"], ["https://www.ohmoto.co.jp/works/use-residential/", "住宅"], ["https://www.ohmoto.co.jp/works/use-others/", "その他"]], /\/works\/[^/]+\.html$/],
    ["daisue", "大末建設", [["https://www.daisue.co.jp/works/factory/", "物流倉庫・工場"], ["https://www.daisue.co.jp/works/medicalcare/", "医療・福祉・高齢者住宅"], ["https://www.daisue.co.jp/works/culture/", "教育・文化・スポーツ"], ["https://www.daisue.co.jp/works/commercialfacilities/", "商業施設"], ["https://www.daisue.co.jp/works/office/", "庁舎・オフィス"], ["https://www.daisue.co.jp/works/hall/", "イベントホール"], ["https://www.daisue.co.jp/works/mansion/", "マンション・集合住宅"], ["https://www.daisue.co.jp/works/renewal/", "リニューアル"], ["https://www.daisue.co.jp/works/others/", "その他"], ["https://www.daisue.co.jp/works/expo2025/", "万博パビリオン"]], /\/works\/[^/]+\/[^"\/]+\.html$/],
    ["daiho", "大豊建設", [["https://www.daiho.co.jp/case/category/office/", "事務所・庁舎"], ["https://www.daiho.co.jp/case/category/housing/", "住宅"], ["https://www.daiho.co.jp/case/category/medical-welfare/", "医療・福祉施設"], ["https://www.daiho.co.jp/case/category/factory-warehouse/", "工場・倉庫・流通施設"], ["https://www.daiho.co.jp/case/category/commercial-store/", "店舗・商業施設"], ["https://www.daiho.co.jp/case/category/educational-cultural/", "教育研究・文化施設"], ["https://www.daiho.co.jp/case/category/overseas/", "海外建築"], ["https://www.daiho.co.jp/case/category/environmental/", "環境施設"], ["https://www.daiho.co.jp/case/category/other/", "その他建築施設"]], /\/case\/\d+\/?$/],
  ].map(([key, name, cats, link]) => [key, { name, async list() {
    const items = [];
    for (const [start, use] of cats) {
      const seenPages = new Set();
      const queue = [start];
      while (queue.length && seenPages.size < 30) {
        const u = queue.shift();
        if (seenPages.has(u)) continue;
        seenPages.add(u);
        const h = await get(u);
        for (const m of h.matchAll(/<a[^>]+href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
          let href; try { href = new URL(m[1], u).href; } catch { continue; }
          if (link.test(decodeURI(new URL(href).pathname))) items.push({ title: lines(m[2]).filter((s) => s.length > 1 && !/^(詳細|詳しく|MORE|more|READ)/.test(s))[0] ?? "", url: href, pref: undefined, use });
          else if (/\/page\/\d+\/?$/.test(href) && href.startsWith(start)) queue.push(href);
        }
      }
    }
    // 一覧のリンク文字が画像だけのときは、詳細ページの見出しを使う（fetch 側の it.title || f.title）
    return { total: null, sourceUrl: cats.map(([url]) => url).join(" | "), items: dedupe(items) };
  } }]),
  ),
  // 2026-11-20 ユーザー指定: 鴻池組 設計本部の作品紹介（一覧は画面の操作で読み込まれるので、詳細ページを番号順に読む）。
  // 施工の欄が無いので「設計施工と推定・未確認」として出す
  konoike: {
    name: "鴻池組",
    async list() {
      const items = [];
      let miss = 0;
      for (let id = 1; id <= 400 && miss < 25; id++) {
        const url = `https://www.konoike.co.jp/archi_design/work/detail/${id}`;
        const h = await get(url);
        const L = lines(h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ""));
        if (!h || !L.includes("DATA")) { miss++; continue; }
        miss = 0;
        const yi = L.findIndex((s, i) => /^\d{4}$/.test(s) && i > 0 && L[i - 1] === "WORKS");
        const use = yi >= 0 ? L[yi + 1] : "";
        const title = txt(h.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").split(/\s+-\s+/)[0];
        if (!CIVIL.test(use)) items.push({ title, url, pref: undefined, use, extra: "鴻池組設計本部の作品紹介（施工の明記なし・設計施工と推定、未確認）" });
      }
      return { total: null, items };
    },
  },
  // 2026-11-20 ユーザー指定: 石材工事会社（安藤大理石）の工事経歴。発注元（得意先）ごとに物件名・設計事務所・施工地の表。
  // 得意先が建設会社なら、その会社を施工会社として出す（第三者の記録なので未確認）。建設会社でない得意先は建築主として出す
  andoDairiseki: {
    name: "安藤大理石の工事経歴（第三者）",
    async list() {
      const items = [];
      const details = new Set();
      for (let p = 1; p <= 40; p++) {
        const h = await get(`https://ando-m-t.co.jp/works-history/${p > 1 ? `page/${p}/` : ""}`);
        const ds = [...h.matchAll(/href="(https:\/\/ando-m-t\.co\.jp\/works-history\/works-history-\d+\/)"/g)].map((m) => m[1]);
        ds.forEach((d) => details.add(d));
        if (!h.includes(`/works-history/page/${p + 1}/`)) break;
      }
      for (const url of details) {
        const h = await get(url, { detail: true });
        const who = corp(txt(h.match(/og:title" content="([^"]+)"/i)?.[1] ?? "").replace(/\s*\|.*$/, "").replace(/^工事経歴\s*／\s*/, ""));
        const table = h.match(/<table[\s\S]*?<\/table>/i)?.[0] ?? "";
        // 石材工事の発注元はほぼ建設会社（「〜建設工業」「〜土木」「安藤・間」「大和ハウス工業」も含む）
        const isGC = /(建設|組|工務店|土建|建工|ハザマ|フジタ|コーポレーション|建設工業|土木|安藤・間|ハウス工業)$/.test(who.replace(/\s.*$/, ""));
        for (const tr of table.matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
          const td = [...tr[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => txt(m[1]));
          const [name, design, place] = td.filter((x) => x !== "").length >= 3 ? td.filter((x) => x !== "") : [];
          if (!name || name === "物件名称") continue;
          items.push({ title: name, url, pref: prefOf(place) ?? undefined, loc: place, use: "（記載なし）", noDetail: true, design, gcOverride: isGC ? who.replace(/\s.*$/, "") : null, clientOverride: isGC ? null : who, extra: `石材工事会社（安藤大理石）の工事経歴に${isGC ? "元請" : "発注元"}として記載（第三者の記録・未確認）` });
        }
      }
      return { total: null, items };
    },
  },
  // 2026-11-21 ユーザー提供の一覧（各社の公式サイトの実績から作ったCSV）。作業フォルダの user-csv/*.csv を読む。
  // 物件ごとのURLが無いので、出典はその会社の公式サイトの実績ページ。土木・海外は外し、改修などは工事区分で見分ける
  userCsv: {
    name: "ユーザー提供の施工実績一覧",
    async list() {
      const SRC = { 北野建設: "https://www.kitano.co.jp/works/", 岩田地崎建設: "https://www.iwatachizaki.jp/jisseki/", 東鉄工業: "https://www.totetsu.co.jp/case/", 大鉄工業: "https://www.daitetsu.co.jp/produce/construction/", イチケン: "https://www.ichiken.co.jp/works/", 髙松建設: "https://www.takamatsu-const.co.jp/works/", 高松建設: "https://www.takamatsu-const.co.jp/works/", 若築建設: "https://www.wakachiku.co.jp/achievement/", 西武建設: "https://www.seibu-const.co.jp/works/index.html" };
      const dir = join(TMP, "user-csv");
      if (!existsSync(dir)) return { total: 0, items: [] };
      const parseCsv = (t) => {
        const rows = []; let row = [], cell = "", q = false;
        for (let i = 0; i < t.length; i++) {
          const ch = t[i];
          if (q) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
          else if (ch === '"') q = true;
          else if (ch === ",") { row.push(cell); cell = ""; }
          else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
          else cell += ch;
        }
        if (cell || row.length) { row.push(cell); rows.push(row); }
        return rows;
      };
      // 個人名らしい発注者（「本城慎之介」など組織の語を含まない漢字だけの名前）は載せない
      const ORG = /(株式会社|法人|会社|組合|連合|[市町村県都府国省庁局]|機構|公社|公団|協会|学園|学校|大学|銀行|金庫|寺|院|神社|宮|教会|会|社|ホールディングス|不動産|建設|建工|工業|商事|電鉄|鉄道|開発|ビル|生命|財団|商店|製作所|グループ|センター|事業団|地所|物産|電力|ガス|新聞|放送)/;
      const items = [];
      let total = 0;
      for (const f of readdirSync(dir).filter((x) => /\.csv$/i.test(x))) {
        const rows = parseCsv(readFileSync(join(dir, f), "utf8").replace(/^﻿/, ""));
        const head = rows.shift() ?? [];
        // 列名は CSV ごとに違う（「工事・物件名」/「工事名」、「設計者」/「設計」など）ので、候補のうち最初にある列を読む
        const col = (r, ...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return r[i]?.trim() ?? ""; } return ""; };
        for (const r of rows) {
          const co = col(r, "会社名");
          if (!co) continue;
          total++;
          const field = [col(r, "分野・備考"), col(r, "事業区分"), col(r, "用途・工種")].join(" / ");
          if (/^(土木|海外)/.test(field) || /^(土木|海外)$/.test(col(r, "事業区分"))) continue;
          const client = col(r, "発注者") || (col(r, "分野・備考").match(/発注者[:：]([^）)/]+)/)?.[1] ?? "");
          // 設計の欄の「伊藤組土建（設計施工）」は、その会社を設計者として読む
          const design = col(r, "設計者", "設計").replace(/[（(]設計施工[）)]/, "").trim();
          items.push({
            title: col(r, "工事・物件名", "工事名"), url: col(r, "URL") || SRC[co] || null, pref: prefOf(col(r, "所在地")) ?? undefined, loc: col(r, "所在地").replace(/（推定）/, ""),
            use: col(r, "用途・工種", "用途") || field, year: col(r, "竣工時期", "竣工") || col(r, "竣工年"), noDetail: true, keepAll: true,
            design, scaleText: [col(r, "構造"), col(r, "規模"), col(r, "構造・規模"), col(r, "構造・規模・面積"), col(r, "延床面積")].filter(Boolean).join(" "),
            gcOverride: corp(co).replace(/^高松建設$/, "髙松建設"), // 「株式会社松村組」→「松村組」 clientOverride: null, client: ORG.test(client) || /[ァ-ヶA-Za-z]/.test(client) ? client : "",
            kindText: [col(r, "工事区分"), col(r, "備考・JV等")].join(" "),
            extra: "ユーザー提供の一覧（各社公式サイトの実績から作成）" + (col(r, "URL") ? "" : "。出典は会社の実績ページ") + (/推定/.test(col(r, "工事区分") + col(r, "所在地")) ? "（工事区分・所在地に推定を含む）" : ""),
          });
        }
      }
      return { total, items: items.filter((x) => x.url && x.title) };
    },
  },
  toyo: {
    name: "東洋建設",
    async list() {
      // 建築工事の実績は1ページの一覧だけ（物件名・用途・所在地の都道府県・竣工年）。出典は一覧ページ
      const url = "https://www.toyo-const.co.jp/construction/const-result/";
      const h = await get(url);
      const all = [...h.matchAll(/record-category-name">\s*<span>\s*([^<]*?)\s*<\/span>[\s\S]*?record-condition">\s*所在地：([^\s<]*)\s*竣工年：(\d{4})年[\s\S]*?record-name">([^<]*)</g)];
      const items = all.filter((m) => !CIVIL.test(m[1])).map((m) => ({ title: txt(m[4]), url, pref: prefOf(m[2]) ?? undefined, loc: m[2], use: m[1], year: m[3] + "年", noDetail: true }));
      return { total: all.length, items };
    },
  },
  // ---- 2026-11-17 追加 ----
  toa: {
    name: "東亜建設工業",
    async list() {
      const items = [];
      for (const [cat, use] of [["office", "事務所・庁舎"], ["facilities", "商業・ホテル・レジャー施設"], ["logistics", "物流施設"], ["medical", "医療・福祉施設"], ["production", "生産・研究施設"], ["education", "教育・文化・スポーツ施設"], ["housing", "住宅"]]) {
        const h = await get(`https://www.toa-const.co.jp/works/facility/${cat}/`);
        for (const m of h.matchAll(/<a[^>]+href="(\/works\/domestic_detail\/list\d+\.html)"[^>]*>([\s\S]*?)<\/a>/g)) items.push({ title: txt(m[2].match(/<h4>([\s\S]*?)<\/h4>/)?.[1] ?? ""), url: abs("https://www.toa-const.co.jp/", m[1]), pref: undefined, use });
      }
      return { total: null, items: dedupe(items) };
    },
  },
  penta: {
    name: "五洋建設",
    async list() {
      const B = "https://www.penta-ocean.co.jp/business/project/work/facility/";
      const items = [];
      for (const [cat, use] of [["office", "オフィス"], ["commerce", "商業・ホテル"], ["production", "生産施設"], ["welfare", "医療・福祉"], ["culture", "文化・スポーツ施設"], ["house", "住宅"], ["education", "教育"]]) {
        const h = await get(`${B}${cat}/index.html`);
        for (const m of h.matchAll(/<strong><a href="(\d+\.html)">([\s\S]*?)<\/a><\/strong>/g)) items.push({ title: txt(m[2]), url: `${B}${cat}/${m[1]}`, pref: undefined, use });
      }
      return { total: null, items: dedupe(items) };
    },
  },
  matsui: {
    name: "松井建設",
    async list() {
      // 実績ごとのページは無く、一覧ページの表（物件名・所在）だけ。出典は一覧ページ
      const items = [];
      for (const [cat, use] of [["government", "庁舎・オフィスビル"], ["office", "オフィスビル"], ["distribution", "商業・流通・生産"], ["culture", "教育・研究・文化"], ["welfare", "医療・福祉・厚生"], ["space", "住宅・住空間"], ["shrine", "社寺建築"]]) {
        for (let p = 1; p <= 30; p++) {
          const url = `https://www.matsui-ken.co.jp/type/${cat}${p > 1 ? `/page/${p}` : ""}`;
          const h = await get(url);
          const ms = [...h.matchAll(/<th>物件名<\/th><td>([\s\S]*?)<\/td>[\s\S]*?<th>所\s*在<\/th><td>([\s\S]*?)<\/td>/g)];
          for (const m of ms) items.push({ title: txt(m[1]), url, pref: prefOf(txt(m[2])) ?? "関東外", loc: txt(m[2]), use, noDetail: true });
          if (!ms.length || (p > 1 && !h.includes(`/type/${cat}/page/${p + 1}`))) break;
        }
      }
      return { total: null, sourceUrl: ["government", "office", "distribution", "culture", "welfare", "space", "shrine"].map((cat) => `https://www.matsui-ken.co.jp/type/${cat}`).join(" | "), items };
    },
  },
  satokogyo: {
    name: "佐藤工業",
    async list() {
      const ids = async (cat) => {
        const out = new Map();
        for (let p = 1; p <= 40; p++) {
          const h = await get(`https://www.satokogyo.co.jp/works/list.php?${p > 1 ? `page=${p}&` : ""}category_id=${cat}`);
          const ms = [...h.matchAll(/<a[^>]+href="(detail\.php\?id=(\d+)[^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
          for (const m of ms) if (!out.has(m[2])) out.set(m[2], { title: lines(m[3]).filter((s) => s.length > 1)[0] ?? "", url: `https://www.satokogyo.co.jp/works/detail.php?id=${m[2]}` });
          if (!ms.length || !h.includes(`page=${p + 1}&category_id=${cat}`)) break;
        }
        return out;
      };
      const kanto = await ids(14);
      const items = [];
      for (const [cat, use] of [[4, "庁舎・オフィスビル"], [5, "商業・流通"], [6, "生産"], [7, "医療・福祉・介護"], [8, "アリーナ・ホテル・スポーツ"], [9, "住宅"], [10, "教育・文化"]]) for (const [id, x] of await ids(cat)) items.push({ ...x, title: x.title || kanto.get(id)?.title || "", pref: kanto.has(id) ? undefined : "関東外", use });
      return { total: null, items: dedupe(items) };
    },
  },
};
// ---- 2026-11-20 追加: 実績ページを巡回する汎用の取得（中堅・地方のゼネコン用）----
// 1) robots.txt を読み、User-agent: * の Disallow と Crawl-delay を守る
// 2) 入口: start が無ければトップページから「施工実績／実績／作品」などのリンクを探す
// 3) 入口と同じフォルダの下だけを巡回（最大 maxPages ページ）し、「所在地・竣工・発注者・規模・用途」などの欄が2つ以上ある
//    ページを実績の詳細ページとみなす。建築用途は限定せず、土木インフラだけ外す。
const robotsCache = {};
const SCHEME = {};
async function robotsOf(host) {
  if (robotsCache[host]) return robotsCache[host];
  const t = await get(`${SCHEME[host] ?? "https"}://${host}/robots.txt`);
  const dis = [];
  let mine = false, delay = 0;
  for (const raw of (/user-agent/i.test(t) ? t : "").split(/\r?\n/)) {
    const l = raw.replace(/#.*/, "").trim();
    const m = l.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [k, v] = [m[1].toLowerCase(), m[2].trim()];
    if (k === "user-agent") mine = v === "*";
    else if (mine && k === "disallow" && v) dis.push(v);
    else if (mine && k === "crawl-delay") delay = Number(v) || 0;
  }
  if (delay * 1000 > (WAIT[host] ?? 1500)) WAIT[host] = delay * 1000;
  return (robotsCache[host] = { dis });
}
const allowed = (r, url) => { const p = new URL(url).pathname + new URL(url).search; return !r.dis.some((d) => d === "/" || p.startsWith(d.replace(/\*.*$/, ""))); };
const LOOSE = process.env.OFFICE_GC_LOOSE === "1";
const LOOSE_PAGER = /\/page\/\d+\/?$|[?&](page|paged|p|pg|pnum)=\d+/;
const LOOSE_NAV = /(会社|案内|理念|挨拶|方針|公告|事業|サステナ|CSR|COMPANY|WORK|URL|ギャラリー|Gallery|作品集|規約|フォト|リフォーム|リノベーション|賃貸|仲介|の家$|な家$|家$|解体工事|浚渫|災害復旧|地すべり|桟橋|しました|ました|ます$|[！!？?]|受賞|表彰|参加|取り組み|技術|研究|安全|部$|課$|紹介|について|とは|募集|スタッフ|社員|インタビュー|施工実績|施工事例|工事実績|実績一覧|実績紹介|事例紹介|WORKS|Works|お客様の声|現場報告|ブログ|お知らせ|新着|カテゴリ|アーカイブ|一覧|^建築$|^土木$|ページ|Page|404|Not Found|見つかりません|お問い合わせ|会社概要|採用)/;
/**
 * 一覧ページのカードから取る（2026-11-24 追加。取得先の指定に { cards: true } または { cards: ["追加の入口", …] } を付けた会社だけ）
 *  - 一覧ページの、実績の詳細へのリンクの中にある見出し（h2〜h6、class に title/ttl/name を含む要素、無ければ画像の alt）を物件名にする
 *  - 次のページ（page/N、?page=N など）を1ページ目から順にたどり、新しいカードが出なくなったら終わる
 *  - 詳細ページは読まない（一覧ページのみ。所在地・竣工年は空欄）
 */
function cardCrawler(name, host, start, maxPages, company, cards) {
  return {
    name, company,
    async list() {
      const rb = await robotsOf(host);
      const starts = [start, ...(Array.isArray(cards) ? cards : [])].filter(Boolean);
      const items = [], seen = new Set(), seenPage = new Set();
      let pages = 0;
      for (const s of starts) {
        const queue = [s];
        while (queue.length && pages < maxPages) {
          const u = queue.shift();
          if (seenPage.has(u) || !allowed(rb, u)) continue;
          seenPage.add(u);
          const h = await get(u);
          pages++;
          if (!h) continue;
          const body = h.replace(/<(script|style|noscript|header|nav|footer)[\s\S]*?<\/\1>/gi, "");
          let added = 0;
          for (const m of body.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,4000}?)<\/a>/gi)) {
            let v; try { v = new URL(ent(m[1]), u); } catch { continue; }
            v.hash = "";
            if (v.host !== host || v.href === u || LOOSE_PAGER.test(v.href) || /\.(jpe?g|png|gif|webp|svg|pdf)$/i.test(v.pathname)) continue;
            // 詳細は入口と同じフォルダの下にあるものだけ（メニュー・バナーのリンクを拾わない）
            const folder = new URL(s).pathname.replace(/[^/]*$/, "");
            if (!Array.isArray(cards) && folder.length > 1 && !(v.pathname.startsWith(folder) && v.pathname.length > folder.length)) continue;
            // カードの中身：リンクの中＋すぐ後ろ（次の別のリンクまで、最大1500字）
            const after = body.slice(m.index + m[0].length, m.index + m[0].length + 1500);
            const cut = after.search(/<a\b[^>]*href=["'](?!#)/i);
            const inner = m[2] + " " + (cut >= 0 ? after.slice(0, cut) : after);
            let title = txt(inner.match(/<(h[2-6])[^>]*>([\s\S]*?)<\/\1>/i)?.[2] ?? "") || txt(inner.match(/class=["'][^"']*(?:title|ttl|name|heading)[^"']*["'][^>]*>([\s\S]*?)<\/(?:p|div|span|dt|strong|h\d)>/i)?.[1] ?? "");
            if (!title) title = (inner.match(/<img[^>]+alt=["']([^"']{3,80})["']/i)?.[1] ?? "").trim();
            title = title.replace(/\s+/g, " ").trim();
            if (title.length < 3 || title.length > 80 || title.includes(name) || LOOSE_NAV.test(title) || /(ダム|トンネル|橋梁|道路|護岸|堤防|河川|港湾|下水|上水|造成|舗装)/.test(title)) continue;
            const key = v.pathname + v.search;
            if (seen.has(key)) continue;
            seen.add(key); added++;
            const loc0 = txt(inner.match(/(?:所在地|場所|住所)[：:\s]*([^<]{2,40})/)?.[1] ?? "") || txt(inner.match(/class=["'][^"']*(?:area|place|address|location)[^"']*["'][^>]*>([\s\S]{0,200}?)<\/(?:p|div|span|dd|li)>/i)?.[1] ?? "");
            const loc = loc0.replace(/^[\/／|｜\s・:：]+/, "").trim();
            const year = inner.match(/(?:19|20)\d{2}年/)?.[0] ?? "";
            items.push({ title, url: v.href, pref: prefOf(loc) ?? undefined, loc, year, use: "（用途の記載なし・名前から判断）", noDetail: true, extra: "公式の施工実績一覧のカードから取得（詳細ページは未読）" });
          }
          if (!added && u !== s) continue; // 空の一覧ページ＝この系列は終わり（先のページをたどらない）
          for (const m of h.matchAll(/href=["']([^"'#]+)["']/g)) {
            let v; try { v = new URL(ent(m[1]), u); } catch { continue; }
            v.hash = "";
            if (v.host === host && LOOSE_PAGER.test(v.href) && !seenPage.has(v.href)) queue.push(v.href);
          }
        }
      }
      // 同じ題名が5回以上出るものは分類名とみなして捨てる
      const cnt = {};
      for (const x of items) cnt[x.title] = (cnt[x.title] ?? 0) + 1;
      const kept = items.filter((x) => cnt[x.title] < 5);
      return { total: kept.length, totalNote: `一覧カード ${pages} ページ（${kept.length} 件、入口 ${starts.join(" | ")}）`, sourceUrl: starts.join(" | "), items: kept };
    },
  };
}
/**
 * 一覧ページの「1件ずつのまとまり」から取る（2026-11-24 追加。取得先に { blocks: { cls, title?, skip? , starts? } } を付けた会社だけ）
 *  - cls: 1件分のまとまりの class 名（その class を持つ要素の開始位置で区切る）
 *  - title: 物件名の要素の class 名（無ければ h2〜h5 の最初）
 *  - skip: まとまりの文字にこの語があれば捨てる（例 "土木"）
 *  - 発注者・設計者・所在地（建設地）・竣工・工期・構造は、まとまりの中の「欄名：値」や dt/dd から読む
 *  - 次のページ（page/N、?page=N など）を順にたどり、まとまりが無くなったら終わる。詳細ページは読まない
 */
function blockCrawler(name, host, start, maxPages, company, cfg) {
  return {
    name, company,
    async list() {
      const rb = await robotsOf(host);
      const items = [], seen = new Set(), seenPage = new Set();
      let pages = 0;
      const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // split（正規表現の文字列）を指定したときは、class ではなくそれで1件ずつに区切る（例 "<dl>"）
      const splitRe = cfg.split ? new RegExp(cfg.split, "gi") : new RegExp(`<[a-z0-9]+[^>]*class=["'][^"']*\\b${esc(cfg.cls)}\\b[^"']*["']`, "gi");
      const titleRe = cfg.title ? new RegExp(`class=["'][^"']*\\b${esc(cfg.title)}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/(?:p|div|span|h\\d|dt|dd|a|strong|li)>`, "i") : /<(h[2-5])[^>]*>([\s\S]*?)<\/\1>/i;
      const skipRe = cfg.skip ? new RegExp(cfg.skip) : null;
      const val = (blk, re) => {
        const L = lines(blk);
        for (let i = 0; i < L.length; i++) {
          const m = L[i].match(new RegExp(`^[■●・\\s]*(?:${re.source})[\\s　]*[：:]?\\s*(.*)$`));
          if (m) return (m[1] || L[i + 1] || "").replace(/^[：:]\s*/, "").trim();
        }
        return "";
      };
      for (const s of [start, ...(cfg.starts ?? [])].filter(Boolean)) {
        const queue = [s];
        while (queue.length && pages < maxPages) {
          const u = queue.shift();
          if (seenPage.has(u) || !allowed(rb, u)) continue;
          seenPage.add(u);
          const h = await get(u);
          pages++;
          if (!h) continue;
          // 1件ごとの見出し（article の中の header）に物件名がある作りがあるので、header は取り除かない
          const body = h.replace(/<(script|style|noscript|nav|footer)[\s\S]*?<\/\1>/gi, "");
          let added = 0;
          // 表の形（cfg.table＝物件名の列の見出し。例「工事名」）：見出し行の列名で各行の値を読む
          if (cfg.table) {
            for (const tb of body.matchAll(/<table[\s\S]*?<\/table>/gi)) {
              const rows = [...tb[0].matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((r) => [...r[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => txt(c[1]).replace(/\s+/g, " ").trim()));
              const head = rows.find((r) => r.some((c) => c === cfg.table));
              if (!head) continue;
              const col = (re) => head.findIndex((c) => re.test(c));
              const ci = { t: head.indexOf(cfg.table), cl: col(/発注|施主|建築主/), d: col(/設計/), y: col(/竣工|完成|完了/), l: col(/所在|場所|住所|地区/), u: col(/用途|種別/) };
              for (const r of rows) {
                if (r === head || !r[ci.t]) continue;
                const title = r[ci.t];
                if (title.length < 2 || title.length > 100 || seen.has(title) || (skipRe && skipRe.test(r.join(" ")))) continue;
                if (/(ダム|トンネル|橋梁|道路改良|舗装|護岸|堤防|河川|港湾|下水|上水|造成|浚渫)/.test(title)) continue;
                seen.add(title); added++;
                const loc = ci.l >= 0 ? r[ci.l] : "";
                items.push({ title, url: `${u}#${encodeURIComponent(title).slice(0, 60)}`, pref: prefOf(loc) ?? undefined, loc, year: ci.y >= 0 ? r[ci.y] : "", client: ci.cl >= 0 ? r[ci.cl] : "", design: ci.d >= 0 ? r[ci.d] : "", use: ci.u >= 0 ? r[ci.u] : "（用途の記載なし・名前から判断）", noDetail: true, extra: "公式の施工実績一覧（表）から取得" });
              }
            }
          }
          const idx = cfg.table ? [] : [...body.matchAll(splitRe)].map((m) => m.index);
          for (let i = 0; i < idx.length; i++) {
            const blk = body.slice(idx[i], idx[i + 1] ?? idx[i] + 4000).slice(0, 6000);
            const tm = blk.match(titleRe);
            // label を指定したときは、その欄（例「施設名」）の値を物件名にする
            // titleRe（正規表現の文字列、1番目の括弧が物件名）を指定したときはそれを優先する
            let title = (cfg.titleRe ? txt(blk.match(new RegExp(cfg.titleRe))?.[1] ?? "") : cfg.label ? val(blk, new RegExp(cfg.label)) : txt(cfg.title ? tm?.[1] ?? "" : tm?.[2] ?? "")).replace(/\s+/g, " ").trim();
            if (!title || title.length < 2 || title.length > 100 || LOOSE_NAV.test(title)) continue;
            if (skipRe && skipRe.test(txt(blk))) continue;
            if (/(ダム|トンネル|橋梁|道路改良|舗装|護岸|堤防|河川|港湾|下水|上水|造成|浚渫)/.test(title)) continue;
            const href = blk.match(/<a\b[^>]*href=["']([^"'#]+)["']/i)?.[1];
            let url = u;
            try { if (href) { const v = new URL(ent(href), u); if (v.host === host && !/\.(jpe?g|png|gif|webp|svg|pdf)$/i.test(v.pathname)) url = v.href; } } catch {}
            // 重複は物件名（と詳細リンク）で見る。一覧ページ自身の URL は含めない（存在しないページ番号でも1ページ目を返すサイトがあるため）
            const key = title + "|" + (url === u ? "" : url);
            if (seen.has(key)) continue;
            seen.add(key); added++;
            const loc = (cfg.locRe ? txt(blk.match(new RegExp(cfg.locRe))?.[1] ?? "") : "") || val(blk, /所在地|建設地|施工場所|工事場所|場所|住所/) || txt(blk.match(/class=["'][^"']*\b(?:place|area|address|location)\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:p|div|span|dd|li)>/i)?.[1] ?? "");
            const year = val(blk, /竣工年月|竣工年|竣工|完成|完了/);
            items.push({ title, url: url === u ? `${u}#${encodeURIComponent(title).slice(0, 60)}` : url, pref: prefOf(loc) ?? undefined, loc, year, period: val(blk, /工期/), client: val(blk, /発注者|発注|建築主|事業主|施主/), design: val(blk, /設計者|設計/), scale: val(blk, /構造・規模|構造|規模/), use: txt(blk.match(/class=["'][^"']*(?:cate|category|tag|label)[^"']*["'][^>]*>([\s\S]*?)<\//i)?.[1] ?? "") || "（用途の記載なし・名前から判断）", noDetail: true, extra: "公式の施工実績一覧から取得（詳細ページは未読）" });
          }
          if (!added && u !== s) continue; // 空の一覧ページ＝この系列は終わり
          for (const m of h.matchAll(/href=["']([^"'#]+)["']/g)) {
            let v; try { v = new URL(ent(m[1]), u); } catch { continue; }
            v.hash = "";
            if (v.host === host && LOOSE_PAGER.test(v.href) && v.pathname.startsWith(new URL(s).pathname.replace(/\/page\/\d+\/?$/, "").replace(/[^/]*$/, "")) && !seenPage.has(v.href)) queue.push(v.href);
          }
        }
      }
      return { total: items.length, totalNote: `一覧のまとまり ${pages} ページ（${items.length} 件）`, sourceUrl: [start, ...(cfg.starts ?? [])].join(" | "), items };
    },
  };
}
function makeCrawler(name, host, { start = null, maxPages = 30, company, cards = null, blocks = null } = {}) {
  // OFFICE_GC_MAXPAGES を指定したときは、一覧ページの上限をそれに広げる（2026-11-24：一覧が尽きるまでたどる取り直し用）
  if (Number(process.env.OFFICE_GC_MAXPAGES) > maxPages) maxPages = Number(process.env.OFFICE_GC_MAXPAGES);
  if (blocks) return blockCrawler(name, host, start, maxPages, company, blocks);
  if (cards) return cardCrawler(name, host, start, maxPages, company, cards);
  return {
    name, company,
    async list() {
      const rb = await robotsOf(host);
      let entry = start;
      if (!entry) {
        const top = await get(`${SCHEME[host] ?? "https"}://${host}/`);
        const cands = [...top.matchAll(/<a[^>]+href="([^"#]+)"[^>]*>([\s\S]{0,120}?)<\/a>/g)].map((m) => { try { return [new URL(m[1], `https://${host}/`).href, m[2].replace(/<[^>]*>/g, "").replace(/\s+/g, "")]; } catch { return null; } })
          .filter((x) => x && new URL(x[0]).host === host && /(分譲実績|販売実績|供給実績|物件一覧|物件実績|マンション実績|開発実績|事業実績|保有物件|運用物件|ポートフォリオ|ビル一覧|オフィスビル|物件紹介|物件情報|これまでの|過去の|竣工物件|PORTFOLIO|Portfolio|portfolio|作品集|建築実例|施工例|事例紹介|主要実績|代表作品|プロジェクト実績|施工実績|工事実績|実績紹介|実績一覧|作品紹介|建築作品|施工例|施工事例|主な実績|^実績$|WORKS|Works|works)/.test(x[1]) && !/(土木|recruit|採用|ir|news)/i.test(x[0] + x[1]));
        entry = cands.sort((a, b) => (/建築/.test(b[1]) - /建築/.test(a[1])) || a[0].length - b[0].length)[0]?.[0] ?? null;
        // メニューが画面の操作で作られるなどでリンクが見つからないときは、よくある場所を直接確かめる（実績らしい語があるページだけ）
        if (!entry) for (const path of ["/portfolio/", "/property/", "/properties/", "/office/", "/building/", "/buildings/", "/mansion/", "/bunjo/", "/history/", "/library/", "/lineup/", "/residence/", "/works/", "/jisseki/", "/results/", "/result/", "/case/", "/project/", "/projects/", "/achievement/", "/achievements/", "/record/", "/gallery/", "/construction/", "/sekou/", "/seko/"]) {
          const u = `${SCHEME[host] ?? "https"}://${host}${path}`;
          if (!allowed(rb, u)) continue;
          const h = await get(u);
          if (h.length > 2000 && /(分譲実績|販売実績|供給実績|物件一覧|物件実績|マンション実績|開発実績|事業実績|保有物件|運用物件|ポートフォリオ|ビル一覧|オフィスビル|物件紹介|物件情報|これまでの|過去の|竣工物件|PORTFOLIO|Portfolio|portfolio|施工実績|工事実績|実績|作品|事例|WORKS|Works)/.test(h.slice(0, 60000))) { entry = u; break; }
        }
      }
      if (!entry || !allowed(rb, entry)) return { total: null, items: [], note: entry ? "入口が robots.txt で禁止" : "実績ページの入口が見つからない" };
      const base = new URL(entry);
      const prefix = base.pathname.replace(/[^/]*$/, "");
      const seenU = new Set(), queue = [entry], items = [], leaf = new Set();
      let pages = 0, readPages = 0, entryLinks = new Set();
      while (queue.length && pages < maxPages && readPages < 5000) {
        const u = queue.shift();
        if (seenU.has(u)) continue;
        seenU.add(u);
        if (!allowed(rb, u)) continue;
        const h = await get(u);
        readPages++;
        if (!h) continue;
        const f = fields(h);
        const nf = ["loc", "done", "client", "operator", "scale", "design", "use", "period"].filter((k) => f[k]).length;
        // 一覧ページ（「所在地」「竣工」が何件分も並ぶ）は詳細ページではない
        const many = (f.text.match(/^(所在地|所在|場所|竣工|竣工年|竣工年月|発注者|発注)[：:]?/gm) ?? []).length >= 4;
        if (u !== entry && nf >= 2 && !many) {
          const title = (f.pname || txt(h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "") || txt(h.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").split(/[|｜\-–—]/)[0]).trim();
          const useText = [f.use ?? "", f.kind ?? "", title].join(" ");
          if (!CIVIL.test(f.use ?? "") && !/(ダム|トンネル|橋梁|道路|護岸|堤防|河川|港湾|下水|上水|造成)/.test(title)) items.push({ title, url: u, pref: undefined, use: f.use ?? "（用途の記載なし・名前から判断）", loc: f.loc, year: f.done, period: f.period, client: f.client, operator: f.operator, design: f.design, scale: f.scale, kind: f.kind });
          continue; // 詳細ページの先はたどらない
        }
        // ゆるい判定（2026-11-24 追加。OFFICE_GC_LOOSE=1 のときだけ）：中小ゼネコンの詳細ページは題名と写真だけで欄が無いことが多い。
        // 入口のフォルダより深いページで、入口に無かった実績リンクが少ない（＝一覧・分類ページではない）ものを、題名だけの実績として取る
        const linksOf = (html, at) => { const s = new Set(); for (const m of html.matchAll(/href="([^"#]+)"/g)) { try { const v = new URL(ent(m[1]), at); v.hash = ""; if (v.host === host && v.pathname.startsWith(prefix) && !LOOSE_PAGER.test(v.href) && !/\.(jpe?g|png|gif|webp|svg|pdf)$/i.test(v.pathname)) s.add(v.pathname + v.search); } catch {} } return s; };
        if (u === entry) entryLinks = linksOf(h, u);
        if (LOOSE && u !== entry && !many && !LOOSE_PAGER.test(u)) {
          const pu = new URL(u);
          const deeper = prefix.length > 1 && pu.pathname.startsWith(prefix) && (pu.pathname.replace(/\/$/, "").length > prefix.replace(/\/$/, "").length || pu.search);
          const fresh = [...linksOf(h, u)].filter((p) => !entryLinks.has(p) && p !== pu.pathname + pu.search).length;
          const h1 = txt(h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "");
          const head = txt(h.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").split(/[|｜–—]| - /)[0].trim();
          const title = (h1 && h1.length >= 3 && !h1.includes(name) ? h1 : head || h1).replace(/&#8211;.*$/, "").trim();
          if (deeper && fresh < 6 && title.length >= 3 && title.length <= 80 && !title.includes(name) && !LOOSE_NAV.test(title) && !/(ダム|トンネル|橋梁|道路|護岸|堤防|河川|港湾|下水|上水|造成)/.test(title)) {
            items.push({ title, url: u, pref: undefined, use: f.use ?? "（用途の記載なし・名前から判断）", loc: f.loc, year: f.done, client: f.client, design: f.design, scale: f.scale, kind: f.kind, loose: true, extra: "詳細ページに所在地・竣工などの欄がほぼ無く、題名から取得" });
            continue;
          }
        }
        pages++; // maxPages は一覧ページ数。詳細ページをたどっても一覧の30ページ上限を消費しない。
        if (leaf.has(u)) continue; // 入口のフォルダの外のページは、詳細ページでなければ先をたどらない
        for (const m of h.matchAll(/href="([^"#]+)"/g)) {
          let v; try { v = new URL(ent(m[1]), u); } catch { continue; }
          if (v.host !== host) continue;
          if (/\.(jpe?g|png|gif|webp|svg|pdf|zip|css|js|ico|mp4|xlsx?|docx?)$/i.test(v.pathname)) continue;
          v.hash = "";
          if ([...v.searchParams.keys()].some((k) => !/^(page|paged|p|pg|os|cat|category|cat_id|category_id|list_all_id|list_type_id|mode|gallery_type|id|type|post_type|tab|area|year|use)$/.test(k))) continue;
          if (seenU.has(v.href)) continue;
          if (v.pathname.startsWith(prefix)) queue.push(v.href);
          // 一覧から別のフォルダの詳細ページへつながる作り（例: /cat_works/kenchiku/ → /works/○○/）は、その1ページだけ読む
          else if (/(works?|result|jisseki|case|project|gallery|record|achievement|portfolio|seko|sekou)/i.test(v.pathname) && !/(recruit|saiyo|ir\/|news|company|csr|sustainab|privacy|contact|sitemap)/i.test(v.pathname)) { leaf.add(v.href); queue.push(v.href); }
        }
      }
      // ゆるい判定で取った題名が同じ会社で2回以上出るものは、物件名ではなく分類名（「社屋・事務所」など）とみなして捨てる
      const looseCount = {};
      for (const x of items) if (x.loose) looseCount[x.title] = (looseCount[x.title] ?? 0) + 1;
      const kept = items.filter((x) => !x.loose || looseCount[x.title] === 1);
      return { total: null, totalNote: `一覧巡回 ${pages} ページ（詳細 ${kept.length} 件${LOOSE ? "・題名のみの実績を含む" : ""}、入口 ${entry}）`, sourceUrl: entry, items: dedupe(kept) };
    },
  };
}
// 対象（会社名, ホスト[, 入口]）。2026-11-20 時点で robots.txt が自動取得を禁じていないことを巡回時に毎回確認する
// 不動産会社版：対象は dev-sources.json だけ（ゼネコンの一覧は使わない）
const CRAWL = JSON.parse(readFileSync(process.env.DEV_SOURCES ?? join(ROOT, "data/focus/dev-sources.json"), "utf8"));
const CRAWL_GC_UNUSED = [
  // 自動巡回で入口を拾えなかった建築系の公式施工実績ページ。ページ先頭から順に取得する。
  ["萩原建設工業", "www.hagiwara-inc.co.jp", "https://www.hagiwara-inc.co.jp/works/", { maxPages: 30 }],
  ["岩田地崎建設", "www.iwatachizaki.jp", "https://www.iwatachizaki.jp/result/list.html", { maxPages: 30 }],
  ["新井組", "www.araigumi.co.jp", "https://www.araigumi.co.jp/work/", { maxPages: 30 }],
  ["大木建設", "www.ohki.jp", "https://www.ohki.jp/ohki-construction-results", { maxPages: 30 }],
  ["福田組", "www.fkd.co.jp", "https://www.fkd.co.jp/works/", { maxPages: 30 }],
  ["クレハ建設", "www.kureha-const.co.jp", "https://www.kureha-const.co.jp/construction/", { maxPages: 30 }],
  ["近藤組", "www.kondo.co.jp", "https://www.kondo.co.jp/works/", { maxPages: 30 }],
  ["内藤工務店", "naitou-con.co.jp", "https://naitou-con.co.jp/projects/case/", { maxPages: 30 }],
  ["九州建設", "www.q-shu.co.jp", "https://www.q-shu.co.jp/works/", { maxPages: 30 }],
  ["北信土建", "www.hokushinn.co.jp", "https://www.hokushinn.co.jp/works/", { maxPages: 30 }],
  ["蜂谷工業", "www.hachiyakogyo.co.jp", "https://www.hachiyakogyo.co.jp/works_cate/architecture/", { maxPages: 30 }],
  ["林建設", "www.hayashikk.co.jp", "https://www.hayashikk.co.jp/works/", { maxPages: 30 }],
  ["須山建設", "www.suyama-group.co.jp", "https://www.suyama-group.co.jp/construction/architecture_child/", { maxPages: 30 }],
  ["西鉄建設", "nishitetsu-kensetsu.jp", "https://nishitetsu-kensetsu.jp/works.html", { maxPages: 60 }],
  ["常盤工業", "www.tokiwak.co.jp", "https://www.tokiwak.co.jp/works/", { maxPages: 60 }],
  ["岡組", "www.okagumi.co.jp", "https://www.okagumi.co.jp/works/", { maxPages: 30 }],
  ["相澤建設", "www.aizawa-kensetsu.co.jp", "https://www.aizawa-kensetsu.co.jp/works/works.php", { maxPages: 30 }],
  ["梶岡建設", "www.kajioka.co.jp", "https://www.kajioka.co.jp/works/", { maxPages: 60 }],
  ["池田建設", "www.ikedakensetu.net", "https://www.ikedakensetu.net/result", { maxPages: 30 }],
  ["村上工務店", "www.murakami-gc.co.jp", "https://www.murakami-gc.co.jp/works/", { maxPages: 30 }],
  ["新日本建設", "www.shinnihon-c.co.jp", "https://www.shinnihon-c.co.jp/construction/works/", { maxPages: 30 }],
  ["東鉄工業", "www.totetsu.co.jp", "https://www.totetsu.co.jp/case/", { maxPages: 30 }],
  ["松尾建設", "matsuo-kensetsu.co.jp", "https://matsuo-kensetsu.co.jp/category/works/", { maxPages: 30 }],
  ["京急建設", "www.keikyu-const.jp", "https://www.keikyu-const.jp/business/kenchiku/", { maxPages: 30 }],
  ["岐建", "www.giken-kk.co.jp", "https://www.giken-kk.co.jp/works/", { maxPages: 30 }],
  ["名工建設", "www.meikokensetsu.co.jp", "https://www.meikokensetsu.co.jp/performance/", { maxPages: 30 }],
  ["青木あすなろ建設", "www.aaconst.co.jp", "https://www.aaconst.co.jp/project/pro_build/"],
  ["南海辰村建設", "www.nantatsu.co.jp", "https://www.nantatsu.co.jp/work/"],
  ["松村組", "www.matsumura-gumi.co.jp", "https://www.matsumura-gumi.co.jp/gallery/"],
  ["北野建設", "www.kitano.co.jp", "https://www.kitano.co.jp/works/"],
  ["守谷商会", "moriya-recruit.jp", "https://moriya-recruit.jp/jigyo/jisseki/", { maxPages: 30 }],
  ["鴻池組", "www.konoike.co.jp", "https://www.konoike.co.jp/works/", { maxPages: 30 }],
  ["イチケン", "www.ichiken.co.jp", "https://www.ichiken.co.jp/works/", { maxPages: 60 }],
  ["第一建設工業", "www.daiichi-kensetsu.co.jp", "https://www.daiichi-kensetsu.co.jp/works/category/building/", { maxPages: 60 }],
  ["真柄建設", "www.magara.co.jp", "https://www.magara.co.jp/modules/works/", { maxPages: 80 }],
  ["西武建設", "www.seibu-const.co.jp", "https://www.seibu-const.co.jp/works/index.html", { maxPages: 30 }],
  ["大鉄工業", "www.daitetsu.co.jp", "https://www.daitetsu.co.jp/produce/construction/index.html", { maxPages: 30 }],
  ["ジェイアール東海建設", "www.jken.co.jp", "https://www.jken.co.jp/business/architecture/list_all/", { maxPages: 30 }],
  ["若築建設", "www.wakachiku.co.jp", "https://www.wakachiku.co.jp/achievement/"],
  ["森組", "www.morigumi.co.jp", "https://www.morigumi.co.jp/works/"],
  ["佐藤工業（福島）", "sato-kogyo.co.jp", "https://sato-kogyo.co.jp/cat_works/kenchiku/"],
  ...(process.env.OFFICE_GC_EXTRA ? JSON.parse(readFileSync(process.env.OFFICE_GC_EXTRA, "utf8")) : []),
];
// 各地の主なゼネコン（入口はトップページから自動で探す。つながらない・入口が無い会社は件数0として報告に出る）
const CRAWL_MORE = [];
const CRAWL_MORE_GC_UNUSED = [
  // 北海道・東北
  ["伊藤組土建", "www.itogumi.co.jp", "https://www.itogumi.co.jp/trackrecord/", { maxPages: 30 }], ["岩田地崎建設", "www.iwatachizaki.co.jp"], ["宮坂建設工業", "www.miyasaka.co.jp"], ["萩原建設工業", "www.hagiwara-gr.co.jp"], ["橋本店", "www.hashimototen.co.jp"], ["深松組", "www.fukamatsugumi.co.jp"], ["阿部和工務店", "www.abewa.co.jp"],
  // 関東・甲信越・北陸
  ["佐田建設", "www.satakensetsu.co.jp"], ["株木建設", "www.kabuki.co.jp", "https://www.kabuki.co.jp/case", { maxPages: 30 }], ["馬淵建設", "www.mabuchi-kensetsu.co.jp"], ["日本建設", "www.nihonkensetsu.co.jp"], ["大和小田急建設", "www.daiwa-odakyu.co.jp"], ["西武建設", "www.seibu-const.co.jp"], ["京急建設", "www.keikyu-kensetsu.co.jp"], ["相鉄建設", "www.sotetsu-kensetsu.co.jp"],
  ["福田組", "www.fukudagumi.co.jp"], ["本間組", "www.honmagumi.co.jp"], ["加賀田組", "www.kagata.co.jp"], ["植木組", "www.uekigumi.co.jp"], ["真柄建設", "www.magara.co.jp"], ["豊蔵組", "www.toyokura.co.jp"], ["守谷商会", "www.moriya-shokai.co.jp"],
  // 東海
  ["名工建設", "www.meikokensetsu.co.jp"], ["大日本土木", "www.dnc.co.jp"], ["岐建", "www.giken.co.jp"], ["市川工務店", "www.ichikawa-k.co.jp"], ["鈴中工業", "www.suzunaka.co.jp"], ["木内建設", "www.kiuchi.co.jp"],
  // 近畿
  ["鍜治田工務店", "www.kajita.co.jp"], ["森本組", "www.morimoto-gumi.co.jp"], ["大林新星和不動産", "www.ohbayashi-shinsei.co.jp"], ["高松建設", "www.takamatsu-const.co.jp"], ["日本国土開発", "www.n-kokudo.co.jp"],
  // 中国・四国
  ["増岡組", "www.masuoka.co.jp"], ["鴻治組", "www.kohjigumi.co.jp"], ["砂原組", "www.sunahara.co.jp"], ["荒木組", "www.arakigumi.co.jp", "https://www.arakigumi.co.jp/works/", { maxPages: 30 }], ["四国建設", "www.shikoku-kensetsu.co.jp", "https://www.shikoku-kensetsu.co.jp/results/", { maxPages: 30 }], ["吉田組", "www.yoshidagumi.co.jp"],
  // 九州・沖縄
  ["松尾建設", "www.matsuo-const.co.jp"], ["溝江建設", "www.mizoe.co.jp"], ["岩崎建設", "www.iwasaki-k.co.jp"], ["上村建設", "www.uemura-kensetsu.co.jp"], ["國場組", "www.kokuba.co.jp"], ["大米建設", "www.daiyone.co.jp"], ["梅林建設", "www.umebayashi.co.jp"],
];
// 会社の一覧（日本語版ウィキペディア「日本の建設会社」カテゴリ → Wikidata の公式サイト）。作業フォルダにあれば巡回の対象に足す
// （作り方: ../re-corp-map-work/office-gc/jawiki-gc.mjs。住宅メーカー・道路舗装・設備工事などは名前で外す）
{
  const KNOWN = /(kajima|obayashi|taisei|shimz|takenaka|toda|maeda|arsocia|smcon|kumagaigumi|nishimatsu|ad-hzm|tokyu-cnst|fujita|tekken|okumuragumi|zenitaka|asanuma|tobishima|toa-const|penta-ocean|matsui-ken|satokogyo|yahagi|ohmoto|daisue|daiho|toyo-const)\./;
  const have = new Set([...CRAWL, ...CRAWL_MORE].map((x) => x[1]));
  for (const f of ["jawiki-construction.json", "wikidata-construction.json"]) {
    const p = join(TMP, f);
    if (!existsSync(p)) continue;
    for (const c of JSON.parse(readFileSync(p, "utf8"))) {
      let host; try { host = new URL(c.site).host.toLowerCase(); } catch { continue; }
      if (!host.startsWith("www.") && !host.includes(".")) continue;
      if (KNOWN.test(host) || have.has(host) || have.has(host.replace(/^www\./, "")) || have.has("www." + host)) continue;
      if (/(住宅|ハウス|ホーム|リフォーム|道路|舗装|電気|電設|設備|空調|電工|通信|ホールディングス|グループ|不動産|リース|塗装|防水|解体|造園|測量|コンサル|設計)/.test(c.name)) continue;
      if (NOT_GC.test(c.name)) continue;
      have.add(host);
      SCHEME[host] = new URL(c.site).protocol.replace(":", "");
      CRAWL_MORE.push([c.name, host]);
    }
  }
}
function dedupe(items) {
  const s = new Set();
  return items.filter((x) => (s.has(x.url) ? false : (s.add(x.url), true)));
}

// ---- 会社名の正規化・工事種別・JV ----
const corp = (s) =>
  (s ?? "").normalize("NFKC").replace(/株式会社|\(株\)|㈱|有限会社|合同会社|合名会社|合資会社|一般社団法人|一般財団法人|公益財団法人|公益社団法人|特定目的会社/g, "").replace(/\s+/g, " ").replace(/^[\s・、]+|[\s・、]+$/g, "").trim();
const SELF = /^(当社|弊社|自社)$/;
function splitCompanies(v, self) {
  if (!v) return [];
  v = v.normalize("NFKC").replace(/[（(][^）)]*(代表|幹事|JV|共同企業体|旧)[^）)]*[）)]/g, "").replace(/(特定)?建設工事共同企業体|共同企業体|J\.?V\.?|ＪＶ/g, "");
  let parts = v.split(/[、,，\/／]/).map(corp).filter(Boolean);
  // 「A・B」は両方が会社名らしいときだけ分ける
  const CO = /(設計|事務所|アーキテクツ|建築研究所|建設|組|工務店|不動産|地所|建物|開発|ホールディングス|銀行|生命|保険|相互会社|信用金庫|電力|鉄道|商事|物産|都市|工業|リアルティ|アセット|リート|投資法人|ハウス|機構|協会|組合)$/;
  parts = parts.flatMap((p) => { const q = p.split(/[・\s]+/).map(corp); return q.length > 1 && q.every((x) => x.length >= 2 && CO.test(x)) ? q : [p.replace(/\s+/g, "")]; });
  return parts.map((p) => (SELF.test(p) ? self : p)).filter((p) => p && p.length >= 2 && !/^(ー|-|－|非公開|個人|未定|なし|―)$/.test(p) && !/^\d/.test(p));
}
const CO_TAIL = /(建設|組|工務店|不動産|地所|建物|開発|ホールディングス|銀行|生命|保険|相互会社|信用金庫|電力|鉄道|商事|物産|工業|ハウス|株式会社|\(株\))$/;
const PERSON =/^[\p{Script=Han}]{1,3}[ 　][\p{Script=Han}\p{Script=Hiragana}]{1,3}$/u;
const RENOV = /(改修|リニューアル|増築|改築|耐震|免震化|内装|改装|補強|模様替|コンバージョン|リノベーション|用途変更|外装更新|外壁|設備更新|解体|保存|復原|修復|曳家)/;
function workType(title, f, tag) {
  const s = [title, f.title, tag ?? "", f.kind ?? "", f.scale ?? "", f.use ?? ""].join(" ").replace(/\brenewal\b/i, "リニューアル");
  const m = s.match(RENOV);
  if (m && !/新築/.test(s.replace(/[（(]仮称[）)]/, ""))) return m[1] + "工事";
  if (/新築|建替|建て替/.test(s)) return "新築工事";
  return "新築（ページに工事種別の明記なし）";
}
/**
 * 設計者（2026-11-20 追加）：詳細ページの「設計」欄の会社。「当社」は施工会社自身。
 * 欄が無く「設計施工」とあれば施工会社自身を設計者とする。個人名・監理だけの記載は除く
 */
function designersOf(it) {
  const raw = (it.design ?? "").normalize("NFKC").replace(/[（(][^）)]*[）)]/g, "").replace(/【[^】]*】/g, "、").replace(/および|及び|\+/g, "、").replace(/(当社|弊社|自社)[^、,，\/／・]*/g, "当社");
  if (/企業体|JV/.test(raw)) return []; // 設計の共同企業体は構成社と事業名の切り分けが難しいので使わない
  let a = raw ? splitCompanies(raw, it.company) : [];
  a = a.map((x) => x.replace(/^[一二12]級建築士事務所/, "").replace(/(株式会社)?[一二12]級建築士(事務所)?$/, "").replace(/(北陸|東北|九州|中国|四国|関西|中部|横浜|北海道|名古屋|大阪|東京)?(支店|支社|本店)$/, "").replace(/(東京|大阪|名古屋|九州|東北|北海道|関西|中部)?(本社|本店|支店|支社|事務所)$/, (m0, _a, _b, off, str) => (/(設計|建築)$/.test(str.slice(0, off)) ? m0 : "")));
  a = a.map((x) => x.replace(/^(基本設計|実施設計|設計監理|設計・監理|設計|監理)[:：]?\s*/, "")).map((x) => (/^(当社|弊社|自社)/.test(x) || (x.startsWith(it.company.slice(0, 2)) && !/設計|事務所|研究所|アーキ/.test(x)) ? it.company : ABBR[x] ?? x));
  a = a.filter((x) => x && x.length >= 2 && x.length <= 40 && !PERSON.test(x) && !/[:：]|^(監理|未定|非公開|ー|-)$/.test(x));
  if (!a.length && it.designBuild) a = [it.company];
  return [...new Set(a)];
}
// JV の略称（「鹿島・鉄建・小俣建設共同企業体」）
const ABBR = { 鹿島: "鹿島建設", 大林: "大林組", 大成: "大成建設", 清水: "清水建設", 竹中: "竹中工務店", 戸田: "戸田建設", 前田: "前田建設工業", 西松: "西松建設", 熊谷: "熊谷組", 鉄建: "鉄建建設", 東急: "東急建設", 奥村: "奥村組", 錢高: "錢高組", 飛島: "飛島建設", 三井住友: "三井住友建設", 長谷工: "長谷工コーポレーション" };
/** 施工の共同企業体の構成社。設計・監理の JV は除く。構成社が書かれていなければ partners は空で flag だけ立つ */
function jvInfo(text, self) {
  const out = new Set();
  let flag = false;
  for (const m of text.normalize("NFKC").matchAll(/([^\s。「」『』:：\n（）()]{0,60}?)\s?(?:特定)?(?:建設工事)?(?:共同企業体|JV)/g)) {
    if (/設計|監理|コンサル|事務所/.test(m[1])) continue;
    flag = true;
    for (let p of splitCompanies(m[1].replace(/^.*[はがをにで]/, ""), self)) {
      p = ABBR[p] ?? p;
      if (/(建設|組|工務店|工業|土木|ハザマ|フジタ)$/.test(p)) out.add(p);
    }
  }
  return { flag, partners: [...out] };
}

// ---- 取得 ----
let running = 0;
const waiters = [];
const slot = () => (running < 24 ? (running++, Promise.resolve()) : new Promise((r) => waiters.push(r)));
const release = () => { const w = waiters.shift(); if (w) w(); else running--; };
const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
function exportCsv(works) {
  mkdirSync(CSV_OUT, { recursive: true });
  const yahooPath = join(TMP, "yahoo-hits.json");
  const yahooHits = existsSync(yahooPath) ? JSON.parse(readFileSync(yahooPath, "utf8")) : {};
  const yahooNorm = (s) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[(（]仮称[)）]|仮称/g, "").replace(/[(（][^)）]*[)）]/g, "").replace(/(新築|建替|改修|増築)?(工事|計画|プロジェクト)$/g, "").replace(/株式会社|\(株\)/g, "").replace(/[\s・･\-ー－―‐_.,、。'’\"“”&＆!！:：/／]/g, "");
  const yahooLcs = (a, b) => { let best = 0; for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) { let k = 0; while (a[i + k] && a[i + k] === b[j + k]) k++; best = Math.max(best, k); } return best; };
  const cachedOfficialAddress = (it) => {
    if (!it.url) return "";
    try {
      const u = new URL(it.url);
      const f = join(CACHE, u.host, createHash("sha1").update(it.url).digest("hex") + ".html");
      if (!existsSync(f)) return "";
      const text = readFileSync(f, "utf8")
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;|&#160;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/\s+/g, " ");
      const pref = "北海道|東京都|京都府|大阪府|(?:青森|岩手|宮城|秋田|山形|福島|茨城|栃木|群馬|埼玉|千葉|神奈川|新潟|富山|石川|福井|山梨|長野|岐阜|静岡|愛知|三重|滋賀|兵庫|奈良|和歌山|鳥取|島根|岡山|広島|山口|徳島|香川|愛媛|高知|福岡|佐賀|長崎|熊本|大分|宮崎|鹿児島|沖縄)県";
      // 会社自身の住所（本社所在地・支店所在地など）は拾わない
      const notCo = "(?<!本社|本店|会社|支店|支社|営業所|事務所|工場|センター)";
      const full = text.match(new RegExp(`${notCo}(?:所在地|施工場所|工事場所|建設場所|建設地|住所)\\s*[：:]?\\s*((?:${pref})[^\\s、<>]{0,35})`))?.[1];
      if (full) return full;
      // 2026-11-25 追加：「所在地：浜松市〇〇」のように市区町村から始まる書き方（欄名の後に「：」があるものだけ）
      const city = text.match(new RegExp(`${notCo}(?:所在地|施工場所|工事場所|建設場所|建設地|場所)\\s*[：:]\\s*([^\\s、<>：:]{1,8}?(?:市|区|町|村|郡)[^\\s、<>]{0,25})`))?.[1];
      if (city && !/^(本社|当社|弊社|未定|非公開)/.test(city)) return (it.pref && !city.startsWith(it.pref) && /[都道府県]$/.test(it.pref) ? it.pref : "") + city;
      return "";
    } catch { return ""; }
  };
  const addressForCsv = (it) => {
    // 2026-11-25 追加：所在地が都道府県・市区町村までしかないときは、名前がほぼ一致し、都道府県（と市区町村）も合う
    // Yahoo!地域検索の住所で詳しくする
    if (it.loc && !/\d|[０-９]|丁目|番地/.test(it.loc)) {
      const hit = yahooHits[`${it.pref ?? prefOf(it.loc)}|${yahooNorm(it.title)}`];
      const a = yahooNorm(it.title), b = yahooNorm(hit?.name);
      const coarse = it.loc.normalize("NFKC").replace(/\s+/g, "");
      const city = coarse.replace(/^(北海道|東京都|京都府|大阪府|.{2,3}県)/, "").match(/^.+?(市|区|町|村|郡)/)?.[0] ?? "";
      if (hit?.address && Math.min(a.length, b.length) >= 4 && yahooLcs(a, b) / Math.min(a.length, b.length) >= 0.8 && (!prefOf(coarse) || hit.address.startsWith(prefOf(coarse))) && (!city || hit.address.includes(city)))
        return { value: hit.address, source: `Yahoo!地域検索（名称一致80%以上。公式の所在地「${it.loc}」と一致）` };
    }
    if (it.loc) return { value: it.loc, source: "" };
    const official = cachedOfficialAddress(it);
    if (official) return { value: official, source: "公式実績ページの所在地欄" };
    const hit = yahooHits[`${it.pref}|${yahooNorm(it.title)}`];
    if (!hit?.address) return { value: "", source: "" };
    const a = yahooNorm(it.title), b = yahooNorm(hit.name);
    return Math.min(a.length, b.length) >= 4 && yahooLcs(a, b) / Math.min(a.length, b.length) >= 0.8
      ? { value: hit.address, source: "Yahoo!地域検索（名称一致80%以上）" }
      : { value: "", source: "" };
  };
  const columns = ["会社名", "工事名", "用途", "所在地", "都道府県", "竣工年", "工期", "発注者・建築主", "運営会社", "設計会社", "建築会社", "構造・規模", "延床面積", "工事種別", "JV", "一覧ページのみ", "補足", "出典URL", "取得キー", "建物名からの推定事業者候補（要確認）", "一致ブランド名", "ブランド根拠URL"];
  const rows = [];
  const sources = [];
  for (const [key, data] of Object.entries(works)) {
    if (!data || !Array.isArray(data.items) || key === "userCsv" || key === "andoDairiseki") continue;
    const sourceItems = data.csvItems ?? data.items;
    const sourceUrl = data.sourceUrl ?? sourceItems.find((x) => x.url)?.url ?? "";
    const siteRoot = key.startsWith("crawl:") ? `https://${key.slice("crawl:".length)}/` : "";
    const state = sourceItems.length ? "取得データあり" : /入口が見つからない/.test(data.sourceNote ?? "") ? "施工実績リンク未特定" : sourceUrl ? "入口あり・取得0件要確認" : "入口リンク未記録";
    sources.push([key, data.company ?? data.name ?? "", siteRoot, sourceUrl, data.sourceNote ?? "", data.total ?? data.totalNote ?? "", sourceItems.length, state]);
    for (const it of sourceItems) {
      const address = addressForCsv(it);
      const pref = prefOf(address.value) ?? it.pref;
      const details = [it.kind, it.scale].filter(Boolean).join(" / ");
      const area = it.floorArea ?? it.area ?? details.match(/(?:延床|延べ床|延べ)面積[^0-9]*([\d,]+(?:\.\d+)?\s*(?:㎡|m2|m²|平方メートル))/)?.[1] ?? "";
      const scale = details.replace(/(?:延床|延べ床|延べ)面積[^0-9]*[\d,]+(?:\.\d+)?\s*(?:㎡|m2|m²|平方メートル)/g, "").replace(/\s*\/\s*$/, "").trim();
      const brand = inferBrandCompany(it.title);
      rows.push([
        it.company ?? data.company ?? data.name, it.title, it.use, address.value, pref, it.year, it.period,
        (it.clients ?? []).join("・"), it.operator, it.design, (it.builders ?? [it.company ?? data.company ?? data.name]).join("・"),
        scale, area, it.type, it.jv, it.listOnly ? "はい" : "いいえ", [it.extra, address.source].filter(Boolean).join(" / "), it.url, key,
        brand.company, brand.brand, brand.basisUrl,
      ]);
    }
  }
  // ユーザー提供CSVは公式一覧から作成された追加データなので、既存実績と重複する行だけ除いて統合CSVへ加える。
  // 会社名＋工事名を正規化して照合し、会社ごとの個別CSVが最終成果物に残らないようにする。
  const csvKey = (company, title) => `${corp(company ?? "").replace(/\s/g, "")}|${String(title ?? "").normalize("NFKC").replace(/^(?:建築|土木)\s*\d{4}年\d{1,2}月(?:竣工)?\s*/, "").replace(/[\s　「」『』【】（）()]/g, "")}`;
  const csvUrlKey = (company, value) => {
    try {
      const u = new URL(value), eid = u.searchParams.get("eid");
      return `${corp(company ?? "").replace(/\s/g, "")}|${u.host}${u.pathname}|${eid ? `eid=${eid}` : ""}`;
    } catch { return ""; }
  };
  const seenRows = new Set(rows.map((r) => csvKey(r[0], r[1])));
  const seenSourceUrls = new Set(rows.map((r) => csvUrlKey(r[0], r[17])).filter(Boolean));
  const userCsv = works.userCsv;
  if (userCsv && Array.isArray(userCsv.items)) {
    sources.push(["userCsv", userCsv.name ?? "ユーザー提供の施工実績一覧", "", "公式サイト実績ページ（元CSV内URL）", "既存CSVと会社名・工事名で重複を除いて統合", userCsv.total ?? userCsv.items.length, userCsv.items.length, "統合済み"]);
    for (const it of userCsv.items) {
      const company = it.company ?? userCsv.name;
      const k = csvKey(company, it.title);
      const sourceKey = csvUrlKey(company, it.url);
      if (!it.title || seenRows.has(k) || (sourceKey && seenSourceUrls.has(sourceKey))) continue;
      seenRows.add(k);
      if (sourceKey) seenSourceUrls.add(sourceKey);
      const details = [it.kind, it.scale].filter(Boolean).join(" / ");
      const area = it.floorArea ?? it.area ?? details.match(/(?:延床|延べ床|延べ)面積[^0-9]*([\d,]+(?:\.\d+)?\s*(?:㎡|m2|m²|平方メートル))/)?.[1] ?? "";
      const scale = details.replace(/(?:延床|延べ床|延べ)面積[^0-9]*[\d,]+(?:\.\d+)?\s*(?:㎡|m2|m²|平方メートル)/g, "").replace(/\s*\/\s*$/, "").trim();
      const brand = inferBrandCompany(it.title);
      rows.push([company, it.title, it.use, it.loc, it.pref, it.year, it.period, (it.clients ?? []).join("・"), it.operator, it.design, (it.builders ?? [company]).join("・"), scale, area, it.type, it.jv, it.listOnly ? "はい" : "いいえ", it.extra, it.url, "userCsv", brand.company, brand.brand, brand.basisUrl]);
    }
  }
  const output = (header, values) => [header.map(csvCell).join(","), ...values.map((row) => row.map(csvCell).join(","))].join("\r\n") + "\r\n";
  // ユーザー指示: 戸建てとダム・橋・道路等の土木インフラ候補は、主CSVの件数に含めず別ファイルへ分ける。
  // 除外は候補抽出（タイトル/用途の語）であり、別CSVに理由を残して後から確認できるようにする。
  const HOUSE_CANDIDATE = /一戸建|戸建住宅|戸建て|戸建|個人邸|個人住宅|[A-ZＡ-Ｚ]様(?:医院)?併用住宅|[A-ZＡ-Ｚ]様住宅|[A-ZＡ-Ｚ]様宅/;
  const CIVIL_CANDIDATE = /ダム|橋梁|橋りょう|トンネル|道路|河川|護岸|砂防|堤防|防潮堤|港湾|上下水|下水道|水路|造成|軌道|線路|発電所|変電所|送電|処理場|浄水場|ポンプ場|治山/;
  const mainRows = [], excludedRows = [];
  let houseCount = 0, civilCount = 0;
  for (const row of rows) {
    const text = `${row[1] ?? ""} ${row[2] ?? ""}`;
    const reasons = [];
    if (HOUSE_CANDIDATE.test(text)) { reasons.push("戸建て候補"); houseCount++; }
    if (CIVIL_CANDIDATE.test(text)) { reasons.push("土木インフラ候補"); civilCount++; }
    if (reasons.length) excludedRows.push([...row, reasons.join("・")]);
    else mainRows.push(row);
  }
  writeFileSync(join(CSV_OUT, "__dev_works_ready.csv"), "\uFEFF" + output(columns, mainRows), "utf8");
  writeFileSync(join(CSV_OUT, "__dev_excluded_candidates.csv"), "\uFEFF" + output([...columns, "除外候補理由"], excludedRows), "utf8");
  writeFileSync(join(CSV_OUT, "__dev_source_status.csv"), "\uFEFF" + output(["取得キー", "会社名", "公式サイト", "施工実績入口・出典URL", "取得メモ", "掲載件数・巡回ページ", "抽出件数", "状態"], sources), "utf8");
  console.error(`CSV出力: ${CSV_OUT}（主 ${mainRows.length}件、除外候補 ${excludedRows.length}件［戸建${houseCount}・土木${civilCount}］、会社・取得元 ${sources.length}件）`);
}
async function fetchAll() {
  const works = existsSync(join(TMP, "works.json")) ? JSON.parse(readFileSync(join(TMP, "works.json"), "utf8")) : {};
  const activeFlushers = new Map();
  const flushBeforeExit = (code) => {
    for (const flush of activeFlushers.values()) flush();
    writeFileSync(join(TMP, "works.json"), JSON.stringify(works, null, 1));
    exportCsv(works);
    process.exit(code);
  };
  const onSigint = () => flushBeforeExit(130);
  const onSigterm = () => flushBeforeExit(143);
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);
  // OFFICE_GC_CARDS_HOSTS（カンマ区切りのホスト）に挙げた会社は、一覧ページのカードから取る（2026-11-24 追加）
  const CARDS_HOSTS = new Set((process.env.OFFICE_GC_CARDS_HOSTS ?? "").split(",").filter(Boolean));
  for (const [name, host, start, opt] of [...CRAWL, ...CRAWL_MORE]) { const key = "crawl:" + host; if (!GC[key] || opt?.blocks || opt?.cards) GC[key] = makeCrawler(name, host, { start, ...(opt ?? {}), ...(CARDS_HOSTS.has(host) ? { cards: opt?.cards ?? true } : {}) }); }
  // 伊藤組土建は用途別の list.php に実績が分かれているため、各分類を1ページ目から最大30ページまで巡回する。
  GC["crawl:www.itogumi.co.jp"] = {
    name: "伊藤組土建",
    async list() {
      const cats = [["", "建築施設"], ["00021", "オフィス"], ["00022", "官公庁舎"], ["00023", "都市施設"], ["00024", "産業施設"], ["00025", "保育・教育施設"], ["00026", "商業施設"], ["00027", "医療施設"], ["00028", "福祉施設"], ["00029", "文化・スポーツ施設"], ["00030", "インフラ施設"], ["00031", "居住施設"], ["00032", "交通施設"], ["00033", "宗教施設"], ["00034", "リゾート・宿泊・温浴施設"], ["00035", "メガソーラー"]];
      const byUrl = new Map(), sources = [];
      for (const [cat, use] of cats) for (let p = 1; p <= 30; p++) {
        const url = `https://www.itogumi.co.jp/trackrecord/list.php?cat1=00001&cat2=${cat}${p > 1 ? `&pageno=${p}` : ""}`;
        sources.push(url);
        const h = await get(url);
        const links = [...h.matchAll(/<a[^>]+href=["']([^"']*detail\.php\?[^"']*eid=\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)];
        if (!links.length) break;
        for (const m of links) {
          const href = m[1].replace(/&amp;/g, "&");
          const itemUrl = new URL(href, url).href;
          const title = lines(m[2]).join(" ").replace(/\s+/g, " ").trim();
          const eid = itemUrl.match(/[?&]eid=(\d+)/)?.[1] ?? itemUrl;
          if (title && !byUrl.has(eid)) byUrl.set(eid, { title, url: itemUrl, use });
          else if (title && byUrl.get(eid)?.use === "建築施設" && use !== "建築施設") byUrl.set(eid, { title, url: itemUrl, use });
        }
      }
      return { total: byUrl.size, sourceUrl: [...new Set(sources)].join(" | "), items: [...byUrl.values()] };
    },
  };
  // 伊田テクノスは建築実績一覧に所在地・竣工年が並ぶため、建築一覧をページ送りで取得する。
  GC["crawl:www.idatechnos.co.jp"] = {
    name: "伊田テクノス",
    async list() {
      const base = "https://www.idatechnos.co.jp/works/architecture-works/", items = [], seen = new Set();
      for (let p = 1; p <= 30; p++) {
        const url = p === 1 ? base : `${base}page/${p}/`, h = await get(url);
        const cards = [...h.matchAll(/<li[^>]*class=["'][^"']*c-flex-3-clm[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi)];
        if (!cards.length) break;
        let added = 0;
        for (const m of cards) {
          const block = m[1], title = txt(block.match(/<h5[^>]*class=["'][^"']*p-works__ttl[^"']*["'][^>]*>([\s\S]*?)<\/h5>/i)?.[1] ?? "");
          const term = txt(block.match(/<p[^>]*class=["'][^"']*p-works__term[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "");
          const use = txt(block.match(/<p[^>]*class=["'][^"']*p-works__cat[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "建築施設");
          const href = block.match(/<a[^>]+href=["']([^"']+)["']/i)?.[1] ?? "";
          const itemUrl = href ? new URL(href, url).href : url;
          const id = itemUrl.replace(/\/$/, "");
          if (!title || seen.has(id)) continue;
          seen.add(id); added++;
          const bits = term.split(/[／/]/).map((x) => x.trim()).filter(Boolean);
          const loc = bits.find((x) => /(都|道|府|県|市|区|町|村)/.test(x)) ?? "";
          const year = term.match(/20\d{2}年/)?.[0] ?? "";
          items.push({ title, url: itemUrl, pref: prefOf(loc) ?? undefined, loc, year, use, noDetail: true });
        }
        if (!added && p > 1) break;
      }
      return { total: items.length, sourceUrl: base, items };
    },
  };
  // 鴻治組はカテゴリ一覧が独自の pnum ページ送りで、汎用巡回では実績カードを認識できない。
  GC["crawl:koujigumi.jp"] = {
    name: "鴻治組",
    async list() {
      const base = "https://koujigumi.jp/works/construction/", items = [], seen = new Set();
      for (let p = 1; p <= 30; p++) {
        const url = p === 1 ? base : `${base}?&pnum=${p}#section`, h = await get(url);
        const cards = [...h.matchAll(/<a[^>]+href=["']([^"']*\/works\/construction\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
        let added = 0;
        for (const m of cards) {
          const itemUrl = abs(url, m[1].replace(/&amp;/g, "&").split("#")[0]);
          if (new URL(itemUrl).pathname.replace(/\/$/, "") === "/works/construction") continue;
          const body = lines(m[2]).join(" ").replace(/\s+/g, " ").trim();
          const year = body.match(/20\d{2}年(?:\d{1,2}月)?/)?.[0] ?? "";
          const category = /(?:オフィス[／/]商業施設|学校|住宅|工場[／/]物流|公共施設|文化[／/]娯楽施設|医療[／/]福祉施設|宿泊施設|その他)/;
          const use = body.match(category)?.[0] ?? "";
          const title = body.replace(/^.*?20\d{2}年(?:\d{1,2}月)?\s*/, "").replace(category, "").trim();
          if (!title || seen.has(itemUrl)) continue;
          seen.add(itemUrl); added++;
          items.push({ title, url: itemUrl, pref: "広島県", use, year });
        }
        if (!added && p > 1) break;
      }
      return { total: items.length, sourceUrl: base, items };
    },
  };
  // RN建設は施工実績を公式APIから読み込むため、HTML巡回では一覧が空になる。APIの建築施設だけを取得する。
  GC["crawl:www.rncc.co.jp"] = {
    name: "RN建設",
    async list() {
      const base = "https://api.contents.01core.app/0dac88ff-b3f4-4f44-9459-5459789a1494/ConstructionArticleJa";
      const items = [], perPage = 50;
      let total = null;
      for (let page = 1; total === null || items.length < total; page++) {
        const sort = encodeURIComponent(JSON.stringify([{ Key: "YearCompleted", Order: "desc" }]));
        const data = await getJson(`${base}?PerPage=${perPage}&Page=${page}&SearchSort=${sort}`);
        if (!data || !Array.isArray(data.Contents)) break;
        total = Number(data.TotalCount) || 0;
        for (const x of data.Contents) {
          if (x.FieldType?.FieldTypeNameJa !== "建築" || !x.ConstructionName) continue;
          const pref = x.Prefecture?.Name_ja ?? "";
          if (!pref) continue; // 海外・所在地不明は全国物件CSVの対象外
          items.push({
            title: x.ConstructionName,
            url: `https://www.rncc.co.jp/portfolio/detail/?id=${x.UUID}`,
            pref,
            loc: `${pref}${x.Location ?? ""}`,
            year: x.YearCompleted ? `${x.YearCompleted}年` : "",
            use: (x.FieldFacilities ?? []).map((f) => f.FieldFacilitiesNameJa).filter(Boolean).join("・") || "建築施設",
            client: x.Client ?? "",
            design: x.Architects ?? "",
            scale: [x.Structure, x.Floors].filter(Boolean).join("／"),
            floorArea: x.Space ? `${x.Space}㎡` : "",
            noDetail: true,
          });
        }
        if (!data.Contents.length) break;
      }
      return { total: items.length, sourceUrl: "https://www.rncc.co.jp/portfolio/", items };
    },
  };
  // 京急建設の建築一覧は詳細をページ内モーダルに埋め込む形式で、汎用巡回では一部しか取れない。
  GC["crawl:www.keikyu-const.jp"] = {
    name: "京急建設",
    async list() {
      const base = "https://www.keikyu-const.jp/business/kenchiku/", h = await get(base), items = [];
      const blocks = [...h.matchAll(/<div class=["'][^"']*modal_meta[^"']*["']>([\s\S]*?)<\/div>/gi)];
      for (const m of blocks) {
        const block = m[1];
        const field = (label) => {
          const raw = block.match(new RegExp(`<span[^>]*class=["'][^"']*mod_info[^"']*["'][^>]*>\\s*${label}\\s*[:：]\\s*<\\/span>\\s*([^<]+)`, "i"))?.[1] ?? "";
          return txt(raw).trim();
        };
        const title = field("工事件名"), client = field("発注者"), date = field("竣工年月日");
        if (!title) continue;
        const before = h.slice(0, m.index), id = before.match(/id=["'](cat\d+_modal\d+)["'][^>]*>[\s\S]*$/i)?.[1] ?? `project-${items.length + 1}`;
        items.push({ title, url: `${base}#${id}`, client, year: date.match(/20\d{2}年/)?.[0] ?? "", use: "建築施設", noDetail: true });
      }
      return { total: items.length, sourceUrl: base, items };
    },
  };
  // 公式一覧の形式が汎用巡回の項目検出と合わない会社は、用途別一覧から直接読む。
  const valueOf = (text, label) => text.match(new RegExp(`${label}\\s*[:：]\\s*([^／/]+)`))?.[1]?.trim() ?? "";
  GC["crawl:www.iwatachizaki.jp"] = {
    name: "岩田地崎建設",
    async list() {
      const base = "https://www.iwatachizaki.jp/result/list.html", items = [];
      for (let p = 1; p <= 30; p++) {
        const url = p === 1 ? base : `${base}?os=${(p - 1) * 50}`, h = await get(url);
        const cards = [...h.matchAll(/<a href="(detail\/\d+\.html)"[^>]*>([\s\S]*?)<\/a>/gi)];
        if (!cards.length) break;
        for (const m of cards) {
          const lines0 = lines(m[2]), title = lines0.find((x) => !/^(竣工年月|施工場所)[:：]/.test(x)) ?? "";
          if (!title || CIVIL.test(title)) continue;
          const loc = lines0.find((x) => /^施工場所[:：]/.test(x))?.replace(/^施工場所[:：]\s*/, "") ?? "";
          const year = lines0.find((x) => /^竣工年月[:：]/.test(x))?.match(/20\d{2}/)?.[0] ?? "";
          items.push({ title, url: abs(url, m[1]), pref: prefOf(loc) ?? undefined, loc, year: year ? `${year}年` : "", use: "建築施設（用途詳細なし）", noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: base, items };
    },
  };
  GC["crawl:www.shinnihon-c.co.jp"] = {
    name: "新日本建設",
    async list() {
      const base = "https://www.shinnihon-c.co.jp/construction/works/";
      const cats = [["house", "住宅"], ["commerce", "商業施設"], ["medical", "医療・福祉施設"], ["hotel", "宿泊施設"], ["office", "オフィス"], ["factory", "工場・物流施設"], ["public", "公共・教育施設"], ["redevelopment", "再開発事業"]];
      const items = [], sources = [];
      for (const [cat, use] of cats) {
        const url = `${base}${cat}/`; sources.push(url);
        const h = await get(url);
        for (const m of h.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
          const block = m[1], dt = block.match(/<dt[^>]*>([\s\S]*?)<\/dt>/i), dd = block.match(/<dd[^>]*>([\s\S]*?)<\/dd>/i);
          const iframe = block.match(/data-dialog_iframe="([^"]+)"/i)?.[1];
          if (!dt || !dd || !iframe) continue;
          const title = txt(dt[1]), info = txt(dd[1]);
          if (!title) continue;
          items.push({ title, url: abs(url, iframe), pref: prefOf(valueOf(info, "所在地")) ?? undefined, loc: valueOf(info, "所在地"), year: valueOf(info, "竣工年"), use, scale: valueOf(info, "構造／規模"), floorArea: valueOf(info, "延床面積"), noDetail: true });
        }
      }
      return { total: null, sourceUrl: sources.join(" | "), items };
    },
  };
  GC["crawl:www.ohki.jp"] = {
    name: "大木建設",
    async list() {
      const url = "https://www.ohki.jp/ohki-construction-results";
      const h = await get(url), items = [];
      for (const m of h.matchAll(/<ul[^>]*>([\s\S]*?)<\/ul>/gi)) {
        const block = m[1]; if (!/名称/.test(block)) continue;
        const data = {};
        for (const li of block.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
          const line = txt(li[1]), pair = line.match(/^(.+?)\s*[:：]\s*(.*)$/);
          if (pair) data[pair[1].trim()] = pair[2].trim();
        }
        if (!data["名称"]) continue;
        const before = h.slice(Math.max(0, m.index - 1200), m.index);
        const headings = [...before.matchAll(/<h[2-5][^>]*>([\s\S]*?)<\/h[2-5]>/gi)];
        const use = txt(headings.at(-1)?.[1] ?? "建築・施設");
        const loc = data["所在地"] ?? "", summary = data["工事概要"] ?? "";
        if (CIVIL.test(`${use} ${data["名称"]} ${summary}`)) continue;
        items.push({ title: data["名称"], url, loc, pref: prefOf(loc) ?? undefined, client: data["発注者"], use, kindText: summary, scaleText: summary, noDetail: true });
      }
      return { total: items.length, sourceUrl: url, items };
    },
  };
  GC["crawl:www.giken-kk.co.jp"] = {
    name: "岐建",
    async list() {
      const base = "https://www.giken-kk.co.jp/works/", items = [];
      for (let p = 1; p <= 30; p++) {
        const url = p === 1 ? base : `${base}page/${p}/`, h = await get(url);
        const cards = [...h.matchAll(/<div class="lcl-item">([\s\S]*?)<\/div>\s*<div class="lcl-item">|<div class="lcl-item">([\s\S]*?)<\/div>\s*<\/div>\s*<div class="lcl-item"/gi)];
        const blocks = [...h.matchAll(/<div class="lcl-item">([\s\S]*?)(?=<div class="lcl-item">|<div class="lcl-fix-item|$)/gi)].map((m) => m[1]);
        if (!blocks.length) break;
        const modals = new Map([...h.matchAll(/<div id="(fix\d+)" class="lcl-fix-item[^"]*">([\s\S]*?)(?=<div id="fix\d+" class="lcl-fix-item|$)/gi)].map((m) => [m[1], m[2]]));
        for (const b of blocks) {
          const id = b.match(/data-id="#(fix\d+)"/)?.[1], title = txt(b.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] ?? "");
          if (!id || !title) continue;
          const category = txt(b.match(/class="lcl-item-ico--cat"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "");
          const year = txt(b.match(/class="lcl-item-meta-day"[^>]*>([\s\S]*?)<\/li>/i)?.[1] ?? "");
          const loc = txt(b.match(/class="lcl-item-meta-place"[^>]*>([\s\S]*?)<\/li>/i)?.[1] ?? "");
          const detail = modals.get(id) ?? "";
          const table = Object.fromEntries([...detail.matchAll(/<tr[^>]*>\s*<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi)].map((m) => [txt(m[1]), txt(m[2])]));
          items.push({ title, url: `${url}#${id}`, pref: prefOf(loc) ?? undefined, loc, year, use: category || "建築施設", client: table["発注者"] ?? "", design: table["設計"] ?? "", scale: table["構造"] ?? "", floorArea: table["規模"] ?? "", kindText: table["工事概要"] ?? "", noDetail: true });
        }
      }
      return { total: null, sourceUrl: base, items };
    },
  };
  GC["crawl:www.meikokensetsu.co.jp"] = {
    name: "名工建設",
    async list() {
      const base = "https://www.meikokensetsu.co.jp/performance/list/?a=0&b=0";
      const data = await getJson("https://www.meikokensetsu.co.jp/jisseki.json");
      const items = (data?.jisseki ?? []).filter((x) => (x.bumon ?? []).some((v) => String(v) === "11")).map((x) => {
        const use = data.youto?.[String(x.youto)]?.name ?? "建築施設";
        const scale = x.kouzou ?? "";
        return { title: x.title ?? "", url: `${base}#${x.id}`, pref: prefOf(x.place ?? "") ?? undefined, loc: x.place ?? "", year: x.kansei?.match(/\d{4}/)?.[0] ? `${x.kansei.match(/\d{4}/)[0]}年` : "", client: x.builder ?? "", use, scale, floorArea: scale.match(/延\s*[\d,.]+\s*㎡/)?.[0] ?? "", noDetail: true };
      });
      return { total: items.length, sourceUrl: "https://www.meikokensetsu.co.jp/jisseki.json", items };
    },
  };
  GC["crawl:www.kitano.co.jp"] = {
    name: "北野建設",
    async list() {
      const api = "https://www.kitano.co.jp/wp-json/v1/works/worksSearchData.json";
      const data = await getJson(api), items = [];
      for (const x of Array.isArray(data) ? data : []) {
        const p = x.purpose ?? {}, loc = p.location ?? "";
        if (x.purposeCategory !== "建築" || !PREFS.some((pref) => loc.includes(pref))) continue;
        const completion = (p.completion ?? []).find((v) => /^(19|20)\d{2}$/.test(String(v))) ?? "";
        items.push({ title: x.title ?? "", url: `https://www.kitano.co.jp/works/search/#/?modal=${x.id}`, pref: prefOf(loc) ?? undefined, loc, year: completion ? `${completion}年` : "", client: p.order ?? "", design: (p.design ?? []).join("・") + (p.design_text ? ` ${p.design_text}` : ""), use: (p.use ?? []).join("・") || x.subCategory || "建築施設", scale: [p.structure, p.scale].filter(Boolean).join("／"), floorArea: p.area ?? "", kindText: p.others ?? "", noDetail: true });
      }
      return { total: items.length, sourceUrl: api, items };
    },
  };
  GC["crawl:moriya-recruit.jp"] = {
    name: "守谷商会",
    async list() {
      const url = "https://moriya-recruit.jp/jigyo/jisseki/", h = await get(url), items = [];
      for (const section of h.matchAll(/<div class="item">([\s\S]*?)(?=<div class="item">|<\/div>\s*<\/section>|$)/gi)) {
        const block = section[1], use = txt(block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] ?? "建築施設");
        if (CIVIL.test(use)) continue;
        for (const [i, m] of [...block.matchAll(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/gi)].entries()) {
          const title = txt(m[1]); if (!title) continue;
          items.push({ title, url: `${url}#project-${items.length + 1}`, use: use.replace(/^●/, ""), noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: url, items };
    },
  };
  GC["crawl:www.daitetsu.co.jp"] = {
    name: "大鉄工業",
    async list() {
      const api = "https://www.daitetsu.co.jp/assets/data/produce.json";
      const data = await getJson(api);
      const category = { station: "駅施設", public: "公共施設", culture: "文化・スポーツ施設", education: "教育施設", hospital: "医療・福祉施設", commercial: "商業施設", condominium: "住宅・マンション", hotel: "宿泊施設", plant: "生産・物流施設", "e-building": "鉄道施設", "railroad-building": "鉄道施設", design: "設計・施工物件", seismic: "耐震改修", "e-maintenance": "維持・改修" };
      const items = (Array.isArray(data) ? data : []).filter((x) => x.division === "construction").map((x) => ({ title: x.title ?? "", url: abs("https://www.daitetsu.co.jp/", x.link ?? x.id), pref: undefined, year: x.year ? `${x.year}年` : "", use: (x.categories ?? []).map((c) => category[c] ?? c).join("・") || "建築施設", noDetail: true }));
      return { total: items.length, sourceUrl: api, items };
    },
  };
  GC["crawl:www.jken.co.jp"] = {
    name: "ジェイアール東海建設",
    async list() {
      const url = "https://www.jken.co.jp/business/architecture/list_all/", h = await get(url), items = [];
      const eraYear = (s) => {
        const m = s.match(/(令和|平成|昭和)(\d+)年度竣工/); if (!m) return "";
        const base = { 令和: 2018, 平成: 1988, 昭和: 1925 }[m[1]];
        return `${base + Number(m[2])}年`;
      };
      for (const m of h.matchAll(/<p class="works_list_copy">([\s\S]*?)<\/p>/gi)) {
        const block = m[1], title = txt(block.replace(/<span[\s\S]*?<\/span>/i, ""));
        if (!title) continue;
        const yearText = txt(block.match(/<span[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "");
        items.push({ title, url: `${url}#project-${items.length + 1}`, year: eraYear(yearText), use: "建築施設", noDetail: true });
      }
      return { total: items.length, sourceUrl: url, items };
    },
  };
  GC["crawl:www.ichiken.co.jp"] = {
    name: "イチケン",
    async list() {
      const base = "https://www.ichiken.co.jp/works/", items = [];
      for (let p = 1; p <= 60; p++) {
        const url = p === 1 ? base : `${base}page/${p}/`, h = await get(url);
        const cards = [...h.matchAll(/<div class="c-archive02__item">([\s\S]*?)<\/div>\s*(?=<div class="c-archive02__item">|<nav|<div class="c-pager|$)/gi)].map((m) => m[1]);
        if (!cards.length) break;
        for (const b of cards) {
          const href = b.match(/<a href="([^"]+)" class="c-archive02__item-in/i)?.[1];
          const title = txt(b.match(/class="c-archive02__item-head[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "");
          const tags = [...b.matchAll(/<li class="c-tag01__item">([\s\S]*?)<\/li>/gi)].map((m) => txt(m[1]));
          if (!href || !title) continue;
          items.push({ title, url: abs(url, href), pref: prefOf(tags.find((x) => PREFS.includes(x)) ?? "") ?? undefined, loc: tags.find((x) => PREFS.includes(x)) ?? "", use: tags.find((x) => !PREFS.includes(x) && !/年代/.test(x)) ?? "建築施設", year: tags.find((x) => /年代/.test(x)) ?? "", noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: base, items: dedupe(items) };
    },
  };
  GC["crawl:www.daiichi-kensetsu.co.jp"] = {
    name: "第一建設工業",
    async list() {
      const base = "https://www.daiichi-kensetsu.co.jp/works/category/building/", items = [];
      for (let p = 1; p <= 60; p++) {
        const url = p === 1 ? base : `${base}page/${p}/`, h = await get(url);
        const cards = [...h.matchAll(/<li[^>]*>\s*<a href="(https:\/\/www\.daiichi-kensetsu\.co\.jp\/works\/\d+\/)"[^>]*>([\s\S]*?)<\/a>\s*<\/li>/gi)];
        if (!cards.length) break;
        for (const m of cards) {
          const title = txt(m[2].match(/class="c1_title"[^>]*>\s*<em[^>]*>([\s\S]*?)<\/em>/i)?.[1] ?? "");
          if (title) items.push({ title, url: m[1], use: "建築施設", noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: base, items: dedupe(items) };
    },
  };
  GC["crawl:www.magara.co.jp"] = {
    name: "真柄建設",
    async list() {
      const base = "https://www.magara.co.jp/modules/works/index.php", items = [];
      for (let offset = 0; offset < 1000; offset += 10) {
        const url = `${base}?page=result&orderby=lidA&min=${offset}&show=10`, h = await get(url);
        const rows = [...h.matchAll(/<tr class="(?:odd|even)">([\s\S]*?)(?=<tr class="(?:odd|even)">|<\/table>)/gi)].map((m) => m[1]);
        if (!rows.length) break;
        for (const b of rows) {
          const d = b.match(/href=['"](?:https:\/\/www\.magara\.co\.jp\/modules\/works\/)?index\.php\?page=detail&amp;lid=(\d+)[^'"]*['"][^>]*>\s*<strong>([\s\S]*?)<\/strong>/i);
          if (!d) continue;
          const title = txt(d[2]), category = txt(b.match(/href=['"]index\.php\?page=viewcat[^'"]*['"][^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? "");
          if (!title || CIVIL.test(`${title} ${category}`)) continue;
          const detailUrl = `${base}?page=detail&lid=${d[1]}&gm=0&orderby=lidA`;
          const labels = lines(b.replace(/<br\s*\/?>/gi, "\n")).filter((x) => /^(発注|発注者|設計)：/.test(x));
          const client = labels.find((x) => /^発注/.test(x))?.replace(/^発注者?：/, "") ?? "";
          const design = labels.find((x) => /^設計：/.test(x))?.replace(/^設計：/, "") ?? "";
          const pref = prefOf(title) ?? undefined;
          items.push({ title, url: detailUrl, pref, loc: pref ?? "", use: category || "建築施設", client, design, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: base, items: dedupe(items) };
    },
  };
  GC["crawl:www.matsumura-gumi.co.jp"] = {
    name: "松村組",
    async list() {
      const base = "https://www.matsumura-gumi.co.jp/gallery/", h = await get(base), items = [];
      const attr = (block, prop, key) => {
        const re = key
          ? new RegExp(`<li[^>]*data-key=[\"']${key}[\"'][^>]*data-val=[\"']([^\"']*)`, "i")
          : new RegExp(`<div[^>]*data-prop=[\"']${prop}[\"'][^>]*data-val=[\"']([^\"']*)`, "i");
        return txt(block.match(re)?.[1] ?? "");
      };
      for (const m of h.matchAll(/<li>\s*([\s\S]*?data-prop=[\"']url[\"'][\s\S]*?)<\/li>/gi)) {
        const b = m[1], title = attr(b, "title"), url = attr(b, "url"), loc = attr(b, "", "所在地"), completion = attr(b, "", "竣工");
        const category = b.match(/data-prop=[\"']cat_type[\"'][\s\S]*?data-val=[\"']([^\"']*)/i)?.[1] ?? "";
        const use = b.match(/data-prop=[\"']cat_subType[\"'][\s\S]*?data-val=[\"']([^\"']*)/i)?.[1] ?? "建築施設";
        if (!title || !url || /doboku|土木/i.test(category)) continue;
        const year = completion.match(/(?:19|20)\d{2}/)?.[0] ?? "";
        items.push({ title, url, loc, pref: prefOf(loc) ?? undefined, year: year ? `${year}年` : "", use, noDetail: true });
      }
      return { total: items.length, sourceUrl: base, items: dedupe(items) };
    },
  };
  GC["crawl:www.takamatsu-const.co.jp"] = {
    name: "髙松建設",
    async list() {
      const base = "https://www.takamatsu-const.co.jp/works/", items = [];
      for (let p = 1; p <= 100; p++) {
        const url = p === 1 ? base : `${base}page/${p}/`, h = await get(url);
        const cards = [...h.matchAll(/<a href="(https:\/\/www\.takamatsu-const\.co\.jp\/works\/detail-\d+\/)"[^>]*class="c-card\d+__in[^"]*"[\s\S]*?<p class="c-card\d+__head">([\s\S]*?)<\/p>/gi)];
        if (!cards.length) break;
        for (const m of cards) {
          const title = txt(m[2]);
          if (title) items.push({ title, url: m[1], use: "建築施設", noDetail: false });
        }
      }
      return { total: items.length, sourceUrl: base, items: dedupe(items) };
    },
  };
  GC["crawl:www.ohmoto.co.jp"] = {
    name: "大本組",
    async list() {
      const base = "https://www.ohmoto.co.jp/works/";
      const categories = ["use-commercial", "use-office", "use-industry-logistics", "use-medical-welfare", "use-accommodation", "use-culture-education", "use-residential", "use-dam-river", "use-road", "use-railway", "use-port-airport", "use-residential-park", "use-energy-infra", "use-others", "2000", "year-2001-2005", "year-2006-2010", "year-2011-2015", "year-2016-2020", "year-2021-2025", "year-2026-2030"];
      const items = [];
      for (const cat of categories) {
        const url = `${base}${cat}/`, h = await get(url);
        for (const m of h.matchAll(/<div class="projectArchiveItem"[^>]*data-year="([^"]*)"[^>]*>[\s\S]*?<a href="([^"]+)">[\s\S]*?<h3 class="projectArchiveTitle">[\s\S]*?<span class="el_text">([\s\S]*?)<\/span>/gi)) {
          const title = txt(m[3]), link = abs(url, m[2]), year = m[1].match(/(?:19|20)\d{2}/)?.[0] ?? "";
          if (!title || !/\/works\/[a-z0-9-]+\.html$/i.test(link)) continue;
          items.push({ title, url: link, year: year ? `${year}年` : "", use: "建築・土木施設", noDetail: false });
        }
      }
      return { total: items.length, sourceUrl: base, items: dedupe(items) };
    },
  };
  GC.daiho = {
    name: "大豊建設",
    async list() {
      const categories = ["office", "housing", "medical-welfare", "factory-warehouse", "commercial-store", "educational-cultural", "overseas", "environmental", "other"], items = [];
      for (const cat of categories) for (let p = 1; p <= 80; p++) {
        const url = `https://www.daiho.co.jp/case/category/${cat}/${p === 1 ? "" : `page/${p}/`}`, h = await get(url);
        const cards = [...h.matchAll(/<li class="case-list__item[\s\S]*?<a href="([^"]+)">([\s\S]*?)<\/a>[\s\S]*?<\/li>/gi)];
        if (!cards.length) break;
        for (const m of cards) {
          const b = m[2], field = (label) => txt(b.match(new RegExp(`<dt[^>]*>${label}<\\/dt>\\s*<dd[^>]*>([\\s\\S]*?)<\\/dd>`, "i"))?.[1] ?? "");
          const title = field("名称"), loc = field("施工地"), client = field("発注者"), link = abs(url, m[1]);
          if (title) items.push({ title, url: link, loc, pref: prefOf(loc) ?? undefined, client, use: cat, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: "https://www.daiho.co.jp/case/", items: dedupe(items) };
    },
  };
  GC["crawl:www.mzec.co.jp"] = {
    name: "馬淵建設",
    async list() {
      const categories = [["architectural", "建築施設"], ["renewal", "リニューアル・改修"]], items = [];
      for (const [cat, use] of categories) {
        const url = `https://www.mzec.co.jp/business/${cat}/results/`, h = await get(url);
        let index = 0;
        for (const m of h.matchAll(/<p class="\s*c-img_comment">([\s\S]*?)<\/p>/gi)) {
          const raw = txt(m[1]), year = raw.match(/(?:19|20)\d{2}年/)?.[0] ?? "", title = raw.replace(/^(?:19|20)\d{2}年\s*\d{0,2}月?\s*/, "").trim();
          if (title) items.push({ title, url: `${url}#project-${++index}`, year, use, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: "https://www.mzec.co.jp/results/", items: dedupe(items) };
    },
  };
  GC["crawl:www.suzunaka.co.jp"] = {
    name: "鈴中工業",
    async list() {
      const base = "https://suzunakakogyo.co.jp/projects/", h = await get(base), items = [];
      const cards = [...h.matchAll(/<div class="cProjectItem js-search-item"([^>]*)>/gi)];
      for (let i = 0; i < cards.length; i++) {
        const m = cards[i], b = h.slice(m.index, cards[i + 1]?.index ?? h.length);
        const attrs = m[1];
        const types = attrs.match(/data-search-business-types="([^"]*)"/)?.[1] ?? "";
        if (!types.includes("architecture")) continue;
        const id = attrs.match(/data-post-id="(\d+)"/)?.[1] ?? "";
        const title = txt(b.match(/class="cProjectItem__title[^\"]*">([\s\S]*?)<\/p>/i)?.[1] ?? "");
        const loc = txt(b.match(/class="cProjectItem__area_text[^\"]*">([\s\S]*?)<\/p>/i)?.[1] ?? "").replace(/^工事地域\s*\/\s*/, "");
        const use = txt(b.match(/class="cProjectItem__thumbnail_category_item_text">([\s\S]*?)<\/p>/i)?.[1] ?? "建築施設");
        const category = types.includes("renovation") || types.includes("repair") || types.includes("seismic") || types.includes("demolition") ? "（改修・修繕等を含む）" : "";
        if (title && id) items.push({ title, url: `${base}#project-${id}`, loc, pref: prefOf(loc) ?? undefined, use: use + category, noDetail: true });
      }
      return { total: items.length, sourceUrl: base, items: dedupe(items) };
    },
  };
  GC["crawl:www.sata.co.jp"] = {
    name: "佐田建設",
    async list() {
      const base = "https://www.sata.co.jp/works", h = await get(base), items = [];
      const cards = [...h.matchAll(/<a href="([^"]+)" class="card03"[^>]*>/gi)];
      for (let i = 0; i < cards.length; i++) {
        const m = cards[i], b = h.slice(m.index, cards[i + 1]?.index ?? h.length);
        const title = txt(b.match(/class="card03_title">([\s\S]*?)<\/h4>/i)?.[1] ?? "");
        const category = txt(b.match(/class="card03_category"[\s\S]*?<li>([\s\S]*?)<\/li>/i)?.[1] ?? "");
        if (!title || /土木/.test(category)) continue;
        const dl = Object.fromEntries([...b.matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/gi)].map((x) => [txt(x[1]), txt(x[2])]));
        const loc = dl["地域"] ?? "", year = dl["完成"] ?? "";
        items.push({ title, url: abs(base, m[1]), loc, pref: prefOf(loc) ?? undefined, year, use: dl["用途"] ?? category, noDetail: false });
      }
      return { total: items.length, sourceUrl: base, items: dedupe(items) };
    },
  };
  GC["crawl:www.haseko.co.jp"] = {
    name: "長谷工コーポレーション",
    async list() {
      const base = "https://www.haseko.co.jp/hc/technology/works/";
      const pages = ["purpose/mansion.html", "purpose/building.html", "purpose/logistics.html", "purpose/senior.html", "purpose/other.html", "area/shutoken.html", "area/kinkiken.html", "area/toukaiken.html", "year/2025.html", "year/2024.html", "year/2023.html", "year/2022.html", "year/2021.html", "year/past.html"];
      const items = [], seen = new Set();
      for (const page of pages) {
        const url = base + page, h = await get(url);
        for (const m of h.matchAll(/<a href="([^"]*hc_works_entry_\d+\.html)"[^>]*>\s*<div class="column">[\s\S]*?<p class="textLink"><span>([\s\S]*?)<\/span><\/p>/gi)) {
          const link = abs(url, m[1]), title = txt(m[2]);
          if (!title || seen.has(link)) continue;
          seen.add(link); items.push({ title, url: link, use: "マンション・建築施設" });
        }
      }
      return { total: items.length, sourceUrl: base + "index.html", items };
    },
  };
  GC["crawl:www.kawa-ken.co.jp"] = {
    name: "川口建設",
    async list() {
      const base = "https://www.kawa-ken.co.jp/works/", items = [], seen = new Set();
      for (let p = 1; p <= 100; p++) {
        const url = p === 1 ? base : `${base}page/${p}/`, h = await get(url);
        const cards = [...h.matchAll(/<li class="works-list__item">([\s\S]*?)<\/li>/gi)];
        if (!cards.length) break;
        for (const m of cards) {
          const b = m[1], title = txt(b.match(/class="works-list__name">([\s\S]*?)<\/p>/i)?.[1] ?? "");
          const year = txt(b.match(/class="works-list__year">竣工年：([\s\S]*?)<\/p>/i)?.[1] ?? "");
          const link = b.match(/<a[^>]+href="([^"]+)"/i)?.[1] ?? "";
          const use = txt(b.match(/<h2[^>]*>[\s\S]*?<span[^>]*class="title-t2__ja[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "建築施設");
          if (title && link && !seen.has(link)) { seen.add(link); items.push({ title, url: abs(url, link), year, use }); }
        }
      }
      return { total: items.length, sourceUrl: base, items };
    },
  };
  GC["crawl:www.dnc.co.jp"] = {
    name: "大日本土木",
    async list() {
      const base = "https://www.dnc.co.jp/works_cat/building_works/";
      const urls = new Set();
      let pages = 1;
      for (let p = 1; p <= pages && p <= 200; p++) {
        const u = p === 1 ? base : `${base}page/${p}/`;
        const h = await get(u);
        for (const m of h.matchAll(/href=["'](?:https?:\/\/www\.dnc\.co\.jp)?(\/works\/\d+)["']/g)) urls.add(`https://www.dnc.co.jp${m[1]}`);
        for (const m of h.matchAll(/\/works_cat\/building_works\/page\/(\d+)\//g)) pages = Math.max(pages, +m[1]);
      }
      const items = [];
      for (const url of urls) {
        const h = await get(url, { detail: true });
        if (!h) continue;
        const f = fields(h);
        const title = txt(h.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s*[-｜|]\s*大日本土木株式会社.*$/i, "").trim();
        const lines0 = f.text.split("\n").map((s) => s.trim()).filter(Boolean);
        const idx = lines0.indexOf("建築");
        const use = idx >= 0 ? lines0[idx + 1] ?? "建築" : "建築";
        if (!title || /土木|橋梁|トンネル|道路|河川|港湾/.test(title)) continue;
        items.push({ title, url, pref: prefOf(f.loc), loc: f.loc, year: f.done, use, scale: f.scale, floorArea: f.area, client: f.client, design: f.design, kind: f.kind });
      }
      return { total: urls.size, sourceUrl: base, totalNote: `公式建築実績 ${urls.size} 件（${pages}ページ）`, items: dedupe(items) };
    },
  };
  // 増岡組: 公式サイトの公開WP APIが建築工事を含む施工実績一覧をJSONで返す。
  // HTMLのトップだけをたどる汎用巡回では一部しか取れないため、API一覧から建築工事カテゴリを全件取得する。
  GC["crawl:www.masuoka-g.co.jp"] = {
    name: "増岡組",
    async list() {
      const sourceUrl = "https://www.masuoka-g.co.jp/wp-json/wp/works/search";
      const data = await getJson(sourceUrl);
      const items = (data?.html ?? []).filter((x) => x.category === "建築工事" && x.title && x.link && PREFS.includes(x.prefecture)).map((x) => ({
        title: txt(x.title), url: x.link, pref: x.prefecture, year: x.year ? `${x.year}年` : "", use: "建築施設", kindText: "建築工事", noDetail: true,
      }));
      return { total: data?.count?.works_category?.architecture ?? items.length, sourceUrl, note: "公式施工実績APIの建築工事カテゴリ。海外・自社開発・土木カテゴリは除外。", items };
    },
  };
  // 村本建設: 公式アーカイブのページ分割一覧に建築/土木区分・完成時期・工事場所が掲載されている。
  // 詳細ページを大量に開かず、建築区分だけを一覧から取得する。
  GC["crawl:www.muramoto.co.jp"] = {
    name: "村本建設",
    async list() {
      const items = [];
      const pageCount = 66; // 公式一覧の data-max_page
      for (let p = 1; p <= pageCount; p++) {
        const url = p === 1 ? "https://www.muramoto.co.jp/works" : `https://www.muramoto.co.jp/works/page/${p}`;
        const h = await get(url);
        const cards = [...h.matchAll(/<li class="works_content_([^"]+)"[^>]*>([\s\S]*?)<\/li>/gi)];
        if (!cards.length) break;
        for (const [, category, card] of cards) {
          if (category !== "architecture") continue;
          const field = (cls) => { const m = card.match(new RegExp(`<[^>]*class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)<\\/[^>]+>`, "i")); return txt(m?.[1] ?? ""); };
          const link = card.match(/<a href="([^"]+)"/i)?.[1] ?? "";
          const title = field("works_content_list_title");
          const loc = field("works_content_list_order");
          const date = field("works_content_list_date");
          if (!title || !link || !loc) continue;
          items.push({ title, url: link, loc, pref: prefOf(loc) ?? undefined, year: date.match(/20\d{2}/)?.[0] ? `${date.match(/20\d{2}/)[0]}年` : "", use: field("works_content_list_type") || "建築施設", noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: "https://www.muramoto.co.jp/works", note: "公式施工実績一覧の建築カテゴリのみ（全66ページ確認）", items };
    },
  };
  // 島村工業: 公開WP APIの建築カテゴリとリニューアルカテゴリから一覧を取得する。
  // 詳細ページを大量に開かず、タイトル・施工者・公開日・用途分類・公式出典を保持する。
  GC["crawl:shimamura-k.co.jp"] = {
    name: "島村工業",
    async list() {
      const items = [];
      const buildingCats = new Set([9, 10, 11, 12, 13, 14, 15, 16, 18, 24]);
      const renewalCats = new Set([19, 20, 21, 22, 23]);
      for (let p = 1; p <= 10; p++) {
        const url = `https://shimamura-k.co.jp/wp-json/wp/v2/works?per_page=100&page=${p}`;
        const data = await getJson(url);
        if (!Array.isArray(data) || !data.length) break;
        for (const x of data) {
          const cats = x.works_cat ?? [];
          const renewal = cats.some((id) => renewalCats.has(id));
          if (!renewal && !cats.some((id) => buildingCats.has(id))) continue;
          const title = txt(x.title?.rendered ?? "");
          if (!title || !x.link) continue;
          const use = cats.map((id) => ({ 9: "店舗・商業施設", 10: "学校・教育施設", 11: "医療施設", 12: "福祉施設", 13: "工場・倉庫施設", 14: "事務所施設", 15: "共同住宅", 16: "公共施設", 18: "建築", 19: "リニューアル", 20: "耐震・解体・環境整備", 21: "その他", 22: "外部改修", 23: "内部改修", 24: "住宅" }[id])).filter(Boolean).join("・");
          items.push({ title, url: x.link, use: use || "建築施設", year: "", pref: undefined, tag: renewal ? "改修" : "", noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: "https://shimamura-k.co.jp/works/cat/construction", note: "公式WP APIの建築・リニューアル実績。土木カテゴリは除外。所在地・竣工年はAPI一覧にないため空欄。", items };
    },
  };
  // 吉田組: 公式サイトで公開している建築カテゴリ別の事例（公共・住宅/マンション・医療福祉・オフィス/工場）を巡回する。
  GC["crawl:www.yoshidagumi.co.jp"] = {
    name: "吉田組",
    async list() {
      const base = "https://www.yoshidagumi.co.jp/building/";
      const root = await get(base);
      const cats = [...root.matchAll(/<a href="(https:\/\/www\.yoshidagumi\.co\.jp\/building\/[^"?#]+\/)"[^>]*>([\s\S]*?)<\/a>/gi)]
        .map((m) => ({ url: m[1], label: txt(m[2]) })).filter((x) => /施工事例/.test(x.label));
      const items = [];
      for (const cat of cats) {
        const h = await get(cat.url);
        const links = [...h.matchAll(/<a href="(https:\/\/www\.yoshidagumi\.co\.jp\/building\/[^"?#]+\.html)"[^>]*>([\s\S]*?)<\/a>/gi)];
        for (const m of links) {
          const title = txt(m[2]);
          if (!title || /^(詳細|MORE|一覧|戻る)$/.test(title)) continue;
          items.push({ title, url: m[1], use: cat.label.replace(/施工事例/g, "").trim() || "建築施設" });
        }
      }
      return { total: items.length, sourceUrl: base, note: "公式の建築施工事例カテゴリ4種。土木カテゴリは除外。", items };
    },
  };
  // 内藤建設: 公式施工実績のページ分割一覧から、土木カテゴリ以外の建築案件を取る。
  GC["crawl:naito-csc.jp"] = {
    name: "内藤建設",
    async list() {
      const items = [];
      for (let p = 1; p <= 50; p++) {
        const url = p === 1 ? "https://naito-csc.jp/works/" : `https://naito-csc.jp/works/page/${p}/`;
        const h = await get(url);
        const cards = [...h.matchAll(/<a href="(https:\/\/naito-csc\.jp\/works\/p\d+\/)"[^>]*class="[^"]*c-worklist-item[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)];
        if (!cards.length) break;
        for (const [, detail, card] of cards) {
          const title = txt(card.match(/<h2[^>]*class="worklist-ttl"[^>]*>([\s\S]*?)<\/h2>/i)?.[1] ?? "");
          if (!title) continue;
          const categories = [...card.matchAll(/<span[^>]*class="cate[^\"]*"[^>]*>([\s\S]*?)<\/span>/gi)].map((m) => txt(m[1]));
          if (categories.some((x) => /土木/.test(x))) continue;
          const year = card.match(/<p[^>]*class="time"[^>]*>\s*(20\d{2})年竣工/i)?.[1] ?? "";
          const uses = categories.filter((x) => x.startsWith("#")).map((x) => x.slice(1)).join("・");
          items.push({ title, url: detail, year: year ? `${year}年` : "", use: uses || "建築施設", tag: categories.join("・"), noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: "https://naito-csc.jp/works/", note: "公式一覧ページを50件単位で保存。土木カテゴリは除外し、建築・改修実績を取得。住所と竣工年のない項目は空欄。", items };
    },
  };
  // 山田組: 建築実績は1ページ内の見出し・所在地・発注者・竣工年ブロックに直接掲載。
  // 汎用クローラーでは詳細リンクが無く拾えないため、公式のページ番号順に読み取る。
  GC["crawl:www.yd-g.co.jp"] = {
    name: "山田組",
    async list() {
      const items = [];
      for (let p = 1; p <= 10; p++) {
        const url = `https://www.yd-g.co.jp/sekoujitsuseki_page_doboku/kenchiku${String(p).padStart(2, "0")}.html`;
        const h = await get(url);
        if (!h || !/施工実績/.test(h) || !/<h[34][^>]*>/i.test(h)) break;
        const heads = [...h.matchAll(/<h[34][^>]*>([\s\S]*?)<\/h[34]>/gi)];
        for (let i = 0; i < heads.length; i++) {
          const title = txt(heads[i][1]).replace(/\s+/g, " ").trim();
          if (!title || /^(建築事業|施工実績|担当者からのコメント|施工実績_P\d+)$/i.test(title)) continue;
          const block = h.slice(heads[i].index + heads[i][0].length, heads[i + 1]?.index ?? h.length);
          const body = txt(block).replace(/\s+/g, " ").trim();
          const rawLoc = body.match(/所在地\s*[／/:：]\s*([^●]{2,60})/)?.[1]?.trim() ?? "";
          const loc = /^(?:静岡県|.+?[都道府県])/.test(rawLoc) ? rawLoc : rawLoc ? `静岡県${rawLoc}` : "";
          const year = body.match(/竣工年\s*[／/:：]\s*((?:19|20)\d{2}年(?:\d{1,2}月)?)/)?.[1] ?? "";
          const client = body.match(/発注者\s*[／/:：]\s*([^●]{2,80})/)?.[1]?.replace(/様.*/, "").trim() ?? "";
          const use = body.match(/用途\s*[：:]\s*([^　\s●。]+)/)?.[1] ?? "建築施設";
          items.push({ title, url, pref: "静岡県", loc, year, client, use, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: "https://www.yd-g.co.jp/sekoujitsuseki_page_doboku/kenchiku01.html", note: "山田組公式の建築実績ページをページ番号順に取得。戸建ては通常の除外判定で別CSVに分離。", items: dedupe(items) };
    },
  };
  // 遠鉄建設: 施工実績はVueの一覧カードで、一般的なリンク本文解析では抽出できない。
  // ページ番号順にカードから案件名・カテゴリ・公式詳細URLを集め、詳細は既存の項目抽出に渡す。
  GC["crawl:www.entetsukensetsu.co.jp"] = {
    name: "遠鉄建設",
    async list() {
      const items = [];
      for (let p = 1; p <= 30; p++) {
        const base = `https://www.entetsukensetsu.co.jp/works?page=${p}`;
        const h = await get(base);
        const cards = [...h.matchAll(/<a\s+href="(\/works\/[^"?#]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
        if (!cards.length) break;
        for (const [, path, card] of cards) {
          const title = txt(card.match(/<div[^>]*class="item-text[^\"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? card.match(/<img[^>]*alt="([^"]+)"/i)?.[1] ?? "").trim();
          const tag = txt(card.match(/<div[^>]*class="text"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "").trim();
          if (!title || /^(詳細|MORE|一覧)$/.test(title)) continue;
          items.push({ title, url: new URL(path, "https://www.entetsukensetsu.co.jp/").href, use: tag || "建築施設", tag });
        }
      }
      return { total: items.length, sourceUrl: "https://www.entetsukensetsu.co.jp/works", note: "遠鉄建設公式の施工実績カードをページ順に抽出。詳細ページから所在地・竣工年等を補足し、土木・設備等は通常の分類で別扱い。", items: dedupe(items) };
    },
  };
  // 荒木組: 施工実績一覧はJavaScriptが data_list.html を読み込んで組み立てるため、元データを直接取得する。
  GC["crawl:www.arakigumi.com"] = {
    name: "荒木組",
    async list() {
      const base = "https://www.arakigumi.com/construction/data_list.html";
      const h = await get(base);
      const items = [];
      for (const m of h.matchAll(/<ul\b([^>]*class="item_data"[^>]*)>([\s\S]*?)<\/ul>/gi)) {
        const attrs = m[1], card = m[2];
        const category = attrs.match(/data-category="([^"]*)"/i)?.[1] ?? "";
        if (/土木工事/.test(category)) continue;
        const area = attrs.match(/data-area="([^"]*)"/i)?.[1] ?? "";
        const title = txt(card.match(/<li[^>]*class="title"[^>]*>([\s\S]*?)<\/li>/i)?.[1] ?? "").trim();
        const page = txt(card.match(/<li[^>]*class="page"[^>]*>([\s\S]*?)<\/li>/i)?.[1] ?? "").trim();
        if (!title || !page) continue;
        const pref = prefOf(area) ?? "岡山県";
        const loc = area ? (/^(北海道|東京都|京都府|大阪府|.{2,3}県)/.test(area) ? area : `${pref}${area}`) : "";
        items.push({ title, url: `https://www.arakigumi.com/construction/detail/${page}.html`, pref, loc, use: category || "建築施設", tag: category });
      }
      return { total: items.length, sourceUrl: base, note: "荒木組公式施工実績のJavaScript用データ一覧から建築カテゴリを抽出。詳細ページも取得し、土木カテゴリは除外。", items: dedupe(items) };
    },
  };
  // 山本建設（静岡）: 正しい施工実績URLは index.php?KW=architecture&Page=N。
  // 8件ずつのカードに所在地・発注者・竣工年などが本文表示されるため、ページ順に一覧から保存する。
  GC["crawl:www.yamamotokensetu.co.jp"] = {
    name: "山本建設",
    async list() {
      const items = [];
      const value = (body, label) => body.match(new RegExp(`〖${label}〗\\s*([^〖〗]+)`))?.[1]?.trim() ?? "";
      for (let p = 1; p <= 40; p++) {
        const url = `https://www.yamamotokensetu.co.jp/architecture/onstruction/index.php?KW=architecture&Page=${p}`;
        const h = await get(url);
        const heads = [...h.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/gi)];
        if (!heads.length) break;
        for (let i = 0; i < heads.length; i++) {
          const title = txt(heads[i][1]).replace(/\s+/g, " ").trim();
          if (!title || /^(施工実績|WORKS)$/i.test(title)) continue;
          const block = h.slice(heads[i].index + heads[i][0].length, heads[i + 1]?.index ?? h.length);
          const body = txt(block).replace(/\s+/g, " ").trim();
          const prev = h.slice(Math.max(0, heads[i].index - 500), heads[i].index);
          const id = prev.match(/works\s*(\d+)/i)?.[1] ?? `${p}-${i + 1}`;
          const loc = value(body, "場所");
          const done = value(body, "竣工(?:年度|年月日)");
          const client = value(body, "発注者");
          const use = value(body, "用途");
          items.push({ title, url: `${url}#works-${id}`, pref: prefOf(loc) ?? undefined, loc, year: done, client, use: use || value(body, "概要") || "建築施設", extra: "公式施工実績一覧に掲載" , noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: "https://www.yamamotokensetu.co.jp/architecture/onstruction/index.php?KW=architecture&Page=1", note: "山本建設公式の施工実績を正しい一覧URLからページ番号順に取得。住所・竣工情報は一覧記載分を保存し、戸建て・土木は通常の分類で分離。", items: dedupe(items) };
    },
  };
  // 太啓建設: 案件カードのリンク先が一覧ディレクトリ外にあるため、建築実績一覧の3ページを直接読む。
  GC["crawl:www.taikei-con.co.jp"] = {
    name: "太啓建設",
    async list() {
      const items = [];
      for (let p = 1; p <= 20; p++) {
        const sourceUrl = p === 1 ? "https://www.taikei-con.co.jp/creations/construction/" : `https://www.taikei-con.co.jp/creations/construction/page/${p}/`;
        const h = await get(sourceUrl);
        const cards = [...h.matchAll(/<a\b[^>]*class="[^"]*c-creation-item[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
        if (!cards.length) break;
        for (const [, href, card] of cards) {
          const title = txt(card.match(/<p[^>]*class="title"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "").trim();
          const loc = txt(card.match(/<span[^>]*class="place"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "").trim();
          const done = txt(card.match(/<span[^>]*class="time"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "").trim();
          if (!title) continue;
          items.push({ title, url: abs(sourceUrl, href), pref: prefOf(loc) ?? undefined, loc, year: done.replace(/竣工$/, ""), use: "建築事業" });
        }
      }
      return { total: items.length, sourceUrl: "https://www.taikei-con.co.jp/creations/construction/", note: "太啓建設公式の建築実績一覧をページ番号順に取得。住所・竣工情報は一覧記載分を保存し、詳細ページから発注者等を補足。", items: dedupe(items) };
    },
  };
  // 新井組（神戸）: 従来の /work/ ではなく、実績一覧は /work/index.php?cat=1。
  // 一覧から埋め込み詳細ページを取り、5ページ分を番号順に取得する。
  GC["crawl:www.araigumi.co.jp"] = {
    name: "新井組",
    async list() {
      const items = [];
      const prefectures = { 大阪: "大阪府", 東京: "東京都", 兵庫: "兵庫県", 京都: "京都府", 愛知: "愛知県", 奈良: "奈良県", 滋賀: "滋賀県", 神奈川: "神奈川県", 埼玉: "埼玉県", 千葉: "千葉県", 茨城: "茨城県", 宮城: "宮城県", 福岡: "福岡県", 岡山: "岡山県", 広島: "広島県" };
      for (const offset of [0, 8, 16, 24, 32, 40, 48, 56, 64, 72]) {
        const sourceUrl = `https://www.araigumi.co.jp/work/index.php?cat=1&offset=${offset}`;
        const h = await get(sourceUrl);
        const cards = [...h.matchAll(/<li[^>]*>\s*<a[^>]*data-src="([^"]*detail\.php\?seq=\d+)"[^>]*>([\s\S]*?)<\/a>\s*<\/li>/gi)];
        if (!cards.length) break;
        for (const [, detail, card] of cards) {
          const title = txt(card.match(/<p[^>]*class="title[^\"]*"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "").trim();
          const info = txt(card.match(/<p[^>]*class="info[^\"]*"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
          if (!title) continue;
          const year = info.match(/(?:19|20)\d{2}年/)?.[0] ?? "";
          const region = info.replace(year, "").replace(/[／/\s]/g, "").trim();
          const pref = Object.entries(prefectures).find(([k]) => region.includes(k))?.[1] ?? "";
          const loc = pref || region;
          items.push({ title, url: abs(sourceUrl, detail), pref: pref || undefined, loc, year, use: "建築・土木施工実績" });
        }
      }
      return { total: items.length, sourceUrl: "https://www.araigumi.co.jp/work/index.php?cat=1", note: "新井組公式の実績一覧をページ順に取得し、埋め込み詳細ページから発注者・所在地等を補足。土木工事は通常の別分類。", items: dedupe(items) };
    },
  };
  // ソネック: 公式の建築実績一覧は一ページに建築案件を掲載。土木・リニューアル一覧は対象外。
  GC["crawl:www.sonec-const.co.jp"] = {
    name: "ソネック",
    async list() {
      const sourceUrl = "https://www.sonec-const.co.jp/works/list/architecture/index.html";
      const h = await get(sourceUrl), items = [], seen = new Set();
      for (const m of h.matchAll(/<a href="([^"]*\/works\/detail\/architecture\/\d+\.html)"[^>]*>([\s\S]*?)<\/a>/gi)) {
        const url = abs(sourceUrl, m[1]);
        if (seen.has(url)) continue;
        seen.add(url);
        const text = txt(m[2]);
        const year = text.match(/(20\d{2})年\d{2}月\s*竣工/)?.[1] ?? "";
        const title = text.replace(/\s*20\d{2}年\d{2}月\s*竣工\s*$/, "").trim();
        if (!title) continue;
        items.push({ title, url, year: year ? `${year}年` : "", use: "建築施設（用途詳細未記載）", noDetail: true });
      }
      return { total: items.length, sourceUrl, note: "公式の建築事業一覧のみ。土木・リニューアル事業は除外。住所・設計者等は一覧非掲載。", items };
    },
  };
  // 九鉄工業: 公式の建築事業一覧（宿泊・商業・教育・医療・福祉・事務所・工場・共同住宅等）。
  // 土木・線路事業の一覧には入らず、建築カテゴリだけを取得する。
  GC["crawl:www.kyutetsu.co.jp"] = {
    name: "九鉄工業",
    async list() {
      const sourceUrl = "https://www.kyutetsu.co.jp/works/architecture/";
      const h = await get(sourceUrl), items = [], seen = new Set();
      const labels = { 1: "宿泊施設", 2: "商業施設", 3: "教育施設", 4: "病院施設", 5: "老人福祉施設", 6: "事務所", 7: "工場・倉庫・その他", 8: "共同住宅・寮", 9: "鉄道施設", 10: "耐震改修" };
      for (const m of h.matchAll(/<div id="list(\d{2})">([\s\S]*?)(?=<div id="list\d{2}">|<\/section>|$)/gi)) {
        const n = Number(m[1]);
        for (const a of m[2].matchAll(/<a href="#(modal\d+_\d+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
          const id = a[1], card = a[2], title = txt(card.match(/<img[^>]*alt="([^"]+)"/i)?.[1] ?? card);
          if (!title || seen.has(id)) continue;
          seen.add(id);
          const block = h.match(new RegExp(`<[^>]+id=["']${id}["'][^>]*>[\\s\\S]*?(?=<[^>]+id=["']modal\\d+_\\d+["']|$)`, "i"))?.[0] ?? "";
          const f = block ? fields(block) : {};
          items.push({ title, url: `${sourceUrl}#${id}`, loc: f.loc ?? "", pref: prefOf(f.loc ?? "") ?? undefined, year: f.done ?? "", client: f.client ?? "", design: f.design ?? "", operator: f.operator ?? "", use: labels[n] ?? "建築施設", scale: f.scale ?? "", floorArea: f.area ?? "", noDetail: true });
        }
      }
      return { total: items.length, sourceUrl, note: "公式の建築事業10カテゴリのみ。土木・線路事業は対象外。", items: dedupe(items) };
    },
  };
  // 広成建設: 公式施工実績の建築カテゴリをページ順に取得。土木・線路は含めない。
  GC["crawl:www.koseikensetsu.co.jp"] = {
    name: "広成建設",
    async list() {
      const sourceUrl = "https://www.koseikensetsu.co.jp/example/";
      const categories = [[19, "建築事業"], [47, "鉄道施設"], [48, "商業施設・事務所等"], [49, "公共・教育・福祉"], [50, "集合住宅"]];
      const items = [], seen = new Set();
      for (const [cat, use] of categories) for (let page = 1; page <= 100; page++) {
        const url = `https://www.koseikensetsu.co.jp/example?category_id=${cat}${page > 1 ? `&page=${page}` : ""}`;
        const h = await get(url);
        const cards = [...h.matchAll(/<div class="works-item">([\s\S]*?)<\/div>\s*<\/div>\s*<\/a>/gi)];
        if (!cards.length) break;
        for (const m of cards) {
          const b = m[1], href = b.match(/<a href="([^"]+)"/i)?.[1] ?? "";
          const title = txt(b.match(/class="works-item-ttl"[^>]*>([\s\S]*?)<\/h2>/i)?.[1] ?? "");
          if (!href || !title || seen.has(href)) continue;
          seen.add(href);
          const bits = [...b.matchAll(/<span>([\s\S]*?)<\/span>/gi)].map((x) => txt(x[1]));
          const loc = bits.find((x) => prefOf(x)) ?? "";
          const year = bits.find((x) => /20\d{2}年/.test(x)) ?? "";
          const description = txt(b.match(/class="works-item-txt"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "");
          const detail = abs(url, href);
          items.push({ title, url: detail, loc, pref: prefOf(loc) ?? undefined, year, use: `${use}${description ? `／${description}` : ""}`, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl, note: "公式施工実績の建築・鉄道施設・商業・公共教育福祉・集合住宅カテゴリ。土木・線路カテゴリは対象外。", items: dedupe(items) };
    },
  };
  // 京王建設: 公式建築実績のインライン詳細から名称・竣工年月・所在地・発注者等を取得する。
  GC["crawl:www.keio-const.co.jp"] = {
    name: "京王建設",
    async list() {
      const sourceUrl = "https://www.keio-const.co.jp/showcase/building.html";
      const h = await get(sourceUrl), items = [];
      for (const m of h.matchAll(/<section id="((?:residence|commercial|facility)-detail-\d+)"[^>]*>([\s\S]*?)<\/section>/gi)) {
        const id = m[1], block = m[2], f = fields(block);
        const title = txt(block.match(/class="c-modal__ttl c-modal__ttl--showcase"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "");
        const use = txt(block.match(/class="p-showcase-info__cat[^\"]*"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "建築施設");
        if (!title) continue;
        items.push({ title, url: `${sourceUrl}#${id}`, loc: f.loc ?? "", pref: prefOf(f.loc ?? "") ?? undefined, year: f.done ?? "", client: f.client ?? "", use, scale: f.scale ?? "", floorArea: f.area ?? "", noDetail: true });
      }
      return { total: items.length, sourceUrl, note: "公式建築実績36件。インライン詳細の竣工年月・所在地・発注者・構造規模を取得。土木・線路・リニューアル一覧は対象外。", items: dedupe(items) };
    },
  };
  // 國場組: 公式実績紹介から事務所・医療福祉・商業・教育文化・宿泊のみ取得する。
  // 住宅施設カテゴリは戸建てとの判別が一覧でできないため対象外。土木カテゴリも対象外。
  GC["crawl:www.kokubagumi.co.jp"] = {
    name: "國場組",
    async list() {
      const sourceUrl = "https://www.kokubagumi.co.jp/works.php";
      const h = await get(sourceUrl), items = [], seen = new Set();
      const categories = [["a01", "事務所・庁舎"], ["a02", "医療・福祉施設"], ["a03", "商業・娯楽施設"], ["a04", "教育・文化施設"], ["a05", "宿泊施設"]];
      for (const [id, use] of categories) {
        const start = h.indexOf(`id="${id}"`);
        if (start < 0) continue;
        const next = h.slice(start + 1).search(/id="a\d{2}"/i);
        const section = h.slice(start, next >= 0 ? start + 1 + next : h.length);
        let index = 0;
        for (const table of section.matchAll(/<table class="tbl_work[^\"]*"[^>]*>([\s\S]*?)<\/table>/gi)) {
          const block = table[0], f = fields(block);
          const title = f.pname ?? "";
          if (!title || seen.has(`${title}|${f.done ?? ""}`)) continue;
          seen.add(`${title}|${f.done ?? ""}`);
          const summary = txt(block.match(/<th[^>]*>概要<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? "");
          items.push({ title, url: `${sourceUrl}#${id}-${++index}`, year: f.done ?? "", use, scale: summary, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl, note: "公式一覧の事務所・医療福祉・商業・教育文化・宿泊カテゴリ。住宅施設は戸建て判別ができないため除外し、土木カテゴリも除外。所在地・発注者は一覧非掲載。", items: dedupe(items) };
    },
  };
  // 京成建設: 公式実績の建築系7カテゴリから個別詳細ページを取得する。鉄道土木・一般土木は対象外。
  GC["crawl:www.keisei-const.jp"] = {
    name: "京成建設",
    async list() {
      const sourceUrl = "https://www.keisei-const.jp/achieve/index.php";
      const categories = [[1, "ホテル・リゾート施設"], [2, "マンション・集合住宅"], [4, "事務所・商業施設"], [9, "鉄道建築"], [6, "営業所・物流施設"], [5, "医療・福祉施設"], [7, "教育施設"]];
      const items = [], seen = new Set();
      for (const [id, use] of categories) {
        const url = `${sourceUrl}?id=${id}`;
        const h = await get(url), i = h.indexOf('<section id="achieve_menu">');
        if (i < 0) continue;
        const section = h.slice(i);
        for (const m of section.matchAll(/onClick=['"]select_window\(['"]?(\d+)['"]?\)['"][^>]*>([^<]+)<\/a>/gi)) {
          const [, projectId, rawTitle] = m, title = txt(rawTitle), detail = `https://www.keisei-const.jp/achieve/window.php?id=${projectId}`;
          if (!title || seen.has(detail)) continue;
          seen.add(detail);
          items.push({ title, url: detail, use, noDetail: false });
        }
      }
      return { total: items.length, sourceUrl, note: "公式実績のホテル・マンション・商業・鉄道建築・物流・医療福祉・教育の7カテゴリ。鉄道土木・一般土木は除外。所在地・竣工年は個別詳細ページから取得。", items };
    },
  };
  // 長電建設: 公式の民間・商業施設実績を取得。公共土木タブと住宅事業部門は対象外。
  GC["crawl:www.nagadenkensetu.com"] = {
    name: "長電建設",
    async list() {
      const sourceUrl = "https://www.nagadenkensetu.com/modules/build/";
      const h = await get(sourceUrl), items = [], seen = new Set();
      const tabs = [["tab1", "民間建築施設"], ["tab4", "商業施設"]];
      for (const [tab, use] of tabs) {
        const start = h.indexOf(`id="${tab}"`);
        if (start < 0) continue;
        const next = h.slice(start + 1).search(/id="tab\d"/i);
        const section = h.slice(start, next >= 0 ? start + 1 + next : h.length);
        for (const m of section.matchAll(/<img[^>]+alt="([^\"]+)"/gi)) {
          const title = txt(m[1]);
          if (!title || /^(工事施工実績|民間工事施工実績|商業施設)$/.test(title) || seen.has(title)) continue;
          seen.add(title);
          items.push({ title, url: `${sourceUrl}#${tab}-${items.length + 1}`, use, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl, note: "公式の民間工事・商業施設タブのみ。公共建設・土木・住宅事業部門は対象外。施設名に住所・竣工年の記載がないものは空欄。", items };
    },
  };
  // 石橋建設工業: 公式の公共施設・その他民間のみ。戸建て、道路・造成等は一覧カテゴリから除外する。
  GC["crawl:www.ishi-ken.co.jp"] = {
    name: "石橋建設工業",
    async list() {
      const sourceUrl = "https://www.ishi-ken.co.jp/works/", items = [], seen = new Set();
      for (const [cat, use] of [["wc05", "公共施設"], ["wc07", "民間建築施設"]]) for (let page = 1; page <= 20; page++) {
        const url = `https://www.ishi-ken.co.jp/works/workscategory/${cat}${page > 1 ? `/page/${page}` : ""}`;
        const h = await get(url);
        const links = [...new Set([...h.matchAll(/href="(https:\/\/www\.ishi-ken\.co\.jp\/works\/\d+)"/gi)].map((m) => m[1]))];
        if (!links.length) break;
        for (const detail of links) {
          if (seen.has(detail)) continue;
          seen.add(detail);
          const d = await get(detail, { detail: true });
          if (!d) continue;
          const title = txt(d.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s*[-｜|]\s*石橋建設工業.*$/i, "").trim();
          const description = txt(d.match(/<meta name="description" content="([^"]*)"/i)?.[1] ?? "");
          const loc = /^(?:[一-龯ぁ-んァ-ン]+市|[一-龯ぁ-んァ-ン]+区|[一-龯ぁ-んァ-ン]+町|[一-龯ぁ-んァ-ン]+村|.{2,3}[都道府県])/.test(description) ? description : "";
          if (!title || /(道路|橋りょう|橋梁|河川|造成|仮置場|側溝|治山|砂防|個人邸|個人住宅|戸建|住宅建替|家様)/.test(title)) continue;
          items.push({ title, url: detail, loc, pref: prefOf(loc) ?? undefined, use, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl, note: "公式カテゴリの公共施設・その他民間から抽出。戸建てと土木実績を除外。詳細ページの概要欄を所在地候補として保持。", items: dedupe(items) };
    },
  };
  // 平野組: 公式実績の教育・医療福祉・公共オフィス・生産物流・商業施設を巡回する。
  // 住宅・マンションカテゴリと土木カテゴリは戸建て・インフラ混在のため取得しない。
  GC["crawl:www.hiranogumi.co.jp"] = {
    name: "平野組",
    async list() {
      const sourceUrl = "https://www.hiranogumi.co.jp/works/";
      const categories = [[1, "教育・文化施設"], [2, "医療・福祉施設"], [3, "公共・オフィス"], [5, "生産・物流施設"], [6, "商業施設"]];
      const items = [], seen = new Set();
      for (const [cat, use] of categories) for (let page = 1; page <= 20; page++) {
        const url = `https://www.hiranogumi.co.jp/category/works/works${cat}/${page > 1 ? `page/${page}/` : ""}`;
        const h = await get(url);
        const links = [...h.matchAll(/<a[^>]+href="(https:\/\/www\.hiranogumi\.co\.jp\/(?!category\/)[^"#?]+\/)"[^>]*>([\s\S]*?)<\/a>/gi)];
        if (!links.length) break;
        for (const m of links) {
          const detail = m[1], title = txt(m[2]);
          if (!title || title.length < 3 || seen.has(detail) || /\/(?:service|technology|works|about|recruit|csr|contact|partner|category)\//i.test(new URL(detail).pathname) || /^(施工実績|事業紹介|事業内容|社会貢献|技術情報|企業情報|採用情報|お問い合わせ|お問合せ|詳しく見る)$/.test(title)) continue;
          if (/(戸建|個人邸|個人住宅|道路|橋梁|橋りょう|河川|治山|治水|造成|ライフライン|水道|下水)/.test(title)) continue;
          seen.add(detail);
          items.push({ title, url: detail, use, noDetail: false });
        }
      }
      return { total: items.length, sourceUrl, note: "公式の教育文化・医療福祉・公共オフィス・生産物流・商業カテゴリ。住宅・マンションと土木カテゴリは対象外。", items };
    },
  };
  // 鴻池組: 設計本部の公式実績一覧（建築用途別）から建物用途が明らかな案件を取得する。
  GC["crawl:www.konoike.co.jp"] = {
    name: "鴻池組",
    async list() {
      const sourceUrl = "https://www.konoike.co.jp/archi_design/work/work_list/";
      const h = await get(sourceUrl), items = [], seen = new Set();
      const eligibleUse = /オフィス|庁舎|生産|物流|データセンター|ホテル|宿泊|医療|福祉|教育|研究|文化|商業|スポーツ|レジャー|マンション|集合住宅|公共|公益|歴史的建造物/;
      for (const m of h.matchAll(/<div class="work_base">([\s\S]*?)<!--\s*work_base_end\s*-->/gi)) {
        const b = m[1], href = b.match(/<a[^>]+href="([^"]*\/archi_design\/work\/detail\/\d+)"/i)?.[1] ?? "";
        const title = txt(b.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1] ?? "");
        const year = txt(b.match(/class="cate_day"[\s\S]*?<li>([\s\S]*?)<\/li>/i)?.[1] ?? "");
        const use = txt(b.match(/class="cate"[\s\S]*?<li>([\s\S]*?)<\/li>/i)?.[1] ?? "");
        if (!href || !title || !eligibleUse.test(use) || seen.has(href)) continue;
        seen.add(href);
        items.push({ title, url: abs(sourceUrl, href), year, use, noDetail: false });
      }
      return { total: items.length, sourceUrl, note: "公式設計本部の実績一覧から建築用途が明記された案件のみ。詳細ページから建築主・所在地・設計・構造・竣工年月等を取得。その他・土木用途は除外。", items };
    },
  };
  // 東レ建設: 公式用途別実績一覧から集合住宅・施設・オフィス・店舗を取得。戸建て・土木・改修カテゴリは除外。
  GC["crawl:www.toray-tcc.co.jp"] = {
    name: "東レ建設",
    async list() {
      const categories = [["mansion", "マンション・寮"], ["chalier", "分譲マンション"], ["iryo", "医療・福祉施設"], ["kyoiku", "教育・研修施設"], ["syakai", "社会・文化施設"], ["seisan", "生産施設・研究所"], ["sports", "スポーツ施設"], ["butsuryu", "物流施設"], ["tenpo", "店舗"], ["office", "オフィス"]];
      const items = [], seen = new Set();
      for (const [cat, use] of categories) {
        const sourceUrl = `https://www.toray-tcc.co.jp/construction/results/${cat}/`;
        const h = await get(sourceUrl);
        for (const m of h.matchAll(/<img[^>]+alt="([^\"]+)"/gi)) {
          const title = txt(m[1]);
          if (!title || /^(?:'TORAY'.*|東レ建設|Toray Group|ZERO to WONDERFUL)$/.test(title) || seen.has(title)) continue;
          seen.add(title);
          items.push({ title, url: `${sourceUrl}#${encodeURIComponent(title)}`, use, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: "https://www.toray-tcc.co.jp/construction/results/", note: "公式のマンション・寮、分譲マンション、医療福祉、教育研修、社会文化、生産研究、スポーツ、物流、店舗、オフィス一覧。戸建て・土木・改修カテゴリは除外。公式一覧に所在地・竣工年なし。", items };
    },
  };
  // 大野建設: 公式施工事例の埋め込みJSONから施設用途を抽出。住宅ブランド側の戸建ては対象外。
  GC["crawl:www.oono.gr.jp"] = {
    name: "大野建設",
    async list() {
      const sourceUrl = "https://www.oono.gr.jp/works/";
      const h = await get(sourceUrl);
      const raw = h.match(/const QMS3_ITEMS = (\[[\s\S]*?\]);/)?.[1] ?? "[]";
      let data = [];
      try { data = JSON.parse(raw); } catch { data = []; }
      const eligible = /ホテル|寺院|店舗|商業|学校|教育|公共|文化財|工場|倉庫|物流|事務所|法人社屋|病院|医療|福祉|介護|高齢者|マンション|共同住宅/;
      const items = data.filter((x) => x.title && (x.category_list ?? []).some((c) => eligible.test(c.name))).map((x) => {
        const use = (x.category_list ?? []).map((c) => c.name).filter((v) => eligible.test(v)).join("・") || "建築施設";
        const place = (x.hashtag_list ?? []).map((t) => t.name).find((v) => /市|区|町|村/.test(v)) ?? "";
        return { title: txt(x.title).replace(/\s*様$/, "").trim(), url: `https://www.oono.gr.jp/works/detail.php?id=${x.id}`, loc: place ? `埼玉県${place}` : "", pref: place ? "埼玉県" : undefined, use, noDetail: true };
      });
      return { total: items.length, sourceUrl, note: "公式施工事例JSONからホテル・商業・学校・公共文化・工場物流・事務所・医療福祉・集合住宅を抽出。住宅ブランドの戸建て事例は対象外。詳細ページの一覧では所在地は市区町村タグまで、竣工年は非掲載。", items: dedupe(items) };
    },
  };
  // 梶岡建設: 公式の建築公共・民間カテゴリのみ。住宅カテゴリと土木カテゴリを除外する。
  GC["crawl:www.kajioka.co.jp"] = {
    name: "梶岡建設",
    async list() {
      const items = [], seen = new Set();
      for (const [category, use] of [["public", "公共建築施設"], ["private", "商業・民間施設"]]) for (let page = 1; page <= 100; page++) {
        const base = `https://www.kajioka.co.jp/category/works/architecture/${category}`;
        const url = page === 1 ? base : `${base}/page/${page}`;
        const h = await get(url);
        const links = [...new Set([...h.matchAll(/href="(https:\/\/www\.kajioka\.co\.jp\/works\/[^" ]+\.html)"/gi)].map((m) => m[1]))];
        if (!links.length) break;
        for (const detail of links) {
          if (seen.has(detail)) continue;
          seen.add(detail);
          const d = await get(detail, { detail: true });
          if (!d) continue;
          const title = txt(d.match(/<meta property="og:title" content="([^"]+)"/i)?.[1] ?? d.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i)?.[1] ?? d.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s*[–—-]\s*岡山県の総合建設業.*$/i, "").replace(/\s*[-｜|].*$/, "").trim();
          const f = fields(d);
          const year = txt(d.match(/<th[^>]*>竣工年度<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? "");
          if (!title || /(戸建|個人邸|個人住宅|道路|橋梁|橋りょう|河川|造成|土木|治山|砂防)/.test(title)) continue;
          items.push({ title, url: detail, loc: f.loc ?? "", pref: prefOf(f.loc ?? "") ?? undefined, year: f.done ?? year, use: f.use ?? use, client: f.client ?? "", design: f.design ?? "", scale: f.scale ?? "", floorArea: f.area ?? "" });
        }
      }
      return { total: items.length, sourceUrl: "https://www.kajioka.co.jp/category/works/architecture/", note: "公式建築の公共・民間カテゴリをページ順に取得。戸建て住宅・土木カテゴリは対象外。詳細ページから施工場所と竣工年度等を抽出。", items: dedupe(items) };
    },
  };
  // 堀田建設: 公式建築実績一覧のみ。住宅・土木・海上工事のカテゴリは対象外。
  GC["crawl:hotta-grp.co.jp"] = {
    name: "堀田建設",
    async list() {
      const sourceUrl = "https://hotta-grp.co.jp/works/architecture/";
      const h = await get(sourceUrl), items = [], seen = new Set();
      for (const m of h.matchAll(/<li class="p-worksSub__item"[^>]*>([\s\S]*?)<\/li>/gi)) {
        const b = m[1], url = b.match(/<a[^>]+href="(https:\/\/hotta-grp\.co\.jp\/works\/\d+\/)"/i)?.[1] ?? "";
        const title = txt(b.match(/class="p-worksSubItem__title"[^>]*>([\s\S]*?)<\/h3>/i)?.[1] ?? "").replace(/\s*[「『].*$/, "").trim();
        if (!url || !title || seen.has(url) || /(個人邸|戸建|住宅新築)/.test(title)) continue;
        seen.add(url);
        items.push({ title, url, use: "建築施設", noDetail: false });
      }
      return { total: items.length, sourceUrl, note: "公式の建築実績一覧。住宅・土木・海上工事カテゴリは対象外。詳細ページから発注者・設計監理・工期・工事規模を取得。", items };
    },
  };
  // 相澤建設: 工場・病院・学校・ビル・店舗の公式実績。戸建て専用一覧は対象外。
  GC["crawl:www.aizawa-kensetsu.co.jp"] = {
    name: "相澤建設",
    async list() {
      const categories = [["factory_list.php", "工場・企業施設", "factory_detail.php"], ["hospital_list.php", "病院・診療施設", "hospital_detail.php"], ["school_list.php", "学校施設", "school_detail.php"], ["building_list.php", "ビル・集合住宅", "building_detail.php"], ["store_list.php", "店舗施設", "store_detail.php"]];
      const items = [], seen = new Set();
      for (const [listPath, use, detailPath] of categories) {
        const sourceUrl = `https://www.aizawa-kensetsu.co.jp/works/${listPath}`;
        const h = await get(sourceUrl);
        for (const m of h.matchAll(/<a href="((?:\.\/)?\.\.\/works\/[^"#]+\?id=\d+)" class="link-box"[^>]*>([\s\S]*?)<\/a>/gi)) {
          const detail = abs(sourceUrl, m[1]);
          if (!detail.includes(detailPath) || seen.has(detail)) continue;
          seen.add(detail);
          const title = txt(m[2].match(/<h4[^>]*class="ttl"[^>]*>([\s\S]*?)<\/h4>/i)?.[1] ?? m[2].match(/<img[^>]+alt="([^"]+)"/i)?.[1] ?? "").replace(/様$/, "").trim();
          if (!title || /(戸建|個人邸|個人住宅)/.test(title)) continue;
          items.push({ title, url: detail, use, noDetail: false });
        }
      }
      return { total: items.length, sourceUrl: "https://www.aizawa-kensetsu.co.jp/works/works.php", note: "公式の工場・企業・病院・学校・ビル・店舗の実績一覧。戸建て一覧は対象外。個別詳細から所在地・竣工年・概要を抽出。", items };
    },
  };
  // 森組: 公式の建築事業実績に掲載されている施設名と都府県を保存する。
  GC["crawl:www.morigumi.co.jp"] = {
    name: "森組",
    async list() {
      const sourceUrl = "https://www.morigumi.co.jp/works/architecture/";
      const h = await get(sourceUrl), items = [];
      let index = 0;
      for (const m of h.matchAll(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/gi)) {
        const raw = txt(m[1]);
        const parts = raw.match(/^(.+?)（([^（）]+)）$/);
        if (!parts) continue;
        const [, title, place] = parts;
        if (/(橋梁|道路|ダム|河川|造成|個人邸|戸建)/.test(title)) continue;
        const pref = prefOf(place);
        if (!pref) continue;
        items.push({ title: title.trim(), url: `${sourceUrl}#architecture-work-${++index}`, loc: place, pref, use: "建築施設", noDetail: true });
      }
      return { total: items.length, sourceUrl, note: "公式建築事業の施工実績画像キャプションから施設名・都府県を抽出。土木・戸建ては対象外。竣工年等は一覧に非掲載。", items };
    },
  };
  // 西鉄建設: 公式のマンション・商業施設と駅・学校・公共施設のみ。戸建て・木造住宅・看板は除外。
  GC["crawl:nishitetsu-kensetsu.jp"] = {
    name: "西鉄建設",
    async list() {
      const categories = [["works-mansion-facility.html", "マンション・商業施設"], ["works-stations-schools.html", "駅・学校・公共施設"]];
      const items = [], seen = new Set();
      for (const [path, use] of categories) {
        const sourceUrl = `https://nishitetsu-kensetsu.jp/${path}`;
        const h = await get(sourceUrl);
        for (const m of h.matchAll(/<div class="section-works-item">([\s\S]*?)<\/div>\s*<\/div>/gi)) {
          const b = m[1];
          const title = txt(b.match(/class="section-works-item-title-inner"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? b.match(/<img[^>]+alt="([^"]+)"/i)?.[1] ?? "");
          if (!title || seen.has(title) || /(戸建|木造住宅|看板)/.test(title)) continue;
          seen.add(title);
          items.push({ title, url: `${sourceUrl}#${encodeURIComponent(title)}`, use, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: "https://nishitetsu-kensetsu.jp/works.html", note: "公式のマンション・商業施設と駅・学校・公共施設一覧。戸建て・木造住宅・看板は対象外。住所・竣工年は一覧非掲載。", items };
    },
  };
  // 田名部組: 公式の支店別施工実績から建築案件を抽出。公共土木一覧と戸建て案件は対象外。
  GC["crawl:www.tanabugumi.co.jp"] = {
    name: "田名部組",
    async list() {
      const categories = [["hachinohe", "青森県", "建築施設"], ["tokyo", "東京都", "建築施設"], ["sendai", "宮城県", "建築施設"]];
      const items = [], seen = new Set();
      for (const [branch, fallbackPref, use] of categories) {
        const sourceUrl = `https://www.tanabugumi.co.jp/result/${branch}/`;
        const h = await get(sourceUrl);
        for (const m of h.matchAll(/<div class="work-box[^\"]*">([\s\S]*?)<\/div>\s*(?=<div class="work-box|<\/div>\s*<\/div>\s*<\/section>)/gi)) {
          const b = m[1];
          const rawTitle = txt(b.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i)?.[1] ?? "");
          const date = rawTitle.match(/(?:令和|平成)\s*[０-９\d]+年\s*[０-９\d]*月?(?:\s*[０-９\d]+日)?/)?.[0] ?? "";
          const title = rawTitle.replace(/\s*(?:令和|平成)\s*[０-９\d]+年.*$/, "").trim();
          if (!title || /(個人邸|[A-ZＡ-Ｚ]様(?:医院)?併用住宅|[A-ZＡ-Ｚ]様住宅|[A-ZＡ-Ｚ]様宅|戸建|道路|橋梁|橋りょう|舗装|河川|堤|水道|下水|港湾|魚市場|土木工事|撤去工事|環境整備)/.test(title)) continue;
          const key = `${branch}|${title}`;
          if (seen.has(key)) continue;
          seen.add(key);
          let city = title.match(/((?:青森県|宮城県|山形県|東京都|埼玉県|千葉県|神奈川県)?(?:八戸市|台東区|墨田区|浦和区|世田谷区|新庄市))/)?.[1] ?? "";
          if (!city && branch === "tokyo") {
            const ward = /南六郷/.test(title) ? "東京都大田区" : /業平|押上/.test(title) ? "東京都墨田区" : /元浅草|小島|千束|松が谷|浅草橋|台東区/.test(title) ? "東京都台東区" : /奥沢|下馬|三軒茶屋|世田谷区/.test(title) ? "東京都世田谷区" : "東京都";
            city = ward;
          }
          if (!city && branch === "sendai" && /湯本/.test(title)) city = "福島県いわき市";
          let loc = city;
          if (!loc && branch === "hachinohe") loc = "青森県八戸市";
          if (loc && !prefOf(loc)) loc = fallbackPref + loc;
          const pref = prefOf(loc) ?? fallbackPref;
          items.push({ title, url: `${sourceUrl}#${encodeURIComponent(title)}`, loc, pref, year: date, use, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: "https://www.tanabugumi.co.jp/result/", note: "公式の八戸・東京・仙台支店の実績ページから建築案件を抽出。公共土木ページと戸建て・個人住宅案件は対象外。", items: dedupe(items) };
    },
  };
  // 生和コーポレーション: 公式の賃貸マンション外観ギャラリーに掲載された物件名のみ取得。
  GC["crawl:www.seiwa-stss.jp"] = {
    name: "生和コーポレーション",
    async list() {
      const sourceUrl = "https://www.seiwa-stss.jp/product/gallery/";
      const h = await get(sourceUrl), items = [], seen = new Set();
      for (const m of h.matchAll(/<img[^>]+alt="(#\d+\s*[^"#]+)"/gi)) {
        const title = txt(m[1]).replace(/^#\d+\s*/, "").trim();
        if (!title || /^(?:GALLERY PAGE|UPPER FLOOR|MIDDLE FLOOR|LOWER FLOOR)$/.test(title) || seen.has(title)) continue;
        seen.add(title);
        items.push({ title, url: `${sourceUrl}#${encodeURIComponent(title)}`, use: "賃貸マンション", noDetail: true });
      }
      return { total: items.length, sourceUrl, note: "公式賃貸マンション外観ギャラリーの物件名。戸建て・土木なし。所在地・竣工年はギャラリー非掲載。", items };
    },
  };
  // 北信土建: 公式施工実績の建築案件をページ順に取得。土木・戸建て・外構は除外する。
  GC["crawl:www.hokushinn.co.jp"] = {
    name: "北信土建",
    async list() {
      const sourceUrl = "https://www.hokushinn.co.jp/works/", items = [], seen = new Set();
      const places = [["川崎市", "神奈川県"], ["大田区", "東京都"], ["杉並区", "東京都"], ["新宿区", "東京都"], ["品川区", "東京都"], ["世田谷区", "東京都"], ["長野市", "長野県"], ["千曲市", "長野県"], ["塩尻市", "長野県"], ["妙高市", "新潟県"], ["佐久市", "長野県"], ["坂城町", "長野県"]];
      for (let page = 1; page <= 30; page++) {
        const url = page === 1 ? sourceUrl : `${sourceUrl}page/${page}/`;
        const h = await get(url);
        const links = [...new Set([...h.matchAll(/href="(https:\/\/www\.hokushinn\.co\.jp\/works\/\d+\/)"/gi)].map((m) => m[1]))];
        if (!links.length) break;
        for (const detail of links) {
          if (seen.has(detail)) continue;
          seen.add(detail);
          const d = await get(detail, { detail: true });
          const title = txt(d.match(/<h[123][^>]*>([\s\S]*?)<\/h[123]>/i)?.[1] ?? d.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s*[-｜|].*$/, "").trim();
          if (!title || /(道路|橋梁|橋りょう|舗装|河川|堤防|上下水|下水道|水道|砂防|治山|土木|外構|人工滝|災害応急|造成|個人邸|戸建)/.test(title)) continue;
          const place = places.find(([x]) => title.includes(x));
          const loc = place ? `${place[1]}${place[0]}` : "";
          const pref = place?.[1] ?? undefined;
          const year = title.match(/(?:19|20)\d{2}年|(?:令和|平成)\s*[０-９\d]+年/)?.[0] ?? "";
          items.push({ title, url: detail, loc, pref, year, use: "建築施設", noDetail: true });
        }
      }
      return { total: items.length, sourceUrl, note: "公式施工実績一覧の建築物件名。道路・橋梁・上下水道等の土木、戸建て、外構、人工滝は除外。所在地は物件名に市区町村が含まれる場合のみ記録。", items: dedupe(items) };
    },
  };
  GC["crawl:www.araigumi.co.jp"] = {
    name: "新井組",
    async list() {
      const base = "https://www.araigumi.co.jp/work/", cats = [[1, "庁舎・オフィス・公共施設"], [2, "医療・福祉"], [3, "工場・物流"], [4, "教育・文化"], [5, "住宅・商業施設"]], items = [];
      for (const [cat, use] of cats) for (let p = 1; p <= 30; p++) {
        const url = `${base}index.php?offset=${(p - 1) * 8}&cat=${cat}`, h = await get(url);
        const cards = [...h.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => m[1]).filter((b) => /data-src="detail\.php\?seq=/.test(b));
        if (!cards.length) break;
        for (const b of cards) {
          const detail = b.match(/data-src="([^"]+)"/i)?.[1]; if (!detail) continue;
          const line = txt(b), title = line.split(/20\d{2}年/)[0].trim();
          const year = line.match(/(20\d{2})年/)?.[1];
          const loc = line.match(/(?:東京|北海道|(?:京都|大阪)府|.{2,3}県)[^\s]{0,20}/)?.[0] ?? "";
          items.push({ title, url: abs(url, detail), pref: prefOf(loc) ?? undefined, loc, year: year ? `${year}年` : "", use });
        }
      }
      return { total: items.length, sourceUrl: base, items };
    },
  };
  GC["crawl:www.hagiwara-inc.co.jp"] = {
    name: "萩原建設工業",
    async list() {
      const base = "https://www.hagiwara-inc.co.jp/works/kenchiku/", items = [];
      for (let p = 1; p <= 30; p++) {
        const url = p === 1 ? base : `${base}page/${p}/`, h = await get(url);
        const links = [...new Set([...h.matchAll(/href="(https:\/\/www\.hagiwara-inc\.co\.jp\/works\/kenchiku\/kenchiku\d+\/\d+\/?)"/gi)].map((m) => m[1]))];
        if (!links.length) break;
        for (const detailUrl of links) {
          const d = await get(detailUrl, { detail: true }), f = fields(d);
          const title = txt(d.match(/property="og:title" content="([^"]+)"/i)?.[1] ?? d.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? f.title);
          items.push({ title, url: detailUrl, loc: f.loc ?? "", pref: prefOf(f.loc ?? "") ?? undefined, year: f.done ?? "", client: f.client ?? "", design: f.design ?? "", operator: f.operator ?? "", use: "建築施設", scale: f.scale ?? "", floorArea: f.area ?? "", kindText: f.kind ?? "", noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: base, items };
    },
  };
  GC["crawl:www.totetsu.co.jp"] = {
    name: "東鉄工業",
    async list() {
      const cats = [["new-station-building", "駅舎"], ["station-overpass-conversion", "駅舎・跨線橋"], ["station-improvement-architectural", "駅改良"], ["apartment", "住宅"], ["hotel", "ホテル"], ["office", "オフィス"], ["factory-warehouse", "工場・倉庫"], ["commercial-facilities", "商業施設"], ["exhibition", "展示場"], ["public-facilities", "公共施設"]];
      const items = [], sources = [], seen = new Set();
      for (const [cat, use] of cats) for (let p = 1; p <= 30; p++) {
        const url = `https://www.totetsu.co.jp/case-cat/${cat}/${p > 1 ? `page/${p}/` : ""}`; sources.push(url);
        const h = await get(url);
        const links = [...new Set([...h.matchAll(/href="(\/case\/[^"#?]+\/?)"/gi)].map((m) => abs(url, m[1])))].filter((u) => !u.includes("/case-cat/"));
        if (!links.length) break;
        for (const detail of links) if (!seen.has(detail)) { seen.add(detail); items.push({ title: "", url: detail, pref: undefined, use }); }
      }
      return { total: items.length, sourceUrl: sources.join(" | "), items };
    },
  };
  GC["crawl:www.keikyu-const.jp"] = {
    name: "京急建設",
    async list() {
      const url = "https://www.keikyu-const.jp/business/kenchiku/", h = await get(url), items = [];
      const re = /<div id="(cat\d+_modal\d+)"[^>]*class="modal"[^>]*>([\s\S]*?)(?=<div id="cat\d+_modal\d+"[^>]*class="modal"|<\/body>)/gi;
      for (const m of h.matchAll(re)) {
        const block = m[2], val = (label) => { const x = new RegExp(`<span[^>]*class="mod_info">\\s*${label}\\s*[:：]?\\s*<\\/span>\\s*([^<]+)`, "i").exec(block); return x?.[1]?.trim() ?? ""; };
        const title = val("工事件名"); if (!title) continue;
        const loc = val("工事場所|施工場所|所在地"), year = val("竣工年月日").match(/20\d{2}/)?.[0] ?? "";
        items.push({ title, url: `${url}#${m[1]}`, loc, pref: prefOf(loc) ?? undefined, year: year ? `${year}年` : "", client: val("発注者"), use: "建築施設", noDetail: true });
      }
      return { total: items.length, sourceUrl: url, items };
    },
  };
  // 若築建設の建築実績は建築カテゴリの年度別HTMLに詳細項目がまとめてある。
  GC["crawl:www.wakachiku.co.jp"] = {
    name: "若築建設",
    async list() {
      const base = "https://www.wakachiku.co.jp/achievement/detail3.html", h = await get(base), items = [];
      const starts = [...h.matchAll(/<div class="d_box">/gi)];
      for (const start of starts) {
        const contentAt = h.indexOf(">", start.index) + 1;
        const tags = /<\/?div\b[^>]*>/gi; tags.lastIndex = contentAt;
        let depth = 1, tag;
        while (depth && (tag = tags.exec(h))) depth += tag[0].startsWith("</") ? -1 : 1;
        if (depth) continue;
        const block = h.slice(contentAt, tags.lastIndex - tag[0].length);
        const title = txt(block.match(/<h2[^>]*>\s*<span>([\s\S]*?)<\/span>/i)?.[1] ?? block.match(/<img[^>]+alt="([^"]+)"/i)?.[1] ?? "").trim();
        if (!title || /戸建|個人邸/.test(title)) continue;
        const before = h.slice(0, start.index);
        const year = [...before.matchAll(/<p class="year">(\d{4})<\/p>/g)].at(-1)?.[1] ?? "";
        const client = txt(block.match(/<p class="d_orderer">([\s\S]*?)<\/p>/i)?.[1] ?? "").trim();
        const desc = txt(block.match(/<p class="d_orderer">[\s\S]*?<\/p>\s*<p>([\s\S]*?)<\/p>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
        const loc = desc.match(/(?:所在地|施工場所|工事場所)\s*[：:]\s*([^、,;；]+)/)?.[1]?.trim() ?? "";
        const structure = desc.match(/(?:構造|構造・規模|規模構造)\s*[：:]?\s*([^。<]{1,80})/)?.[1]?.trim() ?? "";
        const floorArea = desc.match(/(?:延床面積|延べ床面積|延べ面積)\s*[：:]\s*([\d,.]+\s*(?:㎡|m2|m²))/i)?.[1]?.trim() ?? "";
        items.push({ title, url: `${base}#${encodeURIComponent(title)}`, pref: prefOf(loc || title) ?? undefined, loc, year: year ? `${year}年` : "", client, use: "建築施設", scale: structure, floorArea, kindText: desc, noDetail: true });
      }
      return { total: items.length, sourceUrl: base, note: "公式の建築カテゴリから年度・工事件名・発注者・工事概要・構造・延床面積を取得。海外・土木カテゴリは対象外。所在地欄のない案件は名称から住所を補完せず空欄で記録。", items: dedupe(items) };
    },
  };
  // 岐建は実績一覧に建築・土木が混在する。公式カードの建築施設カテゴリだけを全ページから取得する。
  GC["crawl:www.giken-kk.co.jp"] = {
    name: "岐建",
    async list() {
      const base = "https://www.giken-kk.co.jp/works/", items = [], seen = new Set();
      for (let page = 1; page <= 30; page++) {
        const url = page === 1 ? base : `${base}page/${page}/`, h = await get(url);
        const starts = [...h.matchAll(/<div class="lcl-item">/gi)];
        if (!starts.length) break;
        for (let i = 0; i < starts.length; i++) {
          const start = starts[i].index, end = starts[i + 1]?.index ?? h.indexOf("<nav", start);
          const card = h.slice(start, end > start ? end : h.length);
          const id = card.match(/data-id="#(fix\d+)"/)?.[1] ?? "";
          const title = txt(card.match(/<h3[^>]*class="lcl-item-cnt__ttl"[^>]*>([\s\S]*?)<\/h3>/i)?.[1] ?? "").trim();
          const use = txt(card.match(/class="lcl-item-ico--cat"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "").trim();
          if (!title || !id || use === "土木" || seen.has(id)) continue;
          seen.add(id);
          const modalAt = h.indexOf(`<div id="${id}" class="lcl-fix-item`);
          const tableAt = modalAt >= 0 ? h.indexOf('<table class="lcl-fix-item__tbl"', modalAt) : -1;
          const tableEnd = tableAt >= 0 ? h.indexOf("</table>", tableAt) : -1;
          const table = tableEnd >= 0 ? h.slice(tableAt, tableEnd + 8) : "";
          const details = {};
          for (const tr of table.matchAll(/<tr[^>]*>\s*<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi)) details[txt(tr[1]).trim()] = txt(tr[2]).trim();
          const loc = details["場所"] ?? txt(card.match(/class="lcl-item-meta-place"[^>]*>([\s\S]*?)<\/li>/i)?.[1] ?? "").trim();
          const year = details["竣工年月"] ?? txt(card.match(/class="lcl-item-meta-day"[^>]*>([\s\S]*?)<\/li>/i)?.[1] ?? "").trim();
          const scale = [details["構造"], details["規模"]].filter(Boolean).join("／");
          const area = details["規模"]?.match(/[\d,.]+\s*(?:㎡|m2|m²)/i)?.[0] ?? "";
          items.push({ title, url: `${base}#${id}`, pref: prefOf(loc) ?? undefined, loc, year, use: use || "建築施設", client: details["発注者"] ?? "", scale, floorArea: area, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: base, note: "公式実績ページ全ページから建築施設カテゴリを抽出。土木カテゴリは除外。発注者・竣工年月・場所・構造・規模は公式モーダル表から取得。", items: dedupe(items) };
    },
  };
  // 松尾建設（佐賀）の公式建築実績は用途別8ページにまとめて掲載され、各項目に所在地の市区町村が明記される。
  // 土木ページは巡回せず、建築の8カテゴリだけをCSVへ送る。
  GC["crawl:www.matsuo.gr.jp"] = {
    name: "松尾建設",
    async list() {
      const base = "http://www.matsuo.gr.jp/main/", categories = [88, 89, 90, 91, 92, 93, 94, 95], items = [];
      for (const id of categories) {
        const url = `${base}${id}.html`, h = await get(url);
        const use = txt(h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "建築施設").trim();
        for (const m of h.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)) {
          const title = txt(m[1]).trim();
          const loc = title.match(/[（(]([^（）()]{2,30}(?:市|区|町|村|郡)[^（）()]*)[）)]/)?.[1]?.trim() ?? "";
          const cleanTitle = title.replace(/[（(][^（）()]{2,30}(?:市|区|町|村|郡)[^（）()]*[）)]/, "").trim();
          if (!cleanTitle || !loc || /^(Menu|施工事例|建築)$/.test(cleanTitle) || /個人邸|戸建住宅/.test(cleanTitle)) continue;
          items.push({ title: cleanTitle, url: `${url}#${encodeURIComponent(cleanTitle)}`, loc, pref: prefOf(loc) ?? undefined, use, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: `${base}62.html`, note: "松尾建設公式の建築用途別8カテゴリから、建物名と所在地記載（市区町村あり）のみ抽出。土木・舗道・戸建候補は対象外。", items: dedupe(items) };
    },
  };
  // 岩田地崎建設は公式サイトの用途区分「建築」に400件程度掲載。50件ずつ8ページを巡回。
  GC["crawl:www.iwatachizaki.jp"] = {
    name: "岩田地崎建設",
    async list() {
      const base = "https://www.iwatachizaki.jp/result/list.html", items = [];
      for (let offset = 0; offset <= 350; offset += 50) {
        const url = `${base}?list_all_id=0&list_type_id=1&mode=type&os=${offset}`, h = await get(url);
        const cards = [...h.matchAll(/<li>\s*<a href="(detail\/[^\"]+\.html)">([\s\S]*?)<\/a>\s*<\/li>/gi)];
        if (!cards.length) break;
        for (const m of cards) {
          const block = m[2], title = txt(block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "").trim();
          const loc = txt(block.match(/施工場所\s*[：:]\s*([^<]+)/i)?.[1] ?? "").trim();
          const year = txt(block.match(/竣工年月\s*[：:]\s*([^<]+)/i)?.[1] ?? "").trim();
          if (!title || !loc || /戸建|個人邸/.test(title)) continue;
          items.push({ title, url: new URL(m[1], "https://www.iwatachizaki.jp/result/").href, loc, pref: prefOf(loc) ?? undefined, year, use: "建築", noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: `${base}?list_all_id=0&list_type_id=1&mode=type&os=0`, note: "公式施工実績の用途区分「建築」を全8ページから抽出。各一覧にある施工場所・竣工年月を採用。土木カテゴリは巡回していない。", items: dedupe(items) };
    },
  };
  // 福田組の公式施工実績は全11ページ。建築・施設用途を抽出し、河川・道路・橋梁等は本体対象外にする。
  GC["crawl:www.fkd.co.jp"] = {
    name: "福田組",
    async list() {
      const base = "https://www.fkd.co.jp/works/", items = [], allowed = /^(商業|宿泊施設|教育・文化|事務所|住宅|生産施設|物流|医療・福祉|公共施設|スポーツ|レジャー|その他)$/;
      for (let page = 1; page <= 11; page++) {
        const url = page === 1 ? base : `${base}page/${page}/`, h = await get(url);
        const cards = [...h.matchAll(/<li class="works_item">\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/li>/gi)];
        if (!cards.length) break;
        for (const m of cards) {
          const block = m[2], title = txt(block.match(/class="works_title"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "").trim();
          const info = txt(block.match(/class="works_info"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? "").trim();
          const category = info.split(/[／\s]+/)[0] ?? "", year = info.match(/20\d{2}年/)?.[0] ?? "", pref = prefOf(info);
          if (!title || !allowed.test(category) || !pref || /戸建|個人邸/.test(title)) continue;
          items.push({ title, url: m[1], pref, year, use: category, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: base, note: "福田組公式の施工実績全11ページから建築・施設用途だけを抽出。河川・道路・橋梁・土木・発電所カテゴリは除外。都道府県は一覧記載を採用。", items: dedupe(items) };
    },
  };
  // 國場組の公式ページは住宅・商業などの建築実績をカテゴリ別に掲載。土木カテゴリは除く。
  GC["crawl:www.kokubagumi.co.jp"] = {
    name: "國場組",
    async list() {
      const url = "https://www.kokubagumi.co.jp/works.php", h = await get(url), items = [];
      const uses = ["事務所・庁舎", "医療・福祉施設", "商業・娯楽施設", "教育・文化施設", "宿泊施設", "住宅施設"];
      for (let n = 1; n <= 6; n++) {
        const id = `a0${n}`, at = h.indexOf(`id="${id}"`);
        if (at < 0) continue;
        const next = h.indexOf(`id="a0${n + 1}"`, at + 1), section = h.slice(at, next > at ? next : h.length);
        const blocks = [...section.matchAll(/<div class="child">([\s\S]*?<table class="tbl_work[\s\S]*?<\/table>)\s*<\/div>/gi)];
        for (const m of blocks) {
          const vals = {};
          for (const tr of m[1].matchAll(/<tr[^>]*>\s*<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi)) vals[txt(tr[1]).trim()] = txt(tr[2]).trim();
          const title = vals["施設名"] ?? "", year = vals["竣工年月"] ?? "", overview = vals["概要"] ?? "";
          if (!title || /戸建|個人邸/.test(title)) continue;
          const pref = prefOf(title);
          if (!pref) continue; // 都道府県を施設名から確認できない案件は採用候補にしない
          const scale = overview.replace(/【(?:構造|階数|延床)】/g, "").replace(/／/g, "、").trim();
          items.push({ title, url: `${url}#${id}`, pref, loc: pref, year, use: uses[n - 1], scale, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: url, note: "國場組公式の建築6カテゴリから施設名・竣工年月・概要を取得。土木カテゴリは除外し、施設名から都道府県を確認できる案件のみ記録。所在地番地は公式掲載なし。", items: dedupe(items) };
    },
  };
  // 石黒建設は公式実績ページが画像ギャラリー形式で、詳細ページや住所番地はない。
  // カテゴリ別一覧にある建物名・市区町村・用途を公式掲載範囲で採取する。
  GC["crawl:www.ishigurokensetsu.co.jp"] = {
    name: "石黒建設",
    async list() {
      const categories = [
        ["apartment", "集合住宅"], ["commercial", "商業施設"],
        ["medical", "医療施設"], ["education", "教育施設"], ["industrial", "工業施設"],
      ];
      const items = [], seen = new Set();
      for (const [slug, use] of categories) {
        const url = `https://www.ishigurokensetsu.co.jp/works/${slug}/`;
        const h = await get(url);
        // 各カード内の写真ギャラリーにも入れ子の li があるので、txt-box の閉じコメントまでを1件とする。
        const cards = h.matchAll(/<li>\s*<div class="ph-box">[\s\S]*?<div class="txt-box">([\s\S]*?)<\/div><!--txt-box-->/gi);
        for (const card of cards) {
          const block = card[1];
          const rawTitle = block.match(/<h4[^>]*class="property-name"[^>]*>([\s\S]*?)<\/h4>/i)?.[1] ?? "";
          const title = lines(rawTitle.replace(/<br\s*\/?>/gi, "\n")).map(txt).find((x) => x && !/^設計者\s*[：:]/.test(x)) ?? "";
          if (!title || /(?:戸建|個人邸|様邸|一般住宅)/.test(title)) continue;
          const tags = [...block.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => txt(m[1])).filter(Boolean);
          const loc = tags.find((x) => /(?:都|道|府|県|市|区|町|村)$/.test(x)) ?? "";
          const key = `${title.normalize("NFKC").replace(/[\s　]/g, "")}|${loc}`;
          if (seen.has(key)) continue;
          seen.add(key);
          items.push({ title, url: `${url}#${items.length + 1}`, pref: prefOf(loc) ?? "", loc, use, noDetail: true });
        }
      }
      return { total: items.length, sourceUrl: categories.map(([slug]) => `https://www.ishigurokensetsu.co.jp/works/${slug}/`).join(" | "), note: "石黒建設公式の建築カテゴリ一覧から建物名・掲載市区町村・用途を取得。戸建てカテゴリは対象外。住所番地・竣工年は公式一覧に記載なし。", items };
    },
  };
  // 中島建設は検索結果カードに建物名・所在地・用途があり、詳細ページに竣工・構造がある。
  GC["crawl:www.nakajimax.co.jp"] = {
    name: "中島建設",
    async list() {
      const items = [], seen = new Set();
      for (let p = 1; p <= 8; p++) {
        const url = `https://www.nakajimax.co.jp/projects/searches/${p > 1 ? `page/${p}/` : ""}`;
        const h = await get(url);
        const cards = h.matchAll(/<li class="c-card02__item">([\s\S]*?)<\/li>/gi);
        let added = 0;
        for (const m of cards) {
          const block = m[1];
          const href = block.match(/<a[^>]+href=["']([^"']*\/projects\/detail\/[^"']+)["']/i)?.[1];
          const title = txt(block.match(/<p class="c-card02__item-head">([\s\S]*?)<\/p>/i)?.[1] ?? "");
          const use = txt(block.match(/<p class="c-card02__item-cat">([\s\S]*?)<\/p>/i)?.[1] ?? "");
          const loc = txt([...block.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/gi)].find((x) => txt(x[1]) === "所在地")?.[2] ?? "");
          if (!href || !title || !loc || /戸建|個人住宅|デザイナーズ住宅/.test(use)) continue;
          const itemUrl = abs("https://www.nakajimax.co.jp/", href);
          if (seen.has(itemUrl)) continue;
          seen.add(itemUrl);
          items.push({ title, url: itemUrl, pref: prefOf(loc), loc, use });
          added++;
        }
        if (!added) break;
      }
      return { total: items.length, sourceUrl: "https://www.nakajimax.co.jp/projects/searches/", note: "中島建設公式の施工実績検索カードから建物名・所在地・用途を取得。個人住宅カテゴリは除外。詳細ページも取得して竣工・構造を補う。", items };
    },
  };
  const keys = Object.keys(GC).filter((k) => !ONLY || ONLY.has(k));
  await Promise.all(
    keys.map(async (k) => {
      if (k.startsWith("crawl:")) await slot();
      try {
      const g = GC[k];
      const company = g.company ?? g.name;
      status[k] = { stage: "list" };
      writeStatus();
      let L;
      try {
        L = await g.list();
      } catch (e) {
        status[k] = { stage: "error", error: String(e) };
        writeStatus();
        return;
      }
      const previous = works[k];
      const previousRecords = previous?.csvItems ?? previous?.items ?? [];
      if (!L.items.length && previousRecords.length) {
        status[k] = { stage: "error", error: `一覧から0件しか取得できなかったため、保存済み${previousRecords.length}件を維持` };
        writeStatus();
        return;
      }
      // 2026-11-17 全国が対象（「関東」「関東外」は一覧上の目安なので、都道府県は詳細ページで決める）
      const cand = L.items;
      status[k] = { stage: "detail", total: L.total, office: L.items.length, candidates: cand.length, done: 0 };
      const previousByUrl = new Map(previousRecords.filter((x) => x.url).map((x) => [x.url, x]));
      const out = [];
      const csvItems = [];
      const checkpoint = (force = false) => {
        if (!force && status[k].done % 50 !== 0) return;
        const processedCsvUrls = new Set(csvItems.map((x) => x.url).filter(Boolean));
        const processedMapUrls = new Set(out.map((x) => x.url).filter(Boolean));
        const savedCsvItems = [...previousRecords.filter((x) => !x.url || !processedCsvUrls.has(x.url)), ...csvItems];
        const savedItems = [...(previous?.items ?? []).filter((x) => !x.url || !processedMapUrls.has(x.url)), ...out];
        works[k] = { name: g.name, company, total: L.total ?? null, totalNote: L.totalNote, sourceUrl: L.sourceUrl ?? L.items.find((x) => x.url)?.url ?? "", sourceNote: L.note ?? "", officeAll: L.officeAll ?? L.items.length, kanto: savedItems.length, csvItems: savedCsvItems, items: savedItems, checkpoint: { processed: status[k].done, candidates: cand.length } };
        writeFileSync(join(TMP, "works.json"), JSON.stringify(works, null, 1));
        exportCsv(works);
      };
      activeFlushers.set(k, () => checkpoint(true));
      for (const it of cand) {
        const oldRecord = it.url ? previousByUrl.get(it.url) : null;
        if (oldRecord) {
          const refreshed = { ...oldRecord, ...it, loc: it.loc || oldRecord.loc, pref: it.pref || oldRecord.pref };
          if (k === "crawl:www.ishi-ken.co.jp") { refreshed.loc = it.loc ?? ""; refreshed.pref = it.pref ?? ""; }
          csvItems.push(refreshed);
          if (refreshed.pref) out.push(refreshed);
          status[k].done++;
          writeStatus();
          checkpoint();
          continue;
        }
        const h = it.noDetail ? "" : await get(it.url, { detail: true });
        status[k].done++;
        writeStatus();
        if (!h && !it.noDetail) { checkpoint(); continue; }
        const f = it.noDetail ? { text: it.kindText ?? "", title: "", kind: it.kindText || undefined, scale: it.scaleText || undefined } : fields(h);
        const loc = f.loc ?? it.loc ?? "";
        // 本文から都道府県を拾うのは、物件名が出てくる行から60行以内だけ（フッターの本社住所を拾わないため）
        const TL = f.text.split("\n");
        const ti = TL.findIndex((s, i) => i > 0 && it.title && s.includes(it.title.slice(0, 6)));
        const body = ti >= 0 ? TL.slice(ti, ti + 60).join("\n") : "";
        let pref = PREFS.includes(it.pref) ? it.pref : prefOf(loc) ?? prefOf(body.match(new RegExp(`(${PREFS.join("|")})[^\\s／]{0,20}`))?.[0]);
        // 竹中の「2004 横浜」のように都市名だけのときは、住所検索で都県を出す
        const place = loc || f.text.match(/^\d{4} ([^\s\d]{2,10})$/m)?.[1] || "";
        if (!pref && place) pref = prefOf((await geocode(place))?.title);
        if (!pref && (it.pref === undefined || it.pref === "関東")) pref = prefOf(it.title.match(/(横浜|川崎|相模原|藤沢|さいたま|大宮|浦和|千葉|船橋|幕張|柏|水戸|つくば|宇都宮|前橋|高崎)/)?.[1] ?? ""); // 「クイーンズスクエア横浜」
        if (!pref) pref = prefOf(String(it.title ?? "").match(/(札幌|仙台|名古屋|大阪|京都|神戸|広島|福岡|博多|北九州|熊本|那覇|金沢|新潟|静岡|浜松|岡山)/)?.[1] ?? "");
        if (pref && it.pref === "関東" && !KANTO.includes(pref)) pref = null; // 一覧で関東とされたのに関東外の県になったら読み違い
        const clean = (a) => a.filter((c) => !PERSON.test(c) && !/^[(（]|[(（][^)）]*$/.test(c));
        // 不動産会社版：読んだ会社を開発・事業主にする（ページの発注者・事業主欄も足す）
        const clients0 = it.clientOverride ? [it.clientOverride] : clean(splitCompanies(f.client ?? it.client ?? (it.kw ? it.kw.split(",")[4] : ""), company));
        const clients = [company, ...clients0.filter((c) => c !== company)];
        // 施工欄は設計JVなどが混ざるので、建設会社らしい名前だけ
        let builders = clean(splitCompanies((f.builder ?? "").replace(/[^、,／/]*(設計|監理)[^、,／/]*JV/g, ""), company)).map((b) => ABBR[b] ?? b);
        const jv = jvInfo([f.builder ?? "", f.text.replace(/data:[^\s"]*/g, "")].join("\n"), company);
        if (/他社と共同施工/.test([f.builder ?? "", f.done ?? "", f.text].join(" "))) jv.flag = true; // 大林組の「他社と共同施工」（構成社の記載なし）
        // 不動産会社版：読んだ会社を施工会社にはしない（施工はページの施工欄だけ）
        // 第三者の記録（安藤大理石）は、記録に書かれた元請を施工会社にする（元請が建設会社でなければ施工会社は空）
        if ("gcOverride" in it) builders = it.gcOverride ? [it.gcOverride] : [];
        for (const p of jv.partners) if (!builders.includes(p)) builders.push(p);
        builders = builders.filter((b) => b !== company && (b === it.gcOverride || /(建設|組|工務店|工業|土木|ハザマ|フジタ)$/.test(b) && !/設計/.test(b)));
        const record = { gc: k, company: it.gcOverride ?? company, extra: it.extra ?? "", title: (it.title && !/^(名称|物件名|建物名|施設名)$/.test(it.title) ? it.title : f.pname || f.title), url: it.url, pref: pref ?? "", loc, year: (f.done && /\d/.test(f.done) ? f.done.split("／")[0] : null) ?? it.year ?? f.text.match(/^(\d{4}) [^\s\d]{2,10}$/m)?.[1] ?? "", period: f.period ?? it.period ?? "", use: f.use ?? it.use ?? "", scale: f.scale ?? it.scale ?? "", floorArea: f.area ?? it.floorArea ?? "", design: f.design ?? it.design ?? "", operator: f.operator ?? it.operator ?? "", designBuild: !!(f.designBuild || /設計施工/.test(it.tag ?? "")), kind: f.kind ?? it.kind ?? "", clients, builders, jv: jv.flag ? (jv.partners.length ? "JV（構成社はページ記載）" : "JV（構成社はページに記載なし）") : "", type: workType(it.title ?? "", f, it.tag), listOnly: !!it.noDetail };
        csvItems.push(record);
        if (!pref) { (status[k].skipped ??= []).push((it.title ?? "（名称なし）") + "（" + (place || "所在地不明") + "）"); checkpoint(); continue; }
        out.push(record);
        checkpoint();
      }
      const processedCsvUrls = new Set(csvItems.map((x) => x.url).filter(Boolean));
      const processedMapUrls = new Set(out.map((x) => x.url).filter(Boolean));
      const finalCsvItems = [...previousRecords.filter((x) => !x.url || !processedCsvUrls.has(x.url)), ...csvItems];
      const finalItems = [...(previous?.items ?? []).filter((x) => !x.url || !processedMapUrls.has(x.url)), ...out];
      works[k] = { name: g.name, company, total: L.total ?? null, totalNote: L.totalNote, sourceUrl: L.sourceUrl ?? L.items.find((x) => x.url)?.url ?? "", sourceNote: L.note ?? "", officeAll: L.officeAll ?? L.items.length, kanto: finalItems.length, csvItems: finalCsvItems, items: finalItems };
      activeFlushers.delete(k);
      status[k].stage = "done";
      writeStatus();
      writeFileSync(join(TMP, "works.json"), JSON.stringify(works, null, 1));
      } finally { if (k.startsWith("crawl:")) release(); }
    }),
  );
  writeFileSync(join(TMP, "works.json"), JSON.stringify(works, null, 1));
  exportCsv(works);
  process.off("SIGINT", onSigint);
  process.off("SIGTERM", onSigterm);
  return works;
}

// ---- 地図の建物と対応づけ ----
const norm = (s) =>
  (s ?? "").normalize("NFKC").toLowerCase()
    .replace(/[(（]仮称[)）]|仮称/g, "").replace(/[(（][^)）]*[)）]/g, "").replace(/［[^］]*］|\[[^\]]*\]/g, "")
    .replace(/(新築|建替|改修|増築)?(工事|計画|プロジェクト)$/g, "").replace(/新築$/, "")
    .replace(/株式会社|\(株\)/g, "").replace(/[\s・･\-ー－―‐_.,、。'’"“”&＆!！:：/／]/g, "");
const dist = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111_000;
async function geocode(q) {
  if (!q) return null;
  const j = await getJson(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`);
  const g = j?.[0];
  return g ? { ll: g.geometry.coordinates, title: g.properties.title } : null;
}
// 建物名・地名でない一般的な語（名前の一部一致を見るとき外す）
const GENERIC = /(ビルディング|ビル|本社|本店|支店|社屋|タワー|センター|会館|庁舎|事務所|本館|新館|別館|棟|館|オフィス|スクエア|プラザ|新)/g;
/** 2つの名前の最長共通部分の長さ */
function lcs(a, b) {
  let best = 0;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    let k = 0;
    while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
    if (k > best) best = k;
  }
  return best;
}
/** 題名から比べる名前の候補を作る（「藤沢市新庁舎」→「藤沢市役所」、「A、B」→A・B など） */
function variants(title, clients) {
  let t0 = title;
  for (const c of clients) if (norm(t0).startsWith(norm(c)) && norm(t0).length > norm(c).length + 2) t0 = t0.normalize("NFKC").replace(new RegExp("^\\s*" + c.normalize("NFKC").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*"), "");
  // 発注者名を外すと「本社ビル」のような一般語だけになるときは外さない（「山川出版社 本社ビル」）
  if (norm(t0).replace(GENERIC, "").length < 2) t0 = title;
  const out = [norm(t0)];
  const last = title.normalize("NFKC").trim().split(/\s+/);
  if (last.length > 1 && CO_TAIL.test(last.slice(0, -1).join(""))) out.push(norm(last.at(-1)));
  for (const piece of t0.split(/[、,／/]|\s{2,}/)) if (norm(piece).length >= 5) out.push(norm(piece));
  for (const v of [...out]) {
    const m = v.match(/^(.+[市区町村])(新)?(本)?庁舎$/);
    if (m) out.push(m[1] + "役所", m[1] + "庁舎", m[1] + "役所本庁舎");
    if (/新本社/.test(v)) out.push(v.replace("新本社", "本社"));
    if (/本社ビル$/.test(v)) out.push(v.replace(/ビル$/, ""));
    else if (/本社$/.test(v)) out.push(v + "ビル");
  }
  return [...new Set(out)].filter((v) => v.length >= 3);
}
const yearOf = (s) => Number(String(s ?? "").normalize("NFKC").match(/(1[89]\d\d|20[0-4]\d)/)?.[1]) || null;

async function match(works) {
  const OUT = process.env.OFFICE_GC_OUT ?? "data/focus/pending/office-dev.json";
  // ---- 対応づけ先の建物（2026-11-17 全国に拡大）----
  // 1) 関東は data/focus/<エリア>.json の行（名前・階数・名前のない建物も含む。都県が分かっている）
  // 2) 全国は地図の建物名索引（../re-corp-map-work/out/osm-name-index.json。名前を正規化したキー→建物。都道府県は持たない）
  const nk = (v) => v.replace(/ビルディング/g, "ビル").replace(/building|bldg/g, "ビル");
  const byName = new Map(); // 正規化した名前 → 建物
  const grid = new Map(); // 0.02度の格子 → 建物（近くの建物を探す用）
  const cell = (lng, lat) => `${Math.floor(lat * 50)}_${Math.floor(lng * 50)}`;
  const seen = new Map();
  const put = (r) => {
    if (seen.has(r.cid)) { const o = seen.get(r.cid); for (const x of r.n) if (!o.n.includes(x)) o.n.push(x); return; }
    seen.set(r.cid, r);
    for (const x of r.n) { let a = byName.get(x); if (!a) byName.set(x, (a = [])); a.push(r); }
    const c = cell(r.lng, r.lat); let g = grid.get(c); if (!g) grid.set(c, (g = [])); g.push(r);
  };
  for (const [pref, a] of Object.entries(PREF_AREA)) {
    for (const r of JSON.parse(readFileSync(join(ROOT, `data/focus/${a}.json`), "utf8")).rows) put({ ...r, pref, n: (r.name ?? "").split(";").map((x) => nk(norm(x))).filter((x) => x.length >= 2) });
  }
  const NAME_INDEX = process.env.NAME_INDEX_FILE ?? join(ROOT, "../re-corp-map-work/out/osm-name-index.json");
  const hintsLabel = {};
  if (existsSync(NAME_INDEX)) {
    const index = JSON.parse(readFileSync(NAME_INDEX, "utf8"));
    for (const key of Object.keys(index)) { const list = index[key]; const x = nk(norm(key)); if (x.length >= 2) for (const e of list) put({ cid: e.cid, lng: e.lng, lat: e.lat, name: null, key, n: [x] }); delete index[key]; }
    console.error("建物名索引", NAME_INDEX, "建物", seen.size);
  } else console.error("建物名索引が見つからない（関東の行だけで照合）", NAME_INDEX);
  // 2026-11-21: 名前のない建物でも、中にある施設（病院・ホテル・店など）の名前で探せるようにする（data/ingest/osm/poi-names.json）
  const poiName = {};
  try {
    for (const [cid, b] of Object.entries(JSON.parse(readFileSync(join(ROOT, "data/ingest/osm/poi-names.json"), "utf8")).buildings)) {
      const ns = (b.pois ?? []).map(([nm]) => nk(norm(nm))).filter((x) => x.length >= 4);
      if (!ns.length) continue;
      poiName[cid] = b.pois[0][0];
      put({ cid, lng: b.lng, lat: b.lat, name: null, key: b.pois[0][0], n: ns, poi: true });
    }
  } catch {}
  try { for (const [cid, b] of Object.entries(JSON.parse(readFileSync(join(ROOT, "data/ingest/hints-full.json"), "utf8")).buildings)) if (b.building_label) hintsLabel[cid] = b.building_label; } catch {}
  // 名前付き地点（../re-corp-map-work/out/osm-pois.jsonl: [経度, 緯度, 名前, 種類]）。実績名の照合に使うものだけ持つ
  const POINTS = new Map();
  {
    const want = new Set();
    for (const w of Object.values(works)) for (const it of w.items) { const v = nk(norm(it.title)); if (v.length >= 4) want.add(v); }
    const pf = process.env.OSM_POIS_FILE ?? join(ROOT, "../re-corp-map-work/out/osm-pois.jsonl");
    if (existsSync(pf)) for (const l of readFileSync(pf, "utf8").split("\n")) { if (!l) continue; try { const [lng, lat, nm] = JSON.parse(l); const v = nk(norm(nm)); if (want.has(v)) { let a = POINTS.get(v); if (!a) POINTS.set(v, (a = [])); a.push([lng, lat]); } } catch {} }
    console.error("名前付き地点（照合に使う分）", POINTS.size);
  }
  // 2026-11-21: 全国建物タイル（../re-corp-map-work/out/japan-buildings.pmtiles。地図が描いている建物そのもの）から、
  // ある座標を含む建物（なければ25m以内でいちばん近い建物）を探す。名前のない建物にも付けられる
  const TILE_FILE = process.env.BUILDING_TILES_FILE ?? join(ROOT, "../re-corp-map-work/out/japan-buildings.pmtiles");
  let buildingAt = async () => null;
  if (existsSync(TILE_FILE)) {
    const { PMTiles } = await import("pmtiles");
    const { VectorTile } = await import("@mapbox/vector-tile");
    const Pbf = (await import("pbf")).default;
    const { open } = await import("node:fs/promises");
    const fh = await open(TILE_FILE, "r");
    const pm = new PMTiles({ getKey: () => TILE_FILE, getBytes: async (offset, length) => { const buf = Buffer.alloc(length); await fh.read(buf, 0, length, offset); return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) }; } });
    const Z = 14, NT = 2 ** Z, tiles = new Map();
    const tileOf = async (x, y) => {
      const k = `${x}/${y}`;
      if (!tiles.has(k)) {
        const r = await pm.getZxy(Z, x, y);
        const L = r ? new VectorTile(new Pbf(new Uint8Array(r.data))).layers.building : null;
        const fs = [];
        if (L) for (let i = 0; i < L.length; i++) { const f = L.feature(i); fs.push({ cid: String(f.properties.cid), name: f.properties.name ?? null, levels: Number(f.properties.levels) || null, rings: f.loadGeometry(), ext: L.extent }); }
        if (tiles.size > 200) tiles.clear();
        tiles.set(k, fs);
      }
      return tiles.get(k);
    };
    const inRing = (px, py, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
    buildingAt = async (lng, lat) => {
      const fx = ((lng + 180) / 360) * NT, fy = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * NT;
      const x = Math.floor(fx), y = Math.floor(fy);
      const fs = await tileOf(x, y);
      if (!fs.length) return null;
      const ext = fs[0].ext, px = (fx - x) * ext, py = (fy - y) * ext;
      const mPerUnit = (40075016 * Math.cos((lat * Math.PI) / 180)) / NT / ext;
      let best = null;
      for (const f of fs) {
        let inside = false, dmin = Infinity;
        for (const ring of f.rings) { if (inRing(px, py, ring)) inside = !inside; for (const p of ring) dmin = Math.min(dmin, Math.hypot(p.x - px, p.y - py)); }
        if (inside) { best = { f, d: 0 }; break; }
        if (!best || dmin < best.d) best = { f, d: dmin };
      }
      if (!best || best.d * mPerUnit > 25) return null;
      const r = seen.get(best.f.cid);
      return r ?? { cid: best.f.cid, lng, lat, name: best.f.name, levels: best.f.levels, n: [] };
    };
    console.error("全国建物タイル", TILE_FILE);
  }
  const YAHOO = existsSync(join(TMP, "yahoo-hits.json")) ? JSON.parse(readFileSync(join(TMP, "yahoo-hits.json"), "utf8")) : {};
  const nearby = (ll, m) => { const out = []; const d = Math.ceil(m / 2000) + 1; const [cy, cx] = cell(ll[0], ll[1]).split("_").map(Number); for (let i = -d; i <= d; i++) for (let j = -d; j <= d; j++) for (const r of grid.get(`${cy + i}_${cx + j}`) ?? []) if (dist([r.lng, r.lat], ll) <= m) out.push(r); return out; };
  // 建物の都道府県（関東の行は既知。索引だけの建物は国土地理院の逆ジオコーダで調べる）
  const prefOfRow = async (r) => {
    if (r.pref) return r.pref;
    const j = await getJson(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${r.lat}&lon=${r.lng}`);
    const code = String(j?.results?.muniCd ?? "").padStart(5, "0").slice(0, 2);
    return (r.pref = PREFS[+code - 1] ?? null);
  };
  // 既に分かっている建物の竣工年（research.json の関係・メモにある「竣工YYYY」）
  const db = JSON.parse(readFileSync(join(ROOT, "data/focus/research.json"), "utf8")).buildings;
  const known = {};
  for (const [cid, b] of Object.entries(db)) {
    const ys = new Set();
    for (const s of [...(b.relations ?? []).map((r) => r.note ?? ""), b.memo ?? ""].filter((v) => typeof v === "string")) for (const m of s.normalize("NFKC").matchAll(/竣工(?:年月|年)?[:：\s]*(1[89]\d\d|20[0-4]\d)/g)) ys.add(+m[1]);
    if (ys.size === 1) known[cid] = [...ys][0];
  }
  const result = {};
  const unmatched = [];
  const stats = {};
  const suspects = [];
  const pc = {}; // 会社 → 都道府県 → 件数
  const add = (r, it, how) => {
    // 名前: 関東の行の名前 → 地図のヒントの建物名 → 実績の物件名（名前が一致したので同じ。別名で一致したときは索引の名前）
    const nm = r.name ?? hintsLabel[r.cid] ?? (how === "name" && it._hit && it._hit !== nk(norm(it.title)) ? r.key : it.title.normalize("NFKC").replace(/[（(]仮称[）)]\s*|(新築)?工事$/g, "").replace(/\s*[（(](北海道|東京都|京都府|大阪府|[^）)]{2,3}県)[）)]\s*$/, "").trim());
    const b = (result[r.cid] ??= { name: nm, relations: [], unknown: [], memo: "" });
    const memo = (s) => { if (!b.memo.includes(s)) b.memo = (b.memo ? b.memo + " " : "") + s; };
    return { b, memo };
  };
  for (const [k, w] of Object.entries(works)) {
    if (ONLY && !ONLY.has(k)) continue;
    if (NOT_GC.test(w.name)) continue; // 設備・専門工事の会社は元請（施工会社）ではないので使わない
    stats[k] = { name: w.name, total: w.total, totalNote: w.totalNote, officeAll: w.officeAll, kanto: w.kanto, matched: 0, byLocation: 0, memoOnly: 0, renovation: 0, yearMismatch: 0, buildings: new Set() };
    const matchItems = [...w.items];
    const mappedUrls = new Set(matchItems.map((it) => it.url).filter(Boolean));
    // 都道府県が一覧にない案件は通常の所在地照合対象から外れるため、80%以上一致したYahoo住所候補があるものだけ追加する。
    for (const it of w.csvItems ?? []) {
      const key = `${it.pref ?? ""}|${norm(it.title)}`;
      if (!it.pref && YAHOO[key] && (!it.url || !mappedUrls.has(it.url))) { matchItems.push(it); if (it.url) mappedUrls.add(it.url); }
    }
    for (const it of matchItems) {
      // 対象はオフィス・商業・複合ビル。商業の分類に入っているホテル・住宅・物流は外す（オフィスの分類にあるものは残す）
      if (false && !it.keepAll && !/オフィス|事務所|庁舎|官公|office/i.test(it.use ?? "") && /(ホテル|旅館|イン阪急|パークホームズ|レジデンス|レジダンス|パークハウス|マンション|ハウス|ハイツ|シティタワー|GLP|MFLP|ロジ|物流|倉庫|配送|工場)/i.test(it.title)) { stats[k].excluded = (stats[k].excluded ?? 0) + 1; continue; }
      it.builders = it.builders.filter((b) => !/・/.test(b));
      // 「住宅棟:都市再生機構」「…組合(事業協力者:…)」「…組合・丸井」を整える
      it.clients = [...new Set(it.clients.flatMap((c) => { c = c.replace(/^[^:：]{1,8}棟[:：]/, "").replace(/[（(][^）)]*[）)]/g, "").trim(); return /組合・/.test(c) ? c.split("・") : [c]; }).filter((c) => c.length >= 2))];
      const names = variants(it.title, it.clients);
      const n = names[0] ?? "";
      (pc[k] ??= {})[it.pref] ??= { 実績: 0, 対応: 0, 地図になし: 0 };
      pc[k][it.pref].実績++;
      let exact = [], hitName = "";
      for (const v of names.map(nk)) { exact = byName.get(v) ?? []; if (exact.length) { hitName = v; break; } }
      const projectName = /仮称|計画|プロジェクト/.test(it.title);
      if (exact.length && (n.length < 4 || (projectName && n.length < 6))) exact = [];
      it._hit = hitName;
      // 発注者名を外した名前（「銀泉西新橋ビル」→「西新橋ビル」）で一致したときは、残りが短いと別の建物のことがあるので未確定（メモ）にする
      const stripped = exact.length && hitName === nk(names[0]) && names[0] !== norm(it.title) && names[0].replace(GENERIC, "").length < 5;
      // 所在地を座標にする（区市町村より細かくなければ距離の判定には使わない）
      const rest = (it.loc ?? "").normalize("NFKC").replace(new RegExp(`^(${PREFS.join("|")})`), "");
      const muni = /[区市町村郡]/.test(rest);
      const precise = muni && /\d|[一二三四五六七八九十]+丁目|番地?/.test(rest.replace(/^.*?[区市町村郡]/, ""));
      let g = null;
      if (muni) g = await geocode(((/[都道府県]/.test(it.loc) ? "" : it.pref) + it.loc).normalize("NFKC").replace(/[／].*$/, "").replace(/\s+/g, ""));
      // 名前の一部一致は、関東の行（都県内）か、区市町村の座標の近く（15km）だけで探す
      const nn = nk(n);
      const partOk = (r) => r.n.some((x) => (x.includes(nn) || nn.includes(x)) && Math.min(x.length, nn.length) >= 4 && Math.min(x.length, nn.length) / Math.max(x.length, nn.length) >= 0.6);
      const part = exact.length || n.replace(GENERIC, "").length < 3 ? [] : g ? nearby(g.ll, 15000).filter(partOk) : KANTO.includes(it.pref) ? [...seen.values()].filter((r) => r.pref === it.pref && partOk(r)) : [];
      let cands = exact.length ? exact : part;
      let how = exact.length ? (stripped && !(g && precise) ? "part" : "name") : part.length ? "part" : "";
      if (cands.length && g) cands = cands.filter((r) => dist([r.lng, r.lat], g.ll) <= (precise ? 1500 : /区/.test(rest) ? 6000 : 15000));
      // 都道府県が合うものだけ（所在地の座標が無いとき、索引だけの建物は逆ジオコーダで確かめる。候補が多すぎる名前は確かめない）
      if (cands.length && !g) {
        if (cands.filter((r) => !r.pref).length > 8) cands = cands.filter((r) => r.pref === it.pref);
        else { const ok = []; for (const r of cands) if ((await prefOfRow(r)) === it.pref) ok.push(r); cands = ok; }
      }
      // 2026-11-21 ユーザー指示「高さも使って」: 実績の階数（地上○階）と地図の建物の階数を比べる。
      // 候補が複数なら階数の合う（±1）ものに絞り、名前が一致しても階数が大きく違う（3階以上）ときは未確認にする
      const floors = Number(String(it.scale ?? "").normalize("NFKC").match(/地上\s*(\d+)\s*階|(\d+)\s*階建|B\d+-(\d+)F|(\d+)\s*F\b|造\s*(\d+)\s*階/)?.slice(1).find(Boolean)) || null; // 「RC造14階」も読む
      it._floor = "";
      if (floors && cands.length) {
        const fit = cands.filter((r) => r.levels && Math.abs(r.levels - floors) <= 1);
        if (cands.length > 1 && fit.length) cands = fit;
        if (cands.every((r) => r.levels && Math.abs(r.levels - floors) >= 3)) { if (how === "name") how = "part"; it._floor = `階数が合わない（実績${floors}階・地図${cands[0].levels}階）`; }
        else if (cands.some((r) => r.levels && Math.abs(r.levels - floors) <= 1)) it._floor = `階数一致（${floors}階）`;
      }
      if (cands.length > 1) {
        const top = [...cands].sort((a, b) => (b.levels ?? 0) - (a.levels ?? 0))[0];
        const near = cands.filter((r) => dist([r.lng, r.lat], [top.lng, top.lat]) <= 300);
        if (near.length < cands.length && !g) { unmatched.push({ ...it, why: `同じ名前の建物が離れて${cands.length}件あり特定できない`, cids: cands.map((r) => r.cid) }); continue; }
        cands = near;
      }
      // 名前で見つからないときは、番地まである所在地の近く（70m以内）の建物を名前の一部一致で拾う
      if (!cands.length && precise && g) {
        const near = nearby(g.ll, 70);
        const core = n.replace(GENERIC, "");
        // 「渋谷インフォスアネックス」と「渋谷インフォスウイング」のように棟を分ける語が違うものは別の建物
        const WING = /(アネックス|ウイング|ウィング|東館|西館|南館|北館|本館|新館|別館|[ⅰⅱⅲⅳ]+$|\d+号館|east|west|north|south)/g;
        const wings = (s) => [...new Set(s.match(WING) ?? [])].sort().join();
        const hit = near.filter((r) => r.n.some((x) => { const c = x.replace(GENERIC, ""); const l = lcs(core, c); return l >= 3 && l >= 0.5 * Math.min(core.length, c.length) && wings(x) === wings(n); }));
        if (hit.length) { cands = hit; how = "near-name"; }
        else if (near.length) {
          // 名前で確かめられない。階数が合う建物が1棟だけならメモに残す
          const fl = Number(String(it.scale).normalize("NFKC").match(/(?:地上|B\d+-)?(\d+)\s*(?:階|F)/)?.[1]) || null;
          const lv = fl ? near.filter((r) => r.levels && Math.abs(r.levels - fl) <= 1) : [];
          if (lv.length === 1) { cands = lv; how = "near-memo"; }
          // 2026-11-21: 階数で決まらなくても、番地の位置から30m以内に建物が1棟だけならその建物（未確認）
          else { const n30 = near.filter((r) => dist([r.lng, r.lat], g.ll) <= 30); if (n30.length === 1) { cands = n30; how = "near-memo"; } }
        }
        // 手元の一覧に近い建物が無ければ、全国建物タイルで番地の位置を含む建物を探す
        if (!cands.length) { const b = await buildingAt(g.ll[0], g.ll[1]); if (b) { cands = [b]; how = "near-memo"; }
        }
      }
      // 2026-11-21: まだ見つからないときは、地図の名前付き地点（店・病院・施設など約73万）で物件名が一致する地点を探し、
      // 同じ都道府県（市区町村が分かればその15km以内）にあれば、地点から30m以内のいちばん近い建物を「未確認」で付ける
      // Yahoo!の地域検索で見つかった地点（office-gc-yahoo.mjs の出力。都道府県を指定して検索済み）
      const yh = YAHOO[`${it.pref}|${norm(it.title)}`];
      if (!cands.length && yh) {
        const near = nearby([yh.lng, yh.lat], 30).sort((a, b) => dist([a.lng, a.lat], [yh.lng, yh.lat]) - dist([b.lng, b.lat], [yh.lng, yh.lat]));
        if (!near.length) { const b = await buildingAt(yh.lng, yh.lat); if (b) near.push(b); }
        if (near.length) { cands = [near[0]]; how = "near-memo"; it._poiHit = `Yahoo!の地域検索で「${yh.name}」（${yh.address}）と一致し、その位置の建物`; }
      }
      if (!cands.length && n.length >= 4) {
        const pts = (POINTS.get(nk(n)) ?? []).filter((q) => (g ? dist(q, g.ll) <= 15000 : true));
        const ok = [];
        for (const q of pts.slice(0, 5)) { if (g || (await prefOfRow({ lng: q[0], lat: q[1] })) === it.pref) ok.push(q); }
        if (ok.length && ok.every((q) => dist(q, ok[0]) <= 200)) {
          const near = nearby(ok[0], 30).sort((a, b) => dist([a.lng, a.lat], ok[0]) - dist([b.lng, b.lat], ok[0]));
          if (!near.length) { const b = await buildingAt(ok[0][0], ok[0][1]); if (b) near.push(b); }
          if (near.length) { cands = [near[0]]; how = "near-memo"; it._poiHit = "地図の名前付き地点（施設名）と一致し、その位置の建物"; }
        }
      }
      if (!cands.length) pc[k][it.pref].地図になし++;
      else pc[k][it.pref].対応++;
      if (!cands.length) { unmatched.push({ ...it, why: exact.length || part.length ? "名前は合うが所在地が離れている" : precise ? "所在地の70m以内に名前の合う建物なし" : "地図に同じ名前の建物なし" }); continue; }
      const sure = how === "name" || how === "near-name";
      let renov = !/^新築/.test(it.type);
      const wy = yearOf(it.year);
      const note = [it.title, it.year && `竣工${String(it.year).replace(/^竣工/, "")}`, it.type, it.jv, it.design && `設計:${it.design}`, it.scale && `規模:${it.scale}`, it.extra, it._floor, it._poiHit, it.listOnly && "一覧ページのみ（物件名・所在）", how === "near-name" && "所在地の70m以内・名前の一部一致"].filter(Boolean).join("／");
      let counted = false;
      for (const r of cands) {
        const { b, memo } = add(r, it, how);
        // 2026-11-21 ユーザー指示: 確かめきれないもの（名前の一部一致・所在地と階数だけ一致）も「未確認」として関係に出す。
        // 改修・増築などは新築と取り違えないよう、これまでどおりメモだけ
        if (!sure && !renov) {
          const why = how === "near-memo" ? (it._poiHit ? "未確認・施設名の地点の位置の建物" : "未確認・所在地の近くの建物（名前は不一致）") : "未確認・名前の一部一致";
          for (const c of it.builders) { const rel = { role: "general_contractor", company: c, source_url: it.url, note: why + "／" + note }; if (!b.relations.some((x) => x.role === rel.role && x.company === c)) b.relations.push(rel); }
          for (const c of it.clients) { const rel = { role: "developer", company: c, source_url: it.url, note: why + "／建築主（発注者）／" + note }; if (!b.relations.some((x) => x.role === rel.role && x.company === c)) b.relations.push(rel); }
          stats[k].unsureOut = (stats[k].unsureOut ?? 0) + 1;
          continue;
        }
        if (!sure) {
          memo(how === "near-memo"
            ? `[ゼネコン実績・所在地と階数だけ一致で未確定] ${it.company}の実績「${it.title}」（${it.url}）の所在地の70m以内にある、階数の合う建物。施工:${it.builders.join("・")}${it.clients.length ? " 発注:" + it.clients.join("・") : ""}。`
            : `[ゼネコン実績・名前の一部一致で未確定] ${it.company}の実績「${it.title}」（${it.url}）。施工:${it.builders.join("・")}${it.clients.length ? " 発注:" + it.clients.join("・") : ""}。`);
          continue;
        }
        if (renov) {
          memo(`[ゼネコン実績・${it.type}] ${it.company}が${it.type}を担当（${it.title}、${it.url}）。新築の施工会社ではない。${it.clients.length ? "発注:" + it.clients.join("・") + "。" : ""}`);
          continue;
        }
        // ページに工事種別が無く、建物の竣工年（分かっているもの）と大きくずれるときは改修などの可能性があるのでメモ止まり
        if (/明記なし/.test(it.type) && wy && known[r.cid] && Math.abs(wy - known[r.cid]) > 3) {
          memo(`[ゼネコン実績・竣工年が合わず未確定] ${it.company}の実績「${it.title}」（${it.url}）は${wy}年竣工だが、この建物の竣工は${known[r.cid]}年。改修などの可能性。`);
          stats[k].yearMismatch++;
          renov = "year";
          continue;
        }
        for (const c of it.builders) {
          const FORMER = { アルソシア建設: "旧社名 三井住友建設の実績", 安藤ハザマ: "安藤建設と間組の合併（2013年）前の実績は当時どちらかの社名" };
          const rel = { role: "general_contractor", company: c, source_url: it.url, note: (c === it.company ? "" : "JV構成社／") + note + (c === it.company && FORMER[c] ? "／" + FORMER[c] : "") };
          if (!b.relations.some((x) => x.role === rel.role && x.company === c)) b.relations.push(rel);
        }
        for (const c of designersOf(it)) {
          const rel = { role: "designer", company: c, source_url: it.url, note: (c === it.company ? (it.design ? "設計（施工会社自身）／" : "設計施工／") : "設計／") + note };
          if (!b.relations.some((x) => x.role === rel.role && x.company === c)) b.relations.push(rel);
        }
        for (const c of it.clients) {
          const rel = { role: "developer", company: c, source_url: it.url, note: "建築主（発注者）／" + note };
          if (!b.relations.some((x) => x.role === rel.role && x.company === c)) b.relations.push(rel);
        }
        stats[k].buildings.add(r.cid);
        counted = true;
      }
      if (!sure) stats[k].memoOnly++;
      else if (renov === true) stats[k].renovation++;
      else if (counted) { stats[k].matched++; if (how === "near-name") stats[k].byLocation++; }
    }
  }
  // 前回（office-gc.json）と research.json に既にある関係・メモは出さない
  const prev = existsSync(join(ROOT, "data/focus/pending/office-gc.json")) ? JSON.parse(readFileSync(join(ROOT, "data/focus/pending/office-gc.json"), "utf8")) : {};
  const has = (cid, r) => [prev[cid]?.relations ?? [], db[cid]?.relations ?? []].some((a) => a.some((x) => x.role === r.role && x.company === r.company));
  // 前回出した施工の関係のうち、今回の判定で改修・竣工年不一致になったもの（点検用）
  for (const [cid, b] of Object.entries(prev)) for (const r of b.relations ?? []) {
    if (r.role !== "general_contractor") continue;
    const memo = result[cid]?.memo ?? "";
    const m = memo.includes(r.source_url) && /\[ゼネコン実績・(?!名前の一部一致)([^\]]+)\]/.exec(memo.slice(Math.max(0, memo.indexOf(r.source_url) - 200), memo.indexOf(r.source_url)));
    if (m) suspects.push({ cid, name: b.name, company: r.company, source_url: r.source_url, 今回の判定: m[1] });
  }
  const out = {};
  let dropped = 0;
  for (const [cid, b] of Object.entries(result)) {
    const rels = b.relations.filter((r) => !has(cid, r) || (dropped++, false));
    let memo = b.memo;
    // 前回のメモに同じ出典URLがあるメモは出さない
    // 前回のメモ・関係（research.json を含む）に同じ出典URLがあるメモは出さない
    const seenText = [prev[cid]?.memo ?? "", db[cid]?.memo ?? "", ...[...(prev[cid]?.relations ?? []), ...(db[cid]?.relations ?? [])].map((r) => r.source_url)].join(" ");
    if (memo) memo = memo.split(/(?= \[ゼネコン実績)/).filter((s) => !(s.match(/https?:\/\/[^\s）、]+/g) ?? []).some((u) => seenText.includes(u))).join("").trim();
    if (!rels.length && !memo) continue;
    out[cid] = { name: b.name, relations: rels, unknown: [], ...(memo ? { memo } : {}) };
  }
  for (const s of Object.values(stats)) s.buildings = s.buildings.size;
  mkdirSync(dirname(resolve(ROOT, OUT)), { recursive: true });
  writeFileSync(resolve(ROOT, OUT), JSON.stringify(out, null, 1) + "\n");
  writeFileSync(join(TMP, "unmatched2.json"), JSON.stringify(unmatched, null, 1));
  writeFileSync(join(TMP, "stats2.json"), JSON.stringify(stats, null, 1));
  writeFileSync(join(TMP, "suspects.json"), JSON.stringify(suspects, null, 1));
  writeFileSync(join(TMP, "by-pref.json"), JSON.stringify(Object.fromEntries(Object.entries(pc).map(([k, v]) => [works[k].name, v])), null, 1));
  console.table(Object.fromEntries(Object.entries(stats).map(([k, s]) => [s.name, { 実績総数: s.total ?? s.totalNote ?? "-", 対象実績: s.officeAll, 国内で所在地が分かった: s.kanto, 対応実績: s.matched, うち所在地: s.byLocation, 対応建物: s.buildings, 改修等: s.renovation, 竣工年不一致: s.yearMismatch, 未確定メモ: s.memoOnly }])));
  console.log({ 出力建物: Object.keys(out).length, 新しい関係: Object.values(out).reduce((a, b) => a + b.relations.length, 0), 前回と重なり除外: dropped, 未対応: unmatched.length, 前回分の要点検: suspects.length });
}

let works;
if (modeArg === "fetch" || modeArg === "all") works = await fetchAll();
if (modeArg === "match" || modeArg === "all") await match(works ?? JSON.parse(readFileSync(join(TMP, "works.json"), "utf8")));
if (modeArg === "export") exportCsv(JSON.parse(readFileSync(join(TMP, "works.json"), "utf8")));
