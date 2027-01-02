// 名前だけの病院・医院・介護施設を、位置つきの公的名簿（医療情報ネット・介護サービス情報・WAM NET）と「名前が同じで400m以内」で照合し、開設者の法人を付ける（2027-01-03。docs/効率的な調べ方.md 2.82）。通信なし・約20秒
//   個人の開設者・代表者の名前は載せない（法人・自治体・会社だけ）。グループホーム・短期入所は使わない
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
const OUT = "data/focus/tenants/name-near.json", O = "../re-corp-map-work/opendata/", J = (f) => JSON.parse(readFileSync(f, "utf8"));
const H = J("public/data/hints/index.json").buildings, P = { ...J("data/curated/name-only-places.json"), ...J("data/curated/building-places.json") };
const LEG = /(?:(?:特定|社会)?(?:医療|社会福祉|一般社団|公益社団|一般財団|公益財団|学校|宗教|特定非営利活動)法人(?:社団|財団)?|株式会社|有限会社|合同会社)/;
const TYPE = /^(?:私立|地域密着型|介護付(?:き)?|住宅型|特別養護老人ホーム|養護老人ホーム|軽費老人ホーム|介護老人福祉施設|介護老人保健施設|老人保健施設|有料老人ホーム|ケアハウス|サービス付き高齢者向け住宅|デイサービスセンター|デイサービス)+/;
const keys = (s0) => { const s = s0.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim(), z = (x) => x.replace(/[\s「」『』（）()・･.,、\-‐－―ー'’&]/g, ""), q = new Set([z(s)]); const a = s.replace(new RegExp("^" + LEG.source + "[^ ]{0,14} "), ""); q.add(z(a)); const t = z(a).replace(TYPE, ""); if (t.length >= 4) q.add(t); return [...q].filter((x) => x.length >= 4); };
const okOrg = (o) => { const s = (o ?? "").normalize("NFKC").replace(/\s+/g, " ").trim(); return s.length >= 2 && (LEG.test(s) || /^(?:.{1,8}[都道府県市区町村]|独立行政法人.+|国立.+法人.+|地方独立行政法人.+|日本赤十字社.*|.+(?:連合会|協同組合|共済組合|事務組合|広域連合|企業団))$/.test(s)) && !/理事長|院長|代表|　/.test(s) ? s : null; };
const G = new Map(), put = (r, src, url) => { if (!r.lat || !r.lng || !okOrg(r.org)) return; for (const k of keys(r.name)) (G.get(k) ?? G.set(k, []).get(k)).push([r.lng, r.lat, okOrg(r.org), r.name, src, url]); };
for (const r of J(O + "medgeo.json")) put(r, "医療情報ネット", "https://www.iryou.teikyouseido.mhlw.go.jp/");
for (const r of J(O + "kaigo.json")) if (!/グループホーム|短期|認知症対応型共同/.test(r.t)) put(r, "介護サービス情報", "https://www.kaigokensaku.mhlw.go.jp/");
const out = {}, st = {}; for (const f of readdirSync("public/data/names/r")) for (const [c, a] of Object.entries(J("public/data/names/r/" + f))) { if (H[c]?.[4]?.length || !a?.[0]?.[0]) continue; const p = P[c]; if (!p) { st.位置なし = (st.位置なし ?? 0) + 1; continue; }
  const hit = []; for (const k of keys(a[0][0])) for (const r of G.get(k) ?? []) { const d = Math.hypot((r[0] - p[0]) * 91000, (r[1] - p[1]) * 111000); if (d <= 400) hit.push([d, r]); } if (!hit.length) continue; const orgs = new Set(hit.map((h) => h[1][2].replace(/\s/g, ""))); if (orgs.size > 1) { st.食い違い = (st.食い違い ?? 0) + 1; continue; }
  hit.sort((x, y) => x[0] - y[0]); const [d, r] = hit[0]; st[r[4]] = (st[r[4]] ?? 0) + 1; out[c] = { name: a[0][0], lng: p[0], lat: p[1], checked_at: "2027-01-03", relations: [{ role: "operator", company: r[2], source_url: r[5], note: `${r[4]}の「${r[3]}」と名前が同じで、${Math.round(d)}mの所にあることからの推定・未確認` }] }; }
console.log(Object.keys(out).length, "棟", st); const e = Object.values(out); for (let i = 0; i < e.length; i += Math.max(1, Math.ceil(e.length / 45))) console.log(e[i].name, "→", e[i].relations[0].company, "|", e[i].relations[0].note.slice(0, 60));
if (process.argv.includes("--write")) { writeFileSync(OUT + ".tmp", "{\n" + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n") + "\n}\n"); renameSync(OUT + ".tmp", OUT); }
