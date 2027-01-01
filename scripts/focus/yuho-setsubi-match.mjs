// 有価証券報告書の「主要な設備の状況」のビル（setsubi/rows.json）を、名前と市区町村で地図の建物に当て、所有者を付ける（2027-01-01・通信なし）
//   node scripts/focus/yuho-setsubi-match.mjs  → data/focus/tenants/yuho-setsubi.json   手順は docs/効率的な調べ方.md 2.40
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
const D = "../re-corp-map-work/setsubi/", J = (f) => JSON.parse(readFileSync(f, "utf8")), BASE = D + "base-index.json"; // 足す前の地図と比べる
const X = J(existsSync(BASE) ? BASE : "public/data/hints/index.json"), B = X.buildings, rows = J(D + "rows.json"), names = J("../re-corp-map-work/out/osm-name-index.json");
const nk = (s) => (s ?? "").normalize("NFKC").replace(/&amp;/g, "&").replace(/ビルディング|ビルヂング|BLDG\.?/gi, "ビル").replace(/[\s・･\-‐－—–.,'’()（）「」]/g, "").toLowerCase(), short = (s) => s.normalize("NFKC").replace(/株式会社|有限会社|\(株\)|\s/g, "").replace(/ホールディングス|グループ本社|HD$/, "");
// 名前 → 建物
const N = new Map(), add = (k, c, lng, lat) => { if (!k) return; const a = N.get(k) ?? N.set(k, []).get(k); if (!a.some((z) => z.c === c)) a.push({ c, lng, lat }); };
for (const [n, v] of Object.entries(names)) for (const b of v) if (/^(?:way|relation)\//.test(b.cid)) add(nk(n), b.cid, b.lng, b.lat);
for (const [c, v] of Object.entries(B)) if (v[0] && v[2] != null && /^(?:way|relation)\//.test(c)) add(nk(v[0]), c, v[2], v[3]);
// 市区町村：住所の付いた建物のうち、いちばん近いもの（600m以内）から知る
const G = new Map(), pos = (c) => B[c] && [B[c][2], B[c][3]], A = {}; for (const f of readdirSync("public/data/addr").filter((x) => x.endsWith(".json"))) Object.assign(A, J("public/data/addr/" + f));
const T = J("../re-corp-map-work/opendata/addr/tgt.json"); for (const [c, a] of Object.entries(A)) { const p = pos(c) ?? T[c]; if (!p || p[0] == null) continue; const k = `${Math.floor(p[0] * 150)}/${Math.floor(p[1] * 180)}`; (G.get(k) ?? G.set(k, []).get(k)).push([p[0], p[1], a]); }
const muni = (lng, lat) => { const x = Math.floor(lng * 150), y = Math.floor(lat * 180); let b = null, bd = 600; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [a, c, s] of G.get(`${x + i}/${y + j}`) ?? []) { const d = Math.hypot((a - lng) * 91000, (c - lat) * 111000); if (d < bd) { bd = d; b = s; } } return b; };
// 会社ごとに、いちばん新しい報告書だけ使う。古すぎるもの（2023年より前）は売った建物が混ざるので使わない
const yr = (d) => +(d.match(/20\d\d/)?.[0] ?? 0) || (d.match(/令和(\d+|元)/) ? 2018 + (d.match(/令和元/) ? 1 : +d.match(/令和(\d+)/)[1]) : 0), last = {}; for (const r of rows) { const y = yr(r.date); if (y >= 2023 && (!last[r.corp] || y > last[r.corp][0])) last[r.corp] = [y, r.f]; }
// 測った高さ（PLATEAU）：同じ名前の別の建物をはじくため、報告書の階数と合うかを見る
const PL = "public/data/plateau/", areas = J(PL + "index.json").areas, hc = new Map(), hOf = (c, lng, lat) => { for (const a of areas) if (a.bbox[0] <= lng && a.bbox[2] >= lng && a.bbox[1] <= lat && a.bbox[3] >= lat) { const k = a.key; if (!hc.has(k)) hc.set(k, existsSync(PL + k + ".json") ? J(PL + k + ".json").heights ?? {} : {}); const h = hc.get(k)[c]; if (h > 0 && h < 700) return h; } return null; };
const own1 = /住友不動産|住友|三井|三菱|東急|東京建物|日本橋|ヒューリック|平和|阪急|阪神|近鉄|相鉄|野村|ダイビル|京成|大栄|タワー|スクエア|ガーデン|プレイス|テラス/; // ありふれていない名前
const weak = [], out = {}, st = {}, ok = [], ng = [], miss = [];
for (const r of rows) { if (last[r.corp]?.[1] !== r.f) continue; const s = (st[r.corp] ??= { 表の棟: 0, 名前なし: 0, 場所ちがい: 0, 賃借など: 0, 一致: 0, ちがう: 0, 新しく: 0 }); s.表の棟++;
  const own = (r.co.replace(/\(注\)\d*|^社(?=エスエフ)/g, "").split(/[、,]/)[0] || "").replace(/\(株\)|㈱/g, "株式会社"), owner = /株式会社|特定目的会社|合同会社/.test(own) && own.length < 30 && !/^.?株式会社$|^.株式/.test(own) ? own : r.corp;
  // 住友不動産の表は、土地の帳簿価額がない建物＝借りて貸している建物
  if (r.lease || /仮称|計画|建替/.test(r.name) || (/住友不動産/.test(r.corp) && !/\d/.test(r.nums.at(-2)))) { s.賃借など++; continue; }
  const key = nk(r.name.replace(/^(?:\(株\)|株式会社)?/, "")), c0 = N.get(key) ?? []; if (!c0.length || key.length < 4) { s.名前なし++; miss.push(r); continue; }
  const pl = r.place.replace(/.*[都道府県](?=.)/, "").replace(/ほか|他|等/g, ""), c1 = c0.map((c) => ({ ...c, m: muni(c.lng, c.lat) })).filter((c) => (pl ? c.m && c.m.includes(pl.match(/^.*?[市区町村](?:.{1,4}区)?/)?.[0] ?? pl) : c0.length === 1 && key.length >= 6));
  if (!c1.length) { s.場所ちがい++; miss.push(r); continue; } const far = c1.some((c) => Math.hypot((c.lng - c1[0].lng) * 91000, (c.lat - c1[0].lat) * 111000) > 200); if (far) { s.場所ちがい++; continue; }
  const c = c1.find((z) => B[z.c]) ?? c1[0], ex = (B[c.c]?.[4] ?? []).filter((q) => q[1] === 3).map((q) => X.companies[q[0]][1]);
  const h = hOf(c.c, c.lng, c.lat), fits = r.fl && h ? h >= r.fl * 2.6 - 2 && h <= r.fl * 5.5 + 12 : null; if (fits === false || (fits === null && !own1.test(r.name) && key.length < 8)) { s.高さが合わない = (s.高さが合わない ?? 0) + 1; weak.push(`${r.corp} ${r.name} ${r.fl}階 測った高さ=${h} ${c.c}`); continue; }
  const joint = ex.length > 0 && ex.some((e) => /投資法人/.test(e)); if (ex.length && !(joint && !ex.some((e) => short(e).includes(short(owner))))) { const same = ex.some((e) => short(e).includes(short(owner)) || short(owner).includes(short(e)) || short(e).includes(short(r.corp))); s[same ? "一致" : "ちがう"]++; if (!same) ng.push(`${r.corp} ${r.name}: 今=${ex.join("/")} 報告書=${owner}`); continue; }
  if (joint) s.共同所有 = (s.共同所有 ?? 0) + 1; else s.新しく++; ok.push([r, c, owner]); const o = (out[c.c] ??= { name: B[c.c]?.[0] || r.name, lng: c.lng, lat: c.lat, checked_at: "2027-01-01", relations: [] });
  if (!o.relations.some((z) => z.company === owner)) o.relations.push({ role: "owner", company: owner, source_url: `https://disclosure2dl.edinet-fsa.go.jp/searchdocument/pdf/${r.f}.pdf`, note: `${r.corp}の有価証券報告書（${r.date}提出）の「主要な設備の状況」${r.page}ページに載っている建物「${r.name}」${r.place ? `（${r.place}）` : ""}。持分や区分所有の一部のことがあります。未確認` }); }
writeFileSync("data/focus/tenants/yuho-setsubi.json", JSON.stringify(out, null, 1)); writeFileSync(D + "miss.json", JSON.stringify(miss)); console.table(Object.fromEntries(Object.entries(st).filter(([, v]) => v.新しく || v.一致 || v.ちがう || v.共同所有))); console.log("高さが合わない・裏づけなし\n" + weak.join("\n")); console.log("新しく", Object.keys(out).length, "\nちがう\n" + ng.join("\n")); if (process.argv.includes("--show")) ok.filter((_, i) => i % 4 === 0).forEach(([r, c, o]) => console.log(r.name, r.place, "→", c.c, c.m?.slice(0, 20), o));
