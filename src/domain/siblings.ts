/**
 * 同じ名前の建物（同じ建物の別の棟）どうしで、会社の情報を分け合う（2026-11-30 ユーザー指示）
 * 例：M.M.タワーズ フォレシス L棟 と R棟、ルネッサンスシティ N棟 と S棟、同じ名前で建物の形が分かれているもの
 * - 名前の終わりの「N棟・L棟・A棟・東棟・1号棟・2番館・本館・タワー棟・イースト・ウエスト」などを外した名前が同じで、600m 以内なら同じ建物とみなす
 * - ある棟にない役割（運営・所有・開発・設計・施工・管理）だけ、ほかの棟の会社をあてはめる（その棟にもう入っている役割は変えない）
 * - あてはめた会社には「同じ建物の別の棟から」の印を付ける（違えば建物ごとに指摘で直せる）
 */
import type { HintBuilding, HintItem } from "./hints";

/** 分け合う役割（テナント・設置者などは棟ごとに違うので分けない） */
export const SHARED_ROLES = ["operator", "owner", "developer", "designer", "general_contractor", "property_manager"];
export const SIBLING_FLAG = "同じ建物の別の棟から";
/** 同じ建物とみなす距離（m） */
export const SIBLING_DISTANCE_M = 600;

const WING =
  /[\s　・\-－]*(?:(?:[A-ZＡ-Ｚa-z]|[0-9０-９]+|[一二三四五六七八九十]+|東|西|南|北|中央|センター|タワー|レジデンス|オフィス|イースト|ウエスト|ウェスト|サウス|ノース)(?:号棟|号館|番館|棟|館)|(?:本館|新館|別館)|(?:イースト|ウエスト|ウェスト|サウス|ノース|EAST|WEST|SOUTH|NORTH)(?:タワー|TOWER)?|(?:East|West|South|North)(?:\s?Tower)?)$/;

/** 棟の違いを外した名前（比べるため。空白・記号・全角半角もそろえる） */
export function baseBuildingName(name: string | null | undefined): string {
  if (!name) return "";
  let v = baseNameMemo.get(name);
  if (v === undefined) baseNameMemo.set(name, (v = baseBuildingNameOf(name)));
  return v;
}
/** 全国の索引を作り直すたびに計算し直さないよう覚えておく（2026-12-22） */
const baseNameMemo = new Map<string, string>();
function baseBuildingNameOf(name: string): string {
  let s = name.normalize("NFKC").trim();
  for (let k = 0; k < 2; k++) {
    // 合同庁舎の「1号館・4号館」は別々に建った建物なので、番号は外さない（2026-12-31。2号館の本館・別館は分け合う）
    if (/合同庁舎.*\d号館$/.test(s)) break;
    const t = s.replace(WING, "").trim();
    if (t === s || t.length < 3) break;
    s = t;
  }
  // 「旧○○邸」「旧居留地十五番館」などの歴史的建造物は、名前が似ていても別の建物なので分け合わない
  if (/^旧/.test(s)) return "";
  return s.replace(/[\s　・･.．\-－]/g, "").toLowerCase();
}

export function distanceM(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const k = Math.PI / 180;
  const x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  const y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}

export interface SiblingSource {
  cid: string;
  b: HintBuilding;
}

/** 名前ごとの索引（棟の違いを外した名前 → 建物） */
export function siblingIndex(buildings: Record<string, HintBuilding>): Map<string, SiblingSource[]> {
  const g = siblingIndexSteps(buildings);
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}
/** 途中で区切れるようにしたもの（hints.ts の hintIndexSteps と同じ理由） */
export function* siblingIndexSteps(buildings: Record<string, HintBuilding>): Generator<void, Map<string, SiblingSource[]>> {
  const m = new Map<string, SiblingSource[]>();
  let n = 0;
  for (const cid in buildings) {
    const b = buildings[cid];
    if (++n % 1000 === 0) yield;
    const k = baseBuildingName(b.building_label);
    if (k.length < 3) continue;
    const list = m.get(k);
    if (list) list.push({ cid, b });
    else m.set(k, [{ cid, b }]);
  }
  return m;
}

/** その建物にない役割の会社を、同じ名前の近くの棟から集める */
export function siblingItems(
  target: { cid: string; name: string | null | undefined; lng: number | null; lat: number | null; items: HintItem[] },
  index: Map<string, SiblingSource[]>,
): HintItem[] {
  const k = baseBuildingName(target.name);
  if (k.length < 3 || target.lng == null || target.lat == null) return [];
  const at = { lng: target.lng, lat: target.lat };
  const sibs = (index.get(k) ?? []).filter((s) => s.cid !== target.cid && s.b.lng != null && s.b.lat != null && distanceM(at, { lng: s.b.lng, lat: s.b.lat }) <= SIBLING_DISTANCE_M);
  if (!sibs.length) return [];
  const have = new Set(target.items.map((i) => i.role));
  const out: HintItem[] = [];
  const seen = new Set<string>();
  for (const s of sibs)
    for (const i of s.b.items) {
      // テナント（東京都の計画書の「特定テナント等事業者」）は棟ごとに違うので分けない
      if (!SHARED_ROLES.includes(i.role) || have.has(i.role) || (i.flags ?? []).some((f) => f === SIBLING_FLAG || f.includes("特定テナント等事業者") || f.includes("入居（本店）"))) continue;
      const key = `${i.role}:${i.company}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...i, key: `sibling:${s.cid}:${i.key}`, flags: [...(i.flags ?? []), SIBLING_FLAG], reference_urls: i.reference_urls ?? [] });
    }
  return out;
}

export const isSiblingItem = (i: HintItem) => (i.flags ?? []).includes(SIBLING_FLAG);

/**
 * 敷地でまとめた大学・病院（c:…）で写してよい運営会社：敷地の棟の半分以上で同じ会社のものだけ。
 * 敷地の中にある別の会社の棟（例：東京大学の中の交通局の施設）が、ほかの棟に写らないように（2027-01-03）
 */
export function mainOperatorSources(sources: SiblingSource[]): SiblingSource[] {
  const norm = (s: string) => s.normalize("NFKC").replace(/^(?:国立大学|公立大学|学校|独立行政)法人/, "");
  const n = new Map<string, number>();
  let all = 0;
  for (const s of sources) {
    const co = new Set(s.b.items.filter((i) => i.role === "operator").map((i) => norm(i.company)));
    if (co.size) all++;
    for (const c of co) n.set(c, (n.get(c) ?? 0) + 1);
  }
  const top = [...n].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] * 2 < all) return [];
  const one = sources.find((s) => s.b.items.some((i) => i.role === "operator" && norm(i.company) === top[0]))!;
  return [{ cid: one.cid, b: { ...one.b, items: one.b.items.filter((i) => i.role === "operator" && norm(i.company) === top[0]).slice(0, 1) } }];
}

/**
 * 施設の種類ごとに、棟どうしで分け合ってよい役割（2027-01-03）。
 * 団地・番号の付いた棟は同じ計画で建つので全部。大学・病院・学校・工場などは棟ごとに施工・設計・開発が違うので、運営・所有・管理だけ。
 * 敷地でまとめた大学・病院（c:…）は棟が多く、建物ごとに持ち主や管理が違うことがあるので運営だけ
 */
export function facilityRoles(f: { id: string; kind: string }): string[] {
  if (f.id.startsWith("c:")) return ["operator"];
  return f.kind === "団地" || f.kind === "号棟" ? SHARED_ROLES : ["operator", "owner", "property_manager"];
}

/**
 * 同じ施設の棟（facility-groups.json）から、その棟にない役割の会社を集める（名前や距離は見ない）
 * 印は「同じ建物の別の棟から」と同じ
 */
export function facilityItems(target: { cid: string; items: HintItem[] }, sources: SiblingSource[], roles: string[] = SHARED_ROLES): HintItem[] {
  const have = new Set(target.items.map((i) => i.role));
  const out: HintItem[] = [];
  const seen = new Set<string>();
  for (const s of sources) {
    if (s.cid === target.cid) continue;
    for (const i of s.b.items) {
      if (!roles.includes(i.role) || have.has(i.role) || (i.flags ?? []).some((f) => f === SIBLING_FLAG || f.includes("特定テナント等事業者") || f.includes("入居（本店）"))) continue;
      const key = `${i.role}:${i.company}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...i, key: `facility:${s.cid}:${i.key}`, flags: [...(i.flags ?? []), SIBLING_FLAG], reference_urls: i.reference_urls ?? [] });
    }
  }
  return out;
}
