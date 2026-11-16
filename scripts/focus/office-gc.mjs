/**
 * ゼネコン各社の公式サイトの施工実績から、関東1都6県のオフィスビルの施工会社・建築主（発注者）を取り、地図の建物に対応づける
 *   node scripts/focus/office-gc.mjs [fetch|match|all]（省略時 all）[会社キー,...]
 *
 * 出典は各社自身の実績ページだけ（施工会社はその会社のページが出典）。ポータル・有料データは使わない。
 * アクセス: 会社（ホスト）ごとに順番に、1.5秒以上空ける。竹中工務店は robots.txt の Crawl-delay: 10 に従い10秒。
 *   robots.txt で禁止されたパスは読まない（2026-11-16 確認。各社とも実績ページは禁止されていない）。
 *   利用規約は「コンテンツの複製・転載の禁止」で、自動取得そのものの禁止は無い。本文や写真は保存・転載せず、
 *   事実（物件名・施工会社・発注者・竣工年）と出典URLだけを使う。
 * 中間ファイル: %TEMP%\office-gc\（cache=取得したページ、works.json=実績の一覧、status.json=進み具合、unmatched.json=対応できなかった実績）
 * 出力: data/focus/pending/office-gc.json（scripts/focus/merge-research.mjs で research.json に合流できる形。自動では合流しない）
 *
 * 対応づけ:
 *  - 実績の都県から data/focus/<エリア>.json（tokyo/kanagawa/saitama/chiba/ibaraki/tochigi/gunma）を選ぶ
 *  - 名前を正規化して（全角半角・空白・記号・（仮称）・新築工事 などを除く）一致する建物、または長い方の8割以上を占めて含む建物を候補にする
 *  - 実績の所在地（区市町村まで、番地まであればそれも）を国土地理院の住所検索で座標にし、遠すぎる候補は外す
 *  - 名前が一致したものだけ relations に入れる。名前の一部だけ一致など確かめきれないものは memo に残す
 *  - 増築・改修・内装・耐震などの工事は新築の施工会社として扱わず、memo に工事の種類を書く
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const [modeArg = "all", onlyArg] = process.argv.slice(2);
const ONLY = onlyArg ? new Set(onlyArg.split(",")) : null;
const ROOT = join(import.meta.dirname, "..", "..");
const TMP = join(process.env.TEMP ?? "/tmp", "office-gc");
const CACHE = join(TMP, "cache");
mkdirSync(CACHE, { recursive: true });
const UA = "re-corp-map-research/0.1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STATUS = join(TMP, "status.json");
const status = {};
const writeStatus = () => writeFileSync(STATUS, JSON.stringify({ ...status, updatedAt: new Date().toISOString() }, null, 1));

// ---- 取得（ホストごとに間隔を守る。キャッシュは調査時と同じ sha1 名） ----
const lastAt = {};
const WAIT = { "www.takenaka.co.jp": 10_000, "msearch.gsi.go.jp": 1_000 };
async function get(url) {
  const f = join(CACHE, createHash("sha1").update(url).digest("hex") + ".html");
  if (existsSync(f)) return readFileSync(f, "utf8");
  const host = new URL(url).host;
  const wait = WAIT[host] ?? 1_500;
  for (;;) {
    const d = (lastAt[host] ?? 0) + wait - Date.now();
    if (d <= 0) break;
    await sleep(d);
  }
  lastAt[host] = Date.now();
  let t = "";
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30_000) });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      const ct = res.headers.get("content-type") ?? "";
      t = buf.toString("utf8");
      if (/shift_jis|sjis/i.test(ct) || /charset=["']?(shift_jis|sjis)/i.test(t.slice(0, 2000))) t = new TextDecoder("shift_jis").decode(buf);
    } else console.error("HTTP", res.status, url);
  } catch (e) {
    console.error("ERR", url, String(e).slice(0, 80));
    return "";
  }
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
};
function fields(html) {
  const f = {};
  const put = (k, v) => {
    k = k.replace(/[／\/]\s*[A-Za-z].*$/, "").replace(/[\s：:]/g, ""); // 「発注者／Client」
    for (const [key, re] of Object.entries(LABELS)) if (re.test(k) && v && !f[key]) f[key] = v.slice(0, 300);
    if (k === "設計施工" && v && !f.builder) f.builder = v;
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
const prefOf = (s) => {
  s = s ?? "";
  for (const p of KANTO) if (s.includes(p) || s.startsWith(p.replace(/[都県]$/, ""))) return p;
  if (/^(東京|[^\s]+区$)/.test(s) && !/大阪|名古屋|福岡|札幌|京都|神戸|仙台|広島|北九州|堺|岡山|熊本|静岡|浜松|新潟/.test(s)) return /区/.test(s) && !/東京/.test(s) ? null : "東京都";
  if (/横浜|川崎|相模原|藤沢|鎌倉|横須賀|厚木|海老名|大和市/.test(s)) return "神奈川県";
  if (/さいたま|川口|川越|所沢|越谷|草加|春日部|熊谷/.test(s)) return "埼玉県";
  if (/千葉市|船橋|柏|市川|松戸|幕張|浦安|成田|習志野/.test(s)) return "千葉県";
  if (/水戸|つくば|日立|土浦/.test(s)) return "茨城県";
  if (/宇都宮|小山/.test(s)) return "栃木県";
  if (/前橋|高崎|太田/.test(s)) return "群馬県";
  return null;
};
const abs = (base, u) => new URL(u, base).href;

const GC = {
  kajima: {
    name: "鹿島建設",
    async list() {
      const a = (await getJson("https://www.kajima.co.jp/data/project/n_project_list_cms.json")) ?? [];
      // 同じ物件が実績ページ（/project/detail/YYYYMM…）と旧作品ページ（kd###.html）の2つに載っていることがあるので、名前で1つにする
      const seen = new Set();
      const b = a.filter((x) => /オフィス|官公庁/.test(x.category_use)).sort((x, y) => /\/kd\d+\.html$/.test(x.url) - /\/kd\d+\.html$/.test(y.url)).filter((x) => { const n = x.name.normalize("NFKC").replace(/\s/g, ""); return seen.has(n) ? false : (seen.add(n), true); });
      return { total: a.length, items: b.map((x) => ({ title: x.name, url: abs("https://www.kajima.co.jp/", x.url), pref: prefOf(x.category_area + " " + x.location), use: x.category_use, year: x.completion_date, tag: x.category_sort })) };
    },
  },
  obayashi: {
    name: "大林組",
    async list() {
      const a = (await getJson("https://www.obayashi.co.jp/works/api/entry_list.json"))?.entries ?? [];
      return { total: a.length, items: a.filter((x) => x.works_category.some((c) => ["187", "14"].includes(c.item?.id))).map((x) => ({ title: x.title, url: abs("https://www.obayashi.co.jp/", x.page_url), pref: prefOf(x.location), loc: x.location, use: x.works_category.map((c) => c.item?.label).join(","), year: x.completion_year })) };
    },
  },
  taisei: {
    name: "大成建設",
    async list() {
      const a = (await getJson("https://www.taisei.co.jp/works/json/search.json")) ?? [];
      return { total: a.length, items: a.filter((x) => /office/.test(x.architecture_categories)).map((x) => ({ title: x.title, url: abs("https://www.taisei.co.jp/", x.url), pref: prefOf(x.location), loc: x.location, use: x.architecture_categories, year: x.completion, tag: [x.icon, x.theme_categories].filter(Boolean).join(",") })) };
    },
  },
  shimizu: {
    name: "清水建設",
    async list() {
      const items = [];
      let pages = 1, total = null;
      const top = await get("https://www.shimz.co.jp/works/");
      total = Number(top.match(/name="resultCount" value="(\d+)"/)?.[1]) || null;
      for (let p = 1; p <= pages; p++) {
        const h = await get(`https://www.shimz.co.jp/works/result.html?facilityUsage=1${p > 1 ? `&page=${p}` : ""}`);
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
      const office = await get(T + "/majorworks/purpose/office/index.html");
      const names = {};
      for (const m of office.matchAll(/href="\/majorworks\/(\d+)\.html">([\s\S]*?)<\/a>/g)) names[m[1]] = lines(m[2]).filter((s) => s !== "設計関与").pop();
      const tokyo = ids(await get(T + "/majorworks/area/tokyo23/index.html"));
      const kanto = ids(await get(T + "/majorworks/area/kanto/index.html"));
      const all = ids(await get(T + "/majorworks/index.html"));
      const o = [...ids(office)];
      return { total: null, totalNote: "全件数の表示なし", items: o.map((id) => ({ title: names[id] ?? "", url: `${T}/majorworks/${id}.html`, pref: tokyo.has(id) ? "東京都" : kanto.has(id) ? "関東" : "関東外", use: "オフィス" })) };
    },
  },
  toda: {
    name: "戸田建設",
    async list() {
      const a = (await getJson("https://www.toda.co.jp/assets/scripts/json/works.json"))?.data ?? [];
      return { total: a.length, items: a.filter((x) => /オフィス/.test(x.category)).map((x) => ({ title: x.title, url: abs("https://www.toda.co.jp/", x.url), pref: prefOf(x.area), loc: (x.area ?? "") + (x.location ?? ""), use: x.category, year: x.date, tag: x.design_and_construction === "1" ? "設計施工" : "" })) };
    },
  },
  maeda: {
    name: "前田建設工業",
    async list() {
      const h = await get("https://www.maeda.co.jp/works/tags/300.html");
      const items = [];
      for (const m of h.matchAll(/<a href="(\/works\/\d{4}\/\d{2}\/\d{2}\/\d+\.html)">([\s\S]*?)<\/a>/g)) items.push({ title: lines(m[2]).pop() ?? "", url: abs("https://www.maeda.co.jp/", m[1]), pref: undefined, use: "オフィス" });
      const a7 = await get("https://www.maeda.co.jp/works/category/7.html");
      return { total: null, items: dedupe(items) };
    },
  },
  arsocia: {
    name: "アルソシア建設（旧 三井住友建設）",
    company: "アルソシア建設",
    async list() {
      const items = [];
      let pages = 1, total = null;
      for (let p = 1; p <= pages; p++) {
        const j = await getJson(`https://www.arsocia.co.jp/works/search/api.php?facility=office-building&p=${p}`);
        if (!j) break;
        pages = j.count?.pages?.all ?? 1;
        for (const x of j.result ?? []) items.push({ title: x.title, url: abs("https://www.arsocia.co.jp/", x.permalink), pref: prefOf(x.place), loc: x.place, use: x.categories, year: `${x.year}年${x.month ? +x.month + "月" : ""}`, client: x.client });
      }
      const all = await getJson("https://www.arsocia.co.jp/works/search/api.php?p=1");
      total = all?.count?.items?.all ?? null;
      return { total, items };
    },
  },
  kumagai: {
    name: "熊谷組",
    async list() {
      const a = (await getJson("https://www.kumagaigumi.co.jp/works/json/list.json"))?.data ?? [];
      return { total: a.length, items: a.filter((x) => (x.purpose_category ?? []).some((p) => p.basename === "office-government")).map((x) => ({ title: x.title, url: abs("https://www.kumagaigumi.co.jp/", x.url), pref: prefOf(x.area_category?.prefecture?.name), loc: x.area_category?.prefecture?.name, use: x.purpose_category.map((p) => p.name).join(","), year: x.year?.slice(0, 4), tag: x.purpose_category.some((p) => p.basename === "renewal") ? "リニューアル" : "" })) };
    },
  },
  nishimatsu: {
    name: "西松建設",
    async list() {
      const a = (await getJson("https://www.nishimatsu.co.jp/ourworks/json/ourworks.json")) ?? [];
      return { total: a.length, items: a.filter((x) => ["office", "government"].includes(x.facility_basename)).map((x) => ({ title: x.name, url: abs("https://www.nishimatsu.co.jp/", x.link_url), pref: prefOf(x.area), loc: x.area, use: x.type, year: x.completed_year })) };
    },
  },
  ando: {
    name: "安藤ハザマ",
    async list() {
      const j = await getJson("https://www.ad-hzm.co.jp/works/pages.json");
      const a = Array.isArray(j) ? j : Object.values(j ?? {}).find(Array.isArray) ?? [];
      return { total: a.length, items: a.filter((x) => (x.work_list ?? []).some((w) => w.basename === "office")).map((x) => ({ title: x.title, url: abs("https://www.ad-hzm.co.jp/", x.url), pref: (x.place_list ?? []).some((p) => p.basename === "knt") ? undefined : "関東外", use: "事務所", year: x.work_year, tag: (x.tag_list ?? []).map((t) => t.title).join(",") })) };
    },
  },
  tokyu: {
    name: "東急建設",
    async list() {
      const j = await getJson("https://www.tokyu-cnst.co.jp/works/data/entries.json");
      const a = Array.isArray(j) ? j : Object.values(j ?? {}).find(Array.isArray) ?? [];
      return { total: a.length, items: a.filter((x) => /^オフィスビル/.test(x.description)).map((x) => { const d = x.description.split(","); return { title: x.title, url: x.url, pref: prefOf(d[2]), loc: d[2], use: d[0], year: d[3], kw: x.keyword }; }) };
    },
  },
  fujita: {
    name: "フジタ",
    async list() {
      const items = [];
      for (const [a, pref] of [["tokyo", "東京都"], ["kanagawa", "神奈川県"], ["saitama", "埼玉県"], ["chiba", "千葉県"], ["ibaragi", "茨城県"], ["tochigi", "栃木県"], ["gunma", "群馬県"]]) {
        const h = await get(`https://www.fujita.co.jp/works/search/?use=office&area=${a}`);
        for (const m of h.matchAll(/<a[^>]+href="(\/works\/\d+\/)"[^>]*>([\s\S]*?)<\/a>/g)) {
          const L = lines(m[2]);
          if (!L.length) continue;
          items.push({ title: L.find((s) => !/^\d{4}年|^【|^(東京都|神奈川県|埼玉県|千葉県|茨城県|栃木県|群馬県)/.test(s) && s.length > 1) ?? L[0], url: abs("https://www.fujita.co.jp/", m[1]), pref, use: "オフィス" });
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
        if (!/【国内】オフィス/.test(label)) continue;
        items.push({ title: txt(m[3].match(/<figcaption>([\s\S]*?)<\/figcaption>/)?.[1] ?? ""), url: m[2], pref: undefined, use: label });
      }
      return { total, items };
    },
  },
  okumura: {
    name: "奥村組",
    async list() {
      const h = await get("https://www.okumuragumi.co.jp/works/list.html?cate=office?parent=architecture");
      const all = [...h.matchAll(/<li class="([^"]*)">\s*<a href="([^"]+)">([\s\S]*?)<\/a>/g)];
      const items = all.filter((m) => /\boffice\b/.test(m[1])).map((m) => ({ title: txt(m[3].match(/<dt>([\s\S]*?)<\/dt>/)?.[1] ?? ""), url: abs("https://www.okumuragumi.co.jp/works/", m[2].replace(/#.*$/, "")), pref: /\bkanto\b/.test(m[1]) ? undefined : "関東外", use: "オフィス", tag: /design_construction/.test(m[1]) ? "設計施工" : "" }));
      return { total: all.length, items: dedupe(items) };
    },
  },
  zenitaka: {
    name: "錢高組",
    async list() {
      const h = await get("https://www.zenitaka.co.jp/works/index.html");
      const all = [...h.matchAll(/<li class="works-list__article"><a href="([^"]+)">([\s\S]*?)<\/a>/g)];
      const items = all.map((m) => ({ url: m[1], title: txt(m[2].match(/works-list__article-hdg">([\s\S]*?)<\/p>/)?.[1] ?? ""), tags: [...m[2].matchAll(/article-tag">([^<]*)/g)].map((t) => t[1].trim()) }))
        .filter((x) => x.tags.includes("オフィスビル")).map((x) => ({ title: x.title, url: x.url, pref: x.tags.includes("関東") ? undefined : "関東外", use: x.tags.join(",") }));
      return { total: all.length, items: dedupe(items) };
    },
  },
  asanuma: {
    name: "淺沼組",
    async list() {
      const h = await get("https://www.asanuma.co.jp/seko/office.html");
      const items = [...h.matchAll(/<a href="(\d+\.html)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({ title: txt(m[2].match(/class="name">([\s\S]*?)<\/li>/)?.[1] ?? ""), url: abs("https://www.asanuma.co.jp/seko/", m[1]), pref: undefined, use: "庁舎・オフィス" }));
      return { total: null, items: dedupe(items) };
    },
  },
  tobishima: {
    name: "飛島建設",
    async list() {
      const items = [];
      for (let skip = 0; skip < 600; skip += 15) {
        const h = await get(`https://www.tobishima.co.jp/result/architecture/office/index.html${skip ? `?rt_bn_results_list_skip=${skip}` : ""}`);
        const ms = [...h.matchAll(/<a class="rt_cf_ref" href="(\/result\/detail\/\d+\.html)">([\s\S]*?)<\/a>/g)];
        for (const m of ms) items.push({ title: lines(m[2]).find((s) => s.length > 2) ?? "", url: abs("https://www.tobishima.co.jp/", m[1]), pref: undefined, use: "オフィス・庁舎" });
        if (!h.includes(`rt_bn_results_list_skip=${skip + 15}`)) break;
      }
      return { total: null, items: dedupe(items) };
    },
  },
};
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
  const CO = /(建設|組|工務店|不動産|地所|建物|開発|ホールディングス|銀行|生命|保険|相互会社|信用金庫|電力|鉄道|商事|物産|都市|工業|リアルティ|アセット|リート|投資法人|ハウス|機構|協会|組合)$/;
  parts = parts.flatMap((p) => { const q = p.split(/[・\s]+/).map(corp); return q.length > 1 && q.every((x) => x.length >= 2 && CO.test(x)) ? q : [p.replace(/\s+/g, "")]; });
  return parts.map((p) => (SELF.test(p) ? self : p)).filter((p) => p && p.length >= 2 && !/^(ー|-|－|非公開|個人|未定|なし|―)$/.test(p) && !/^\d/.test(p));
}
const CO_TAIL = /(建設|組|工務店|不動産|地所|建物|開発|ホールディングス|銀行|生命|保険|相互会社|信用金庫|電力|鉄道|商事|物産|工業|ハウス|株式会社|\(株\))$/;
const PERSON =/^[\p{Script=Han}]{1,3}[ 　][\p{Script=Han}\p{Script=Hiragana}]{1,3}$/u;
const RENOV = /(改修|リニューアル|増築|改築|耐震|免震化|内装|改装|補強|模様替|コンバージョン|リノベーション|用途変更|外装更新|設備更新|解体)/;
function workType(title, f, tag) {
  const s = [title, f.title, tag ?? ""].join(" ");
  const m = s.match(RENOV);
  if (m && !/新築/.test(s.replace(/[（(]仮称[）)]/, ""))) return m[1] + "工事";
  if (/新築|建替|建て替/.test(s)) return "新築工事";
  return "新築（ページに工事種別の明記なし）";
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
async function fetchAll() {
  const works = existsSync(join(TMP, "works.json")) ? JSON.parse(readFileSync(join(TMP, "works.json"), "utf8")) : {};
  const keys = Object.keys(GC).filter((k) => !ONLY || ONLY.has(k));
  await Promise.all(
    keys.map(async (k) => {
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
      const cand = L.items.filter((x) => x.pref !== "関東外" && (x.pref === undefined || x.pref === "関東" || KANTO.includes(x.pref)));
      status[k] = { stage: "detail", total: L.total, office: L.items.length, candidates: cand.length, done: 0 };
      const out = [];
      for (const it of cand) {
        const h = await get(it.url);
        status[k].done++;
        writeStatus();
        if (!h) continue;
        const f = fields(h);
        const loc = f.loc ?? it.loc ?? "";
        let pref = KANTO.includes(it.pref) ? it.pref : prefOf(loc) ?? prefOf(f.text.match(/(東京都|神奈川県|埼玉県|千葉県|茨城県|栃木県|群馬県)[^\s／]{0,20}/)?.[0]);
        // 竹中の「2004 横浜」のように都市名だけのときは、住所検索で都県を出す
        const place = loc || f.text.match(/^\d{4} ([^\s\d]{2,10})$/m)?.[1] || "";
        if (!pref && place) pref = prefOf((await geocode(place))?.title);
        if (!pref && (it.pref === undefined || it.pref === "関東")) pref = prefOf(it.title.match(/(横浜|川崎|相模原|藤沢|さいたま|大宮|浦和|千葉|船橋|幕張|柏|水戸|つくば|宇都宮|前橋|高崎)/)?.[1] ?? ""); // 「クイーンズスクエア横浜」
        if (!pref) { (status[k].skipped ??= []).push(it.title + "（" + (place || "所在地不明") + "）"); continue; }
        const clean = (a) => a.filter((c) => !PERSON.test(c) && !/^[(（]|[(（][^)）]*$/.test(c));
        const clients = clean(splitCompanies(f.client ?? it.client ?? (it.kw ? it.kw.split(",")[4] : ""), company));
        // 施工欄は設計JVなどが混ざるので、建設会社らしい名前だけ
        let builders = clean(splitCompanies((f.builder ?? "").replace(/[^、,／/]*(設計|監理)[^、,／/]*JV/g, ""), company)).map((b) => ABBR[b] ?? b);
        const jv = jvInfo([f.builder ?? "", f.text.replace(/data:[^\s"]*/g, "")].join("\n"), company);
        if (/他社と共同施工/.test([f.builder ?? "", f.done ?? "", f.text].join(" "))) jv.flag = true; // 大林組の「他社と共同施工」（構成社の記載なし）
        if (!builders.includes(company)) builders = [company, ...builders];
        for (const p of jv.partners) if (!builders.includes(p)) builders.push(p);
        builders = builders.filter((b) => b === company || (/(建設|組|工務店|工業|土木|ハザマ|フジタ)$/.test(b) && !/設計/.test(b)));
        out.push({ gc: k, company, title: it.title || f.title, url: it.url, pref, loc, year: f.done ?? it.year ?? "", period: f.period, use: f.use ?? it.use, scale: f.scale ?? "", design: f.design ?? "", clients, builders, jv: jv.flag ? (jv.partners.length ? "JV（構成社はページ記載）" : "JV（構成社はページに記載なし）") : "", type: workType(it.title, f, it.tag) });
      }
      works[k] = { name: g.name, company, total: L.total ?? null, totalNote: L.totalNote, officeAll: L.officeAll ?? L.items.length, kanto: out.length, items: out };
      status[k].stage = "done";
      writeStatus();
      writeFileSync(join(TMP, "works.json"), JSON.stringify(works, null, 1));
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
async function match(works) {
  const areaRows = {};
  const rowsOf = (pref) => {
    const a = PREF_AREA[pref];
    if (!areaRows[a]) {
      const rows = JSON.parse(readFileSync(join(ROOT, `data/focus/${a}.json`), "utf8")).rows.filter((r) => r.name);
      for (const r of rows) r.n = r.name.split(";").map(norm).filter((x) => x.length >= 2);
      areaRows[a] = rows;
    }
    return areaRows[a];
  };
  const result = {};
  const unmatched = [];
  const stats = {};
  for (const [k, w] of Object.entries(works)) {
    stats[k] = { name: w.name, total: w.total, totalNote: w.totalNote, officeAll: w.officeAll, kanto: w.kanto, matched: 0, memoOnly: 0, renovation: 0, buildings: new Set() };
    for (const it of w.items) {
      // 「野村不動産 PMO市ヶ谷」のように発注者名が前に付いた題名は、発注者名を外して比べる
      let t0 = it.title;
      for (const c of it.clients) if (norm(t0).startsWith(norm(c)) && norm(t0).length > norm(c).length + 2) t0 = t0.normalize("NFKC").replace(new RegExp("^\\s*" + c.normalize("NFKC").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*"), "");
      const n = norm(t0);
      if (n.length < 3) { unmatched.push({ ...it, why: "名前が短すぎる" }); continue; }
      const rows = rowsOf(it.pref);
      // 「積水ハウス・日本生命保険 赤坂グリーンクロス」のように前に会社名が付く題名は、最後の語も名前として試す
      const last = it.title.normalize("NFKC").trim().split(/\s+/);
      const alt = last.length > 1 && CO_TAIL.test(last.slice(0, -1).join("")) ? norm(last.at(-1)) : "";
      let exact = rows.filter((r) => r.n.includes(n));
      if (!exact.length && alt.length >= 5) exact = rows.filter((r) => r.n.includes(alt));
      const part = exact.length ? [] : rows.filter((r) => r.n.some((x) => (x.includes(n) || n.includes(x)) && Math.min(x.length, n.length) >= 4 && Math.min(x.length, n.length) / Math.max(x.length, n.length) >= 0.6));
      // 仮称・計画名は地名だけになりやすい（「（仮称）御茶ノ水計画」→「御茶ノ水」）。短い名前は建物名として確かめられない
      const projectName = /仮称|計画|プロジェクト/.test(it.title);
      if (exact.length && (n.length < 4 || (projectName && n.length < 6))) { unmatched.push({ ...it, why: "計画名・短い名前で建物名として確かめられない", cids: exact.map((r) => r.cid) }); continue; }
      let cands = exact.length ? exact : part;
      // 所在地で遠すぎる候補を外す（区市町村だけなら 6km、番地まであれば 1.5km）。都県名だけのときは使わない
      let g = null;
      if (cands.length && it.loc && /[区市町村郡]/.test(it.loc.replace(/^(東京都|神奈川県|埼玉県|千葉県|茨城県|栃木県|群馬県)/, ""))) {
        const q = /[都道府県]/.test(it.loc) ? it.loc : it.pref + it.loc;
        g = await geocode(q.replace(/[／\s].*$/, ""));
        if (g) {
          const lim = /\d/.test(it.loc) ? 1500 : 6000;
          cands = cands.filter((r) => dist([r.lng, r.lat], g.ll) <= lim);
        }
      }
      if (!cands.length) { unmatched.push({ ...it, why: exact.length || part.length ? "名前は合うが所在地が離れている" : "地図に同じ名前の建物なし" }); continue; }
      // 同名が離れて複数あるときは、いちばん大きい（階数が多い）建物の近く（300m）のものだけ
      if (cands.length > 1) {
        const top = [...cands].sort((a, b) => (b.levels ?? 0) - (a.levels ?? 0))[0];
        const near = cands.filter((r) => dist([r.lng, r.lat], [top.lng, top.lat]) <= 300);
        if (near.length < cands.length && !g) { unmatched.push({ ...it, why: `同じ名前の建物が離れて${cands.length}件あり特定できない`, cids: cands.map((r) => r.cid) }); continue; }
        cands = near;
      }
      const sure = exact.length > 0;
      const renov = !/^新築/.test(it.type);
      const note = [it.title, it.year && `竣工${String(it.year).replace(/^竣工/, "")}`, it.type, it.jv, it.design && `設計:${it.design}`, it.scale && `規模:${it.scale}`].filter(Boolean).join("／");
      for (const r of cands) {
        const b = (result[r.cid] ??= { name: r.name, relations: [], unknown: [], memo: "" });
        const memo = (s) => { if (!b.memo.includes(s)) b.memo = (b.memo ? b.memo + " " : "") + s; };
        if (!sure) {
          memo(`[ゼネコン実績・名前の一部一致で未確定] ${it.company}の実績「${it.title}」（${it.url}）。施工:${it.builders.join("・")}${it.clients.length ? " 発注:" + it.clients.join("・") : ""}。`);
          continue;
        }
        if (renov) {
          memo(`[ゼネコン実績・${it.type}] ${it.company}が${it.type}を担当（${it.title}、${it.url}）。新築の施工会社ではない。${it.clients.length ? "発注:" + it.clients.join("・") + "。" : ""}`);
          continue;
        }
        for (const c of it.builders) {
          // 社名が変わった会社は、施工した当時の社名が違うことがある
          const FORMER = { アルソシア建設: "旧社名 三井住友建設の実績", 安藤ハザマ: "安藤建設と間組の合併（2013年）前の実績は当時どちらかの社名" };
          const rel = { role: "general_contractor", company: c, source_url: it.url, note: (c === it.company ? "" : "JV構成社／") + note + (c === it.company && FORMER[c] ? "／" + FORMER[c] : "") };
          if (!b.relations.some((x) => x.role === rel.role && x.company === c)) b.relations.push(rel);
        }
        for (const c of it.clients) {
          const rel = { role: "developer", company: c, source_url: it.url, note: "建築主（発注者）／" + note };
          if (!b.relations.some((x) => x.role === rel.role && x.company === c)) b.relations.push(rel);
        }
      }
      if (!sure) stats[k].memoOnly++;
      else if (renov) stats[k].renovation++;
      else { stats[k].matched++; cands.forEach((r) => stats[k].buildings.add(r.cid)); }
    }
  }
  for (const s of Object.values(stats)) s.buildings = s.buildings.size;
  for (const b of Object.values(result)) if (!b.memo) delete b.memo;
  mkdirSync(join(ROOT, "data/focus/pending"), { recursive: true });
  writeFileSync(join(ROOT, "data/focus/pending/office-gc.json"), JSON.stringify(result, null, 1) + "\n");
  writeFileSync(join(TMP, "unmatched.json"), JSON.stringify(unmatched, null, 1));
  writeFileSync(join(TMP, "stats.json"), JSON.stringify(stats, null, 1));
  console.table(Object.fromEntries(Object.entries(stats).map(([k, s]) => [s.name, { 実績総数: s.total ?? s.totalNote ?? "-", オフィス実績: s.officeAll, 関東オフィス: s.kanto, 対応実績: s.matched, 対応建物: s.buildings, 改修等: s.renovation, 未確定メモ: s.memoOnly }])));
  console.log({ 出力建物: Object.keys(result).length, 関係: Object.values(result).reduce((a, b) => a + b.relations.length, 0), 未対応: unmatched.length });
}

let works;
if (modeArg === "fetch" || modeArg === "all") works = await fetchAll();
if (modeArg === "match" || modeArg === "all") await match(works ?? JSON.parse(readFileSync(join(TMP, "works.json"), "utf8")));
