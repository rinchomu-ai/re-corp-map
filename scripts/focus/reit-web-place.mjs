// 投資法人の公式サイトの物件を、地図の棟に当てる（2027-01-01）→ reitweb/place.json と、違う棟に付いていた情報を移す表 data/curated/building-moves.json
//   node scripts/focus/reit-web-place.mjs   先に reit-web-near.ts。手順は docs/効率的な調べ方.md 2.38
// 確かさ（地図に元から名前がある棟を正解にして測った）：印が建物の中・広さが合う 254/256、印が建物の中・広さ不明 57/58、20m以内・階数と広さが合う 24/26
import { existsSync, readFileSync as R, writeFileSync as W } from "node:fs";
const D = "../re-corp-map-work/reitweb/", J = (f) => JSON.parse(R(f)), nk = (s) => String(s ?? "").normalize("NFKC").replace(/&amp;/g, "&").replace(/&#0?39;/g, "'").replace(/[\s・･\-‐－—–.,'’()（）]/g, "").toLowerCase();
const BASE = D + "base-index.json", X = J(existsSync(BASE) ? BASE : "public/data/hints/index.json"), H = X.buildings, N = Object.assign({}, ...[0, 1, 2, 3].map((i) => J(`${D}near-${i}.json`)));
const off = new Map(); for (const c of J("data/ingest/portfolio/reit-official.json").candidates) if (c.osm_cid) off.set(c.company + "|" + nk(c.property_name), c.osm_cid);
const out = [], st = {}, inc = (k) => (st[k] = (st[k] ?? 0) + 1), moves = new Map(), skip = {};
for (const c of J(D + "props.json")) {
  if (!c.name || /底地|敷地|再開発事業|土地/.test(c.name)) continue; const ok = off.get(c.corp + "|" + nk(c.name)), q = N[c.s + c.id], pin = !!c.lng; if (!q || !q.near.length) { inc(ok ? "公式（位置なし）" : "位置なし"); out.push({ ...c, cid: ok ?? null, lv: ok ? "公式" : "" }); continue; }
  const near = q.near.filter((b) => !b.hut), need = c.gfa && c.fl ? c.gfa / c.fl : null, size = (b) => { if (!need) return "不明"; const r = b.area / need; return r < 0.8 ? "小" : r > 1.9 ? "大" : "合う"; }, floor = (b) => { const f = b.levels ?? (b.height ? b.height / 3.6 : null); return f == null || !c.fl ? "不明" : Math.abs(f - c.fl) <= Math.max(1.5, c.fl * 0.25) ? "合う" : "違う"; };
  const label = (b) => H[b.cid]?.[0] ?? null, same = (s) => nk(s) === nk(c.name), nm = near.filter((b) => b.name && same(b.name)), old = near.filter((b) => !b.name && label(b) && same(label(b))), olds = q.near.filter((b) => !b.name && label(b) && same(label(b))), b0 = near[0], other = (b) => (b.name && !same(b.name)) || (!b.name && label(b) && !same(label(b)));
  let b, lv = ""; if (nm.length === 1) (b = nm[0]), (lv = "名前も一致");
  else if (!other(b0) && floor(b0) !== "違う" && pin && b0.d <= 0.5 && size(b0) !== "小" && (size(b0) !== "不明" || b0.area >= 100)) (b = b0), (lv = `印が建物の中${size(b0) === "合う" ? "・広さが合う" : ""}${floor(b0) === "合う" ? "・階数が合う" : ""}`);
  else if (!other(b0) && floor(b0) === "合う" && size(b0) === "合う" && b0.d <= 20) (b = b0), (lv = "すぐ近く・階数と広さが合う");
  else if (old.length === 1 && size(old[0]) !== "小" && floor(old[0]) !== "違う" && old[0].d <= 60) (b = old[0]), (lv = "今の地図の名前が一致");
  // 移す：元から名前のない棟に物件名が付いていて、印が中にある棟のほうが広さも合うとき
  const from = b && olds.length && !olds.some((x) => x.cid === b.cid) ? olds : [], shed = from.length > 0 && from.every((x) => x.hut || x.area < 60) && b.area >= 120; // 元の棟が小屋・物置の大きさ
  if (from.length && (/^印が建物の中・広さが合う/.test(lv) || /^印が建物の中/.test(lv) && shed) && !ok) for (const o of from) { if (size(o) === "合う" && floor(o) === "合う" && floor(b) !== "合う") inc("移さない（元の棟も合う）"); else if (!moves.has(o.cid)) moves.set(o.cid, { from: o.cid, to: b.cid, name: label(o), lng: q.lng, lat: q.lat, why: `${c.corp}の公式サイトの地図の印が建物の中にあり、${need ? `1階あたり約${Math.round(need)}㎡に対し` : "広さは"}${b.area}㎡（元の棟は${o.area}㎡、${Math.round(o.d)}m離れている）`, source_url: c.url, checked: "2027-01-01" }); }
  inc(`${pin ? "印" : "住居番号"}・${lv || "決まらない"}`); if (ok && b && lv !== "名前も一致") inc(`公式の棟と ${lv}・${ok === b.cid ? "同じ" : "ちがう"}`);
  const t = ok ?? b?.cid ?? null; out.push({ ...c, lng: q.lng, lat: q.lat, cid: t, lv: ok ? "公式" : lv });
}
// 記事一覧から読む法人（reit-web-list.mjs の NEWS）：棟は有価証券報告書の照合の結果を使う。所有者は付けない（sold）
const NEWS = { いちごオフィスリート投資法人: "ichigo", 野村不動産マスターファンド投資法人: "nmf", 日本アコモデーションファンド投資法人: "naf", "アドバンス・レジデンス投資法人": "adr" };
for (const p of Object.values(J("../re-corp-map-work/edinet/place.json"))) if (NEWS[p.corp]) { const ok = off.get(p.corp + "|" + nk(p.name)); out.push({ s: NEWS[p.corp], corp: p.corp, url: "", id: p.name, name: p.name, sold: true, addr: p.addr, fl: p.fl, gfa: p.gfa, lng: p.lng ?? null, lat: p.lat ?? null, cid: ok ?? p.cid ?? null, lv: ok ? "公式" : p.lv }); }
W(D + "place.json", JSON.stringify(out)); W("data/curated/building-moves.json", JSON.stringify({ note: "違う棟に付いていた情報を正しい棟へ移す表。publish.ts が読む（src/domain/buildingMoves.ts）。元の棟の名前が name と同じときだけ移す。作るのは scripts/focus/reit-web-place.mjs", moves: [...moves.values()] }, null, 1) + "\n");
console.log(st); console.log("棟が決まった", out.filter((x) => x.cid).length, "/", out.length, "移す", moves.size); for (const m of [...moves.values()].filter((_, i) => i % 6 === 0)) console.log(m.name, m.from, "→", m.to, m.why);
