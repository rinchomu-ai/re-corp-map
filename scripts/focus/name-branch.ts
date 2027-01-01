/**
 * 「会社名＋本社・支店・営業所・工場…」の建物名 → その会社（2027-01-01。通信なし）
 *   npx tsx scripts/focus/name-branch.ts <法人番号の全国版CSV> <named-rest の出力…> [--write]
 * 会社名の部分と同じ名前の法人が全国に1つだけのとき、または地図にすでに3棟以上出てくる会社のときに当てる
 */
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const J = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const [csv, ...rest] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const N = (s: string) => s.normalize("NFKC").replace(/[\s　・･.,\-‐－―'’&]/g, "").toLowerCase().replace(/ヶ/g, "ケ");
const LEGAL = /株式会社|有限会社|合同会社|合資会社|合名会社/;
const KEY = "(?:本社工場|本社ビル|本社屋|本社社屋|本社|支店ビル|支社ビル|支店|支社|営業所|営業部|事業所|製造所|工場|研究所|技術センター|物流センター|配送センター|流通センター|サービスセンター|ショールーム|展示場|出張所|倉庫|デポ|整備工場|テクニカルセンター|研修所|研修センター|独身寮|社員寮|社宅|寮)";
const NG = /旧|跡|予定|市|県|町|村|区民|都立|国立|大学|学園|学校|病院|医院|神社|寺|公園|消防|警察|銀行|信用|郵便|農協|^ja|組合|共同|公社|水道|浄水|下水|ごみ|清掃|給食|森林|観光協会|社会福祉|老人|障害|作業所|保育|介護|第[一二三四五\d]$|^第|号|中央|産廃|処分|発電|リサイクル|駅|バス/;
const split = (raw: string) => { const w = raw.normalize("NFKC").replace(/\(.*?\)/g, " ").trim().split(/[\s　]+/); const o = new Set<string>(); const last = N(w.join("")); if (w.length >= 2 && /(?:ビル|ビルディング)$/.test(last) && !/^ビル/.test(w[1])) { const k = N(w[0]); return k.length >= 4 && /[一-龥]{3}|ホールディングス|コーポレーション/.test(k) && !NG.test(k) && !/ビル/.test(k) ? [k] : []; } // 「大塚製薬 大阪ビル」
  if (!new RegExp(KEY + "(?:.{0,3}棟|[a-z\\d]{0,3}|.{0,2}館)?$").test(last)) return [];
  if (w.length >= 2 && !new RegExp(KEY + "$").test(N(w[0]))) o.add(N(w[0])); const m = last.match(new RegExp("^(.{3,14}?)(?:本社|" + KEY + ")(?:.{0,3}棟|[a-z\\d]{0,3}|.{0,2}館)?$")); if (m) o.add(m[1]); return [...o].filter((x) => x.length >= 3 && !NG.test(x) && !/^[一-龥]{1,2}$/.test(x)); };
const h = J("public/data/hints/index.json"); let old: Record<string, unknown> = {}; try { old = J("data/focus/tenants/name-branch.json"); } catch {}
type B = { cid: string; name: string; lng: number; lat: number; ks: string[]; truth: string[] | null }; const bs: B[] = [], want = new Set<string>();
const add = (b: Omit<B, "ks">) => { const ks = split(b.name); if (!ks.length) return; bs.push({ ...b, ks }); for (const k of ks) want.add(k); };
for (const f of rest) for (const [cid, r] of Object.entries(J(f)) as [string, [string, string | null, number, number, number]][]) if ((!h.buildings[cid] || old[cid]) && r[4] >= 40) add({ cid, name: r[0], lng: r[2], lat: r[3], truth: null });
const used = new Map<string, [string, number]>();
for (const [cid, v] of Object.entries(h.buildings) as [string, [string, string, number, number, number[][]]][]) { if (old[cid]) continue; const c = v[4].filter((r) => /owner|operator|developer|tenant/.test(h.roles[r[1]][0]) && !/^(?:name|brand)/.test(String(h.companies[r[0]][0]))).map((r) => String(h.companies[r[0]][1])); for (const x of new Set(c)) { const k = N(x).replace(LEGAL, ""); const u = used.get(k); if (u) u[1]++; else used.set(k, [x, 1]); } if (v[0] && c.length) add({ cid, name: v[0], lng: v[2], lat: v[3], truth: c.map(N) }); }
const co = new Map<string, Set<string>>();
for await (const l of createInterface({ input: createReadStream(csv, "utf8"), crlfDelay: Infinity })) { const c = l.replace(/"/g, "").split(","); if (!c[6] || !LEGAL.test(c[6]) || c[18] || c[23] === "0") continue; const k = N(c[6]).replace(LEGAL, ""); if (want.has(k)) (co.get(k) ?? co.set(k, new Set()).get(k)!).add(c[1] + "|" + c[6].normalize("NFKC")); }
const out: Record<string, unknown> = {}, st: Record<string, number[]> = {}, ex: string[] = [], bad: string[] = [];
for (const b of bs) { let c: string | null = null, why = "", g = ""; for (const k of b.ks) { const s = co.get(k), u = used.get(k); if (u && u[1] >= 3 && k.length >= 3) { c = u[0]; g = /ビル(?:ディング)?$/.test(N(b.name)) && !/本社|支店|支社/.test(b.name) ? "会社名 ○○ビル" : "地図で3棟以上"; why = "地図のほかの建物でも出てくる会社"; break; } if (s?.size === 1 && k.length >= 4) { c = [...s][0].split("|")[1]; g = /ビル(?:ディング)?$/.test(N(b.name)) && !/本社|支店|支社/.test(b.name) ? "会社名 ○○ビル" : "全国に1社"; why = "同じ名前の法人が全国に1つだけ（国税庁法人番号公表サイト）"; break; } } if (!c) continue;
  const nb = N(b.name); if (/寮$/.test(nb) && (g !== "地図で3棟以上" || /^(?:コスモス|さくら|あおい|ひまわり)/.test(nb))) continue; // 「あおい寮」などは寮の名前
  if (/(?:研究所|技術センター|研修センター|整備工場|塗装工場)$/.test(nb) && !/[\s　]/.test(b.name.trim())) continue; // 「産業科学研究所」は切れ目が分からない
  if (/^(?:合同会社スズキ|(?:株式|有限)会社(?:もっこす|すずらん|KIT|カラカミ|ヤマキ|エムズ|フェリー|ハート|アーク|ホープ|ペガサス|フラワリー|アレックス))$/.test(c)) continue; // 同じ呼び名の別会社・店と紛れるもの（2027-01-01 に見直して外した）
  if (b.truth) { const q = (st[g] ??= [0, 0]); q[1]++; const k = N(c).replace(LEGAL, ""); if (b.truth.some((t) => t.includes(k) || k.includes(t.replace(LEGAL, "")))) q[0]++; else bad.push(`${b.name}：判定 ${c}／資料 ${b.truth.slice(0, 2).join("・")}`); continue; }
  ex.push(`${b.name}→${c}`); out[b.cid] = { name: b.name, lng: b.lng, lat: b.lat, relations: [{ role: "operator", company: c, source_url: "https://www.houjin-bangou.nta.go.jp/", note: `推定：建物名の会社名の部分から（${why}）。未確認` }] }; }
console.log({ 調べた: bs.filter((b) => !b.truth).length, 建物: Object.keys(out).length, 答え合わせ: st }); console.log(ex.filter((_, i) => i % Math.ceil(ex.length / 60) === 0).join(" / ")); console.log("食い違い", bad.filter((_, i) => i % Math.ceil(bad.length / 25) === 0).join(" ｜ "));
const OUTF = process.argv.find((a) => a.startsWith("--out="))?.slice(6); if (OUTF) writeFileSync(OUTF, JSON.stringify(out)); // 推定の名前（est-names.mjs）用
if (process.argv.includes("--write")) writeFileSync("data/focus/tenants/name-branch.json", "{\n" + Object.entries(out).map(([c, v]) => `${JSON.stringify(c)}:${JSON.stringify(v)}`).join(",\n") + "\n}\n");
