/**
 * ゼネコン各社の公式サイトの施工実績から、全国（2026-11-17 までは関東）のオフィス・商業・複合ビルの施工会社・建築主（発注者）を取り、地図の建物に対応づける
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
 * 2026-11-17 追加: 商業施設・複合ビルの分類も取る（ホテル・住宅・物流は外す）。東亜建設工業・五洋建設・松井建設・佐藤工業を追加。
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

const [modeArg = "all", onlyArg] = process.argv.slice(2);
const ONLY = onlyArg ? new Set(onlyArg.split(",")) : null;
const ROOT = join(import.meta.dirname, "..", "..");
// 取得したページと中間ファイルは、一時フォルダではなく消えない作業フォルダに置く（2026-11-20 ユーザー指示「会社ごとにページ保持」）
//   既定 ../re-corp-map-work/office-gc/（OFFICE_GC_DIR で変更可）。ページは cache/<サイトのホスト名>/<URLのsha1>.html（＝会社ごと）
//   以前の一時フォルダ（%TEMP%\office-gc\cache）にあるページは、見つかったら新しい場所へ写して使う
const TMP = resolve(process.env.OFFICE_GC_DIR ?? join(ROOT, "..", "re-corp-map-work", "office-gc"));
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
  if (existsSync(f) && !expired) return readFileSync(f, "utf8");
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
  design: /^(設計|設計・監理|設計監理|設計者|基本設計|実施設計|デザイン)$/,
  builder: /^(施工|施工者|施工会社|設計施工|設計・施工|施工者名)$/,
  loc: /^(所在地|所在|場所|建設地|住所|工事場所|建設場所|施工地)$/,
  done: /^(竣工|竣工年月|竣工年|完成|完成年|完成年月|竣工年月日)$/,
  period: /^(工期)$/,
  scale: /^(工事概要|構造・規模|構造／規模|構造\/規模|規模|階数|構造|構造・階数)$/,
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
  // ---- 2026-11-20 追加（中堅）: 用途の分類ページ → 詳細ページ。ページ送りは「/page/N/」をたどる ----
  ...Object.fromEntries([
    ["yahagi", "矢作建設工業", [["https://www.yahagi.co.jp/works/architecture/office/", "オフィス"], ["https://www.yahagi.co.jp/works/architecture/hotel/", "商業施設・ホテル"]], /\/works\/architecture\/(?:office|hotel)\/[^"\/]+\.html$/],
    ["ohmoto", "大本組", [["https://www.ohmoto.co.jp/works/use-office/", "オフィス"], ["https://www.ohmoto.co.jp/works/use-commercial/", "商業施設"]], /\/works\/(?:office|commerce|commercial)\d*\.html$/],
    ["daisue", "大末建設", [["https://www.daisue.co.jp/works/office/", "庁舎・オフィス"], ["https://www.daisue.co.jp/works/commercialfacilities/", "商業施設"]], /\/works\/(?:office|commercialfacilities)\/[^"\/]+\.html$/],
    ["daiho", "大豊建設", [["https://www.daiho.co.jp/case/category/office/", "事務所・庁舎"], ["https://www.daiho.co.jp/case/category/commercial-store/", "店舗・商業施設"]], /\/case\/\d+\/$/],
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
    return { total: null, items: dedupe(items) };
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
      for (const [cat, use] of [["government", "庁舎・オフィスビル"], ["distribution", "商業・流通・生産"]]) {
        for (let p = 1; p <= 30; p++) {
          const url = `https://www.matsui-ken.co.jp/type/${cat}${p > 1 ? `/page/${p}` : ""}`;
          const h = await get(url);
          const ms = [...h.matchAll(/<th>物件名<\/th><td>([\s\S]*?)<\/td>[\s\S]*?<th>所\s*在<\/th><td>([\s\S]*?)<\/td>/g)];
          for (const m of ms) items.push({ title: txt(m[1]), url, pref: prefOf(txt(m[2])) ?? "関東外", loc: txt(m[2]), use, noDetail: true });
          if (!ms.length || !h.includes(`/type/${cat}/page/${p + 1}`)) break;
        }
      }
      return { total: null, items };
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
//    ページを実績の詳細ページとみなす。用途がオフィス・商業・庁舎らしいものだけ残す（住宅・工場・物流・病院・学校・土木は外す）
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
const USE_OK = /(事務所|オフィス|庁舎|役所|役場|本社|支店|本店|営業所|社屋|会館|銀行|信用金庫|金庫|商業|店舗|ショッピング|モール|百貨店|スーパー|複合|ビル)/;
const USE_NG = /(マンション|共同住宅|集合住宅|住宅|寮|社宅|工場|倉庫|物流|配送|病院|クリニック|医院|福祉|介護|老人|保育|幼稚園|学校|小学校|中学校|高校|大学|校舎|体育館|ダム|トンネル|橋|道路|下水|上水|河川|護岸|堤防|港湾|造成|鉄道|駅舎|ホテル|旅館|寺|神社|教会|斎場|火葬|浄化|処理場|発電)/;
function makeCrawler(name, host, { start = null, maxPages = 300, company } = {}) {
  return {
    name, company,
    async list() {
      const rb = await robotsOf(host);
      let entry = start;
      if (!entry) {
        const top = await get(`${SCHEME[host] ?? "https"}://${host}/`);
        const cands = [...top.matchAll(/<a[^>]+href="([^"#]+)"[^>]*>([\s\S]{0,120}?)<\/a>/g)].map((m) => { try { return [new URL(m[1], `https://${host}/`).href, m[2].replace(/<[^>]*>/g, "").replace(/\s+/g, "")]; } catch { return null; } })
          .filter((x) => x && new URL(x[0]).host === host && /(作品集|建築実例|施工例|事例紹介|主要実績|代表作品|プロジェクト実績|施工実績|工事実績|実績紹介|実績一覧|作品紹介|建築作品|施工例|施工事例|主な実績|^実績$|WORKS|Works|works)/.test(x[1]) && !/(土木|recruit|採用|ir|news)/i.test(x[0] + x[1]));
        entry = cands.sort((a, b) => (/建築/.test(b[1]) - /建築/.test(a[1])) || a[0].length - b[0].length)[0]?.[0] ?? null;
        // メニューが画面の操作で作られるなどでリンクが見つからないときは、よくある場所を直接確かめる（実績らしい語があるページだけ）
        if (!entry) for (const path of ["/works/", "/jisseki/", "/results/", "/result/", "/case/", "/project/", "/projects/", "/achievement/", "/achievements/", "/record/", "/gallery/", "/construction/", "/sekou/", "/seko/"]) {
          const u = `${SCHEME[host] ?? "https"}://${host}${path}`;
          if (!allowed(rb, u)) continue;
          const h = await get(u);
          if (h.length > 2000 && /(施工実績|工事実績|実績|作品|事例|WORKS|Works)/.test(h.slice(0, 60000))) { entry = u; break; }
        }
      }
      if (!entry || !allowed(rb, entry)) return { total: null, items: [], note: entry ? "入口が robots.txt で禁止" : "実績ページの入口が見つからない" };
      const base = new URL(entry);
      const prefix = base.pathname.replace(/[^/]*$/, "");
      const seenU = new Set(), queue = [entry], items = [], leaf = new Set();
      let pages = 0;
      while (queue.length && pages < maxPages) {
        const u = queue.shift();
        if (seenU.has(u)) continue;
        seenU.add(u);
        if (!allowed(rb, u)) continue;
        const h = await get(u);
        pages++;
        if (!h) continue;
        const f = fields(h);
        const nf = ["loc", "done", "client", "scale", "design", "use", "period"].filter((k) => f[k]).length;
        // 一覧ページ（「所在地」「竣工」が何件分も並ぶ）は詳細ページではない
        const many = (f.text.match(/^(所在地|所在|場所|竣工|竣工年|竣工年月|発注者|発注)[：:]?/gm) ?? []).length >= 4;
        if (u !== entry && nf >= 2 && !many) {
          const title = (f.pname || txt(h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "") || txt(h.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").split(/[|｜\-–—]/)[0]).trim();
          const useText = [f.use ?? "", f.kind ?? "", title].join(" ");
          if (!CIVIL.test(f.use ?? "") && !/(ダム|トンネル|橋梁|道路|護岸|堤防|河川|港湾|下水|上水|造成)/.test(title)) items.push({ title, url: u, pref: undefined, use: f.use ?? "（用途の記載なし・名前から判断）" });
          continue; // 詳細ページの先はたどらない
        }
        if (leaf.has(u)) continue; // 入口のフォルダの外のページは、詳細ページでなければ先をたどらない
        for (const m of h.matchAll(/href="([^"#]+)"/g)) {
          let v; try { v = new URL(ent(m[1]), u); } catch { continue; }
          if (v.host !== host) continue;
          if (/\.(jpe?g|png|gif|webp|svg|pdf|zip|css|js|ico|mp4|xlsx?|docx?)$/i.test(v.pathname)) continue;
          v.hash = "";
          if ([...v.searchParams.keys()].some((k) => !/^(page|paged|p|pg|cat|category|cat_id|category_id|gallery_type|id|type|post_type|tab|area|year|use)$/.test(k))) continue;
          if (seenU.has(v.href)) continue;
          if (v.pathname.startsWith(prefix)) queue.push(v.href);
          // 一覧から別のフォルダの詳細ページへつながる作り（例: /cat_works/kenchiku/ → /works/○○/）は、その1ページだけ読む
          else if (/(works?|result|jisseki|case|project|gallery|record|achievement|portfolio|seko|sekou)/i.test(v.pathname) && !/(recruit|saiyo|ir\/|news|company|csr|sustainab|privacy|contact|sitemap)/i.test(v.pathname)) { leaf.add(v.href); queue.push(v.href); }
        }
      }
      return { total: null, totalNote: `巡回 ${pages} ページ（入口 ${entry}）`, items: dedupe(items) };
    },
  };
}
// 対象（会社名, ホスト[, 入口]）。2026-11-20 時点で robots.txt が自動取得を禁じていないことを巡回時に毎回確認する
const CRAWL = [
  ["青木あすなろ建設", "www.aaconst.co.jp", "https://www.aaconst.co.jp/project/pro_build/"],
  ["南海辰村建設", "www.nantatsu.co.jp", "https://www.nantatsu.co.jp/work/"],
  ["松村組", "www.matsumura-gumi.co.jp", "https://www.matsumura-gumi.co.jp/gallery/"],
  ["北野建設", "www.kitano.co.jp", "https://www.kitano.co.jp/works/"],
  ["若築建設", "www.wakachiku.co.jp", "https://www.wakachiku.co.jp/achievement/"],
  ["森組", "www.morigumi.co.jp", "https://www.morigumi.co.jp/works/"],
  ["佐藤工業（福島）", "sato-kogyo.co.jp", "https://sato-kogyo.co.jp/cat_works/kenchiku/"],
  ...(process.env.OFFICE_GC_EXTRA ? JSON.parse(readFileSync(process.env.OFFICE_GC_EXTRA, "utf8")) : []),
];
// 各地の主なゼネコン（入口はトップページから自動で探す。つながらない・入口が無い会社は件数0として報告に出る）
const CRAWL_MORE = [
  // 北海道・東北
  ["伊藤組土建", "www.itogumi.co.jp"], ["岩田地崎建設", "www.iwatachizaki.co.jp"], ["宮坂建設工業", "www.miyasaka.co.jp"], ["萩原建設工業", "www.hagiwara-gr.co.jp"], ["橋本店", "www.hashimototen.co.jp"], ["深松組", "www.fukamatsugumi.co.jp"], ["阿部和工務店", "www.abewa.co.jp"],
  // 関東・甲信越・北陸
  ["佐田建設", "www.satakensetsu.co.jp"], ["株木建設", "www.kabuki.co.jp"], ["馬淵建設", "www.mabuchi-kensetsu.co.jp"], ["日本建設", "www.nihonkensetsu.co.jp"], ["大和小田急建設", "www.daiwa-odakyu.co.jp"], ["西武建設", "www.seibu-const.co.jp"], ["京急建設", "www.keikyu-kensetsu.co.jp"], ["相鉄建設", "www.sotetsu-kensetsu.co.jp"],
  ["福田組", "www.fukudagumi.co.jp"], ["本間組", "www.honmagumi.co.jp"], ["加賀田組", "www.kagata.co.jp"], ["植木組", "www.uekigumi.co.jp"], ["真柄建設", "www.magara.co.jp"], ["豊蔵組", "www.toyokura.co.jp"], ["守谷商会", "www.moriya-shokai.co.jp"],
  // 東海
  ["名工建設", "www.meikokensetsu.co.jp"], ["大日本土木", "www.dnc.co.jp"], ["岐建", "www.giken.co.jp"], ["市川工務店", "www.ichikawa-k.co.jp"], ["鈴中工業", "www.suzunaka.co.jp"], ["木内建設", "www.kiuchi.co.jp"],
  // 近畿
  ["鍜治田工務店", "www.kajita.co.jp"], ["森本組", "www.morimoto-gumi.co.jp"], ["大林新星和不動産", "www.ohbayashi-shinsei.co.jp"], ["高松建設", "www.takamatsu-const.co.jp"], ["日本国土開発", "www.n-kokudo.co.jp"],
  // 中国・四国
  ["増岡組", "www.masuoka.co.jp"], ["鴻治組", "www.kohjigumi.co.jp"], ["砂原組", "www.sunahara.co.jp"], ["荒木組", "www.arakigumi.co.jp"], ["四国建設", "www.shikoku-kensetsu.co.jp"], ["吉田組", "www.yoshidagumi.co.jp"],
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
async function fetchAll() {
  const works = existsSync(join(TMP, "works.json")) ? JSON.parse(readFileSync(join(TMP, "works.json"), "utf8")) : {};
  for (const [name, host, start, opt] of [...CRAWL, ...CRAWL_MORE]) { const key = "crawl:" + host; if (!GC[key]) GC[key] = makeCrawler(name, host, { start, ...(opt ?? {}) }); }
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
      // 2026-11-17 全国が対象（「関東」「関東外」は一覧上の目安なので、都道府県は詳細ページで決める）
      const cand = L.items;
      status[k] = { stage: "detail", total: L.total, office: L.items.length, candidates: cand.length, done: 0 };
      const out = [];
      for (const it of cand) {
        const h = it.noDetail ? "" : await get(it.url, { detail: true });
        status[k].done++;
        writeStatus();
        if (!h && !it.noDetail) continue;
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
        if (!pref) pref = prefOf(it.title.match(/(札幌|仙台|名古屋|大阪|京都|神戸|広島|福岡|博多|北九州|熊本|那覇|金沢|新潟|静岡|浜松|岡山)/)?.[1] ?? "");
        if (pref && it.pref === "関東" && !KANTO.includes(pref)) pref = null; // 一覧で関東とされたのに関東外の県になったら読み違い
        if (!pref) { (status[k].skipped ??= []).push(it.title + "（" + (place || "所在地不明") + "）"); continue; }
        const clean = (a) => a.filter((c) => !PERSON.test(c) && !/^[(（]|[(（][^)）]*$/.test(c));
        const clients = it.clientOverride ? [it.clientOverride] : clean(splitCompanies(f.client ?? it.client ?? (it.kw ? it.kw.split(",")[4] : ""), company));
        // 施工欄は設計JVなどが混ざるので、建設会社らしい名前だけ
        let builders = clean(splitCompanies((f.builder ?? "").replace(/[^、,／/]*(設計|監理)[^、,／/]*JV/g, ""), company)).map((b) => ABBR[b] ?? b);
        const jv = jvInfo([f.builder ?? "", f.text.replace(/data:[^\s"]*/g, "")].join("\n"), company);
        if (/他社と共同施工/.test([f.builder ?? "", f.done ?? "", f.text].join(" "))) jv.flag = true; // 大林組の「他社と共同施工」（構成社の記載なし）
        if (!builders.includes(company)) builders = [company, ...builders];
        // 第三者の記録（安藤大理石）は、記録に書かれた元請を施工会社にする（元請が建設会社でなければ施工会社は空）
        if ("gcOverride" in it) builders = it.gcOverride ? [it.gcOverride] : [];
        for (const p of jv.partners) if (!builders.includes(p)) builders.push(p);
        builders = builders.filter((b) => b === company || b === it.gcOverride || (/(建設|組|工務店|工業|土木|ハザマ|フジタ)$/.test(b) && !/設計/.test(b)));
        out.push({ gc: k, company: it.gcOverride ?? company, extra: it.extra ?? "", title: (it.title && !/^(名称|物件名|建物名|施設名)$/.test(it.title) ? it.title : f.pname || f.title), url: it.url, pref, loc, year: (f.done && /\d/.test(f.done) ? f.done.split("／")[0] : null) ?? it.year ?? f.text.match(/^(\d{4}) [^\s\d]{2,10}$/m)?.[1] ?? "", period: f.period, use: f.use ?? it.use, scale: f.scale ?? "", design: f.design ?? it.design ?? "", designBuild: !!(f.designBuild || /設計施工/.test(it.tag ?? "")), kind: f.kind ?? "", clients, builders, jv: jv.flag ? (jv.partners.length ? "JV（構成社はページ記載）" : "JV（構成社はページに記載なし）") : "", type: workType(it.title, f, it.tag), listOnly: !!it.noDetail });
      }
      works[k] = { name: g.name, company, total: L.total ?? null, totalNote: L.totalNote, officeAll: L.officeAll ?? L.items.length, kanto: out.length, items: out };
      status[k].stage = "done";
      writeStatus();
      writeFileSync(join(TMP, "works.json"), JSON.stringify(works, null, 1));
      } finally { if (k.startsWith("crawl:")) release(); }
    }),
  );
  writeFileSync(join(TMP, "works.json"), JSON.stringify(works, null, 1));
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
  const OUT = process.env.OFFICE_GC_OUT ?? "data/focus/pending/office-gc2.json";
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
    for (const [key, list] of Object.entries(JSON.parse(readFileSync(NAME_INDEX, "utf8")))) { const x = nk(norm(key)); if (x.length >= 2) for (const e of list) put({ cid: e.cid, lng: e.lng, lat: e.lat, name: null, key, n: [x] }); }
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
        if (tiles.size > 3000) tiles.clear();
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
    for (const s of [...(b.relations ?? []).map((r) => r.note ?? ""), b.memo ?? ""]) for (const m of s.normalize("NFKC").matchAll(/竣工(?:年月|年)?[:：\s]*(1[89]\d\d|20[0-4]\d)/g)) ys.add(+m[1]);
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
    if (NOT_GC.test(w.name)) continue; // 設備・専門工事の会社は元請（施工会社）ではないので使わない
    stats[k] = { name: w.name, total: w.total, totalNote: w.totalNote, officeAll: w.officeAll, kanto: w.kanto, matched: 0, byLocation: 0, memoOnly: 0, renovation: 0, yearMismatch: 0, buildings: new Set() };
    for (const it of w.items) {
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
