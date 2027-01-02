// 名前はあるのに会社がない建物に、名前から運営会社・開発会社を付ける（2027-01-03。docs/効率的な調べ方.md 2.82）。通信なし・約20秒
//   A 会社名がそのまま建物名（「(株)共栄電機」）　B 知っている会社＋工場・営業所・物流センターなど　C 対応表（brands.json）のうち見間違えないブランド　D 全国チェーン　E 名前に消防本部・消防組合まで書かれた消防署
//   発電所・産廃は入れない。自分が付けたものは次から対象外になるので、作り直すときはINDEX=<付ける前の索引の控え> を付ける（名前だけの控え方は引き継ぎ資料）
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
const OUT = "data/focus/tenants/name-only.json", J = (f) => JSON.parse(readFileSync(f, "utf8")), I = J(process.env.INDEX ?? "public/data/hints/index.json"), H = I.buildings;
const nz = (s) => s.normalize("NFKC").replace(/\s+/g, " ").trim(), LEGAL = "(?:株式会社|有限会社|合同会社|合名会社|合資会社|\\( ?株 ?\\)|\\( ?有 ?\\))";
const bare = (s) => nz(s).replace(/株式会社|有限会社|合同会社|\(株\)|\(有\)|\s/g, "");
// 既知の会社：3棟以上で出てくる会社（学校・自治体などを除く）
const use = new Map(); for (const r of Object.values(H)) for (const x of new Set(r[4].map((y) => y[0]))) use.set(x, (use.get(x) ?? 0) + 1);
const known = new Map(); for (const [i, n] of use) { const co = I.companies[i][1], b = bare(co); if (n < 3 || b.length < 3 || /法人|[都道府県市区町村]$|協会|組合|学校|大学|委員会|JV|共同/.test(co)) continue; const p = known.get(b); if (!p || (/株式会社/.test(co) ? 1e6 : 0) + n > p.w) known.set(b, { co, w: (/株式会社/.test(co) ? 1e6 : 0) + n }); }
const SAFE = /^(?:ヤマダデンキ|ライオンズ|HOTEL LiVEMAX|エステムコート|ワコーレ|パークシティ|セブン|エスリード|パークアクシス|レオパレス|ローソン|シャーメゾン|ドーミー|ガスト|カインズ|コメダ|ザ・パークハウス|ホテル京阪|ビレッジハウス|ナイスアーバン|イニシア|アパホテル|ヒューリック|PMO|ゆめタウン|プラウド|ブリリア|Brillia|グランシティ|サーパス|ジオ|ローレルコート)/;
const NGN = /パルコープ|セブン・ツー|セブン倶楽部|パートナーズ|モデルルーム|販売|集会所|駐車場|跡|計画/;
const brands = J("data/curated/brands.json"), B = (brands.brands ?? Object.values(brands).find(Array.isArray)).filter((b) => SAFE.test(b.name)).map((b) => [new RegExp(b.pattern, b.flags ?? ""), b]);
const CHAIN = [[/^山田うどん/, "山田食品産業"], [/^(?:スーパーセンター)?トライアル(?: |$|.{1,8}店$)/, "トライアルカンパニー"], [/^ジョイフル(?:$| |.{1,8}店$)(?!本田)/, "ジョイフル"], [/^明光義塾/, "明光ネットワークジャパン"]];
const out = {}, cnt = {}, log = {}; const pos = new Map();
const add = (c, n, kind, role, co, note, url) => { out[c] = { name: n, checked_at: "2027-01-03", relations: [{ role, company: co, source_url: url, note }] }; cnt[kind] = (cnt[kind] ?? 0) + 1; ((log[kind] ??= {})[`${n}→${co}`] ??= []).push(c); };
const osm = (c) => (/^(?:way|relation|node)\//.test(c) ? `https://www.openstreetmap.org/${c}` : "https://www.openstreetmap.org/copyright");
for (const f of readdirSync("public/data/names/r")) for (const [c, a] of Object.entries(J("public/data/names/r/" + f))) { if (H[c]?.[4]?.length || !a?.[0]?.[0]) continue; const n = nz(a[0][0]); if (/発電所|原子力|産廃|エコロジー|クリーンサービス|解体|跡地/.test(n)) continue; const u = osm(c);
  let m = n.match(new RegExp(`^(?:(${LEGAL}) ?([^ ()]{2,24})|([^ ()]{2,24}) ?(${LEGAL}))(?: ?[^ ]{0,10}(?:工場|事業所|営業所|倉庫|支店|本社|センター))?$`));
  if (m) { const L = { "(株)": "株式会社", "(有)": "有限会社" }, lg = (x) => L[x.replace(/ /g, "")] ?? x; let nm = m[1] ? m[2] : m[3]; if (m[1]) nm = nm.replace(/[\u4e00-\u9fff]{2}(?:営業所|支店|工場|事業所)$/, ""); if (nm.length >= 2 && !/.(?:倉庫)$/.test(nm) && !/^(?:\d+|川|MT|ア)$/.test(nm)) { add(c, n, "A会社名", "operator", m[1] ? lg(m[1]) + nm : nm + lg(m[4]), "建物・敷地の名前が会社名であることからの推定・未確認", u); continue; } }
  m = n.match(/^(.{3,24}?) ?(?:(?:第?[一二三四五六七八九十\d]+|[^ ]{2,6}(?:第?[一二三四五六七八九十\d]+)?) ?)?(?:工場|製造所|事業所|営業所|配送センター|物流センター|流通センター|研究所)$/); if (m) { let hit = null; const b = bare(n); for (let l = Math.min(b.length - 2, 20); l >= 3; l--) { const k = known.get(b.slice(0, l)); if (!k) continue; // 会社名の後ろは地名・番号だけ（「マルトモ」を「マルト」、「アイシン・エーアイ」を「アイシン」としない）
    const rest = b.slice(l).replace(/(?:工場|製造所|事業所|営業所|配送センター|物流センター|流通センター|研究所)$/, ""); if (/^(?:[\u4e00-\u9fff々ぁ-んヶケツ・]{0,10}(?:第?[一二三四五六七八九十\d]+)?)$/.test(rest) && !/社|本店|精工|食品|産業|工業|興業|商事|運輸|物流$|医薬|中国|従たる|販売|サービス|^[ヤ]/.test(rest)) hit = k; break; } if (hit && !/^(?:東京|大阪|名古屋|日本|北海道|九州|ダイワ|サンワ|すみれ|キャピタル|九州農政局|やまと)$/.test(bare(hit.co))) { add(c, n, "B工場など", "operator", hit.co, `建物・敷地の名前「${n}」からの推定・未確認`, u); continue; } }
  m = n.match(/^([^ 「」()・]{2,18}(?:消防本部|消防局|消防組合))/); if (m && !/旧|跡/.test(n)) { add(c, n, "E消防", "operator", m[1], `名前「${n}」からの推定・未確認`, u); continue; }
  if (NGN.test(n)) continue; const b = B.find(([r]) => r.test(n)); if (b) { add(c, n, "Cブランド", b[1].role, b[1].company, `建物名のブランド「${b[1].name}」からの推定・未確認`, b[1].source); continue; }
  const h = CHAIN.find(([r]) => r.test(n)); if (h) add(c, n, "Dチェーン", "operator", h[1], `入居（店）：名前「${n}」からの推定・未確認`, u); }
console.log(Object.keys(out).length, "棟", cnt); for (const [k, v] of Object.entries(log)) console.log(`■${k} ` + Object.entries(v).sort((a, b) => b[1].length - a[1].length).map(([x, l]) => x + (l.length > 1 ? "×" + l.length : "")).join("、").slice(0, 9000));
if (process.argv.includes("--write")) { writeFileSync(OUT + ".tmp", "{\n" + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n"); renameSync(OUT + ".tmp", OUT); }
