/**
 * 高さも階数も分からない建物に、同じ種類・同じくらいの広さ・まわりの建て込みが似た実測つきの建物から高さの目安を出す（2026-12-30）
 *   npx tsx scripts/heights/type-features.ts 0/3 （1/3・2/3 も。広さとまわりの様子を ../re-corp-map-work/hfeat-*.json へ）
 *   npx tsx scripts/heights/type-heights.ts --check … 実測のある建物で答え合わせ（同じ街は使わない） / --write … public/data/heights/type.json へ
 * 似た40棟のうち KEEP 以上の割合が、その真ん中の値から ±2m（10m超は±20%）に収まるときだけ使う。ばらつくもの（ビルの1階の店など）は「不明」のまま
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const J = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const b = J("public/data/hints/index.json").buildings as Record<string, [string, string, number, number]>;
const LH = process.env.LIST_HEIGHTS ?? "../rcm-deploy/dist/data/list-heights.json", L = J(LH) as Record<string, number>;
const F: Record<string, [number, number, number, string]> = {};
for (const i of [0, 1, 2]) Object.assign(F, J(`../re-corp-map-work/hfeat-${i}.json`));
const m = new Map<string, number>(), dsm = new Set<string>();
for (const x of readdirSync("public/data/plateau")) if (x.endsWith(".json") && x !== "index.json") for (const [c, h] of Object.entries(J("public/data/plateau/" + x).heights ?? {})) if (b[c] && F[c]) { m.set(c, h as number); if (x.startsWith("dsm")) dsm.add(c); }
const kind = new Map<string, string>();
for (const [c, v] of Object.entries(J("data/focus/tenants/osm-tenants.json") as Record<string, { relations: { note: string }[] }>)) {
  const ks = new Set(v.relations.map((r) => /（((?:shop|amenity|office|tourism|leisure|healthcare)=[^・）]+)/.exec(r.note)?.[1] ?? "?"));
  kind.set(c, v.relations.length > 2 ? "複数の店" : [...ks].sort()[0]);
}
const nameKind = (s: string | null) => { const n = s ?? ""; return /コーポ|ハイツ|荘$|アパート|メゾン|ハイム/.test(n) ? "アパート" : /マンション|レジデンス|ライオンズ|パレス|シャトー|グラン/.test(n) ? "マンション" : /ビル/.test(n) ? "ビル" : /学校|小学|中学|高校|幼稚園|保育/.test(n) ? "学校" : /団地|住宅|号棟/.test(n) ? "団地" : /病院|医院|クリニック/.test(n) ? "病院" : /工場|倉庫|物流/.test(n) ? "工場" : n ? "名前" : "無名"; };
const type = (c: string) => `${F[c][3] === "yes" ? "" : F[c][3]}|${kind.get(c) ?? nameKind(b[c][0])}`;
type R = { c: string; h: number; x: number[]; g: string };
const vec = (c: string) => { const [a, n, s] = F[c]; return [Math.log(Math.max(a, 10)) * 2, Math.log(n + 1), Math.log(s + 100)]; };
const area = (c: string) => `${Math.floor(b[c][3] * 4)},${Math.floor(b[c][2] * 4)}`; // 0.25度の升＝同じ街
const by = new Map<string, R[]>();
for (const [c, h] of m) { const t = type(c); (by.get(t) ?? by.set(t, []).get(t)!).push({ c, h, x: vec(c), g: area(c) }); }
const KEEP = Number(process.argv.find((a) => a.startsWith("--keep="))?.slice(7) ?? 0.8), K = 40;
const near = (h: number, p: number) => Math.abs(h - p) <= Math.max(2, p * 0.2);
function guess(c: string): { h: number; ok: number } | null {
  const l = by.get(type(c));
  if (!l || l.length < 60) return null;
  const x = vec(c), g = area(c), top: { d: number; h: number }[] = [];
  for (const r of l) {
    if (r.g === g) continue;
    const d = (r.x[0] - x[0]) ** 2 + (r.x[1] - x[1]) ** 2 + (r.x[2] - x[2]) ** 2;
    if (top.length < K || d < top[K - 1].d) { let i = top.length; while (i > 0 && top[i - 1].d > d) i--; top.splice(i, 0, { d, h: r.h }); if (top.length > K) top.pop(); }
  }
  if (top.length < K || top[K - 1].d > 1.5) return null;
  const h = top.map((t) => t.h).sort((p, q) => p - q), md = h[K / 2];
  return { h: md, ok: h.filter((v) => near(v, md)).length / K };
}
if (process.argv.includes("--check")) {
  const T = [...m.keys()].filter((_, i) => i % 6 === 0), S: Record<string, number[]> = {}, all = { n: 0, used: 0, ok: 0 }, ds = { used: 0, ok: 0 };
  for (const c of T) { all.n++; const g = guess(c); if (!g || g.ok < KEEP) continue; all.used++; const ok = near(m.get(c)!, g.h); if (ok) all.ok++; if (dsm.has(c)) { ds.used++; if (ok) ds.ok++; } const e = (S[type(c)] ??= [0, 0]); e[0]++; if (ok) e[1]++; }
  console.log("線", KEEP, all, "当たり", Math.round((100 * all.ok) / all.used) + "%", "兵庫の測量だけの市", ds, Math.round((100 * ds.ok) / ds.used) + "%");
  console.log(Object.entries(S).sort((a, b) => b[1][0] - a[1][0]).slice(0, 14).map(([k, v]) => `${k} ${v[0]}棟 ${Math.round((100 * v[1]) / v[0])}%`).join(" / "));
}
const un = Object.keys(b).filter((c) => L[c] == null && F[c] && !m.has(c)), out: Record<string, number> = {}, P: Record<string, number> = {};
for (const c of un) { const g = guess(c); if (g && g.ok >= KEEP && g.h >= 2.5) { out[c] = +g.h.toFixed(1); P[type(c)] = (P[type(c)] ?? 0) + 1; } }
console.log("不明", un.length, "目安が出る", Object.keys(out).length, Object.entries(P).sort((a, b) => b[1] - a[1]).slice(0, 14).map((x) => x.join(":")).join(" "));
if (process.argv.includes("--write")) writeFileSync("public/data/heights/type.json", JSON.stringify({ note: "高さも階数も分からない建物の目安。同じ種類・広さ・まわりの建て込みが似た、実測のある建物の真ん中の高さ", heights: out }) + "\n");
