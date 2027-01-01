// 本社ビルの施工実績の棟を決める（2027-01-01）。入力 hq/hq.json・hq/near.json → data/focus/tenants/hq-works.json
//   node scripts/focus/hq-works-judge.mjs [--out] [--show]   まず答え合わせ（地図の名前に会社名がある棟を正解にし、名前を隠して当たるか）を出す
import { readFileSync, writeFileSync } from "node:fs";
const W = "../re-corp-map-work/", J = (f) => JSON.parse(readFileSync(f, "utf8")), hq = J(W + "hq/hq.json"), near = J(W + "hq/near.json"), X = J(W + "opendata/index-20.json"), H = X.buildings;
const KIND = /株式会社|有限会社|合同会社|合資会社|合名会社|\(株\)|\(有\)|㈱|㈲/g, N = (s) => (s ?? "").normalize("NFKC").replace(KIND, "").replace(/[\s　・･.,\-‐－―ー'’&「」]/g, "").toLowerCase();
const num = (s) => +String(s).replace(/,/g, ""), fl = (s) => { const t = s.normalize("NFKC"), m = t.match(/地上\s*(\d+)/) ?? t.match(/(?<!地下)(?<!B)(\d+)\s*(?:階|F)(?!.*地上)/) ?? t.match(/S?\s?(\d+)\/\d/); return m && +m[1] <= 70 ? +m[1] : null; }, gfa = (o) => { const t = (o.area + " " + o.scale).normalize("NFKC"), m = t.match(/([\d,]{3,}(?:\.\d+)?)\s*(?:m\s?2|㎡|m²|平方)/); return m ? num(m[1]) : null; };
const B = (b) => ({ cid: b[0], name: b[1], lv: b[2], h: b[3], f: b[4], ar: b[5], d: b[6] });
const byName = (o, bs) => { const k = N(o.corp); if (k.length < 3) return null; const c = bs.filter((b) => b.d <= 100 && !/ホール|聖堂/.test(b.name ?? "") && N(b.name).includes(k)); return c.length === 1 ? c[0] : null; };
const pick = (o, bs, by, hide, without) => {
  const F = fl(o.scale), G = gfa(o), near = bs.filter((b) => b.cid !== without), c = near.filter((b) => { const nm = b.cid === hide ? null : b.name ?? null, k = N(o.corp); if (nm && !N(nm).includes(k)) return false; if (b.d > 30 || b.ar < 60) return false;
    const fh = b.lv ?? b.f; b.ok = null; if (F) { if (fh != null && Math.abs(fh - F) > (F >= 8 ? 1 : 0)) return false; if (b.h != null && (b.h < F * 2.7 - 1 || b.h > F * 4.8 + 5)) return false; b.ok = fh != null || b.h != null; }
    b.sz = null; if (F && G) { const r = b.ar / (G / F); if (r < 0.75 || r > 2) return false; b.sz = true; } return true; });
  if (F && G && c.length === 1 && c[0].ok) return [c[0], "階数・高さと延床面積"]; if (F && c.length && c.every((b) => b.ok) && F >= 4 && c.length === 1 && c[0].d <= 15) return [c[0], "階数・高さ"];
  const a = near[0]; if (a && c.includes(a) && a.d <= (by === "住居番号" ? 6 : 1) && a.ar >= 100 && !(near[1] && near[1].d <= a.d + 3 && by === "住居番号")) return [a, F && a.ok ? "位置と階数" : "位置だけ"]; return null; };
const t = {}, out = {}, st = {}, inc = (k) => (st[k] = (st[k] ?? 0) + 1), bad = [], show = [];
for (const o of hq) { const q = near[o.i]; if (!q) { inc("位置なし"); continue; } const bs = q.near.map(B), nm = byName(o, bs);
  if (nm) { const p = pick(o, bs, q.by, nm.cid); if (p) { const g = (t[`${q.by}・${p[1]}`] ??= [0, 0]); g[1]++; if (p[0].cid === nm.cid) g[0]++; else bad.push(`${o.title} ${o.scale.slice(0, 20)} 正=${nm.name}${nm.d}m${nm.ar}㎡${nm.h} 選=${p[0].d}m${p[0].ar}㎡${p[0].h} ${p[1]}`); } }
  const r = nm ? [nm, "会社名"] : pick(o, bs, q.by); if (!r) { inc("決まらない"); continue; } const [b, how] = r, lab = H[b.cid]?.[0]; if (lab && how !== "会社名" && !N(lab).includes(N(o.corp))) { inc("別の名前の棟"); continue; }
  const F = fl(o.scale), fh = b.lv ?? b.f; if (how === "会社名" && F && ((fh != null && Math.abs(fh - F) > 1) || (b.h && b.h < F * 2.5 - 1))) { inc("会社名は合うが階数がちがう"); continue; }
  const ex = (H[b.cid]?.[4] ?? []).filter((z) => z[1] === 1).map((z) => X.companies[z[0]][1]); if (ex.length) { const same = o.builders.some((g) => ex.some((e) => N(e).includes(N(g)) || N(g).includes(N(e)))); inc(`施工会社あり・${same ? "一致" : "ちがう"}・${how}`); if (!same) bad.push(`${o.title}: 今=${ex} 実績=${o.builders}`); continue; }
  inc("新しく・" + q.by + "・" + how); show.push(`${o.title}|${o.scale.slice(0, 24)}|${o.addr}|${b.name ?? lab ?? ""} ${b.d}m ${b.ar}㎡ ${b.h ?? ""}m ${fh ?? ""}階|${how}|${o.builders}`); out[b.cid] ??= []; out[b.cid].push({ o, q, how, b }); }
console.log("答え合わせ（当たり/件数）", t); console.log(st); console.log("ちがう\n" + bad.join("\n")); if (process.argv.includes("--show")) console.log(show.filter((_, i) => i % Math.ceil(show.length / 40) === 0).join("\n"));
// --out：会社名か階数で裏づけの取れたものだけ書き出す。「位置だけ」は当たりを確かめられた数が少ない（5/6）ので hq/hold.json に残す
if (process.argv.includes("--out")) {
  const T = {}, hold = []; let skip = 0; for (const [cid, v] of Object.entries(out)) { const ok = v.filter((x) => x.how !== "位置だけ"); hold.push(...v.filter((x) => x.how === "位置だけ").map((x) => ({ cid, title: x.o.title, addr: x.o.addr, builders: x.o.builders, url: x.o.url }))); if (!ok.length) continue; if (new Set(ok.map((x) => x.o.no)).size > 1) { skip++; continue; }
    const rel = []; for (const { o, how } of ok) for (const g of o.builders) { if (rel.some((r) => N(r.company) === N(g))) continue; rel.push({ role: "general_contractor", company: g, source_url: o.url, note: `施工実績「${o.title}」${o.year ? `（${o.year}）` : ""}。建物は、${o.corp}の登記の本店所在地（国税庁法人番号公表サイト）と${how}から判断。${o.extra ? o.extra + "。" : ""}未確認` }); }
    T[cid] = { name: ok[0].b.name || H[cid]?.[0] || ok[0].o.title.replace(/新築工事|新築|改築工事|工事$/g, "").trim(), lng: ok[0].q.lng, lat: ok[0].q.lat, checked_at: "2027-01-01", relations: rel }; }
  writeFileSync("data/focus/tenants/hq-works.json", JSON.stringify(T, null, 1)); writeFileSync(W + "hq/hold.json", JSON.stringify(hold, null, 1)); console.log("書き出し", Object.keys(T).length, "保留", hold.length, "1棟に2社で外す", skip); for (const [c, v] of Object.entries(T)) console.log(c, v.name, "→", v.relations.map((r) => r.company).join("・"));
}
