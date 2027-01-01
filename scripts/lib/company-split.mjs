// 報告書・お知らせに書かれた施工者・設計者の文字を、会社ごとに分けて呼び名をそろえる（reit-yuho-match.mjs から分けた。2027-01-01）
// X：地図の会社データ（hints/index.json の形）。GC：会社 → 施工した棟の数
export function companySplitter(X) {
const B = X.buildings ?? X.items ?? X.hints, known = new Set(X.companies.map((c) => c[1].normalize("NFKC")));
const GC = new Map(); for (const b of Object.values(B)) for (const q of b[4] ?? []) if (q[1] === 1) { const n = X.companies[q[0]][1]; GC.set(n, (GC.get(n) ?? 0) + 1); }
const TAIL = /(?:(?:東京|大阪|秋田|川崎|長野|厚木|富山|新潟|金沢|静岡|岡山|北陸|シャーメゾン|エンジニアリング|名古屋|横浜|関東|関西|九州|福岡|札幌|北海道|東北|仙台|広島|中国|四国|高松|中部|北関東|東関東|千葉|神戸|京都|埼玉|大宮|首都圏|神奈川|西日本|東日本|沖縄|本社|国際|建築|第[一二三四]|都市|開発|住宅|特建|リテール|設計|事業)*(?:支店|支社|本店|本社|事業部|事業本部|本部|営業所|支部|部))?(?:(?:一級|1級)建築士?事務?所?|設計部|建築設計部)?$/;
const one = (s0) => { let s = s0.replace(/[((]注\d*[))]/g, "").replace(/\(株\)|㈱/g, "株式会社").replace(/\(有\)/g, "有限会社").replace(/\(現:?[^)]*\)|\(旧:?[^)]*\)|\(当時[^)]*\)/g, "").trim();
  // 会社の部署・支店・事務所の呼び名は外す（外した名前が地図にある会社のときだけ）
  const t = s.match(/^(.+?(?:株式|有限)会社)(.+)$/); if (t && !/^(?:株式|有限)会社$/.test(t[1]) && t[2].replace(TAIL, "") === "") return t[1];
  if (/^株式会社/.test(s)) for (let i = s.length - 2; i >= 6; i--) if ((GC.get(s.slice(4, i)) ?? 0) >= 2 && s.slice(i).replace(TAIL, "") === "") return s.slice(0, i);
  if (/(?:一級|1級)建築士?事務所$/.test(s)) { const q = s.replace(/^一級建築士事務所(?=.*株式会社)/, ""), m = q.match(/^(.+?株式会社)[一-龥ァ-ヶー]*(?:一級|1級)建築士?事務所$/); if (m && (GC.get(m[1].slice(0, -4)) ?? 0) >= 3) return m[1]; if (/^株式会社/.test(q)) for (let i = q.length - 7; i >= 7; i--) if ((GC.get(q.slice(4, i)) ?? 0) >= 5 && /^[一-龥ァ-ヶー]{0,10}(?:一級|1級)建築士?事務所$/.test(q.slice(i))) return q.slice(0, i); }
  for (let i = s.length; i >= 5; i--) { const a = s.slice(0, i), b = s.slice(i); if ((known.has(a) || /株式会社$/.test(a) && /一級建築士|支店|支社|本店/.test(b)) && (b === "" || TAIL.test(b) && b.replace(TAIL, "") === "")) return a; }
  return s.replace("錢高組", (GC.get("銭高組") ?? 0) > (GC.get("錢高組") ?? 0) ? "銭高組" : "錢高組"); };
// 共同企業体：略した名前（大林・清水など）は、施工の多い会社1社に決まるときだけ使う
const jv = (s) => { const t = s.replace(/^.*?(?:設計施工|施工)[::]/, "").replace(/\(.*$/, ""); const m = t.match(/^(.*?)(?:特定)?(?:建設)?(?:工事)?(?:特定)?(?:建設)?(?:工事)?(?:共同企業体?|JV)/); if (!m || /株式会社/.test(m[1])) return null; const o = m[1].split(/[・、]/).map((x) => { const c = [x, x + "建設", x + "組", x + "工務店", x + "工業", x + "コーポレーション"].filter((n) => (GC.get(n) ?? 0) >= 5).sort((a, b) => GC.get(b) - GC.get(a)); return c.length === 1 || c.length && GC.get(c[0]) >= GC.get(c[1]) * 8 ? c[0] : null; }); return o.length >= 2 && o.every(Boolean) ? o : null; };
// 区切りなしで2社が続くとき：両方とも施工の記録が多い会社なら分ける
const two = (s) => { if ((s.match(/株式会社/g) ?? []).length !== 2 || /[()]/.test(s)) return null; for (let i = 4; i < s.length - 3; i++) { const a = one(s.slice(0, i)), b = one(s.slice(i)), h = (x) => /株式会社/.test(x) && (GC.get(x.replace(/株式会社/g, "")) ?? 0) >= 3; if (h(a) && h(b) && a !== b) return [a, b]; } return null; };
// 「エヌ・ティ・ティ都市開発株式会社」のような、英字の読みを「・」でつないだ名前は切らない（いったん‥に替えて、最後に戻す）
const L1 = "(?:エー|ビー|シー|ディー?|イー|エフ|ジー|エイチ|エッチ|アイ|ジェイ|ジェー|ケイ|ケー|エル|エム|エヌ|オー|ピー|キュー|アール|エス|ティー?|ユー|ブイ|ダブリュー|エックス|ワイ|ゼット)", LET = new RegExp(`(?<![ァ-ヶー])(${L1})・(?=${L1}(?:・|[^ァ-ヶー]|$))`, "g");
const split = (s0) => split0(s0.replace(LET, "$1‥")).map((x) => x.replace(/‥/g, "・"));
const split0 = (s) => { s = s.replace(/(新和建設株式会社)(?=アイサワ工業)/, "$1、").replace(/(日本電建株式会社)市川支店/, "$1"); const g = jv(s.normalize("NFKC")) ?? two(s.normalize("NFKC")); if (g) return g; const p = s.replace(/^.*?(?:設計施工|施工|設計|監理|特定建築者)[::]/, "").split(/[、,\/]|・(?=株式会社|有限会社|\(株\)|[^・]*株式会社)|(?<=株式会社[^株]{2,14})及び/).map((x) => x.trim()).filter(Boolean); return p; };
const ok = (c) => /株式会社|有限会社|合同会社|合資会社|公社|公団|機構|研究所|事務所|設計室|アトリエ|組合/.test(c) && (c.match(/株式会社|有限会社/g) ?? []).length <= 1 && c.length >= 5 && c.length <= 32 && !/[()（）]|[0-9]{3}|^(?:組|支店|本店|工業|建設株|社|・)|(?:支店|本店|[)）]).*(?:株式|有限)会社|共同企業|共同体|増築|新築|棟|時[:：]|^(?:[計築造]|会社|シー株|建設|一級建築士事務所.*株式会社)|一級建?築?$|支店.|・$|[<>]|他$|及び|^工房|^所|建築士$|該当|不明|JV|^(?:株式会社|有限会社)$|[((][^))]*$|^[^((]*[))]/.test(c);
return { GC, one, split, ok };
}
