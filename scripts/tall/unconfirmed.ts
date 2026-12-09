/**
 * Web で調べて付けた高い建物の名前のうち、住所と高さの片方だけ一致（未確認）のものの一覧（管理ページで ○・×・修正 を付けるため。2026-12-06）
 * 入力: data/curated/tall-research-names.json（confidence: medium）と data/ingest/osm/tall-names.json（位置）
 * 出力: public/data/tall/unconfirmed.json  [{ cid, name, lng, lat, basis, sources }]
 * publish.ts と scripts/tall/apply-names.ts の両方から呼ぶ（どちらも public/data/tall を作り直すため）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Unconfirmed {
  cid: string;
  name: string;
  lng: number;
  lat: number;
  basis: string;
  sources: string[];
  /** 名前を1つにしぼれなかった建物の候補（管理ページで選ぶ）と、どこの建物かの説明 */
  candidates?: { name: string; note?: string }[];
  where?: string;
}

export function buildUnconfirmed(root: string): Unconfirmed[] {
  const rd = <T,>(p: string, d: T): T => (existsSync(join(root, p)) ? (JSON.parse(readFileSync(join(root, p), "utf8")) as T) : d);
  const cur = rd<{ buildings: Record<string, { name: string; confidence: string; basis?: string; sources?: string[] }> }>("data/curated/tall-research-names.json", { buildings: {} });
  const tn = rd<{ buildings: Record<string, { lng: number; lat: number }> }>("data/ingest/osm/tall-names.json", { buildings: {} });
  const out: Unconfirmed[] = [];
  for (const [cid, r] of Object.entries(cur.buildings)) {
    const b = tn.buildings[cid];
    if (r.confidence !== "medium" || !b) continue;
    out.push({ cid, name: r.name, lng: b.lng, lat: b.lat, basis: r.basis ?? "", sources: (r.sources ?? []).filter((u) => /^https?:\/\//.test(u)) });
  }
  // 名前を1つにしぼれなかった建物（data/curated/tall-name-candidates.json：cid → { lng, lat, where, candidates, sources }）
  const cands = rd<Record<string, { lng: number; lat: number; where: string; candidates: { name: string; note?: string }[]; sources?: string[] }>>("data/curated/tall-name-candidates.json", {});
  for (const [cid, c] of Object.entries(cands)) {
    if (cur.buildings[cid]) continue;
    out.push({ cid, name: "（候補から選ぶ）", lng: c.lng, lat: c.lat, basis: "", sources: (c.sources ?? []).filter((u) => /^https?:\/\//.test(u)), candidates: c.candidates, where: c.where });
  }
  return out;
}

export function writeUnconfirmed(root: string): number {
  const list = buildUnconfirmed(root);
  mkdirSync(join(root, "public/data/tall"), { recursive: true });
  writeFileSync(join(root, "public/data/tall/unconfirmed.json"), JSON.stringify(list) + "\n");
  return list.length;
}
