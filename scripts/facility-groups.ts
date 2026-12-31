/**
 * 広い施設（病院・学校・大学／団地・大きなマンション／工場・研究所・官公庁）の何棟にも分かれた建物を、1つの施設にまとめる表を作る
 * （2026-11-30 ユーザー指示：管理が面倒なので早めに1つに。役割が大きく違う棟は形は別のまま、名前はそろえる）
 *
 * - もと：data/focus/<都道府県>.json の建物（名前・位置）と、参考情報の索引（public/data/hints/index.json）の建物名
 * - 施設名：名前の「病院」「大学」「団地」「工場」などまでを施設の名前とみなす（例：名古屋掖済会病院 入院棟 → 名古屋掖済会病院）
 * - 同じ施設名で近く（大学は1km、ほかは600m）にある棟を1つの施設にまとめる（つながっていればひとかたまり）
 * - 駐車場・体育館・寮・保育園・変電所などは「役割が違う棟」として separate に入れる（形は別のまま、名前だけそろえる）
 * - 出力：public/data/facilities.json  { groups: [{ id, name, kind, members, separate }] }
 * 使い方：npx tsx scripts/facility-groups.ts
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

type B = { cid: string; name: string; lng: number; lat: number };

const KINDS: { kind: string; re: RegExp; radius: number }[] = [
  { kind: "大学", re: /^(.*?(?:大学校|短期大学|大学|高等専門学校|専門学校))/, radius: 1000 },
  { kind: "病院", re: /^(.*?(?:医療センター|病院))/, radius: 600 },
  // 小学校・中学校などを先に（「修学院小学校」が「修学院」で切れて中学校とまとまらないように）
  { kind: "学校", re: /^(.*?(?:義務教育学校|中等教育学校|特別支援学校|支援学校|高等学校|中学校|小学校|幼稚園|保育園|保育所|こども園))/, radius: 600 },
  { kind: "学校", re: /^(.*?(?:学校|学園|学院))/, radius: 600 },
  { kind: "団地", re: /^(.*?(?:団地|アパート|住宅|ハイツ|タワーズ|レジデンス|コーポ|パークシティ|ヒルズ))/, radius: 600 },
  { kind: "工場・研究所", re: /^(.*?(?:製鉄所|製作所|工場|研究所|研究センター|研究開発センター|技術センター|事業所))/, radius: 800 },
  { kind: "官公庁", re: /^(.*?(?:合同庁舎|庁舎|都庁|県庁|府庁|道庁|市役所|区役所|町役場|村役場|裁判所|刑務所|拘置所|少年院|駐屯地|基地|分屯地|警察署|消防署|浄水場|清掃工場))/, radius: 600 },
];
// 役割が大きく違う棟（形は別のまま、名前だけ施設にそろえる）
const SEPARATE = /駐車場|駐輪場|体育館|武道場|プール|寮|宿舎|職員住宅|保育|託児|売店|コンビニ|変電|発電|エネルギー|倉庫|車庫|機械棟|ゴミ|ごみ|附属(?:中|高|小|幼|特別)|付属(?:中|高|小|幼|特別)|看護学校|教会|チャペル|郵便局|銀行/;
// 施設の名前として短すぎる・ありふれたもの（「市立病院」「県営住宅」など、場所ごとに別の施設）は使わない
const GENERIC = /^(?:[都道府県市区町村]?[立営]?(?:病院|住宅|団地|アパート|学校|小学校|中学校|高等学校|幼稚園|保育園|保育所|工場|研究所|庁舎|医療センター|大学|ハイツ|コーポ|レジデンス)|(?:市営|県営|都営|府営|道営|町営|村営|区営|公営|職員|教員|社員|公務員|国家公務員|警察|官舎)(?:住宅|アパート|団地))$/;

// 2026-12-02 ユーザー指示「1号棟とかついてるやつ、複数あるのは1タップでまとめて」：種類の言葉がない名前でも、
// 最後が番号・記号の棟（1号棟・第2号館・A棟・東棟・2番館・3-1号棟）なら、それを外した名前で同じ施設とみなす。
// 病棟・試験棟・研究棟のような役割の棟は番号ではないのでまとめない。ローマ数字（Ⅱ）は別の分譲のことが多いので使わない
const WING = /^(.+?)[\s・]*[（(]?(?:第?[0-9一二三四五六七八九十]+号?[棟館]|[A-Z][-ー]?[棟館]|[東西南北中][棟館]|[0-9]+番館|[0-9]+-[0-9]+号?棟)[)）]?$/;
function facilityOf(name: string): { base: string; kind: string; radius: number } | null {
  const n = name.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (/が入る建物$|^名称未登録/.test(n)) return null;
  for (const k of KINDS) {
    const m = n.match(k.re);
    if (!m) continue;
    const base = m[1].replace(/[\s・（(]+$/, "").trim();
    if (base.length < 4 || GENERIC.test(base)) return null;
    return { base, kind: k.kind, radius: k.radius };
  }
  const w = n.match(WING);
  if (w) {
    const base = w[1].replace(/[\s・（(]+$/, "").trim();
    // 合同庁舎の「1号館・4号館」は別々に建った建物なので、1つの施設にまとめない（2026-12-31）
    if (/合同庁舎$/.test(base)) return null;
    // 「工学部」「5街区」のように、それだけでは施設が決まらない短い名前は使わない
    if (base.length >= 3 && !GENERIC.test(base) && !/^[0-9A-Z\s-]+$/.test(base) && !/^(?:.{1,4}学部|[0-9]*街区|本館|新館|別館|第?[0-9一二三四五六七八九十]*(?:学舎|校舎|講義棟|研究棟)|パブリック|.{0,4}寮|.{0,4}宿舎|共通教育棟|総合研究|[0-9]+号館)$/.test(base)) return { base, kind: "号棟", radius: 400 };
  }
  return null;
}

const dist = (a: B, b: B) => {
  const k = Math.PI / 180;
  const x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  const y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
};

// 建物を集める（同じ建物は先に見つかった名前を使う）
const all = new Map<string, B>();
const walk = (x: unknown, out: any[]) => {
  if (Array.isArray(x)) x.forEach((y) => walk(y, out));
  else if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.cid === "string" && typeof o.lat === "number") out.push(o);
    else Object.values(o).forEach((y) => walk(y, out));
  }
  return out;
};
for (const f of readdirSync("data/focus").filter((f) => /^[a-z]+\.json$/.test(f) && !["research.json", "dev-sources.json"].includes(f))) {
  for (const b of walk(JSON.parse(readFileSync(`data/focus/${f}`, "utf8")), [])) {
    if (!b.name || all.has(b.cid)) continue;
    all.set(b.cid, { cid: b.cid, name: b.name, lng: b.lng, lat: b.lat });
  }
}
const ix = JSON.parse(readFileSync("public/data/hints/index.json", "utf8"));
for (const [cid, v] of Object.entries<any>(ix.buildings)) {
  if (!/^(?:way|relation)\//.test(cid) || !v[0] || all.has(cid) || v[2] == null) continue;
  all.set(cid, { cid, name: v[0], lng: v[2], lat: v[3] });
}
// 2026-12-02：地図データ（OSM）の名前しかない「〇〇 1号棟」なども足す。名前は全国の建物タイルから取り出した元の名前
// （scripts/tiles/wing-names.ts の出力。建物名の索引は空白・長音を詰めた形で名前が崩れるため使わない）
const WING_NAMES = process.env.WING_NAMES_FILE ?? "../re-corp-map-work/out/wing-names.json";
try {
  const wn = JSON.parse(readFileSync(WING_NAMES, "utf8")) as Record<string, [string, number, number]>;
  let added = 0;
  for (const [cid, [name, lng, lat]] of Object.entries(wn)) {
    if (all.has(cid) || facilityOf(name)?.kind !== "号棟") continue;
    all.set(cid, { cid, name, lng, lat });
    added++;
  }
  console.log({ wing_buildings_from_tiles: added });
} catch {
  // 取り出した名前がなければ今までどおり
}

// 施設名ごとに分け、近いものどうしをつなぐ
const byBase = new Map<string, { b: B; kind: string; radius: number }[]>();
for (const b of all.values()) {
  const f = facilityOf(b.name);
  if (!f) continue;
  const list = byBase.get(f.base) ?? [];
  list.push({ b, kind: f.kind, radius: f.radius });
  byBase.set(f.base, list);
}
const groups: { id: string; name: string; kind: string; members: string[]; separate: string[] }[] = [];
for (const [base, list] of byBase) {
  if (list.length < 2) continue;
  const parent = list.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) if (dist(list[i].b, list[j].b) <= Math.max(list[i].radius, list[j].radius)) parent[find(i)] = find(j);
  const clusters = new Map<number, typeof list>();
  list.forEach((x, i) => clusters.set(find(i), [...(clusters.get(find(i)) ?? []), x]));
  for (const c of clusters.values()) {
    if (c.length < 2) continue;
    const separate = c.filter((x) => SEPARATE.test(x.b.name.slice(base.length)) && !SEPARATE.test(base)).map((x) => x.b.cid);
    const members = c.map((x) => x.b.cid).sort();
    groups.push({ id: `f:${members[0]}`, name: base, kind: c[0].kind, members, separate: separate.sort() });
  }
}
// 手で足す施設（data/facilities/extra.json。名前のデータがない棟など）。同じ棟が自動の施設にあれば、そちらから外す
try {
  const extra = JSON.parse(readFileSync("data/facilities/extra.json", "utf8")) as { groups: { name: string; kind: string; members: string[]; separate?: string[] }[] };
  for (const e of extra.groups) {
    const set = new Set(e.members);
    for (const g of groups) g.members = g.members.filter((c) => !set.has(c));
    const members = [...e.members].sort();
    groups.push({ id: `f:${members[0]}`, name: e.name, kind: e.kind, members, separate: [...(e.separate ?? [])].sort() });
  }
  for (let i = groups.length - 1; i >= 0; i--) if (groups[i].members.length < 2) groups.splice(i, 1);
} catch {
  // 手で足す施設がなければそのまま
}
groups.sort((a, b) => b.members.length - a.members.length || a.name.localeCompare(b.name, "ja"));
writeFileSync("public/data/facilities.json", JSON.stringify({ generated_at: new Date().toISOString(), note: "scripts/facility-groups.ts で作成。同じ施設の棟（members）。separate は役割が違う棟（名前だけそろえる）", groups }) + "\n", "utf8");
const byKind: Record<string, number> = {};
for (const g of groups) byKind[g.kind] = (byKind[g.kind] ?? 0) + 1;
console.log({ buildings: all.size, groups: groups.length, members: groups.reduce((s, g) => s + g.members.length, 0), separate: groups.reduce((s, g) => s + g.separate.length, 0), byKind });
console.log(groups.slice(0, 40).map((g) => `${g.kind} ${g.name} ${g.members.length}棟${g.separate.length ? `（別${g.separate.length}）` : ""}`).join("\n"));
