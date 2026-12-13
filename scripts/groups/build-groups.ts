/**
 * 同じ建物の別ポリゴン（地図データ上は別々の建物）に、会社の情報を出すためのグループ表を作る。
 *
 * 判定（誤って隣のビルに広げないことを最優先）
 *  自動（groups）：辺を共有（約3m以内で2m以上沿う）し、かつ名前が完全に同じ（空白・記号・全半角を除いて一致）。つながるものは1グループ。
 *     グループ内で会社情報があるのが1種類の建物だけ（会社が食い違わない）なら、ほかの部分に同じ会社を出す。
 *  確認用（review）：自動にしないもの。名前が片方が長い（包含）／片方が無名で壁を大きく共有／などを、地図リンク・名前・距離つきで出す。
 *     ビルⅠ・ビルⅡ、A棟・B棟のように最後の1字だけ違う名前は別の建物として除外。
 * 使い方：
 *   npx tsx scripts/groups/build-groups.ts --area=丸の内,新宿,渋谷,梅田     … 東京・大阪の数か所だけ（結果は ../re-corp-map-work/tmp/groups-area.json）
 *   npx tsx scripts/groups/build-groups.ts --all                           … 全国（会社情報のある建物のまわりのタイルだけ）。data/curated/building-groups.json を出力
 */
import { readFileSync, writeFileSync } from "node:fs";
import { loadPolys, metersPerUnit, openPm, sharedLength, tileOf, normName, type Poly } from "./lib";

export const AREAS: Record<string, [number, number, number, number]> = {
  丸の内: [139.755, 35.672, 139.775, 35.69],
  新宿: [139.688, 35.683, 139.708, 35.700],
  渋谷: [139.693, 35.652, 139.713, 35.67],
  梅田: [135.488, 34.695, 135.508, 34.712],
  品川: [139.73, 35.618, 139.75, 35.634],
};

/** 名前の「同じ」判定用。空白・記号・全半角をそろえる */
export function sameNameKey(s: string | null): string | null {
  if (!s) return null;
  const k = normName(s);
  return k.length >= 3 ? k : null; // 短すぎる名前（「駅」など）は同じでも信用しない
}
/** 最後の1字だけ違う（ビルⅠ/Ⅱ・A棟/B棟・1号/2号）名前を別の建物とみなす */
export function differsOnlyBySerial(a: string, b: string): boolean {
  const x = normName(a), y = normName(b);
  if (x === y) return false;
  const n = Math.min(x.length, y.length);
  let i = 0;
  while (i < n && x[i] === y[i]) i++;
  const tx = x.slice(i), ty = y.slice(i);
  return tx.length <= 2 && ty.length <= 2 && Math.abs(x.length - y.length) <= 1;
}

export type Member = { cid: string; name: string | null; lng: number; lat: number; informed: boolean };
export type Group = { id: string; name: string; members: Member[]; sharedM: number };
export type Review = { kind: string; informed: string; informedName: string | null; other: string; otherName: string | null; sharedM: number; distM: number; lng: number; lat: number; frac?: number; aH?: number | null; bH?: number | null; bType?: string | null };

const TOL = 6, MIN_SHARED = 4; // z14 単位（約0.5m）。約3m以内、2m以上

class UF {
  p = new Map<string, string>();
  f(x: string): string { const q = this.p.get(x) ?? x; if (q === x) return x; const r = this.f(q); this.p.set(x, r); return r; }
  u(a: string, b: string) { this.p.set(this.f(a), this.f(b)); }
}

/** ポリゴン群から、グループ（名前が同じで辺を共有）と確認用の組を出す */
export function analyze(polys: Poly[], informed: (cid: string) => boolean) {
  const mpu = metersPerUnit(polys[0]?.lat ?? 35);
  const byKey = new Map<string, Poly[]>();
  for (const p of polys) { const k = sameNameKey(p.name); if (k) (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(p); }
  const uf = new UF();
  const shared = new Map<string, number>();
  const cidPoly = new Map<string, Poly>();
  for (const [, arr] of byKey) {
    if (arr.length < 2 || arr.length > 40) continue; // 同名が大量（コンビニ等）は対象外
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
      const a = arr[i], b = arr[j];
      if (a.cid === b.cid) continue;
      if (a.bbox[0] > b.bbox[2] + TOL || b.bbox[0] > a.bbox[2] + TOL || a.bbox[1] > b.bbox[3] + TOL || b.bbox[1] > a.bbox[3] + TOL) continue;
      const s = Math.min(sharedLength(a, b, TOL), sharedLength(b, a, TOL));
      if (s < MIN_SHARED) continue;
      uf.u(a.cid, b.cid);
      cidPoly.set(a.cid, a); cidPoly.set(b.cid, b);
      shared.set(a.cid, (shared.get(a.cid) ?? 0) + s); shared.set(b.cid, (shared.get(b.cid) ?? 0) + s);
    }
  }
  const comps = new Map<string, Poly[]>();
  for (const [cid, p] of cidPoly) (comps.get(uf.f(cid)) ?? comps.set(uf.f(cid), []).get(uf.f(cid))!).push(p);
  const groups: Group[] = [];
  for (const arr of comps.values()) {
    const members = arr.map((p) => ({ cid: p.cid, name: p.name, lng: +p.lng.toFixed(6), lat: +p.lat.toFixed(6), informed: informed(p.cid) }));
    members.sort((a, b) => a.cid.localeCompare(b.cid));
    groups.push({ id: members[0].cid, name: arr[0].name!, members, sharedM: +(Math.max(...arr.map((p) => shared.get(p.cid) ?? 0)) * mpu).toFixed(1) });
  }
  return { groups, mpu };
}

/** 全部のリング（外周・穴・複数部分）で偶奇判定。穴（中庭）の中は内側とみなさない */
function pointInRings(x: number, y: number, rings: [number, number][][]) {
  let c = false;
  for (const r of rings) if (pointIn(x, y, r)) c = !c;
  return c;
}
function pointIn(x: number, y: number, r: [number, number][]) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c; }
  return c;
}
/** 確認用：会社情報のある建物 A のまわりで、情報のない B が「名前が包含」または「無名で壁を大きく共有」 */
export function reviewPairs(polys: Poly[], informed: (cid: string) => boolean, autoMembers: Set<string>): Review[] {
  const out: Review[] = [];
  if (!polys.length) return out;
  const mpu = metersPerUnit(polys[0].lat);
  const infs = polys.filter((p) => informed(p.cid));
  const others = polys.filter((p) => !informed(p.cid) && !autoMembers.has(p.cid));
  const CELL = 300;
  const grid = new Map<string, Poly[]>();
  for (const o of others)
    for (let x = Math.floor((o.bbox[0] - TOL) / CELL); x <= Math.floor((o.bbox[2] + TOL) / CELL); x++)
      for (let y = Math.floor((o.bbox[1] - TOL) / CELL); y <= Math.floor((o.bbox[3] + TOL) / CELL); y++) (grid.get(x + "," + y) ?? grid.set(x + "," + y, []).get(x + "," + y)!).push(o);
  const seen = new Set<string>();
  for (const a of infs) {
    const cand = new Set<Poly>();
    for (let x = Math.floor((a.bbox[0] - TOL) / CELL); x <= Math.floor((a.bbox[2] + TOL) / CELL); x++)
      for (let y = Math.floor((a.bbox[1] - TOL) / CELL); y <= Math.floor((a.bbox[3] + TOL) / CELL); y++) for (const o of grid.get(x + "," + y) ?? []) cand.add(o);
    for (const b of cand) {
      if (a.cid === b.cid) continue;
      if (a.bbox[0] > b.bbox[2] + TOL || b.bbox[0] > a.bbox[2] + TOL || a.bbox[1] > b.bbox[3] + TOL || b.bbox[1] > a.bbox[3] + TOL) continue;
      const ka = sameNameKey(a.name), kb = sameNameKey(b.name);
      let kind: string | null = null;
      // 真上に重なる：無名の B が A の枠の中に収まり、中心が A の内側（上部・屋根・低層部が別の形のとき）
      const overlap = !b.name && b.bbox[0] >= a.bbox[0] - 2 && b.bbox[2] <= a.bbox[2] + 2 && b.bbox[1] >= a.bbox[1] - 2 && b.bbox[3] <= a.bbox[3] + 2 && b.area < a.area && pointInRings((b.bbox[0] + b.bbox[2]) / 2, (b.bbox[1] + b.bbox[3]) / 2, a.rings);
      if (overlap) kind = "真上に重なる";
      else if (kb && ka && ka !== kb && (ka.includes(kb) || kb.includes(ka)) && !differsOnlyBySerial(a.name!, b.name!)) kind = "名前が片方を含む";
      else if (!b.name && b.area * mpu * mpu >= 30) kind = "無名で壁を大きく共有";
      if (!kind) continue;
      const key = a.cid + ">" + b.cid;
      if (seen.has(key)) continue;
      const s = kind === "真上に重なる" ? b.perim : Math.min(sharedLength(a, b, TOL), sharedLength(b, a, TOL));
      const m = s * mpu;
      if (kind === "真上に重なる") { /* 条件は上で確認済み */ } else if (kind === "無名で壁を大きく共有" ? !(m >= 8 && s >= 0.3 * b.perim) : s < MIN_SHARED) continue;
      seen.add(key);
      out.push({ kind, informed: a.cid, informedName: a.name, other: b.cid, otherName: b.name, sharedM: +m.toFixed(1), distM: 0, lng: +b.lng.toFixed(6), lat: +b.lat.toFixed(6), frac: +(s / b.perim).toFixed(2), aH: a.height ?? (a.levels ? a.levels * 3.5 : null), bH: b.height ?? (b.levels ? b.levels * 3.5 : null), bType: b.building });
    }
  }
  return out;
}

/**
 * 高層（30m以上）の建物の足元・屋根・低層部は、別ポリゴンで無名のことが多い（例：パークコート千代田富士見ザ タワー）。
 * 無名のBが、会社情報のあるAの壁に外周の半分以上・10m以上で接し、Aより低い（または高さ不明）なら、Aの一部とみなす。
 * Bが2つ以上の情報ありの建物に当てはまる（どちらの部分か決められない）ものは除く。
 */
export function unnamedParts(review: Review[]): Group[] {
  const ok = review.filter((v) => v.kind === "真上に重なる" ? v.bH == null || v.bH <= (v.aH ?? 1e9) : v.kind === "無名で壁を大きく共有" && ((v.frac ?? 0) >= 0.5 && v.sharedM >= 10 || (v.frac ?? 0) >= 0.3 && v.sharedM >= 25) && (v.aH ?? 0) >= 30 && (v.bH == null || v.bH <= v.aH!) && v.informedName);
  const byB = new Map<string, Review[]>();
  for (const v of ok) (byB.get(v.other) ?? byB.set(v.other, []).get(v.other)!).push(v);
  const byA = new Map<string, Group>();
  for (const [, arr] of byB) {
    // 複数の情報あり建物に当てはまるときは、接している長さが一番長いものが、2番目の2倍以上のときだけそれに入れる（そうでなければ決められないので入れない）
    arr.sort((a, b) => b.sharedM - a.sharedM);
    if (arr.length > 1 && arr[0].sharedM < 2 * arr[1].sharedM) continue;
    const v = arr[0];
    const g = byA.get(v.informed) ?? byA.set(v.informed, { id: v.informed, name: v.informedName!, members: [{ cid: v.informed, name: v.informedName, lng: 0, lat: 0, informed: true }], sharedM: 0 }).get(v.informed)!;
    g.members.push({ cid: v.other, name: null, lng: v.lng, lat: v.lat, informed: false });
    g.sharedM = Math.max(g.sharedM, v.sharedM);
  }
  return [...byA.values()];
}

async function main() {
  const args = process.argv.slice(2);
  const idx = JSON.parse(readFileSync("public/data/hints/index.json", "utf8")).buildings as Record<string, [string, string, number, number]>;
  const informed = (cid: string) => cid in idx;
  const { pm, close } = await openPm("../re-corp-map-work/out/japan-buildings.pmtiles");
  const groups: Group[] = [];
  const review: Review[] = [];
  const seenG = new Set<string>(), seenR = new Set<string>();
  const run = async (tx0: number, ty0: number, tx1: number, ty1: number) => {
    const polys = await loadPolys(pm, tx0, ty0, tx1, ty1);
    const r = analyze(polys, informed);
    const auto = new Set<string>();
    for (const g of r.groups) { if (!seenG.has(g.id)) { seenG.add(g.id); groups.push(g); } for (const m of g.members) auto.add(m.cid); }
    for (const v of reviewPairs(polys, informed, auto)) { const k = v.informed + ">" + v.other; if (!seenR.has(k)) { seenR.add(k); review.push(v); } }
  };
  const area = args.find((a) => a.startsWith("--area="));
  if (area) {
    for (const nm of area.slice(7).split(",")) {
      const [w, s, e, n] = AREAS[nm];
      const [x0, y1] = tileOf(w, s), [x1, y0] = tileOf(e, n);
      await run(x0, y0, x1, y1);
    }
    writeFileSync("../re-corp-map-work/tmp/groups-area.json", JSON.stringify({ groups, review }, null, 1));
  } else {
    // 全国：会社情報のある建物のあるタイルと、そのまわり1タイルずつ（3×3）。3×3 をまとめて読む＝タイルをまたぐ組も見る
    const tiles = new Set<string>();
    for (const v of Object.values(idx)) { const [x, y] = tileOf(v[2], v[3]); tiles.add(x + "," + y); }
    const done = new Set<string>();
    const list = [...tiles].map((t) => t.split(",").map(Number) as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    console.log({ hintTiles: list.length });
    let n = 0;
    for (const [x, y] of list) {
      const key = x + "," + y;
      if (done.has(key)) continue;
      done.add(key);
      await run(x, y, x + 1, y + 1); // 右下に1タイルだけ広げる（左上は隣の起点が担当）
      if (++n % 2000 === 0) console.log(n, { groups: groups.length, review: review.length });
    }
    review.sort((a, b) => b.sharedM - a.sharedM);
    const parts = unnamedParts(review);
    console.log({ unnamedPartGroups: parts.length, unnamedPartBuildings: parts.reduce((n, g) => n + g.members.length - 1, 0) });
    groups.push(...parts);
    writeFileSync("data/curated/building-groups.json", JSON.stringify({ generated_at: new Date().toISOString(), note: "scripts/groups/build-groups.ts が作る。名前が同じで辺を共有する別ポリゴンのグループ。元データ（research.json）は変えない", groups }) + "\n");
    // 自動に入ったものは除き、壁の長い順に上位1万組だけ（全部だと14MBになる）
    const inAuto = new Set(groups.flatMap((g) => g.members.map((m) => m.cid)));
    const rest = review.filter((v) => !inAuto.has(v.other));
    writeFileSync("data/curated/building-groups-review.json", JSON.stringify({ generated_at: new Date().toISOString(), total: rest.length, review: rest.slice(0, 10000) }) + "\n");
  }
  const multi = groups.filter((g) => g.members.some((m) => m.informed) && g.members.some((m) => !m.informed));
  console.log({ groups: groups.length, withInformedGap: multi.length, gapBuildings: multi.reduce((s, g) => s + g.members.filter((m) => !m.informed).length, 0), review: review.length });
  await close();
}
if (process.argv[1]?.includes("build-groups")) await main();
