/**
 * 検索エンジンから建物ごとに見つけてもらうためのページ（/b/way-123・/area/13103・/sitemap.xml。2026-12-30）
 * - 載せる建物は scripts/seo/select.ts が選ぶ。データは scripts/seo/build-seo.ts が dist/data/seo/ に作り、functions/b・functions/area が開かれたときに組み立てる
 *   （Cloudflare Pages の1サイト2万ファイルの上限があるため、1棟ずつファイルは置かない）
 * - 会社名は地図の索引で公開しているものだけ。出典のURLや注意書きは地図の側（無料の件数を数える）で見てもらう
 */
export const SITE = "https://fudousanmap.pages.dev";
export const SEO_BUCKETS = 64;

export interface SeoBuilding {
  /** 建物名 */ n: string;
  /** 位置 */ at: [number, number];
  /** 市区町村コードと、市区町村名・町名 */ m: string;
  a: string;
  /** 高さm（推計を含む）・階数・竣工年 */ h?: number;
  f?: number;
  y?: number;
  /** 役割・会社・出典のサイト */ c: [role: string, company: string, host: string][];
  /** 近くの建物・同じ施工会社の建物（ID と名前） */ near: [string, string][];
  same?: [string, string][];
}
export interface SeoArea {
  name: string;
  /** 建物（ID・名前・高さ） */ b: [string, string, number | null][];
}

export const ROLE_ORDER = ["developer", "general_contractor", "designer", "owner", "operator", "property_manager"];
export const ROLE_NAME: Record<string, string> = { developer: "開発・建築主（売主）", general_contractor: "施工会社", designer: "設計", owner: "所有者", operator: "運営", property_manager: "管理会社" };

export function seoBucket(cid: string): number {
  let h = 2166136261;
  for (let i = 0; i < cid.length; i++) h = Math.imul(h ^ cid.charCodeAt(i), 16777619) >>> 0;
  return h % SEO_BUCKETS;
}
export const slugOf = (cid: string) => cid.replace("/", "-");
/** "way-123" → "way/123"。形が違えば null */
export const cidOf = (slug: string) => (/^(way|relation)-\d+$/.test(slug) ? slug.replace("-", "/") : null);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const by = (b: SeoBuilding, role: string) => [...new Set(b.c.filter((x) => x[0] === role).map((x) => x[1]))];

/** 1文の紹介（説明文とページの先頭で使う） */
export function leadOf(b: SeoBuilding): string {
  const shape = [b.y ? `${b.y}年竣工` : "", b.f ? `地上${b.f}階` : "", b.h ? `高さ約${Math.round(b.h)}m` : ""].filter(Boolean).join("・");
  const who = [
    ["施工会社は", by(b, "general_contractor")],
    ["開発・建築主は", by(b, "developer")],
    ["設計は", by(b, "designer")],
    ["管理会社は", by(b, "property_manager")],
    ["所有者は", by(b, "owner")],
  ] as const;
  const parts = who.filter(([, l]) => l.length).slice(0, 3).map(([t, l]) => t + l.slice(0, 3).join("・") + (l.length > 3 ? "など" : ""));
  return `${b.n}は、${b.a}にある建物です${shape ? `（${shape}）` : ""}。${parts.length ? parts.join("、") + "です。" : ""}`;
}

const CSS = `body{margin:0;font-family:system-ui,"Hiragino Sans","Noto Sans JP",sans-serif;color:#1d2433;background:#f5f6f9;line-height:1.75}main,header,footer{max-width:760px;margin:0 auto;padding:16px}header a{font-weight:700;text-decoration:none;color:#1d2433}h1{font-size:1.5rem;line-height:1.4;margin:.2em 0}h2{font-size:1.1rem;margin:1.8em 0 .5em}.card{background:#fff;border-radius:14px;padding:18px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px 6px;border-bottom:1px solid #e6e8ee;vertical-align:top}th{width:34%;font-weight:600;color:#556}small{color:#667}.cta{display:block;text-align:center;background:#2f6bff;color:#fff;border-radius:12px;padding:14px;margin:18px 0;text-decoration:none;font-weight:700}ul{padding-left:1.2em}a{color:#1d56d6}nav{font-size:.85rem}`;

function layout(o: { title: string; desc: string; path: string; body: string; ld?: object[] }): string {
  const url = SITE + o.path;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title><meta name="description" content="${esc(o.desc)}"><link rel="canonical" href="${url}"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><meta property="og:type" content="article"><meta property="og:site_name" content="不動産マップ"><meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.desc)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${SITE}/og-image.png"><style>${CSS}</style>${(o.ld ?? []).map((x) => `<script type="application/ld+json">${JSON.stringify(x).replace(/</g, "\\u003c")}</script>`).join("")}</head><body><header><a href="/">不動産マップ</a></header><main>${o.body}</main><footer><small>会社の情報は、公式サイトなどの公開資料から集めた参考情報です。人の確認前のものを含みます。取引の判断には、必ず元の資料を確かめてください。地図データ © OpenStreetMap contributors</small></footer></body></html>`;
}
const crumbs = (items: [string, string][]) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: items.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: SITE + path })),
});
const links = (l: [string, string][]) => `<ul>${l.map(([c, n]) => `<li><a href="/b/${slugOf(c)}">${esc(n)}</a></li>`).join("")}</ul>`;

export function buildingPage(cid: string, b: SeoBuilding): string {
  const path = `/b/${slugOf(cid)}`;
  const city = b.a.replace(/^(.*?[市区町村])(?!.*[市区]).*$/, "$1");
  const roles = ROLE_ORDER.filter((r) => by(b, r).length);
  const rows = roles
    .map((r) => {
      const hosts = [...new Set(b.c.filter((x) => x[0] === r).map((x) => x[2]).filter(Boolean))].slice(0, 3);
      return `<tr><th>${ROLE_NAME[r]}</th><td>${by(b, r).map(esc).join("<br>")}${hosts.length ? `<br><small>出典：${hosts.map(esc).join("、")}</small>` : ""}</td></tr>`;
    })
    .join("");
  const facts = [["所在地", b.a], ["竣工", b.y ? `${b.y}年` : ""], ["階数", b.f ? `地上${b.f}階` : ""], ["高さ", b.h ? `約${Math.round(b.h)}m（推計を含む）` : ""]].filter((x) => x[1]);
  const gc = by(b, "general_contractor")[0];
  const heads = [by(b, "general_contractor").length && "施工会社", by(b, "developer").length && "開発会社", by(b, "designer").length && "設計", by(b, "property_manager").length && "管理会社", by(b, "owner").length && "所有者"].filter(Boolean).slice(0, 3).join("・");
  return layout({
    title: `${b.n}の${heads}はどこ？｜不動産マップ`,
    desc: leadOf(b),
    path,
    ld: [
      crumbs([["不動産マップ", "/"], [b.a, `/area/${b.m}`], [b.n, path]]),
      { "@context": "https://schema.org", "@type": "Place", name: b.n, url: SITE + path, address: { "@type": "PostalAddress", addressCountry: "JP", streetAddress: b.a }, geo: { "@type": "GeoCoordinates", latitude: b.at[1], longitude: b.at[0] } },
    ],
    body: `<nav><a href="/">地図</a> › <a href="/area/${b.m}">${esc(city)}の建物</a></nav><div class="card"><h1>${esc(b.n)}の${heads}</h1><p>${esc(leadOf(b))}</p><a class="cta" href="/#/sel/${cid}/${b.at[0].toFixed(6)},${b.at[1].toFixed(6)}">地図で${esc(b.n)}を見る（無料）</a><h2>関係する会社</h2><table>${rows}</table><h2>建物の情報</h2><table>${facts.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join("")}</table></div>${b.near.length ? `<h2>近くの建物</h2>${links(b.near)}` : ""}${b.same?.length && gc ? `<h2>${esc(gc)}が施工したほかの建物</h2>${links(b.same)}` : ""}`,
  });
}

export function areaPage(code: string, a: SeoArea): string {
  const path = `/area/${code}`;
  return layout({
    title: `${a.name}の建物の施工会社・開発会社の一覧（${a.b.length}棟）｜不動産マップ`,
    desc: `${a.name}にあるビル・マンションなど${a.b.length}棟の、施工会社・開発会社・設計・管理会社が分かります。`,
    path,
    ld: [crumbs([["不動産マップ", "/"], [a.name, path]])],
    body: `<nav><a href="/">地図</a> › <a href="/area">地域の一覧</a></nav><h1>${esc(a.name)}の建物と施工会社・開発会社</h1><p>${a.b.length}棟を高い順に並べています。</p><ul>${a.b.map(([c, n, h]) => `<li><a href="/b/${slugOf(c)}">${esc(n)}</a>${h ? ` <small>約${Math.round(h)}m</small>` : ""}</li>`).join("")}</ul>`,
  });
}
export function areaIndexPage(list: [code: string, name: string, n: number][]): string {
  return layout({
    title: "地域から建物の施工会社・開発会社を探す｜不動産マップ",
    desc: "市区町村ごとに、ビルやマンションの施工会社・開発会社・設計・管理会社を調べられます。",
    path: "/area",
    body: `<h1>地域から建物を探す</h1><ul>${list.map(([c, n, k]) => `<li><a href="/area/${c}">${esc(n)}</a> <small>${k}棟</small></li>`).join("")}</ul>`,
  });
}

export function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": status === 200 ? "public, max-age=3600" : "no-store", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", "x-frame-options": "DENY" } });
}
export const notFound = () => html(layout({ title: "ページが見つかりません｜不動産マップ", desc: "", path: "/", body: `<h1>ページが見つかりません</h1><p><a href="/">地図から建物を探す</a></p>` }).replace("<meta charset", '<meta name="robots" content="noindex"><meta charset'), 404);
