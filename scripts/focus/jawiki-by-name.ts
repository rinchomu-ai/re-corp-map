/**
 * 重点エリアの未入力の建物を、建物名でウィキペディアの記事を引いて情報欄（施工・所有者・運営・デベロッパー）を読む
 *   npx tsx scripts/focus/jawiki-by-name.ts [--area=tokyo-station|all]（既定は all：5つの重点エリアをまとめて照合）
 *
 * 記事に座標があれば、地図の建物から1.5km以内であることを確認する（同名の別の建物を避ける）。
 * 出力: data/ingest/jawiki/focus-by-name.json（jawiki-buildings.ts と同じ形。publish.ts が読む。すべて未検証）
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { companiesFromField, FIELD_ROLE, infoboxFields } from "../lib/infobox";

const ROOT = join(import.meta.dirname, "..", "..");
const UA = `${process.env.INGEST_USER_AGENT ?? "re-corp-map-ingest/0.1"} (low-volume infobox read)`;
const areaArg = process.argv.find((a) => a.startsWith("--area="))?.split("=")[1] ?? "all";
const AREA_KEYS = ["tokyo-station", "roppongi-toranomon", "shibuya", "shinjuku", "shinagawa", "nagasaki", "numazu"];
const areaKeys = areaArg === "all" ? AREA_KEYS : [areaArg];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Row = { cid: string; name: string | null; major: boolean; lng: number; lat: number; roles: Record<string, string[]> };
// 以前はエリアごとに出力を上書きしていたため、最後に実行したエリアの結果しか残らなかった。全エリアをまとめて照合する
const rows: Row[] = [];
for (const k of areaKeys) {
  const p = join(ROOT, `data/focus/${k}.json`);
  if (!existsSync(p)) continue;
  for (const r of (JSON.parse(readFileSync(p, "utf8")) as { rows: Row[] }).rows) if (!rows.some((x) => x.cid === r.cid)) rows.push(r);
}

/** 「日本橋室町三井タワー [COREDO室町テラス]」「COREDO室町2 (室町古河三井ビルディング)」→ 候補名の一覧 */
export function nameVariants(name: string): string[] {
  const parts = name
    .normalize("NFKC")
    .split(/[[\]()（）]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);
  return [...new Set([name.trim(), ...parts])];
}

async function api(body: string) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch("https://ja.wikipedia.org/w/api.php", { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, body: `format=json&formatversion=2&${body}` });
    if (res.ok) return res.json();
    await sleep((Number(res.headers.get("retry-after")) || attempt * 20) * 1000);
  }
  throw new Error("jawiki API failed");
}

const dist = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111;

async function main() {
  // 運営・所有・開発／施工のどちらかが欠けている、名前のある建物
  const targets = rows.filter((r) => r.name && (!(r.roles.operator || r.roles.owner || r.roles.developer) || !r.roles.general_contractor));
  const lookups: { cid: string; title: string; row: Row }[] = [];
  for (const r of targets) for (const v of nameVariants(r.name!)) lookups.push({ cid: r.cid, title: v, row: r });
  console.error(`対象 ${targets.length}棟、記事名の候補 ${lookups.length}件`);

  const pages = new Map<string, { title: string; text: string; coord: [number, number] | null }>();
  const titles = [...new Set(lookups.map((l) => l.title))];
  for (let i = 0; i < titles.length; i += 20) {
    const batch = titles.slice(i, i + 20);
    const j = await api(`action=query&prop=revisions|coordinates&rvprop=content&rvslots=main&redirects=1&titles=${encodeURIComponent(batch.join("|"))}`);
    const to = new Map<string, string>();
    for (const r of [...(j.query.normalized ?? []), ...(j.query.redirects ?? [])] as { from: string; to: string }[]) to.set(r.from, r.to);
    const byTitle = new Map<string, { title: string; revisions?: { slots: { main: { content: string } } }[]; coordinates?: { lat: number; lon: number }[]; missing?: boolean }>();
    for (const p of j.query.pages) byTitle.set(p.title, p);
    for (const t of batch) {
      let x = t;
      for (let k = 0; k < 3 && to.has(x); k++) x = to.get(x)!;
      const p = byTitle.get(x);
      const text = p?.revisions?.[0]?.slots.main.content;
      if (!p || !text || /\{\{\s*(aimai|曖昧さ回避|Aimai)/i.test(text)) continue;
      pages.set(t, { title: p.title, text, coord: p.coordinates?.[0] ? [p.coordinates[0].lon, p.coordinates[0].lat] : null });
    }
    await sleep(1500);
  }

  const out: unknown[] = [];
  const done = new Set<string>();
  for (const l of lookups) {
    if (done.has(l.cid)) continue;
    const pg = pages.get(l.title);
    if (!pg) continue;
    const flags: string[] = [];
    if (pg.coord) {
      if (dist(pg.coord, [l.row.lng, l.row.lat]) > 1.5) continue; // 同名の別の建物
      flags.push("建物名で記事を引き、記事の座標が近いことを確認");
    } else flags.push("建物名で記事を引いた（記事に座標がなく位置は未確認）");
    const fields = infoboxFields(pg.text);
    const rels: { role: string; label: string; company: string; company_id: string; jv: string | null }[] = [];
    for (const [k, v] of fields) {
      const fr = FIELD_ROLE.find((f) => f.re.test(k));
      if (!fr) continue;
      for (const c of companiesFromField(v)) if (!rels.some((r) => r.role === fr.role && r.company === c.name)) rels.push({ role: fr.role, label: fr.label, company: c.name, company_id: `jw:${c.name}`, jv: c.jv });
    }
    if (!rels.length) continue;
    done.add(l.cid);
    out.push({
      title: l.row.name,
      url: `https://ja.wikipedia.org/wiki/${encodeURIComponent(pg.title)}`,
      wikidata_item: null,
      lng: l.row.lng,
      lat: l.row.lat,
      located_by: "建物名",
      osm_cid: l.cid,
      osm_name: l.row.name,
      relations: rels,
      review_flags: flags,
    });
  }
  // 前回までに見つかった建物は残す（照合対象は「まだ欠けている建物」だけなので、上書きすると前回の結果が消える）
  const outPath = join(ROOT, "data/ingest/jawiki/focus-by-name.json");
  const prev = existsSync(outPath) ? (JSON.parse(readFileSync(outPath, "utf8")).buildings as { osm_cid: string }[]) : [];
  const have = new Set((out as { osm_cid: string }[]).map((b) => b.osm_cid));
  for (const b of prev) if (!have.has(b.osm_cid)) out.push(b);
  writeFileSync(outPath, JSON.stringify({ fetched_at: new Date().toISOString(), areas: areaKeys, buildings: out }, null, 1) + "\n");
  console.log({ targets: targets.length, articles_found: new Set([...pages.values()].map((p) => p.title)).size, buildings_with_companies: out.length });
}

if (process.argv[1]?.endsWith("jawiki-by-name.ts")) main();
