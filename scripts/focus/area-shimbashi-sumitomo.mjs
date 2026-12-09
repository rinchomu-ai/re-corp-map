/**
 * 住友不動産のオフィスビル案内（office.sumitomo-rd.co.jp、新橋・御成門エリア）から 所在地・階数・竣工・設計／施工 を取り、
 * 国土地理院ジオコーダで座標にして新橋の建物一覧と照合する（名前一致120m以内、または60m以内・地上階数±1）
 *   node scripts/focus/area-shimbashi-sumitomo.mjs [キャッシュdir]
 * 出力: data/focus/area-shimbashi-sumitomo.json（pending 追加形式）。所有は「住友不動産の賃貸オフィス」として owner（未確認）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = join(import.meta.dirname, "..", "..");
const CACHE = process.argv[2] ?? join(process.env.TEMP ?? "/tmp", "sumitomo-cache");
mkdirSync(CACHE, { recursive: true });
const get = async (u) => {
  const f = join(CACHE, u.replace(/[^\w.]/g, "_").slice(-150));
  if (existsSync(f)) return readFileSync(f, "utf8");
  const t = await fetch(u, { headers: { "user-agent": "Mozilla/5.0" } }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  writeFileSync(f, t);
  await new Promise((s) => setTimeout(s, 250));
  return t;
};
const AREA = /港区(東新橋|新橋|西新橋|虎ノ門1)|千代田区内幸町|中央区銀座[5678]|中央区築地5/;
const B = "https://office.sumitomo-rd.co.jp/";
const ids = new Set();
for (const a of ["shinbashi", "onarimon", "others", "roppongi"]) for (const m of (await get(`${B}list?areaid=${a}`)).matchAll(/building\/detail\/[a-z]+\/[a-z0-9_]+/g)) ids.add(m[0]);
const rows = JSON.parse(readFileSync(join(ROOT, "data/focus/area-shimbashi-gaps.json"), "utf8"));
const norm = (s) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[\s・\-ー‐&()（）「」]/g, "").replace(/ビルディング/g, "ビル");
const dist = (a, b) => Math.hypot((a[0] - b[0]) * 90500, (a[1] - b[1]) * 111000);
const out = {}, miss = [];
let n = 0;
for (const id of ids) {
  const u = B + id;
  const h = await get(u);
  const lines = h.replace(/<[^>]*>/g, "\n").split("\n").map((s) => s.trim()).filter(Boolean);
  const after = (k) => { const i = lines.findIndex((l) => l === k || l.startsWith(k)); return i >= 0 ? lines[i + 1] : null; };
  const addr = lines.find((l) => /^東京都/.test(l))?.normalize("NFKC");
  if (!addr || !AREA.test(addr)) continue;
  n++;
  const name = (h.match(/<title>([^<|｜]+)/)?.[1] ?? "").replace(/賃貸オフィス.*$/, "").trim();
  const fl = Number((after("階数") ?? "").match(/地上(\d+)階/)?.[1]);
  const done = after("竣工");
  const ds = after("設計・監理／施工");
  const [des, gc] = (ds ?? "").split("／").map((s) => s?.trim());
  const pt = await (async () => {
    const gf = join(CACHE, "gsi_" + addr.replace(/[^\w぀-鿿-]/g, "_"));
    if (existsSync(gf)) return JSON.parse(readFileSync(gf, "utf8"));
    const v = await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + encodeURIComponent(addr)).then((r) => r.json()).then((j) => j[0]?.geometry?.coordinates ?? null).catch(() => null);
    writeFileSync(gf, JSON.stringify(v));
    return v;
  })();
  if (!pt) { miss.push({ name, addr }); continue; }
  const cand = rows.map((x) => ({ x, d: dist(pt, [x.lng, x.lat]), nm: x.name && norm(name).length >= 4 && (norm(x.name).includes(norm(name)) || norm(name).includes(norm(x.name))) }));
  const byNm = cand.filter((c) => c.nm && c.d < 120).sort((a, b) => a.d - b.d)[0];
  const byFl = fl ? cand.filter((c) => c.d < 60 && c.x.levels && Math.abs(c.x.levels - fl) <= 1).sort((a, b) => a.d - b.d) : [];
  const exact = byFl.filter((c) => c.x.levels === fl);
  const hit = byNm ?? (byFl.length === 1 ? byFl[0] : exact.length === 1 ? exact[0] : null);
  if (!hit) { miss.push({ name, addr, fl, cand: byFl.length }); continue; }
  const how = byNm ? `名前一致・${Math.round(hit.d)}m` : `住所から${Math.round(hit.d)}m・地上${fl}階一致（名前未照合・未確認）`;
  const note = `住友不動産オフィス案内「${name}」（${addr}${done ? `、竣工${done}` : ""}）。照合:${how}`;
  const rel = [{ role: "owner", company: "住友不動産", source_url: u, note: `住友不動産の賃貸オフィス（所有形態は未確認）。${note}` }];
  if (gc && gc !== "-") rel.push({ role: "general_contractor", company: gc, source_url: u, note: `施工 ${gc}。${note}` });
  if (des && des !== "-") rel.push({ role: "designer", company: des, source_url: u, note: `設計・監理 ${des}。${note}` });
  const y = Number(done?.match(/(19|20)\d\d/)?.[0]);
  out[hit.x.cid] = { name: hit.x.name ?? name, relations: [...(out[hit.x.cid]?.relations ?? []), ...rel], ...(y ? { completed_year: y } : {}) };
}
writeFileSync(join(ROOT, "data/focus/area-shimbashi-sumitomo.json"), JSON.stringify(out, null, 1) + "\n");
console.log({ 物件: ids.size, 地区内: n, 照合: Object.keys(out).length, 未照合: miss.length });
for (const [k, v] of Object.entries(out)) console.log(k, v.name, "<=", v.relations.map((r) => r.role.slice(0, 3) + ":" + r.company).join(" "), v.relations[0].note.split("照合:")[1]);
console.log(miss.map((m) => `未照合 ${m.name} ${m.addr} ${m.fl ?? ""}階 候補${m.cand ?? "-"}`).join("\n"));
