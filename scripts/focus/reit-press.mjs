// 投資法人の公式サイトの「取得のお知らせ」PDF から、建築主・設計・施工を読む（2027-01-01）
//   node scripts/focus/reit-press.mjs → ../re-corp-map-work/reitweb/press.json   手順は docs/効率的な調べ方.md 2.38
// 入力：reitweb/pdfs.json（物件とPDFの対応。各社の portfolio/detail-data.json から）、reitweb/pdf/<法人>-<名前>.json（pdf-read の出力）
// 物件の決め方：①PDFに物件が1つで施工の欄も1つ ②施工の欄の前（同じ物件の説明の中）に、その物件の名前か所在地（○丁目○番）が書いてある
import { existsSync, readFileSync as R, writeFileSync as W } from "node:fs";
const D = "../re-corp-map-work/reitweb/", sq = (s) => String(s ?? "").normalize("NFKC").replace(/&amp;/g, "&").replace(/\s+/g, "");
const LAB = { gc: /^(?:建物|工事)?施工(?:会社|者|業者)?$/, design: /^(?:建物)?設計(?:会社|者|事務所)?$/, dev: /^(?:建築主|事業主)$/ };
const STOP = /^(?:建築主|事業主|施主|施工|(?:建物|構造|設備|意匠)?設計|構造計算|構造|階高|建築確認|確認検査|地震|PML|所有|取得|鑑定|評価|竣工|建築時期|用途|面積|延床|テナント|担保|備考|特記|その他|駐車|空調|主な設備|PM会社|総戸数|総賃貸|築年|工事監理|調査|検査|ML|マスター|土壌|前所有|権利|規模|登記|最寄|交通|信託|稼働|賃貸)/;
const KAN = "〇一二三四五六七八九", num = (s) => s.replace(/([一二三四五六七八九])?十([一二三四五六七八九])?/g, (_, a, b) => String((a ? KAN.indexOf(a) : 1) * 10 + (b ? KAN.indexOf(b) : 0))).replace(/[一二三四五六七八九]/g, (c) => String(KAN.indexOf(c)));
const banchi = (a) => { const m = num(sq(a)).replace(/[‐－―–−]/g, "-").match(/([^0-9都道府県市区]{1,10})(\d+)(?:丁目|-)(\d+)(?:番地?|-|$)(\d+)?/); return m ? `${m[1]}${m[2]}-${m[3]}${m[4] ? "-" + m[4] : ""}` : null; };
const flat = (s) => num(s).replace(/[‐－―–−]/g, "-").replace(/丁目|番地の?|番(?=\d)/g, "-").replace(/番|号/g, "");
const name = (s) => sq(s).replace(/[※(（【].*$/, "").replace(/[・･\-‐－—–'’`.,]/g, "").toLowerCase();
const clean = (s) => { let t = sq(s).replace(/^(?:会社|者)(?=.{3})/, "").replace(/^名(?!工|古屋|鉄|豊|村|倉|神)(?=.*(?:株式|有限)会社)/, "").replace(/^(?:本館|別館|商業棟[^::]*[::]|事務所棟[::]?|施行者[::])/, "").replace(/(株式会社(?:大林組|[^、・株]{2,10})|[^、・]{2,10}株式会社)(?:他)?(?:建設)?共同企業体$/, "$1").replace(/^建築[::]([^、]+).*$/, "$1").replace(/((?:株式会社|組|建設|工務店))\d.*$/, "$1").replace(/[((]注?\s*\d*[))]/g, "").replace(/[((](?:確認申請|当時|現|旧|本|増築|建築|竣工)[^))]*[))]?/g, "").replace(/(?:一級|1級)建築士事務所/g, "").replace(/(?:本社|東京|大阪|名古屋|九州|横浜|札幌|仙台|広島|関西|関東|首都圏|北海道|東北|福岡|中国|西日本|東日本)?(?:本店|支店|支社)$/g, "").replace(/^[::・/]+|[、,。・/]+$/g, ""); return t; };
const P = JSON.parse(R(D + "pdfs.json")), by = new Map(); for (const p of P) { const f = `${p.s}-${p.url.split("/").pop().replace(/\.pdf$/i, "")}`; (by.get(f) ?? by.set(f, []).get(f)).push(p); }
const ofS = new Map(); for (const p of P) { const m = ofS.get(p.s) ?? ofS.set(p.s, new Map()).get(p.s); if (!m.has(p.id)) m.set(p.id, { ...p, b: banchi(p.addr) }); } // 同じ法人の全物件
const out = [], st = {}; const inc = (k) => (st[k] = (st[k] ?? 0) + 1);
for (const [f, pr] of by) {
  if (!existsSync(`${D}pdf/${f}.json`)) continue; let pages; try { pages = JSON.parse(R(`${D}pdf/${f}.json`)); } catch { inc("読めない"); continue; }
  const props = [...new Map(pr.map((p) => [p.id, p])).values()]; const lines = [];
  for (const pg of pages) { const it = pg.map(([x, y, s]) => [x, y, s.normalize("NFKC").trim()]).filter((z) => z[2]).sort((a, b) => b[1] - a[1] || a[0] - b[0]); let cur = null; for (const z of it) { if (!cur || cur.y - z[1] > 3) lines.push((cur = { y: z[1], t: [] })); cur.t.push(z); } if (cur) cur.end = true; }
  for (const l of lines) { l.t.sort((a, b) => a[0] - b[0]); l.s = sq(l.t.map((z) => z[2]).join("")); }
  // 欄の名前と値。欄の名前が「施 工 者」のように分かれていてもつなげて見る
  const hits = [];
  for (const [i, l] of lines.entries()) { const t = l.t; for (let a = 0; a < t.length; a++) { let acc = "", x0 = t[a][0]; for (let b = a; b < Math.min(t.length, a + 5); b++) { acc += sq(t[b][2]); const k = Object.keys(LAB).find((q) => LAB[q].test(acc)); if (!k) continue; const nx = t[b + 1]; if (nx && LAB[k].test(acc + sq(nx[2])) ) continue; if (!nx || nx[0] - t[b][0] < 20 && !/会社|者$|主$/.test(acc)) break; let v = ""; for (let c = b + 1; c < t.length; c++) { if (STOP.test(sq(t[c][2])) && v) break; v += t[c][2]; }
        // 折り返し：次の行に欄の名前がなく、値の列だけに文字があるとき
        const n = lines[i + 1]; if (!l.end && n && l.y - n.y < 16 && n.t[0][0] >= nx[0] - 4 && !STOP.test(n.s) && /(?:・|、|株式会|株式|共同企業|事務|設計|特定|建設工事)$/.test(sq(v))) v += n.s;
        if (STOP.test(sq(v)) || /^(?:設計者|施工者|構造設計者|建築主)/.test(sq(v))) { a = b; break; } // 見出しが横に並ぶ表は reit-yuho.mjs で読む
        hits.push({ i, k, v: clean(v), x: x0 }); a = b; break; } } }
  // 「設計者/施工者　A/B」の形
  for (const [i, l] of lines.entries()) { const m = l.s.match(/^設計者?[\/・]施工者?(.+)$/); if (!m) continue; const q = m[1].split("/"); if (q.length !== 2) continue; for (let j = hits.length - 1; j >= 0; j--) if (hits[j].i === i) hits.splice(j, 1); hits.push({ i, k: "design", v: clean(q[0]), x: 0 }, { i, k: "gc", v: clean(q[1]), x: 0 }); }
  // 「設計：○○」「施工：○○」のように、欄の名前と値が1つの文字になっている形（日本ビルファンド・アドバンス）
  for (const [i, l] of lines.entries()) { if (hits.some((h) => h.i === i)) continue; const t = l.s.replace(/^\d{1,2}\)/, "").replace(/^設計・施工(?=設計)/, ""), m = t.match(/^(設計(?:・監理)?|(?:工事)?施工者?):(.{3,60})$/) ?? t.match(/^(工事施工者|施工)((?:株式会社|[一-龥ァ-ヶー・]{2,14}(?:株式会社|共同企業体)).{0,30})$/); if (m && !STOP.test(m[2])) hits.push({ i, k: /施工/.test(m[1]) ? "gc" : "design", v: clean(m[2]), x: 0 }); }
  hits.sort((a, b) => a.i - b.i);
  const gcs = hits.filter((h) => h.k === "gc" && h.v.length >= 2); if (!gcs.length) { inc("施工の欄なし"); continue; }
  let prev = -1; for (const g of gcs) { const near = (k) => hits.filter((h) => h.k === k && Math.abs(h.i - g.i) <= 6).sort((a, b) => Math.abs(a.i - g.i) - Math.abs(b.i - g.i))[0]?.v ?? "";
    const from = Math.max(prev + 1, g.i - 110), txt = lines.slice(from, g.i + 1).map((l) => l.s).join(""), T = flat(txt), N = name(txt.replace(/[※(（【]/g, "")); prev = g.i; let who = [];
    const byA = props.filter((p) => { const b = banchi(p.addr); return b && T.includes(b); }); const byN = props.filter((p) => { const n = name(p.name); return n.length >= 4 && N.includes(n); });
    let how = ""; if (byA.length === 1) (who = byA), (how = "所在地"); else if (byN.length === 1) (who = byN), (how = "名前"); else if (props.length === 1 && gcs.length === 1 && props[0].name) (who = props), (how = "1物件だけ");
    if (!who.length) { const q = [...(ofS.get(pr[0].s)?.values() ?? [])].filter((p) => p.b && /-.*\d/.test(p.b) && new RegExp(p.b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?!\\d)").test(T)); if (q.length === 1) { who = [{ ...q[0], url: pr[0].url, t: pr[0].t }]; how = "別の物件の所在地"; } }
    if (who.length !== 1) { inc("物件が決まらない"); continue; }
    if (how === "名前" && gcs.length > 1 && g === gcs[0]) { inc("先頭の欄で名前だけ"); continue; }
    if (how === "名前" && (gcs.length > 1 || /他\s*\d|、|,|及び|並びに|ほか/.test(who[0].t ?? "")) && !new RegExp(`(?:名称|物件名)(?:注\\d*)?${name(who[0].name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(N)) { inc("名前だけで、物件名称の欄にない"); continue; } // 文中に名前が出ただけの分は86%しか合わなかった // 何物件も載るお知らせは先頭に全物件の名前の一覧があり、先頭の欄に何でも当たってしまう
    inc(how); const p = who[0]; out.push({ s: p.s, id: p.id, name: p.name, addr: p.addr, pos: p.pos, url: p.url, t: p.t, gc: g.v, design: near("design"), dev: near("dev"), how }); }
}
// 名前だけで決めた分：同じお知らせの同じ会社が2物件以上に付いたら、どちらのものか分からないので使わない
const multi = new Map(); for (const o of out) { const k = o.s + o.t + o.gc; (multi.get(k) ?? multi.set(k, new Set()).get(k)).add(o.id); } for (let i = out.length - 1; i >= 0; i--) if (out[i].how === "名前" && multi.get(out[i].s + out[i].t + out[i].gc).size > 1) out.splice(i, 1);
W(D + "press.json", JSON.stringify(out)); console.log(st, "行", out.length, "物件", new Set(out.map((o) => o.s + o.id)).size); const n = {}; for (const o of out) n[o.s] = (n[o.s] ?? 0) + 1; console.log(n);
for (const o of out.filter((_, i) => i % Math.ceil(out.length / 40) === 0)) console.log(`${o.s}|${o.name}|施工 ${o.gc}|設計 ${o.design}|建築主 ${o.dev}|${o.how}`);
